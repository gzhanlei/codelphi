import { readFile, writeFile } from "node:fs/promises";
import type { StructuredCompletionClient } from "../llm-client.js";

/** 全库对账的 AI 审查（用户 2026-11-29 定调：审是 AI 的工作，人只抽查）：
 *  对每条「疑似消失」的账本功能，在当前代码（新提取场景引用的文件/行号）里找它的行为去向。
 *  四种裁决：matched（同能力换了名）/ absorbed（并入更粗的新功能）/ absent（当前分析未观测到——不判定移除）/ ledger-error（账本条目本身的问题）。
 *  每条裁决附匹配目标与理由，人可抽查。 */

export interface ReviewTask {
  name: string;
  summary: string;
  scenarios: Array<{ reference: string; context: string; outcome: string }>;
  evidencePaths: string[];
  manual: boolean;
  freshPool: string[];
}

export interface ReviewVerdict {
  name: string;
  verdict: "matched" | "absorbed" | "absent" | "ledger-error" | "out-of-scope";
  matchTo?: string[];
  reason: string;
}

const PROMPT = `你是软件行为账本的审查员。账本里有一批「疑似消失」的功能（上一版有、本次全库分析没再观测到）。你的任务：对照本次分析在同一批源码文件上产出的新功能清单，判断每个旧功能的去向。

裁决取值：
- "matched"：同一能力在新功能清单里存在（可能换了名字）——给出匹配到的新功能名（1-3 个）。
- "absorbed"：该行为被某个更粗的新功能覆盖/吸收了——给出吸收它的新功能名。
- "absent"：新功能清单和它覆盖的源码都没有这个行为的踪迹——本版分析未观测到（注意：这不等于删除，只是未观测到）。
- "ledger-error"：账本条目本身描述的不是产品行为（工具脚本、文档、测试内部细节等）。
- manual 条目（人工录入）只能判 "absent" 且必须注明「人工条目保留」。

判断依据：两边的场景都引用当前源码的文件与行号——同一个能力会引用同一批文件。措辞不同没关系，看行为语义。拿不准就判 "absent"（宁可保守）。

输出严格 JSON，不要多余文本：
{"verdicts":[{"name":"旧功能名","verdict":"matched","matchTo":["新功能名"],"reason":"≤30字"}]}
每个旧功能名必须出现且恰好一次。`;

export async function reviewVanishedBatch(client: StructuredCompletionClient, tasks: ReviewTask[], freshSummary: Map<string, string>): Promise<{ verdicts: ReviewVerdict[]; repaired: number }> {
  const listing = tasks
    .map((task) => {
      const scen = task.scenarios.map((s) => `    · [${s.reference}] ${s.context}→${s.outcome}`.slice(0, 200)).join("\n");
      const pool = task.freshPool.map((name) => `    ◦ ${name}: ${(freshSummary.get(name) ?? "").slice(0, 100)}`).join("\n");
      return [`  【${task.manual ? "manual｜" : ""}${task.name}】${task.summary.slice(0, 100)}`, scen, `    本次分析在同文件上的新功能：`, pool].join("\n");
    })
    .join("\n");
  const content = await client.complete([{ role: "user", content: `${PROMPT}\n\n${listing}` }]);
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  const parsed = JSON.parse(jsonText) as { verdicts: ReviewVerdict[] };
  const seen = new Set<string>();
  const verdicts: ReviewVerdict[] = [];
  let repaired = 0;
  const known = new Set(tasks.map((t) => t.name));
  for (const v of parsed.verdicts) {
    if (!known.has(v.name)) { repaired += 1; continue; }
    if (seen.has(v.name)) { repaired += 1; continue; }
    if (!["matched", "absorbed", "absent", "ledger-error"].includes(v.verdict)) { repaired += 1; continue; }
    seen.add(v.name);
    verdicts.push(v);
  }
  for (const task of tasks) {
    if (!seen.has(task.name)) {
      verdicts.push({ name: task.name, verdict: task.manual ? "absent" : "absent", reason: task.manual ? "人工条目保留" : "审查输出遗漏，保守判未观测" });
      repaired += 1;
    }
  }
  return { verdicts, repaired };
}
