import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sealProposal } from "../client-proposal/contract.js";
import { fetchContext, uploadProposal } from "../client-publish/server.js";
import { parseUnifiedDiff, windowOf } from "../client-publish/window.js";
import { prunePrivacyHits } from "../client-publish/prune.js";
import { createSourceIndex, scanValue } from "../privacy-scan.js";
import { loadBehaviorConfig } from "./workspace.js";
import type { SpecFeature } from "../spec-diff.js";

/** 阶段 5 publish：把工作区的规范层候选打包成契约 2.0.0 的**增量提案**并上传服务端。
 *
 *  语义（M9 增量）：window.affectedFeatureKeys 为空 = 纯新增模块——服务端把上一版全部功能
 *  原样沿用（carried），本工作区的候选作为新增功能并入。范围裁决之外的功能不受影响。
 *  提交前过隐私扫描（源码索引 = 工单里的模块源码），再由 sealProposal 校验封哈希。 */

const exec = promisify(execFile);

async function unifiedDiff(repositoryRoot: string, from: string, to: string): Promise<string> {
  return (await exec("git", ["-C", repositoryRoot, "-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "-M", "--unified=0", from, to, "--"], { maxBuffer: 256 * 1024 * 1024 })).stdout;
}

/** 工单里的源码是带行号的；隐私索引要对齐的是提案文本，先去掉行号。 */
function plainSource(content: string): string {
  return content
    .split("\n")
    .map((line) => line.replace(/^\d+: /, ""))
    .join("\n");
}

export interface PublishOutcome {
  specVersionId: number;
  releaseId: number | null;
  replayed: boolean;
  receiptPath: string;
}

export async function publishBehaviorWorkspace(input: {
  workdir: string;
  slug: string;
  title?: string;
  serverUrl?: string;
}): Promise<PublishOutcome> {
  const config = await loadBehaviorConfig();
  if (!config.CODELPHI_SNAPSHOT_KEY) throw new Error("缺上传 key：CODELPHI_SNAPSHOT_KEY（credentials.env 或环境变量）");
  const server = { serverUrl: input.serverUrl ?? config.CODELPHI_SERVER_URL ?? "https://codelphi.com", key: config.CODELPHI_SNAPSHOT_KEY };

  const manifest = JSON.parse(await readFile(join(input.workdir, "manifest.json"), "utf8")) as { repositoryRoot: string; revision: string; treeSha: string; branch: string | null; message: string; language: string };
  const candidates = JSON.parse(await readFile(join(input.workdir, "candidates.json"), "utf8")) as { features: SpecFeature[]; partitions: number };
  const canonState = JSON.parse(await readFile(join(input.workdir, "canonical.json"), "utf8")) as { reviewedBy: string | null; canonical: Array<{ stableId: string; name: string; purpose: string; members: Array<{ candidateId: string }> }> };
  if (canonState.reviewedBy === null) throw new Error("canonical.json 还是 AI 草案（reviewedBy=null）：先完成人审并写上核准人，再发布。");

  const features = candidates.features;
  if (features.length === 0) throw new Error("工作目录没有候选功能：先完成 behavior complete");

  // 服务端上下文：产品绑定（provider/host/owner/name）与账本基线（specVersionId + sha）。
  const context = await fetchContext(server);
  const product = context.products.find((p) => p.slug === input.slug);
  if (!product) throw new Error(`服务端没有产品 ${input.slug}`);
  if (!product.currentVersionId || !product.currentRevisionSha) throw new Error(`产品 ${input.slug} 账本还没有版本：首次发布请用旧管线（publish --full）建基线，增量提案要有 base`);
  const binding = product.repository;
  if (!binding) throw new Error(`产品 ${input.slug} 没有绑定仓库：先在设置页绑定，或用旧管线发布一次`);
  // context 可能不带 host；github 的规范主机名是 github.com（与 lockRepository 的 reconcileHost 同一判定面）。
  const host = binding.host ?? (binding.provider === "github" ? "github.com" : null);
  if (binding.provider !== "local" && host === null) throw new Error(`产品 ${input.slug} 的仓库绑定缺主机名且无法从 provider 推导`);

  // 变更窗口：账本基线提交 → 本次提交。
  const diffText = await unifiedDiff(manifest.repositoryRoot, product.currentRevisionSha, manifest.revision);
  const windowFiles = windowOf(parseUnifiedDiff(diffText));

  // 发布摘要：确定性，从窗口与功能清单生成（不修饰）。
  const addedFiles = windowFiles.files.filter((f) => f.status === "added").length;
  const title = (input.title ?? manifest.message.split("\n")[0]).slice(0, 300);
  const summary = [
    `本版新增行为对账引擎（lib/behavior-engine，${candidates.partitions} 个分区 / ${features.length} 个功能）与 codelphi-behavior skill。`,
    `变更窗口 ${windowFiles.files.length} 个文件（新增 ${addedFiles}）。功能清单见场景目录；每条场景带源码证据。`,
  ].join(" ").slice(0, 8000);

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
      files: windowFiles.files,
      analyzedPaths: [...new Set(features.flatMap((f) => f.scenarios.flatMap((s) => s.evidence.map((e) => e.path))))],
      skipped: [],
      affectedFeatureKeys: [],
    },
    proposal: {
      product: {
        description: "CoDelphi 把 GitHub 仓库变成一份可追溯的产品规格。 连接仓库后，AI 自动提取功能清单与用户场景，每次 push 自动总结行为变化——每一条结论都附带可点击的源码证据，而不是凭空生成的摘要。".slice(0, 1000),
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
      diffTotalPaths: windowFiles.files.length,
      diffSelectedPaths: indexFiles.length,
      diffOmittedPaths: Math.max(0, windowFiles.files.length - indexFiles.length),
      primaryRangesOmitted: 0,
    },
    flows: [],
    presentation: null,
    client: { version: "behavior-0.1.0", pipelineVersion: "behavior-pipeline-1", promptVersion: "behavior-2026-11-29.1", model: "user-configured", impactRulesVersion: "behavior-v1", analyzedAt: new Date().toISOString() },
  };

  // 隐私扫描：源码索引 = 本工作区工单里的模块源码；命中就剔除，必需字段命中就停下。
  const index = createSourceIndex(indexFiles);
  const fields = proposalInput as unknown as Record<string, unknown>;
  for (let round = 0; round < 3; round += 1) {
    const hits = scanValue(fields, index);
    if (hits.length === 0) break;
    const result = prunePrivacyHits(fields, hits);
    if (result.blocked.length > 0) {
      throw new Error(`提案在必需字段里引用了源码（${result.blocked.map((b) => b.rule).join(", ")}）：修正后重跑。`);
    }
  }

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
  };
  await mkdir(input.workdir, { recursive: true });
  await writeFile(outcome.receiptPath, JSON.stringify({ ...receipt, idempotencyKey: sealed.idempotencyKey }, null, 2));
  return outcome;
}
