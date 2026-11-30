import { apiErrorBody } from "@/lib/api-errors";
import { NextRequest, NextResponse, after } from "next/server";
import { getSessionUser } from "@/lib/session";
import { requireProductAccess } from "@/lib/product-access";
import { getDb } from "@/lib/db";
import { randomBytes } from "node:crypto";
import { buildDraftBlocks, canPublish, publishOrder, releaseNotePublicUrl, validateDraft } from "@/lib/release-notes";
import { loadBlockViews, loadNoteByRelease, releaseChanges, releaseOwned } from "@/lib/release-notes-service";
import { rewriteReleaseNoteCopy } from "@/lib/release-notes-enhance";
import { requestStructuredCompletion } from "@/lib/ai";
import { loadProductOutputLanguage } from "@/lib/analysis-language";
import { appUrl } from "@/lib/env";
import { organizationModelConfigured, withOrganizationModel } from "@/lib/organization-model";
import { invalidateProductPageCache } from "@/lib/public-demo";

/**
 * A2 Release notes 草稿与发布（docs/specsight-gap-improvement-plan.md §4.3）。
 * GET：viewer 可读——无稿返回候选变更（不自动全选），有稿返回块视图（含人工 override）。
 * POST：editor/owner 起草；生成阶段做引用存在性校验（锚定缺失 / 越界证据直接 400，R1 门禁）。
 * 加固（GTM 桥面批次 1）：release 归属按产品校验；已发布稿拒绝重新生成（409，公开页只读）；
 * blocks 重写包进事务；share_token 仅首次插入生成，重生成不换公开链接。
 */

export async function GET(_request: NextRequest, context: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await context.params;
  const user = await getSessionUser();
  if (!user) return NextResponse.json(apiErrorBody("unauthorized"), { status: 401 });
  const access = await requireProductAccess(user, slug, "viewer");
  if (!access) return NextResponse.json(apiErrorBody("product_forbidden"), { status: 404 });
  const releaseId = Number(id);
  if (!Number.isInteger(releaseId) || releaseId <= 0) return NextResponse.json(apiErrorBody("release_not_found"), { status: 404 });
  const db = getDb();
  if (!(await releaseOwned(db.execute.bind(db), releaseId, access.product.id))) {
    return NextResponse.json(apiErrorBody("release_not_found"), { status: 404 });
  }
  const note = await loadNoteByRelease(db.execute.bind(db), releaseId);
  const candidates = publishOrder(await releaseChanges(db.execute.bind(db), releaseId));
  if (!note) {
    return NextResponse.json({ note: null, blocks: [], candidates });
  }
  return NextResponse.json({
    note: {
      id: note.id,
      status: note.status,
      emphasis: note.emphasis ?? "",
      headline: note.headline,
      voiceId: note.voiceId,
      shareToken: note.shareToken,
      publicUrl: releaseNotePublicUrl(appUrl(), note.shareToken),
      publishedAt: note.publishedAt,
      unpublishedAt: note.unpublishedAt,
    },
    blocks: await loadBlockViews(db.execute.bind(db), note.id),
    candidates,
  });
}

