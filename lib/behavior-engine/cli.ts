import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { resolveCompletionBackend } from "../snapshot/host-ai.js";
import { parseEnvFile } from "../env-file.js";
import { credentialsPath, readCredentials } from "../client-publish/credentials.js";
import { prepareBehaviorWorkspace, completeBehaviorWorkspace, createBudgetedClient, budgetGuardedClient, type BehaviorScope } from "./workspace.js";
import { governBehaviorWorkspace, reconcileBehaviorWorkspace } from "./pipeline.js";
import { publishBehaviorWorkspace } from "./upload.js";
import { registerCanonicalGroups, seedAnchorsFromFeatures } from "./quality.js";
import { Budget, loadPricing, estimateCostCny } from "./budget.js";
import type { UsageRecord } from "./types.js";
import type { SpecFeature } from "../spec-diff.js";

/** 行为切片管线的 CLI（雷达 skill v2 的行为引擎动词）：prepare → complete → govern → reconcile → publish。
 *  旧功能提取引擎的动词（不带 behavior 前缀的 prepare/complete/finalize 等原样）保持不动。
 *  complete 的完成通道走三级探测（standalone → 宿主桥 → 宿主 CLI）；预算记账只覆盖 standalone（宿主通道不回报 usage）。
 *  模型配置的来源只有一种优先级：进程环境 > --env-file > 凭证文件（~/.config/codelphi/credentials.env），每个动词都一样。 */

export interface CliIo {
  stdout: (message: string) => void;
  stderr: (message: string) => void;
  environment?: Record<string, string | undefined>;
}

