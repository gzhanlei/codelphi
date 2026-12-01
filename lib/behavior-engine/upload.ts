import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sealProposal } from "../client-proposal/contract.js";
import type { WindowFile } from "../client-proposal/contract.js";
import { fetchContext, uploadProposal } from "../client-publish/server.js";
import { parseUnifiedDiff, windowOf } from "../client-publish/window.js";
import { prunePrivacyHitsUntilClean } from "../client-publish/prune.js";
import { createSourceIndex } from "../privacy-scan.js";
import { unifiedDiff } from "./git-window.js";
import { applyDecisions, featuresOutsideWindow, readDecisions, releaseSummary, unresolvedFlags, type DigestCard, type QualityFlag } from "./quality.js";
import { loadBehaviorConfig } from "./workspace.js";
import type { SpecFeature } from "../spec-diff.js";

/** 阶段 5 publish：把工作区的规范层候选打包成契约 2.0.0 的**增量提案**并上传服务端。
 *
 *  语义（M9 增量）：window.affectedFeatureKeys 为空 = 纯新增模块——服务端把上一版全部功能
 *  原样沿用（carried），本工作区的候选并入；同名的候选整体顶替账本里的旧版本，所以上传前有三道闸门：
 *  裁决（拒绝的不传、改名的改名）、质量标记（错名候选没处理不传）、变更窗口（证据全在窗口外的功能不传）。
 *  提交前过隐私扫描（源码索引 = 工单里的模块源码），再由 sealProposal 校验封哈希。
 *  dryRun 只走到打包：把摘要、功能清单和三道闸门的结果写成 publish-dry-run.json，不联网上传。 */

/** 工单里的源码是带行号的；隐私索引要对齐的是提案文本，先去掉行号。 */
function plainSource(content: string): string {
  return content
    .split("\n")
    .map((line) => line.replace(/^\d+: /, ""))
    .join("\n");
}

