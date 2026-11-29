import { readFile } from "node:fs/promises";

/** 场景召回抽查（决策稿 §11）：ground truth 场景清单 vs 提取产出的场景，LLM 判语义覆盖、程序汇总、人工抽查确认。 */

export interface GroundTruthFeature {
  fid: string;
  name: string;
  purpose: string;
  /** [0] 是成功场景，其余是异常场景。 */
  scenarios: string[];
}

export async function parseGroundTruth(path: string): Promise<GroundTruthFeature[]> {
  const text = await readFile(path, "utf8");
  const features: GroundTruthFeature[] = [];
  let current: GroundTruthFeature | null = null;
  let inExceptions = false;
  for (const line of text.split("\n")) {
    const heading = line.match(/^### (F\d+)\. (.+)$/);
    if (heading) {
      if (current) features.push(current);
      current = { fid: heading[1], name: heading[2].trim(), purpose: "", scenarios: [] };
      inExceptions = false;
      continue;
    }
    if (!current) continue;
    if (line.startsWith("- **目的**：")) current.purpose = line.replace("- **目的**：", "").trim();
    else if (line.startsWith("- **成功场景**：")) current.scenarios.push(line.replace("- **成功场景**：", "").trim());
    else if (line.startsWith("- **异常场景**：")) inExceptions = true;
    else if (line.startsWith("- **证据**：")) inExceptions = false;
    else if (inExceptions && line.trim().startsWith("- ")) current.scenarios.push(line.trim().replace(/^- /, "").trim());
  }
  if (current) features.push(current);
  return features;
}

export interface ScenarioMatch {
  gt: string;
  covered: boolean;
  by?: string;
  note?: string;
}

/** 对单个规范功能：ground truth 场景逐条判覆盖。输出校验：每条 GT 都要有结论。 */
export async function matchFeatureScenarios(client: { complete(messages: Array<{ role: string; content: string }>): Promise<string> }, feature: { name: string; purpose: string }, gtScenarios: string[], extracted: Array<{ context: string; action: string; outcome: string; reference: string }>): Promise<ScenarioMatch[]> {
  const gtList = gtScenarios.map((s, i) => `- [G${i + 1}] ${s}`).join("\n");
  const exList = extracted.map((s, i) => `- [E${i + 1}] ${s.reference}：${s.context} → ${s.action} → ${s.outcome}`.slice(0, 300)).join("\n");
  const prompt = `你在审计软件行为规格的场景召回。规范功能「${feature.name}」（目的：${feature.purpose}）有两条来源：

【A：人工标注的 ground truth 场景】
${gtList}

【B：自动提取产出的场景】
${exList}

任务：对 A 的每一条，判断 B 里是否存在**同一业务行为**的场景（措辞可以不同、粒度可以合并，但业务语义要覆盖；纯措辞差异算覆盖）。拿不准算不覆盖（宁可漏报）。
输出严格 JSON，不要多余文本：
{"matches":[{"gt":"G1","covered":true,"by":"E2","note":"≤15字"},{"gt":"G2","covered":false}]}
A 的每一条都必须出现且恰好一次。`;
  const content = await client.complete([{ role: "user", content: prompt }]);
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  const parsed = JSON.parse(jsonText) as { matches: ScenarioMatch[] };
  const expected = gtScenarios.map((_, i) => `G${i + 1}`);
  const got = new Set(parsed.matches.map((m) => m.gt));
  const missing = expected.filter((g) => !got.has(g));
  if (missing.length > 0) throw new Error(`覆盖判定漏了 ${missing.join(",")}`);
  return parsed.matches;
}
