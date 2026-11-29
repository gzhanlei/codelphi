import { basename, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { credentialsPath, readCredentials, resolveConfig } from "../client-publish/credentials.js";
import { createStandaloneClientFromEnv, type StructuredCompletionClient } from "../llm-client.js";
import { resolveGitSnapshot } from "../snapshot/git-backend.js";
import { executeSnapshotWorkOrder, type SnapshotExecution } from "../snapshot/workflow.js";
import { buildExtractionWorkOrder } from "../extraction-contract.js";
import { isAnalysisTarget } from "../analysis-target.js";
import { mergeChunkResults } from "../extraction-merge.js";
import { Budget, estimateCostCny, loadPricing } from "./budget.js";
import type { UsageRecord } from "./types.js";

/**
 * 候选发现（链条阶段 1-2）：切片自有的最小索引层 + 分区提取。
 *
 * 为什么不用现有的 getPartitionedAnalysisSources：2026-11-29 实测它只认目录级 scope root，
 * 文件路径一律报 "scope root does not exist"（决策稿 §4 的建设点：索引需要文件级范围）。
 * 这个最小索引层同时实现 ground truth §1 的**排除清单**（微信渠道专属文件排除、共享文件按邮件路径保留）——
 * 包含清单挡不住物理上同目录的排除项，2026-11-29 v1 评估的范围泄漏即此。
 *
 * 不带 seedNames = 自由发现（召回评估口径）；带 seedNames = 以规范层清单做连续性种子（再生成口径）。
 * 复用的确定性设施：证据闸门（sanitizeEvidence）、重试/退避、按指纹的分区缓存（断点可续）。
 */

const exec = promisify(execFile);
const fp = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** 单分区内容字节上限。v1 实测两目录 7.3k 行 ≈ 84KB 拆成 2 分区，16k 输出预算下这个量级安全。 */
const PARTITION_BYTES = 120_000;

export interface DiscoverOptions {
  repoRoot: string;
  revision: string;
  /** 目录+文件清单（模块口径）。repoWide=true 时忽略，走全仓 analysis-target 口径。 */
  dirs: string[];
  files: string[];
  repoWide?: boolean;
  /** 单分区内容字节上限；默认 120_000。整仓口径用 160_000 与服务端规划器同参。 */
  partitionBytes?: number;
  outDir: string;
  budget: Budget;
  concurrency?: number;
  seedNames?: string[];
  label: string;
}

const SOURCE_EXTENSIONS = new Set(["py", "kt", "kts", "ts", "tsx", "vue", "swift", "java"]);
/** 与 608 基线（arm-①）同口径的显式工具目录排除：isAnalysisTarget 的路径类不含这一层。 */
const REPO_TOOL_DIRS = /^scripts\/|^server\/scripts\//;

async function git(repoRoot: string, ...args: string[]): Promise<string> {
  return (await exec("git", ["-C", repoRoot, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })).stdout;
}

/** 排除清单（ground truth §1）：微信渠道专属文件不进分析；共享文件（如 normalize.py）保留。 */
const EXCLUDE = (path: string) => /wechat/i.test(basename(path));

async function collectSources(repoRoot: string, revision: string, dirs: string[], files: string[], repoWide?: boolean): Promise<Array<{ path: string; content: string }>> {
  const paths = new Set<string>();
  const skipped: string[] = [];
  if (repoWide) {
    const listing = await git(repoRoot, "ls-tree", "-r", "--name-only", revision);
    for (const line of listing.split("\n")) {
      const path = line.trim();
      const ext = path.includes(".") ? (path.split(".").pop() ?? "") : "";
      if (!SOURCE_EXTENSIONS.has(ext)) continue;
      if (REPO_TOOL_DIRS.test(path)) continue;
      if (!isAnalysisTarget(path)) continue;
      paths.add(path);
    }
  }
  for (const dir of dirs) {
    const listing = await git(repoRoot, "ls-tree", "-r", "--name-only", revision, "--", dir);
    for (const line of listing.split("\n")) {
      const path = line.trim();
      if (!path.endsWith(".py") || EXCLUDE(path)) continue;
      paths.add(path);
    }
  }
  for (const file of files) {
    const path = file.replace(/\/$/, "");
    if (EXCLUDE(path)) continue;
    try {
      await git(repoRoot, "cat-file", "-e", `${revision}:${path}`);
      paths.add(path);
    } catch {
      skipped.push(path); // 该提交上还不存在（回放早期版本）：按范围裁决跳过，不算缺失
    }
  }
  const sources: Array<{ path: string; content: string }> = [];
  for (const path of [...paths].sort()) {
    const raw = await git(repoRoot, "show", `${revision}:${path}`);
    const content = raw.replace(/\r\n/g, "\n").split("\n").map((line, offset) => `${offset + 1}: ${line}`).join("\n");
    sources.push({ path, content });
  }
  if (skipped.length > 0) console.warn(`[slice] 范围内 ${skipped.length} 个文件在该提交不存在，已跳过：${skipped.join(", ")}`);
  return sources;
}

function partition(sources: Array<{ path: string; content: string }>, partitionBytes = PARTITION_BYTES): Array<Array<{ path: string; content: string }>> {
  const partitions: Array<Array<{ path: string; content: string }>> = [];
  let current: Array<{ path: string; content: string }> = [];
  let size = 0;
  for (const source of sources) {
    const bytes = Buffer.byteLength(source.content, "utf8");
    if (current.length > 0 && size + bytes > partitionBytes) {
      partitions.push(current);
      current = [];
      size = 0;
    }
    current.push(source);
    size += bytes;
  }
  if (current.length > 0) partitions.push(current);
  return partitions;
}

async function loadConfigWithEnv(): Promise<Record<string, string | undefined>> {
  const credentials = await readCredentials(credentialsPath({ env: process.env }));
  return resolveConfig({ process: process.env, credentials });
}

/** 切片统一的预算内模型客户端（发现与治理共用）：usage 记账 + 思考 token 单列 + 到顶即停。 */
export async function createBudgetedClient(budget: Budget, stage: string): Promise<StructuredCompletionClient> {
  const config = await loadConfigWithEnv();
  if (!config.AI_API_KEY || !config.AI_MODEL || !config.AI_BASE_URL) {
    throw new Error("缺模型配置：AI_API_KEY / AI_MODEL / AI_BASE_URL（credentials.env 或环境变量）");
  }
  const pricing = loadPricing();
  const inner = createStandaloneClientFromEnv(config, {
    onUsage: (raw, meta) => {
      const payload = (raw ?? {}) as Record<string, unknown>;
      const details = payload.completion_tokens_details as Record<string, unknown> | undefined;
      const promptDetails = payload.prompt_tokens_details as Record<string, unknown> | undefined;
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
      const tokens = {
        promptTokens: num(payload.prompt_tokens),
        completionTokens: num(payload.completion_tokens),
        reasoningTokens: num(details?.reasoning_tokens),
        cachedTokens: num(promptDetails?.cached_tokens),
      };
      const cost = estimateCostCny(tokens, pricing);
      const record: UsageRecord = { at: new Date().toISOString(), stage, ...tokens, estimatedCostCny: cost };
      budget.record(record);
    },
  });
  return budgetGuardedClient(inner, budget, stage);
}

/** 包一层预算闸门：上一笔记账后超限，下一笔直接拒绝——到顶即停。 */
class BudgetExhaustedError extends Error {
  constructor(spentCny: number, stage: string) {
    super(`预算到顶（已花 ¥${spentCny.toFixed(2)}）：阶段 ${stage} 停止，已完成分区可续跑`);
    this.name = "BudgetExhaustedError";
  }
}

function budgetGuardedClient(inner: StructuredCompletionClient, budget: Budget, stage: string): StructuredCompletionClient {
  return {
    displayName: inner.displayName,
    ...(inner.thinking ? { thinking: inner.thinking } : {}),
    async complete(messages) {
      if (budget.exceeded) throw new BudgetExhaustedError(budget.spentCny, stage);
      return inner.complete(messages);
    },
  };
}

export async function discover(options: DiscoverOptions): Promise<{ features: unknown[]; bill: string; sourceCount: number }> {
  const stage = `${options.label}@${options.revision.slice(0, 8)}`;
  const client = await createBudgetedClient(options.budget, stage);

  const snapshot = await resolveGitSnapshot(options.repoRoot, options.revision);
  const sources = await collectSources(options.repoRoot, options.revision, options.dirs, options.files, options.repoWide);
  const groups = partition(sources, options.partitionBytes ?? PARTITION_BYTES);
  const change = { message: snapshot.message, committedAt: snapshot.committedAt, url: "", files: [] };
  const workOrders = groups.map((group, index) =>
    buildExtractionWorkOrder({
      id: `partition-${String(index + 1).padStart(3, "0")}`,
      sources: group,
      change,
      context: {
        previousFeatureNames: options.seedNames ?? [],
        outputLanguage: "zh-CN",
        noSourceOutput: true,
        ...(groups.length > 1 ? { partition: { index: index + 1, total: groups.length } } : {}),
      },
    }),
  );

  await mkdir(join(options.outDir, "executions"), { recursive: true });
  const executions: SnapshotExecution[] = new Array(workOrders.length);
  const pending: Array<{ index: number; order: typeof workOrders[number]; cachePath: string }> = [];
  // 断点续跑：分区结果按内容指纹落盘，重跑只补缺的（输入没变不重烧钱）。
  for (const [index, order] of workOrders.entries()) {
    const key = fp(order.sources.map((s) => [s.path, s.content]));
    const cachePath = join(options.outDir, "executions", `${order.id}-${key}.json`);
    if (existsSync(cachePath)) {
      executions[index] = JSON.parse(await readFile(cachePath, "utf8")) as SnapshotExecution;
    } else {
      pending.push({ index, order, cachePath });
    }
  }
  let cursor = 0;
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const previousFeatureNames = options.seedNames ?? [];
  const worker = async (): Promise<void> => {
    while (cursor < pending.length) {
      const item = pending[cursor++];
      const execution = await executeSnapshotWorkOrder(item.order, {
        client,
        previousFeatureNames,
      });
      executions[item.index] = execution;
      await writeFile(item.cachePath, JSON.stringify(execution));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length || 1) }, () => worker()));

  const merged = mergeChunkResults(executions.filter(Boolean).map((execution) => ({ result: execution.result })));
  await mkdir(options.outDir, { recursive: true });
  await writeFile(join(options.outDir, "candidates.json"), JSON.stringify({ revision: snapshot.revision, sourceCount: sources.length, partitions: workOrders.length, features: merged.features, changes: merged.changes ?? [] }, null, 2));
  return { features: merged.features, bill: options.budget.bill(stage), sourceCount: sources.length };
}
