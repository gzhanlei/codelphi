import { basename, join } from "node:path";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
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
import type { SpecFeature } from "../spec-diff.js";
import { loadPricing, estimateCostCny } from "./budget.js";
import type { Budget } from "./budget.js";
import type { UsageRecord } from "./types.js";

/**
 * 行为切片工作区（决策稿 §10 的产品形态）：一次发布对账的全部状态都在一个工作目录里。
 *
 * 目录布局：
 *   manifest.json          引擎/提交/范围/语言/预算（幂等复用的身份）
 *   work-orders/*.json     分区工单（源码内嵌，prepare 产出，无需模型）
 *   results/*.json         分区提取结果（complete 产出，断点可续）
 *   candidates.json        合并后的候选功能（complete 完成时产出）
 *   govern/                归组建议 + 人审单 + 决策记录（govern 产出）
 *   canonical.json         规范层（人审定稿；govern 产出的是 canonical-draft.json，核准后改名为 canonical.json）
 *   reconciliation/*.json  对账数据（reconcile 产出）
 *   reading/index.html     阅读面（reconcile 产出）
 *   budget.json            预算账本
 */

const exec = promisify(execFile);
const fp = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

export const BEHAVIOR_CONTRACT_VERSION = "1.0.0";
const SOURCE_EXTENSIONS = new Set(["py", "kt", "kts", "ts", "tsx", "vue", "swift", "java"]);
const REPO_TOOL_DIRS = /^scripts\/|^server\/scripts\//;
const DEFAULT_PARTITION_BYTES = 120_000;

export interface BehaviorScope {
  dirs: string[];
  files: string[];
  repoWide?: boolean;
  /** 额外排除的路径正则（ground truth 范围裁决的排除清单）。 */
  excludes?: string[];
  partitionBytes?: number;
}

export interface BehaviorManifest {
  engine: "behavior";
  contractVersion: string;
  repositoryRoot: string;
  revision: string;
  treeSha: string;
  branch: string | null;
  message: string;
  scope: BehaviorScope;
  language: "zh-CN" | "en";
  budgetCapCny: number;
  createdAt: string;
}

async function git(repoRoot: string, ...args: string[]): Promise<string> {
  return (await exec("git", ["-C", repoRoot, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } })).stdout;
}

const matchesExcludes = (path: string, excludes?: string[]) => (excludes ?? []).some((pattern) => new RegExp(pattern, "i").test(basename(path)));

async function collectSources(repoRoot: string, revision: string, scope: BehaviorScope): Promise<Array<{ path: string; content: string }>> {
  const paths = new Set<string>();
  const skipped: string[] = [];
  if (scope.repoWide) {
    const listing = await git(repoRoot, "ls-tree", "-r", "--name-only", revision);
    for (const line of listing.split("\n")) {
      const path = line.trim();
      const ext = path.includes(".") ? (path.split(".").pop() ?? "") : "";
      if (!SOURCE_EXTENSIONS.has(ext)) continue;
      if (REPO_TOOL_DIRS.test(path)) continue;
      if (matchesExcludes(path, scope.excludes)) continue;
      if (!isAnalysisTarget(path)) continue;
      paths.add(path);
    }
  } else {
    for (const dir of scope.dirs) {
      const listing = await git(repoRoot, "ls-tree", "-r", "--name-only", revision, "--", dir);
      for (const line of listing.split("\n")) {
        const path = line.trim();
        if (!path.endsWith(".py") && !path.endsWith(".ts") && !path.endsWith(".kt") && !path.endsWith(".vue") && !path.endsWith(".tsx") && !path.endsWith(".swift")) continue;
        if (matchesExcludes(path, scope.excludes)) continue;
        paths.add(path);
      }
    }
    for (const file of scope.files) {
      const path = file.replace(/\/$/, "");
      if (matchesExcludes(path, scope.excludes)) continue;
      try {
        await git(repoRoot, "cat-file", "-e", `${revision}:${path}`);
        paths.add(path);
      } catch {
        skipped.push(path); // 该提交上还不存在（回放早期版本）：按范围裁决跳过，不算缺失
      }
    }
  }
  const sources: Array<{ path: string; content: string }> = [];
  for (const path of [...paths].sort()) {
    const raw = await git(repoRoot, "show", `${revision}:${path}`);
    const content = raw.replace(/\r\n/g, "\n").split("\n").map((line, offset) => `${offset + 1}: ${line}`).join("\n");
    sources.push({ path, content });
  }
  if (skipped.length > 0) console.warn(`[behavior] 范围内 ${skipped.length} 个文件在该提交不存在，已跳过：${skipped.join(", ")}`);
  return sources;
}