async function readJsonIfPresent<T>(path: string): Promise<T | null> {
  if (!existsSync(path)) return null;
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export interface PublishOutcome {
  specVersionId: number | null;
  releaseId: number | null;
  replayed: boolean;
  receiptPath: string;
  dryRun: boolean;
  /** 实际上传（干跑时：打算上传）的功能数。 */
  features: number;
  excluded: number;
  renamed: number;
}

export async function publishBehaviorWorkspace(input: {
  workdir: string;
  slug: string;
  title?: string;
  serverUrl?: string;
  /** 承认范围比服务端基线的变更窗口宽：窗口外的功能照传，并把它们的证据文件补进窗口，让发布记录和规格一致。 */
  allowWiderWindow?: boolean;
  /** 带着没处理的质量标记上传。 */
  allowFlagged?: boolean;
  dryRun?: boolean;
}): Promise<PublishOutcome> {
  const config = await loadBehaviorConfig();
  if (!config.CODELPHI_SNAPSHOT_KEY) throw new Error("缺上传 key：CODELPHI_SNAPSHOT_KEY（credentials.env 或环境变量）");
  const server = { serverUrl: input.serverUrl ?? config.CODELPHI_SERVER_URL ?? "https://codelphi.com", key: config.CODELPHI_SNAPSHOT_KEY };

  const manifest = await readFile(join(input.workdir, "manifest.json"), "utf8").then(JSON.parse) as {
    repositoryRoot: string; revision: string; treeSha: string; branch: string | null; message: string;
    baseline?: { sha: string; source: "server" | "flag" } | null;
  };
  const candidates = await readFile(join(input.workdir, "candidates.json"), "utf8").then(JSON.parse) as { features: SpecFeature[]; partitions: number };
  const canonState = await readFile(join(input.workdir, "canonical.json"), "utf8").then(JSON.parse) as {
    reviewedBy: string | null;
    canonical: Array<{ stableId: string; name: string; purpose: string; members: Array<{ candidateId: string }> }>;
    decisions?: unknown;
  };
  if (canonState.reviewedBy === null) throw new Error("canonical.json 还是 AI 草案（reviewedBy=null）：先完成人审并写上核准人，再发布。");

  // 闸门一：人审的裁决决定上传什么。原始 candidates.json 不动。
  const decisions = readDecisions(canonState);
  const features = applyDecisions(candidates.features, decisions);
  if (features.length === 0) throw new Error("裁决之后没有可上传的候选：先完成 behavior complete，或检查 canonical.json 的 decisions。");

  // 闸门二：提取后的质量标记必须处理过（拒绝，或错名的已改名）。
  const quality = await readJsonIfPresent<{ flags: QualityFlag[] }>(join(input.workdir, "quality.json"));
  const unresolved = unresolvedFlags(quality?.flags ?? [], decisions);
  if (unresolved.length > 0 && !input.allowFlagged) {
    throw Object.assign(
      new Error(
        `${unresolved.length} 个质量标记还没处理：${unresolved.map((flag) => `${flag.candidateId}「${flag.name}」（${flag.flag === "name-mismatch" ? "名字与内容不符" : "证据只在文案/样式里"}）`).join("；")}。`
        + "在 canonical.json 的 decisions 里记 scope-reject（不上传）、rename（改名后上传）或 confirm-candidate（看过，没问题）；整批确认没问题就加 --allow-flagged。",
      ),
      { name: "unresolved_quality_flags" },
    );
  }

  // 服务端上下文：产品绑定（provider/host/owner/name）、账本基线（specVersionId + sha）和现有产品简介。
  const context = await fetchContext(server);
  const product = context.products.find((p) => p.slug === input.slug);
  if (!product) throw new Error(`服务端没有产品 ${input.slug}`);
  if (!product.currentVersionId || !product.currentRevisionSha) throw new Error(`产品 ${input.slug} 账本还没有版本：首次发布请用旧管线（publish --full）建基线，增量提案要有 base`);
  const binding = product.repository;
  if (!binding) throw new Error(`产品 ${input.slug} 没有绑定仓库：先在设置页绑定，或用旧管线发布一次`);
  // context 可能不带 host；github 的规范主机名是 github.com（与 lockRepository 的 reconcileHost 同一判定面）。
  const host = binding.host ?? (binding.provider === "github" ? "github.com" : null);
  if (binding.provider !== "local" && host === null) throw new Error(`产品 ${input.slug} 的仓库绑定缺主机名且无法从 provider 推导`);

  // prepare 之后账本又被别人推进过：当时对照的窗口已经不对了，按新基线重来。
  if (manifest.baseline?.sha && manifest.baseline.sha !== product.currentRevisionSha && !input.allowWiderWindow) {
    throw Object.assign(
      new Error(`账本基线已经推进：prepare 时是 ${manifest.baseline.sha.slice(0, 12)}，服务端现在是 ${product.currentRevisionSha.slice(0, 12)}。别的发布进来过了，按新基线重新 prepare；确认范围仍然正确就加 --allow-wider-window。`),
      { name: "baseline_moved" },
    );
  }

  // 变更窗口：账本基线提交 → 本次提交。
  const diffText = await unifiedDiff(manifest.repositoryRoot, product.currentRevisionSha, manifest.revision);
  const windowFiles = windowOf(parseUnifiedDiff(diffText));
  const windowPaths = new Set(windowFiles.files.map((file) => file.path));

  // 闸门三：证据一处都不在窗口里的功能。传上去会进规格，发布记录却不会为它记任何变化——多半是范围越出了窗口。
  const outside = featuresOutsideWindow(features, windowPaths);
  if (outside.length > 0 && !input.allowWiderWindow) {
    throw Object.assign(
      new Error(
        `${outside.length} 个功能的证据全在账本基线 ${product.currentRevisionSha.slice(0, 12)}..${manifest.revision.slice(0, 12)} 的变更窗口之外：${outside.slice(0, 5).map((feature) => feature.name).join("、")}${outside.length > 5 ? " …" : ""}。`
        + "这些文件上一次发布已经覆盖过，再传会换个名字重复进账本。按窗口重新 prepare，或把这些候选记为 scope-reject；确实要重新分析就加 --allow-wider-window。",
      ),
      { name: "window_scope_mismatch" },
    );
  }
  const analyzedPaths = [...new Set(features.flatMap((feature) => feature.scenarios.flatMap((scenario) => scenario.evidence.map((evidence) => evidence.path))))];
  // 操作者承认范围更宽时，把窗口外的证据文件补进窗口：发布记录才算得到这些功能的变化。
  const widened: WindowFile[] = input.allowWiderWindow
    ? analyzedPaths.filter((path) => !windowPaths.has(path)).map((path) => ({ path, previousPath: null, status: "modified" as const, behavioral: true, hunks: [] }))
    : [];
  const releaseWindow = [...windowFiles.files, ...widened];

  // 发布摘要：对账摘要卡（AI 起草的带着标记）+ 窗口规模。没有摘要卡就明说，不再写 skill 自己的模板句。
  const digestCard = await readJsonIfPresent<{ digest?: DigestCard | null }>(join(input.workdir, "reconciliation", "data.json"));
  const addedFiles = releaseWindow.filter((file) => file.status === "added").length;
  const title = (input.title ?? manifest.message.split("\n")[0]).slice(0, 300);
  const summary = releaseSummary({ digest: digestCard?.digest ?? null, windowFiles: releaseWindow.length, addedFiles, features: features.length });

  const changes = features.map((feature) => ({
    featureName: feature.name,
    kind: "added" as const,
    description: feature.summary.slice(0, 4000),
    userImpact: (canonState.canonical.find((c) => c.name === feature.name)?.purpose ?? feature.summary).slice(0, 4000),
    evidence: feature.scenarios.flatMap((s) => s.evidence).slice(0, 5).map((e) => ({ path: e.path, startLine: e.startLine ?? undefined })),
  }));

  const workOrderDir = join(input.workdir, "work-orders");
  const indexFiles: Array<{ path: string; text: string }> = [];
  for (const orderFile of await readdir(workOrderDir)) {
    const order = JSON.parse(await readFile(join(workOrderDir, orderFile), "utf8")) as { sources: Array<{ path: string; content: string }> };
    for (const source of order.sources) indexFiles.push({ path: source.path, text: plainSource(source.content) });
  }

  // 产品简介只能是服务端现有那份的原样回传：服务端只在简介为空时才写提案里的这份（lib/analysis.ts），客户端不能替产品填简介。
  const description = product.description?.trim() || `${product.name}（产品简介待补充）`;

  const outcomeBase = { features: features.length, excluded: decisions.excluded.size, renamed: decisions.renames.size };
  if (input.dryRun) {
    const receiptPath = join(input.workdir, "publish-dry-run.json");
    await writeFile(receiptPath, JSON.stringify({
      title,
      summary,
      baseline: product.currentRevisionSha,
      windowFiles: releaseWindow.length,
      widenedWindow: widened.map((file) => file.path),
      outsideWindow: outside.map((feature) => feature.name),
      unresolvedFlags: unresolved,
      ...outcomeBase,
      excludedCandidates: [...decisions.excluded],
      renamedCandidates: Object.fromEntries(decisions.renames),
      uploaded: features.map((feature) => ({ name: feature.name, scenarios: feature.scenarios.length })),
    }, null, 2));
    return { specVersionId: null, releaseId: null, replayed: false, receiptPath, dryRun: true, ...outcomeBase };
  }

  const proposalInput = {
    contractVersion: "2.0.0",
    artifactKind: "codelphi-analysis-proposal",
    idempotencyKey: randomUUID(),
    mode: "incremental",
    language: "zh-CN",
    repository: { repositoryId: binding.repositoryId, provider: binding.provider, host, owner: binding.owner, name: binding.name },
    revision: { sha: manifest.revision, treeSha: manifest.treeSha, committedAt: new Date().toISOString(), title, branch: manifest.branch },
    base: { specVersionId: product.currentVersionId, sha: product.currentRevisionSha },
    window: {
      files: releaseWindow,
      analyzedPaths,
      skipped: [],
      affectedFeatureKeys: [],
    },
    proposal: {
      product: {
        description: description.slice(0, 1000),
        evidence: [{ path: "README.md", startLine: 1 }],
      },
      release: { title, summary },
      changes,
      features,
    },
    carryClaims: [],
    coverage: {
      implFilesAssembled: indexFiles.length,
      implFilesTotal: indexFiles.length,
      implBytesAssembled: indexFiles.reduce((t, f) => t + Buffer.byteLength(f.text, "utf8"), 0),
      implBytesTotal: indexFiles.reduce((t, f) => t + Buffer.byteLength(f.text, "utf8"), 0),
      partitionsUsed: candidates.partitions,
      partitionsCapped: false,
      diffTotalPaths: releaseWindow.length,
      diffSelectedPaths: indexFiles.length,
      diffOmittedPaths: Math.max(0, releaseWindow.length - indexFiles.length),
      primaryRangesOmitted: 0,
    },
    flows: [],
    presentation: null,
    client: { version: "behavior-0.1.0", pipelineVersion: "behavior-pipeline-1", promptVersion: "behavior-2026-11-29.1", model: "user-configured", impactRulesVersion: "behavior-v1", analyzedAt: new Date().toISOString() },
  };

  // 隐私扫描：源码索引 = 本工作区工单里的模块源码；命中就剔除，必需字段命中就停下。
  const index = createSourceIndex(indexFiles);
  const fields = proposalInput as unknown as Record<string, unknown>;
  prunePrivacyHitsUntilClean(fields, index);

  const sealed = sealProposal(proposalInput as unknown as Record<string, unknown>);
  const upload = await uploadProposal(server, input.slug, JSON.stringify(sealed));
  if (upload.status !== 200) {
    // 服务端拒绝（4xx）或故障（5xx）：正文带 code 与细节，原样抛给调用方。
    throw new Error(`上传被拒（HTTP ${upload.status}）：${JSON.stringify(upload.body).slice(0, 600)}`);
  }
  const receipt = upload.body as { specVersionId?: number; releaseId?: number | null; replayed?: boolean };
  if (!receipt.specVersionId) throw new Error(`服务端回执缺 specVersionId：${JSON.stringify(upload.body).slice(0, 300)}`);
  const outcome: PublishOutcome = {
    specVersionId: receipt.specVersionId,
    releaseId: receipt.releaseId ?? null,
    replayed: receipt.replayed === true,
    receiptPath: join(input.workdir, "upload-receipt.json"),
    dryRun: false,
    ...outcomeBase,
  };
  await mkdir(input.workdir, { recursive: true });
  await writeFile(outcome.receiptPath, JSON.stringify({ ...receipt, idempotencyKey: sealed.idempotencyKey }, null, 2));
  return outcome;
}