export async function POST(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json(apiErrorBody("unauthorized"), { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { slug?: string; releaseId?: number; selectedIds?: number[]; features?: string[]; emphasis?: string; voiceId?: number | null };
  const slug = String(body.slug ?? "");
  const releaseId = Number(body.releaseId ?? 0);
  const access = await requireProductAccess(user, slug, "editor");
  if (!access || !releaseId) return NextResponse.json(apiErrorBody("product_edit_forbidden"), { status: 404 });
  const db = getDb();
  // 归属校验：release 必须属于该产品，防止把别的产品的发布挂进草稿。
  if (!(await releaseOwned(db.execute.bind(db), releaseId, access.product.id))) {
    return NextResponse.json(apiErrorBody("release_not_found"), { status: 404 });
  }
  const existing = await loadNoteByRelease(db.execute.bind(db), releaseId);
  // 已发布只读（R1）：重新生成会 DELETE+重建全部块、公开页随之变化，必须先下线。
  if (existing?.status === "published") {
    return NextResponse.json({ error: "已发布只读：先下线才能重新生成" }, { status: 409 });
  }
  let changes = await releaseChanges(db.execute.bind(db), releaseId);
  // 功能级勾选（总览「发布产品」入口）：勾中哪些功能，就合并该功能在本次发布的全部变化
  const featureFilter = Array.isArray(body.features) ? body.features.map(String) : null;
  if (featureFilter && featureFilter.length > 0) {
    changes = changes.filter((change) => featureFilter.includes(change.featureName));
  }
  const blocks = buildDraftBlocks(changes, body.selectedIds);
  // 生成阶段引用存在性校验（§4.3 验收第 2 条，类似 assertEvidence 的引用校验）
  const validation = validateDraft(blocks, changes);
  if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
  const publishGate = canPublish(blocks, new Set(changes.map((change) => change.id)));
  if (publishGate) return NextResponse.json({ error: publishGate }, { status: 400 });

  const shareToken = existing?.shareToken ?? randomBytes(16).toString("hex");
  // 草稿的文案润色要用产品所属工作区自己的模型（CoDelphi 不替用户付模型费用）。工作区没配模型时草稿照常生成，
  // 只是不做润色，并且在应答里说明；应答先于润色返回，所以这里先问一句，不等到 after() 里才发现。
  const modelConfigured = await organizationModelConfigured((sql: string, params?: unknown[]) => db.execute(sql, params as never), access.product.organizationId);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `INSERT INTO release_notes (product_id, release_id, voice_id, emphasis, status, share_token, created_by)
       VALUES (?, ?, ?, ?, 'draft', ?, (SELECT id FROM users WHERE chandler_sub = ? LIMIT 1))
       ON DUPLICATE KEY UPDATE emphasis = VALUES(emphasis), voice_id = VALUES(voice_id), updated_at = NOW(3)`,
      [access.product.id, releaseId, body.voiceId ?? null, String(body.emphasis ?? ""), shareToken, user.sub],
    );
    const [idRows] = await connection.execute("SELECT id FROM release_notes WHERE release_id = ?", [releaseId]);
    const noteId = Number((idRows as Array<{ id: number }>)[0]?.id ?? 0);
    await connection.execute("DELETE FROM release_note_blocks WHERE release_note_id = ?", [noteId]);
    for (const block of blocks) {
      await connection.execute(
        `INSERT INTO release_note_blocks (release_note_id, position, spec_change_id, emphasis, summary_override)
         VALUES (?, ?, ?, ?, NULL)`,
        [noteId, block.position, block.specChangeId, block.emphasis],
      );
    }
    await connection.commit();
    invalidateProductPageCache(access.product.organizationId, slug);

    // 草稿文案成文化（异步，不阻塞面板）：按功能合并变化 → 用户影响语言 + 公告标题。
    // 锚定/证据不变（feature_copy_json + summary_override 承载），失败保留原文。
    after(async () => {
      try {
        if (!modelConfigured) {
          console.warn("[release-notes] draft copy rewrite skipped: the workspace has no model of its own", { releaseId });
          return;
        }
        const blocks = await loadBlockViews(db.execute.bind(db), noteId);
        if (blocks.length === 0) return;
        const groups = [...new Set(blocks.map((block) => block.featureName))].map((featureName) => ({
          featureName,
          blocks: blocks.filter((block) => block.featureName === featureName).map((block) => ({ kind: block.kind, featureName: block.featureName, summary: block.summary })),
        }));
        const releaseResult = await db.execute("SELECT summary FROM releases WHERE id = ?", [releaseId]) as unknown;
        const releaseRows = (Array.isArray(releaseResult) ? releaseResult[0] : releaseResult) as Array<{ summary: string }>;
        const releaseSummary = releaseRows?.[0]?.summary ?? "";
        const outputLanguage = await loadProductOutputLanguage(access.product.id, db.execute.bind(db));
        const outcome = await withOrganizationModel(access.product.organizationId, () =>
          rewriteReleaseNoteCopy(
            { execute: (sql: string, params?: unknown[]) => db.execute(sql, params as never) },
            { completion: (messages, billing) => requestStructuredCompletion(messages, billing) },
            { noteId, releaseTitle: changes[0]?.featureName ?? "", emphasis: String(body.emphasis ?? ""), releaseSummary, groups },
            outputLanguage,
          ),
        );
        invalidateProductPageCache(access.product.organizationId, slug);
        console.log("[release-notes] manual draft copy rewritten", { releaseId, ...outcome });
      } catch (error) {
        console.warn("[release-notes] manual draft rewrite skipped", { releaseId, error: error instanceof Error ? error.message.slice(0, 160) : String(error) });
      }
    });

    return NextResponse.json({
      noteId,
      status: "draft",
      shareToken,
      publicUrl: releaseNotePublicUrl(appUrl(), shareToken),
      // 文案润色在应答之后才做；没有工作区模型时不做。
      copyRewrite: modelConfigured ? "scheduled" : "skipped",
    });
  } catch (cause) {
    await connection.rollback();
    throw cause;
  } finally {
    connection.release();
  }
}