const USAGE = {
  zh: `用法：
  behavior prepare <仓库路径> --workdir <目录> [--rev <提交>] [--slug <产品别名> | --base <提交>] [--dir <目录>]... [--file <文件>]... [--repo-wide] [--exclude <正则>]... [--budget-cny <金额>] [--allow-wider-window]
          （给了 --slug 就以服务端账本当前提交为基线：不给范围时范围 = 基线到本次提交之间变动过的分析目标；给了范围时越出窗口会被拒绝）
  behavior complete --workdir <目录> [--concurrency <并发>] [--env-file <凭证>] [--standalone] [--seed <规范名文件>] [--anchor <上一版工作目录>]
  behavior govern  --workdir <目录> [--env-file <凭证>]   （一次归组调用 + 人审单 + 规范层草案；列出质量标记）
  behavior reconcile --workdir <目录> --from <上一版工作目录> [--digest] [--blob-url <仓库URL>] [--env-file <凭证>]
  behavior publish --workdir <目录> --slug <产品别名> [--title <发布标题>] [--allow-wider-window] [--allow-flagged] [--dry-run]
  behavior status  --workdir <目录>`,
  en: `Usage:
  behavior prepare <repo> --workdir <dir> [--rev <sha>] [--slug <slug> | --base <sha>] [--dir <dir>]... [--file <file>]... [--repo-wide] [--exclude <regex>]... [--budget-cny <amount>] [--allow-wider-window]
          (with --slug the ledger head on the server is the baseline: no scope given = every analysis target changed since then; a scope wider than that window is rejected)
  behavior complete --workdir <dir> [--concurrency <n>] [--env-file <file>] [--standalone] [--seed <canonical names file>] [--anchor <prev workdir>]
  behavior govern  --workdir <dir> [--env-file <file>]   (one grouping call + review sheet + canonical draft; lists quality flags)
  behavior reconcile --workdir <dir> --from <prev-workdir> [--digest] [--blob-url <url>] [--env-file <file>]
  behavior publish --workdir <dir> --slug <slug> [--title <title>] [--allow-wider-window] [--allow-flagged] [--dry-run]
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

const AI_KEYS = ["AI_BASE_URL", "AI_API_KEY", "AI_MODEL"] as const;

/** --env-file 里的模型配置并进 environment（进程里已经有的不覆盖）。 */
async function mergeEnvFile(environment: Record<string, string | undefined>, file: string): Promise<void> {
  const parsed = parseEnvFile(await readFile(resolve(file), "utf8"));
  for (const key of AI_KEYS) {
    if (environment[key] === undefined && parsed.values[key] !== undefined) environment[key] = parsed.values[key];
  }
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
        anchor: { type: "string" },
        digest: { type: "boolean", default: false },
        "blob-url": { type: "string" },
        title: { type: "string" },
        slug: { type: "string" },
        base: { type: "string" },
        "allow-wider-window": { type: "boolean", default: false },
        "allow-flagged": { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
        "server-url": { type: "string" },
        language: { type: "string" },
      },
    }) as { values: Record<string, string | string[] | boolean | undefined>; positionals: string[] };
    const workdir = values.workdir ? resolve(String(values.workdir)) : undefined;
    const environment: Record<string, string | undefined> = { ...(io.environment ?? process.env) };
    if (values["env-file"]) await mergeEnvFile(environment, String(values["env-file"]));
    const text = (zh: string, en: string) => (language === "en" ? en : zh);

    if (command === "prepare" && positionals.length === 1) {
      if (!workdir) {
        io.stderr(text("缺少 --workdir", "Missing --workdir"));
        return 2;
      }
      const outcome = await prepareBehaviorWorkspace({
        workdir,
        repoRoot: positionals[0],
        revision: values.rev as string | undefined,
        scope: scopeFrom(values),
        language: language as "zh-CN" | "en",
        budgetCapCny: values["budget-cny"] ? Number(values["budget-cny"]) : undefined,
        slug: values.slug as string | undefined,
        base: values.base as string | undefined,
        serverUrl: (values["server-url"] as string | undefined) ?? undefined,
        allowWiderWindow: values["allow-wider-window"] === true,
      });
      if (outcome.baseline) {
        io.stdout(text(
          `账本基线：${outcome.baseline.sha.slice(0, 12)}（${outcome.baseline.source === "server" ? "服务端当前提交" : "--base"}）；变更窗口 ${outcome.windowFiles} 个文件`,
          `Ledger baseline: ${outcome.baseline.sha.slice(0, 12)} (${outcome.baseline.source === "server" ? "server head" : "--base"}); window ${outcome.windowFiles} files`,
        ));
      } else {
        io.stdout(text("没有对照账本基线：范围没有和任何变更窗口核对过（加 --slug <产品别名> 让 prepare 去问服务端）", "No ledger baseline: the scope was not checked against any window (pass --slug <slug> to ask the server)"));
      }
      io.stdout(text(
        `行为工作区已准备：${workdir}（${outcome.partitions} 个分区、${outcome.sources >= 0 ? outcome.sources : "?"} 个源文件；提交 ${outcome.manifest.revision.slice(0, 12)}）`,
        `Behavior workspace prepared: ${workdir} (${outcome.partitions} partitions, ${outcome.sources >= 0 ? outcome.sources : "?"} sources; commit ${outcome.manifest.revision.slice(0, 12)})`,
      ));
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
      // 没给 --env-file、进程里也没有模型配置时退到凭证文件：和 govern / publish 同一个来源。
      let fromCredentials = false;
      if (!values["env-file"] && !environment.AI_API_KEY) {
        const credentials = await readCredentials(credentialsPath({ env: io.environment ?? process.env }));
        for (const key of AI_KEYS) {
          if (environment[key] === undefined && credentials[key] !== undefined) environment[key] = credentials[key];
        }
        fromCredentials = Boolean(environment.AI_API_KEY);
      }
      const backend = resolveCompletionBackend({ environment, standalone: values.standalone === true || Boolean(values["env-file"]) || fromCredentials, host: environment.CODELPHI_SKILL_HOST?.trim(), onUsage });
      if (backend.kind === "unavailable") {
        io.stderr(text(
          `没有可用的完成通道。\n  - ${backend.reasons.join("\n  - ")}`,
          `No completion backend available.\n  - ${backend.reasons.join("\n  - ")}`,
        ));
        return 1;
      }
      const client = budgetGuardedClient(backend.client, budget, stage);
      const seedFile = values.seed as string | undefined;
      const seedNames = seedFile ? (await readFile(resolve(seedFile), "utf8")).split("\n").map((line) => line.trim()).filter(Boolean) : undefined;
      // --anchor：上一版工作目录的候选变成带证据路径的种子，模型看到的是场景全文，提取后还能核对名字有没有被套错。
      // 上一版的规范组名也登记证据：它们可能经由 --seed 的名字清单被借走。
      const anchorFile = values.anchor as string | undefined;
      let anchors;
      if (anchorFile) {
        const previous = JSON.parse(await readFile(resolve(join(anchorFile, "candidates.json")), "utf8")) as { features: SpecFeature[] };
        const seed = seedAnchorsFromFeatures(previous.features);
        const canonicalFile = resolve(join(anchorFile, "canonical.json"));
        anchors = existsSync(canonicalFile) ? registerCanonicalGroups(seed, JSON.parse(await readFile(canonicalFile, "utf8")) as Parameters<typeof registerCanonicalGroups>[1], previous.features) : seed;
      }
      const outcome = await completeBehaviorWorkspace({ workdir, client, concurrency: Number(values.concurrency) || 4, seedNames, anchors });
      io.stdout(text(
        `分区提取完成：新做 ${outcome.completed}、沿用 ${outcome.reused}；候选 ${outcome.features.length} 个 → candidates.json`,
        `Extraction done: ${outcome.completed} fresh, ${outcome.reused} reused; ${outcome.features.length} candidates → candidates.json`,
      ));
      if (outcome.flags.length > 0) {
        io.stdout(text(
          `质量标记 ${outcome.flags.length} 个 → quality.json：${outcome.flags.slice(0, 5).map((flag) => `${flag.candidateId}「${flag.name}」${flag.flag === "name-mismatch" ? "名字与内容不符" : "证据只在文案/样式里"}`).join("；")}${outcome.flags.length > 5 ? " …" : ""}。govern 会把它们列在人审单最前面；没处理的 publish 不传。`,
          `Quality flags: ${outcome.flags.length} → quality.json. govern lists them first on the review sheet; publish refuses to upload unresolved ones.`,
        ));
      }
      io.stdout(budget.bill(stage));
      return 0;
    }

    if (command === "govern" && workdir) {
      const budget = budgetFor(workdir, environment, values["budget-cny"] as string | undefined);
      const client = await createBudgetedClient(budget, "govern", environment.CODELPHI_PRICING_JSON, environment);
      const outcome = await governBehaviorWorkspace({ workdir, client });
      io.stdout(text(
        `归组完成：${outcome.groups} 组（high ${outcome.high} / medium ${outcome.medium} / low ${outcome.low}）${outcome.paused ? "；队列超限已暂停自动归并——先把范围裁决切细" : ""}`,
        `Grouping done: ${outcome.groups} groups (high ${outcome.high} / medium ${outcome.medium} / low ${outcome.low})${outcome.paused ? "; queue over limit — narrow the scope ruling" : ""}`,
      ));
      io.stdout(text(
        `人审单：${outcome.proposalPath}（裁决后把 govern/canonical-draft.json 修订为 canonical.json）`,
        `Review sheet: ${outcome.proposalPath} (after verdicts, revise govern/canonical-draft.json into canonical.json)`,
      ));
      io.stdout(budget.bill("govern"));
      return 0;
    }

    if (command === "reconcile" && workdir && values.from) {
      const budget = budgetFor(workdir, environment, values["budget-cny"] as string | undefined);
      const beforeFile = JSON.parse(await readFile(resolve(join(String(values.from), "candidates.json")), "utf8")) as { revision: string; features: SpecFeature[] };
      const digestClient = values.digest ? await createBudgetedClient(budget, "digest", environment.CODELPHI_PRICING_JSON, environment) : undefined;
      const outcome = await reconcileBehaviorWorkspace({
        workdir,
        beforeFeatures: beforeFile.features,
        beforeRev: beforeFile.revision ?? "previous",
        client: digestClient,
        repoBlobUrl: (values["blob-url"] as string | undefined) ?? "",
        moduleTitle: (values.title as string | undefined) ?? "",
      });
      io.stdout(text(`对账完成：${outcome.entries} 条 → ${outcome.htmlPath}`, `Reconciliation done: ${outcome.entries} entries → ${outcome.htmlPath}`));
      io.stdout(budget.bill(values.digest ? "digest" : "reconcile"));
      return 0;
    }

    if (command === "status" && workdir) {
      const manifest = JSON.parse(await readFile(resolve(join(workdir, "manifest.json")), "utf8")) as Record<string, unknown>;
      io.stdout(JSON.stringify({ engine: manifest.engine, revision: manifest.revision, scope: manifest.scope, baseline: manifest.baseline ?? null, budgetCapCny: manifest.budgetCapCny }, null, 2));
      return 0;
    }

    if (command === "publish" && workdir) {
      const outcome = await publishBehaviorWorkspace({
        workdir,
        slug: String(values.slug ?? ""),
        title: values.title as string | undefined,
        serverUrl: (values["server-url"] as string | undefined) ?? undefined,
        allowWiderWindow: values["allow-wider-window"] === true,
        allowFlagged: values["allow-flagged"] === true,
        dryRun: values["dry-run"] === true,
      });
      const counts = text(`候选 ${outcome.features + outcome.excluded} 个：上传 ${outcome.features}、拒绝 ${outcome.excluded}、改名 ${outcome.renamed}`, `${outcome.features + outcome.excluded} candidates: ${outcome.features} uploaded, ${outcome.excluded} rejected, ${outcome.renamed} renamed`);
      if (outcome.dryRun) {
        io.stdout(text(`干跑通过（没有上传）：${counts} → ${outcome.receiptPath}`, `Dry run passed (nothing uploaded): ${counts} → ${outcome.receiptPath}`));
        return 0;
      }
      io.stdout(text(
        `${outcome.replayed ? "重传（这份提案已发布过）" : "发布成功"}：规格版本 ${outcome.specVersionId}${outcome.releaseId ? `、发布 ${outcome.releaseId}` : ""}；${counts} → 回执 ${outcome.receiptPath}`,
        `${outcome.replayed ? "Replayed (already published)" : "Published"}: spec version ${outcome.specVersionId}${outcome.releaseId ? `, release ${outcome.releaseId}` : ""}; ${counts} → receipt ${outcome.receiptPath}`,
      ));
      return 0;
    }

    io.stderr(text(USAGE.zh, USAGE.en));
    return 2;
  } catch (error) {
    io.stderr(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    return 1;
  }
}
