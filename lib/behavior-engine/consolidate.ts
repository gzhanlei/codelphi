import type { StructuredCompletionClient } from "../llm-client.js";

/** 能力域归并（决策稿 §8 阅读面的管线固化）：多模块各自生成的理解层能力卡存在碎片化
 *  （44 个模块桶 → 148 张碎片卡，2026-11-29 实测），一轮 LLM 归并成互斥的顶层能力域。
 *  归并结果对 featureNames 求并集保持全覆盖；journeys 的 capabilityNames 按「步骤功能名
 *  属于哪个新域」重算。 */

export interface CapabilityCard {
  name: string;
  summary: string;
  featureNames: string[];
}

export interface JourneyRef {
  name: string;
  steps: Array<{ featureName: string; reference: string }>;
  capabilityNames?: string[];
}

export interface ConsolidatedPresentation {
  capabilities: CapabilityCard[];
  journeys: JourneyRef[];
}

const MERGE_PROMPT = (count: number) => `下面是软件行为账本的 ${count} 个能力域（每个含名字、描述、覆盖的功能数）。它们来自按模块独立生成，存在大量碎片化和主题重叠。

任务：把它们归并成 10-14 个**顶层能力域**。要求：
- 每个顶层域是一个用户视角的能力主题（如「仓库接入与分析」「规格工作台与编辑」「发布与变更对账」「计费与套餐」「多因素认证与安全」等）；
- 主题划分要互斥尽量不重叠；碎片能力按主题并入最合适的域；
- 输出严格 JSON：{"domains":[{"name":"域名字","summary":"两句话","members":["能力名字","..."]}]}
- members 里只允许清单中出现过的能力名字；每个能力恰好归入一个域，一个不漏。`;

export async function consolidateDomains(client: StructuredCompletionClient, capabilities: CapabilityCard[], journeys: JourneyRef[]): Promise<ConsolidatedPresentation> {
  if (capabilities.length <= 14) return { capabilities, journeys }; // 已在顶层域粒度，无需归并
  const listing = capabilities.map((c) => `- ${c.name}｜${c.summary.slice(0, 80)}｜覆盖功能 ${(c.featureNames ?? []).length} 个`).join("\n");
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const content = await client.complete([{ role: "user", content: `${MERGE_PROMPT(capabilities.length)}${attempt > 1 ? "\n\n注意：上一次输出不合法（域数超限或成员遗漏）。" : ""}\n\n能力清单：\n${listing}` }]);
      const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
      const merged = JSON.parse(jsonText) as { domains: Array<{ name: string; summary: string; members: string[] }> };
      if (merged.domains.length < 2 || merged.domains.length > 20) throw new Error(`域数 ${merged.domains.length} 超出 2-20`);
      const capByName = new Map(capabilities.map((c) => [c.name, c] as const));
      const seen = new Set<string>();
      const domains: CapabilityCard[] = [];
      for (const d of merged.domains) {
        const featureNames: string[] = [];
        for (const m of d.members) {
          const cap = capByName.get(m);
          if (!cap) throw new Error(`归并引用了未知能力：${m}`);
          for (const fn of cap.featureNames ?? []) if (!featureNames.includes(fn)) featureNames.push(fn);
          seen.add(m);
        }
        if (featureNames.length > 0) domains.push({ name: d.name, summary: d.summary, featureNames });
      }
      const missing = capabilities.filter((c) => !seen.has(c.name));
      for (const c of missing) domains.push({ name: c.name, summary: c.summary, featureNames: c.featureNames ?? [] });
      const featureToDomain = new Map<string, string>();
      for (const d of domains) for (const fn of d.featureNames) if (!featureToDomain.has(fn)) featureToDomain.set(fn, d.name);
      const remapped = journeys.map((j) => {
        const names = new Set<string>();
        for (const step of j.steps) {
          const d = featureToDomain.get(step.featureName);
          if (d) names.add(d);
        }
        return { ...j, capabilityNames: [...names] };
      });
      return { capabilities: domains, journeys: remapped };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
