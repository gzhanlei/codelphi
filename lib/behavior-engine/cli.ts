import { join, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { resolveCompletionBackend } from "../snapshot/host-ai.js";
import { parseEnvFile } from "../env-file.js";
import { prepareBehaviorWorkspace, completeBehaviorWorkspace, createBudgetedClient, budgetGuardedClient, type BehaviorScope } from "./workspace.js";
import { governBehaviorWorkspace, reconcileBehaviorWorkspace } from "./pipeline.js";
import { publishBehaviorWorkspace } from "./upload.js";
import { Budget, loadPricing, estimateCostCny } from "./budget.js";
import type { UsageRecord } from "./types.js";
import type { SpecFeature } from "../spec-diff.js";

/** 行为切片管线的 CLI（雷达 skill v2 的行为引擎动词）：prepare → complete → govern → reconcile。
 *  旧功能提取引擎的动词（不带 behavior 前缀的 prepare/complete/finalize 等原样）保持不动。
 *  complete 的完成通道走三级探测（standalone → 宿主桥 → 宿主 CLI）；预算记账只覆盖 standalone（宿主通道不回报 usage）。 */

export interface CliIo {
  stdout: (message: string) => void;
  stderr: (message: string) => void;
  environment?: Record<string, string | undefined>;
}

const USAGE = {
  zh: `用法：
  behavior prepare <仓库路径> --workdir <目录> [--rev <提交>] [--dir <目录>]... [--file <文件>]... [--repo-wide] [--exclude <正则>]... [--budget-cny <金额>]
  behavior complete --workdir <目录> [--concurrency <并发>] [--env-file <凭证>] [--standalone] [--seed <规范名文件>]
  behavior govern  --workdir <目录>          （一次归组调用 + 人审单 + 规范层草案）
  behavior reconcile --workdir <目录> --from <上一版工作目录> [--digest] [--blob-url <仓库URL>]
  behavior publish --workdir <目录> --slug <产品别名> [--title <发布标题>]
  behavior status  --workdir <目录>`,
  en: `Usage:
  behavior prepare <repo> --workdir <dir> [--rev <sha>] [--dir <dir>]... [--file <file>]... [--repo-wide] [--exclude <regex>]... [--budget-cny <amount>]
  behavior complete --workdir <dir> [--concurrency <n>] [--env-file <file>] [--standalone] [--seed <canonical names file>]
  behavior govern  --workdir <dir>          (one grouping call + review sheet + canonical draft)
  behavior reconcile --workdir <dir> --from <prev-workdir> [--digest] [--blob-url <url>]
  behavior publish --workdir <dir> --slug <slug> [--title <title>]
  behavior status  --workdir <dir>`,
};

function budgetFor(workdir: string, environment: Record<string, string | undefined>, flagValue?: string): Budget {
  const cap = Number(flagValue ?? environment.CODELPHI_BUDGET_CNY ?? 30);
  return new Budget(resolve(join(workdir, "budget.json")), Number.isFinite(cap) && cap > 0 ? cap : 30);
}

function scopeFrom(values: Record<string, string | string[] | boolean | undefined>): BehaviorScope {
  return {
    dirs: (values.dir as string[]) ?? [],
    files: (values.file as string[]) ?? [],
    repoWide: values["repo-wide"] === true,
    excludes: (values.exclude as string[]) ?? undefined,
    partitionBytes: values["partition-bytes"] ? Number(values["partition-bytes"]) : undefined,
  };
}

export async function behaviorMain(argv: string[], io: CliIo): Promise<number> {
  const [command, ...args] = argv;
  const language = args.includes("--language") && args[args.indexOf("--language") + 1] === "en" ? "en" : "zh-CN";
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        workdir: { type: "string" },
        rev: { type: "string" },
        dir: { type: "string", multiple: true },
        file: { type: "string", multiple: true },
        exclude: { type: "string", multiple: true },
        "repo-wide": { type: "boolean", default: false },
        "partition-bytes": { type: "string" },
        "budget-cny": { type: "string" },
        concurrency: { type: "string" },
        "env-file": { type: "string" },
        standalone: { type: "boolean", default: false },
        from: { type: "string" },
        seed: { type: "string" },
        digest: { type: "boolean", default: false },
        "blob-url": { type: "string" },
        title: { type: "string" },
        slug: { type: "string" },
        "server-url": { type: "string" },
        language: { type: "string" },
      },
    }) as { values: Record<string, string | string[] | boolean | undefined>; positionals: string[] };
    const workdir = values.workdir ? resolve(String(values.workdir)) : undefined;
    const environment: Record<string, string | undefined> = { ...(io.environment ?? process.env) };
    if (values["env-file"]) {
      const parsed = parseEnvFile(await readFile(resolve(String(values["env-file"])), "utf8"));
      for (const key of ["AI_BASE_URL", "AI_API_KEY", "AI_MODEL"] as const) {
        if (environment[key] === undefined && parsed.values[key] !== undefined) environment[key] = parsed.values[key];
      }
    }

    if (command === "prepare" && positionals.length === 1) {
      if (!workdir) {
        io.stderr(language === "en" ? "Missing --workdir" : "缺少 --workdir");
        return 2;
      }
      const outcome = await prepareBehaviorWorkspace({
        workdir,
        repoRoot: positionals[0],
        revision: values.rev as string | undefined,
        scope: scopeFrom(values),
        language: language as "zh-CN" | "en",
        budgetCapCny: values["budget-cny"] ? Number(values["budget-cny"]) : undefined,
      });
      io.stdout(language === "en"
        ? `Behavior workspace prepared: ${workdir} (${outcome.partitions} partitions, ${outcome.sources >= 0 ? outcome.sources : "?"} sources; commit ${outcome.manifest.revision.slice(0, 12)})`
        : `行为工作区已准备：${workdir}（${outcome.partitions} 个分区、${outcome.sources >= 0 ? outcome.sources : "?"} 个源文件；提交 ${outcome.manifest.revision.slice(0, 12)}）`);
      return 0;
    }

    if (command === "complete" && workdir) {
      const budget = budgetFor(workdir, environment, values["budget-cny"] as string | undefined);
      const pricing = loadPricing(environment.CODELPHI_PRICING_JSON);
      const stage = `complete@${(values.rev as string | undefined)?.slice(0, 8) ?? "current"}`;
      const onUsage = (usage: unknown) => {
        const payload = (usage ?? {}) as Record<string, unknown>;
        const details = payload.completion_tokens_details as Record<string, unknown> | undefined;
        const promptDetails = payload.prompt_tokens_details as Record<string, unknown> | undefined;
        const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
        const record: UsageRecord = {
          at: new Date().toISOString(),
          stage,
          promptTokens: num(payload.prompt_tokens),
          completionTokens: num(payload.completion_tokens),
          reasoningTokens: num(details?.reasoning_tokens),
          cachedTokens: num(promptDetails?.cached_tokens),
          estimatedCostCny: estimateCostCny(
            {
              promptTokens: num(payload.prompt_tokens),
              completionTokens: num(payload.completion_tokens),
              reasoningTokens: num(details?.reasoning_tokens),
              cachedTokens: num(promptDetails?.cached_tokens),
            },
            pricing,
          ),
        };
        budget.record(record);
      };
      const backend = resolveCompletionBackend({ environment, standalone: values.standalone === true || Boolean(values["env-file"]), host: environment.CODELPHI_SKILL_HOST?.trim(), onUsage });
      if (backend.kind === "unavailable") {
        io.stderr(language === "en"
          ? `No completion backend available.\n  - ${backend.reasons.join("\n  - ")}`
          : `没有可用的完成通道。\n  - ${backend.reasons.join("\n  - ")}`);
        return 1;
      }
      const client = budgetGuardedClient(backend.client, budget, stage);
      const seedFile = values.seed as string | undefined;
      const seedNames = seedFile ? (await readFile(resolve(seedFile), "utf8")).split("\n").map((line) => line.trim()).filter(Boolean) : undefined;
      const outcome = await completeBehaviorWorkspace({ workdir, client, concurrency: Number(values.concurrency) || 4, seedNames });
      io.stdout(language === "en"
        ? `Extraction done: ${outcome.completed} fresh, ${outcome.reused} reused; ${outcome.features.length} candidates → candidates.json`
        : `分区提取完成：新做 ${outcome.completed}、沿用 ${outcome.reused}；候选 ${outcome.features.length} 个 → candidates.json`);
      io.stdout(budget.bill(stage));
      return 0;
    }

    if (command === "govern" && workdir) {
      const budget = budgetFor(workdir, environment, values["budget-cny"] as string | undefined);
      const client = await createBudgetedClient(budget, "govern", environment.CODELPHI_PRICING_JSON);
      const outcome = await governBehaviorWorkspace({ workdir, client });
      io.stdout(language === "en"
        ? `Grouping done: ${outcome.groups} groups (high ${outcome.high} / medium ${outcome.medium} / low ${outcome.low})${outcome.paused ? "; queue over limit — narrow the scope ruling" : ""}`
        : `归组完成：${outcome.groups} 组（high ${outcome.high} / medium ${outcome.medium} / low ${outcome.low}）${outcome.paused ? "；队列超限已暂停自动归并——先把范围裁决切细" : ""}`);
      io.stdout(language === "en"
        ? `Review sheet: ${outcome.proposalPath} (after verdicts, revise govern/canonical-draft.json into canonical.json)`
        : `人审单：${outcome.proposalPath}（裁决后把 govern/canonical-draft.json 修订为 canonical.json）`);
      io.stdout(budget.bill("govern"));
      return 0;
    }

    if (command === "reconcile" && workdir && values.from) {
      const budget = budgetFor(workdir, environment, values["budget-cny"] as string | undefined);
      const beforeFile = JSON.parse(await readFile(resolve(join(String(values.from), "candidates.json")), "utf8")) as { revision: string; features: SpecFeature[] };
      const digestClient = values.digest ? await createBudgetedClient(budget, "digest", environment.CODELPHI_PRICING_JSON) : undefined;
      const outcome = await reconcileBehaviorWorkspace({
        workdir,
        beforeFeatures: beforeFile.features,
        beforeRev: beforeFile.revision ?? "previous",
        client: digestClient,
        repoBlobUrl: (values["blob-url"] as string | undefined) ?? "",
        moduleTitle: (values.title as string | undefined) ?? "",
      });
      io.stdout(language === "en"
        ? `Reconciliation done: ${outcome.entries} entries → ${outcome.htmlPath}`
        : `对账完成：${outcome.entries} 条 → ${outcome.htmlPath}`);
      io.stdout(budget.bill(values.digest ? "digest" : "reconcile"));
      return 0;
    }

    if (command === "status" && workdir) {
      const manifest = JSON.parse(await readFile(resolve(join(workdir, "manifest.json")), "utf8")) as Record<string, unknown>;
      io.stdout(JSON.stringify({ engine: manifest.engine, revision: manifest.revision, scope: manifest.scope, budgetCapCny: manifest.budgetCapCny }, null, 2));
      return 0;
    }

    if (command === "publish" && workdir) {
      const outcome = await publishBehaviorWorkspace({
        workdir,
        slug: String(values.slug ?? ""),
        title: values.title as string | undefined,
        serverUrl: (values["server-url"] as string | undefined) ?? undefined,
      });
      io.stdout(language === "en"
        ? `${outcome.replayed ? "Replayed (already published)" : "Published"}: spec version ${outcome.specVersionId}${outcome.releaseId ? `, release ${outcome.releaseId}` : ""} → receipt ${outcome.receiptPath}`
        : `${outcome.replayed ? "重传（这份提案已发布过）" : "发布成功"}：规格版本 ${outcome.specVersionId}${outcome.releaseId ? `、发布 ${outcome.releaseId}` : ""} → 回执 ${outcome.receiptPath}`);
      return 0;
    }

    io.stderr(language === "en" ? USAGE.en : USAGE.zh);
    return 2;
  } catch (error) {
    io.stderr(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    return 1;
  }
}