function partition(sources: Array<{ path: string; content: string }>, partitionBytes: number): Array<Array<{ path: string; content: string }>> {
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

export async function loadBehaviorConfig(): Promise<Record<string, string | undefined>> {
  const credentials = await readCredentials(credentialsPath({ env: process.env }));
  return resolveConfig({ process: process.env, credentials });
}

/** 切片统一的预算内模型客户端：usage 记账 + 到顶即停（完成通道是 standalone 时才记得到账）。 */
export function budgetGuardedClient(inner: StructuredCompletionClient, budget: Budget, stage: string): StructuredCompletionClient {
  return {
    displayName: inner.displayName,
    ...(inner.thinking ? { thinking: inner.thinking } : {}),
    async complete(messages) {
      if (budget.exceeded) {
        const error = new Error(`预算到顶（已花 ¥${budget.spentCny.toFixed(2)}）：${stage} 停止，已完成分区可续跑`);
        error.name = "BudgetExhaustedError";
        throw error;
      }
      return inner.complete(messages);
    },
  };
}

export async function createBudgetedClient(budget: Budget, stage: string, overridePricingJson?: string): Promise<StructuredCompletionClient> {
  const config = await loadBehaviorConfig();
  if (!config.AI_API_KEY || !config.AI_MODEL || !config.AI_BASE_URL) {
    throw new Error("缺模型配置：AI_API_KEY / AI_MODEL / AI_BASE_URL（credentials.env 或环境变量）");
  }
  const pricing = loadPricing(overridePricingJson);
  const inner = createStandaloneClientFromEnv(config, {
    onUsage: (raw) => {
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
      const record: UsageRecord = { at: new Date().toISOString(), stage, ...tokens, estimatedCostCny: estimateCostCny(tokens, pricing) };
      budget.record(record);
    },
  });
  return budgetGuardedClient(inner, budget, stage);
}

/** 阶段 1 prepare：建工作区 + 分区工单。无需模型，幂等（同提交同范围直接复用）。 */
export async function prepareBehaviorWorkspace(options: {
  workdir: string;
  repoRoot: string;
  revision?: string;
  scope: BehaviorScope;
  language?: "zh-CN" | "en";
  budgetCapCny?: number;
}): Promise<{ manifest: BehaviorManifest; partitions: number; sources: number }> {
  const revision = options.revision ?? "HEAD";
  const snapshot = await resolveGitSnapshot(options.repoRoot, revision);
  const manifest: BehaviorManifest = {
    engine: "behavior",
    contractVersion: BEHAVIOR_CONTRACT_VERSION,
    repositoryRoot: options.repoRoot,
    revision: snapshot.revision,
    treeSha: snapshot.treeSha,
    branch: snapshot.branch,
    message: snapshot.message,
    scope: options.scope,
    language: options.language ?? "zh-CN",
    budgetCapCny: options.budgetCapCny ?? Number(process.env.CODELPHI_BUDGET_CNY ?? 30),
    createdAt: new Date().toISOString(),
  };
  const manifestPath = join(options.workdir, "manifest.json");
  if (existsSync(manifestPath)) {
    const existing = JSON.parse(await readFile(manifestPath, "utf8")) as BehaviorManifest;
    if (existing.revision === manifest.revision && JSON.stringify(existing.scope) === JSON.stringify(manifest.scope)) {
      return { manifest: existing, partitions: (await readdir(join(options.workdir, "work-orders"))).length, sources: -1 };
    }
    throw Object.assign(new Error(`工作目录已属于提交 ${existing.revision.slice(0, 12)} / 不同范围。换工作目录或删除旧的 manifest.json。`), { name: "workspace_target_mismatch" });
  }
  const sources = await collectSources(options.repoRoot, snapshot.revision, options.scope);
  const groups = partition(sources, options.scope.partitionBytes ?? DEFAULT_PARTITION_BYTES);
  const change = { message: snapshot.message, committedAt: snapshot.committedAt, url: "", files: [] };
  await mkdir(join(options.workdir, "work-orders"), { recursive: true });
  for (const [index, group] of groups.entries()) {
    const workOrder = buildExtractionWorkOrder({
      id: `partition-${String(index + 1).padStart(3, "0")}`,
      sources: group,
      change,
      context: {
        previousFeatureNames: [],
        outputLanguage: manifest.language,
        noSourceOutput: true,
        ...(groups.length > 1 ? { partition: { index: index + 1, total: groups.length } } : {}),
      },
    });
    await writeFile(join(options.workdir, "work-orders", `${workOrder.id}.json`), JSON.stringify({ id: workOrder.id, allowPaths: workOrder.allowPaths, sources: group, change, context: workOrder.context }));
  }
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return { manifest, partitions: groups.length, sources: sources.length };
}

async function loadManifest(workdir: string): Promise<BehaviorManifest> {
  const manifestPath = join(workdir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`${workdir} 没有 manifest.json：先运行 behavior prepare`);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as BehaviorManifest;
  if (manifest.engine !== "behavior") throw new Error(`工作目录引擎是 ${manifest.engine}，不是 behavior`);
  return manifest;
}

/** 阶段 2 complete：分区提取（断点可续；结果合并出 candidates.json）。 */
export async function completeBehaviorWorkspace(options: { workdir: string; client: StructuredCompletionClient; concurrency?: number; seedNames?: string[] }): Promise<{ completed: number; reused: number; features: SpecFeature[] }> {
  const manifest = await loadManifest(options.workdir);
  const orderFiles = (await readdir(join(options.workdir, "work-orders"))).filter((f) => f.endsWith(".json")).sort();
  const executions: SnapshotExecution[] = new Array(orderFiles.length);
  const pending: Array<{ index: number; orderFile: string; cachePath: string; order: ReturnType<typeof buildExtractionWorkOrder> }> = [];
  const previousFeatureNames = options.seedNames ?? [];
  const fp = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
  for (const [index, orderFile] of orderFiles.entries()) {
    const raw = JSON.parse(await readFile(join(options.workdir, "work-orders", orderFile), "utf8")) as { id: string; sources: Array<{ path: string; content: string }>; change: { message: string; committedAt: string; url: string; files: [] }; context: Record<string, unknown> };
    const key = fp(raw.sources.map((s) => [s.path, s.content]));
    const resultPath = join(options.workdir, "results", `${raw.id}.json`);
    if (existsSync(resultPath)) {
      const cached = JSON.parse(await readFile(resultPath, "utf8")) as { fingerprint: string; execution: SnapshotExecution };
      if (cached.fingerprint === key) {
        executions[index] = cached.execution;
        continue;
      }
    }
    const workOrder = buildExtractionWorkOrder({ id: raw.id, sources: raw.sources, change: raw.change, context: raw.context as never });
    pending.push({ index, orderFile, cachePath: resultPath, order: workOrder });
  }
  let cursor = 0;
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const worker = async (): Promise<void> => {
    while (cursor < pending.length) {
      const item = pending[cursor++];
      const execution = await executeSnapshotWorkOrder(item.order, { client: options.client, previousFeatureNames });
      await mkdir(join(options.workdir, "results"), { recursive: true });
      await writeFile(item.cachePath, JSON.stringify({ fingerprint: fp(item.order.sources.map((s) => [s.path, s.content])), execution }, null, 2));
      executions[item.index] = execution;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, pending.length || 1) }, () => worker()));
  const done = executions.filter(Boolean);
  const merged = mergeChunkResults(done.map((execution) => ({ result: execution.result })));
  await writeFile(join(options.workdir, "candidates.json"), JSON.stringify({ revision: manifest.revision, sourceCount: -1, partitions: orderFiles.length, features: merged.features, changes: merged.changes ?? [] }, null, 2));
  return { completed: pending.length, reused: done.length - pending.length, features: merged.features as never };
}

export async function readMergedFeatures(workdir: string): Promise<SpecFeature[]> {
  const raw = JSON.parse(await readFile(join(workdir, "candidates.json"), "utf8")) as { features: SpecFeature[] };
  return raw.features;
}
