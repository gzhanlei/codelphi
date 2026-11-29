import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { FeatureCandidate, GovernanceDecision, GroupingProposal } from "./types.js";

/**
 * 规范化治理（决策稿 §5）。策略本身是待验证假设（§13）：本文件先固定治理的**规则外壳**
 * （置信三档、队列上限、决策记录、可逆），归组策略位留空给实验填。
 */

export const REVIEW_QUEUE_LIMIT = 20;

export interface CanonicalizationState {
  candidates: FeatureCandidate[];
  proposals: GroupingProposal[];
  decisions: GovernanceDecision[];
}

const fp = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

export function loadState(path: string): CanonicalizationState {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as CanonicalizationState;
  } catch {
    return { candidates: [], proposals: [], decisions: [] };
  }
}

export function saveState(path: string, state: CanonicalizationState): void {
  writeFileSync(path, JSON.stringify(state, null, 2));
}

export function fingerprintCandidates(candidates: FeatureCandidate[]): string {
  return fp(candidates.map((c) => [c.candidateId, c.name, c.summary, c.evidencePaths]));
}

export interface GroupingStrategy {
  /** 输入候选清单，输出归组建议（带置信档）。实现是实验对象：相似度聚类 vs LLM 归组 vs 混合。 */
  propose(candidates: FeatureCandidate[]): Promise<GroupingProposal[]>;
}

/** 占位策略：不做任何归组，全部低置信保持独立——用于先打通链条，实验阶段替换。 */
export const identityStrategy: GroupingStrategy = {
  async propose(candidates) {
    return candidates.map((c) => ({
      groupId: `grp-${fp(c.candidateId)}`,
      memberCandidateIds: [c.candidateId],
      confidence: "low" as const,
      suggestedName: c.name,
      rationale: "占位策略：未归组（链条冒烟用）",
    }));
  },
};

const GROUPING_PROMPT = `你是软件行为账本的规范化治理助手。下面是同一个软件模块一次分析产出的功能候选清单，每行格式：候选ID|名称|一句话描述。

任务：把描述**同一个业务能力**的候选归为一组，输出严格的 JSON（不要多余文本）：
{"groups":[{"suggestedName":"规范功能名","candidateIds":["c001"],"confidence":"high","rationale":"一句话理由"}]}

规则：
- confidence 含义：high=多个候选显然描述同一能力、边界一致，可以建议自动归组；medium=可能同能力但边界或粒度有分歧，必须人工确认；low=独立能力，保持独立身份。
- 不要为了减少组数强行合并；也不要把同一个能力拆成多组。拿不准就 medium。
- suggestedName 用业务语言（不是文件名、不是代码符号），每组一个。
- 只允许归组清单里出现的候选 ID；禁止发明清单外的能力。
- 每个候选必须恰好出现在一个组里，一个不漏。`;

/** LLM 归组策略（规范化算法假设的首次实测，决策稿 §13）：一次调用对全部候选做语义归组 + 置信分档。覆盖不全/非法输出重试一次。 */
export const llmGroupingStrategy = (client: { complete(messages: Array<{ role: string; content: string }>): Promise<string> }): GroupingStrategy => ({
  async propose(candidates) {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return parseGrouping(await client.complete([{ role: "user", content: GROUPING_PROMPT + (attempt > 1 ? "\n\n注意：上一次输出没有覆盖全部候选 ID 或格式非法。这次每个候选必须恰好出现在一个组里，一个不漏。" : "") + `\n\n${candidates.map((c) => `${c.candidateId}|${c.name}|${c.summary}`).join("\n")}` }]), candidates);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  },
});

function parseGrouping(content: string, candidates: FeatureCandidate[]): GroupingProposal[] {
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  const parsed = JSON.parse(jsonText) as { groups: Array<{ suggestedName: string; candidateIds: string[]; confidence: string; rationale: string }> };
  const seen = new Set<string>();
  const proposals: GroupingProposal[] = [];
  let repaired = 0;
  const known = new Set(candidates.map((c) => c.candidateId));
  for (const [index, group] of parsed.groups.entries()) {
    if (!["high", "medium", "low"].includes(group.confidence)) continue; // 非法置信档的组丢弃并计数
    const memberIds: string[] = [];
    for (const id of group.candidateIds) {
      if (seen.has(id) || !known.has(id)) { repaired += 1; continue; } // 重复/发明：宽容修复，保留首次分配
      seen.add(id);
      memberIds.push(id);
    }
    if (memberIds.length === 0) continue;
    proposals.push({
      groupId: `grp-${String(index + 1).padStart(2, "0")}`,
      memberCandidateIds: memberIds,
      confidence: group.confidence as GroupingProposal["confidence"],
      suggestedName: group.suggestedName,
      rationale: group.rationale,
    });
  }
  const missing = candidates.filter((c) => !seen.has(c.candidateId));
  if (missing.length > 0) {
    repaired += missing.length;
    for (const c of missing) {
      proposals.push({ groupId: `grp-fix-${c.candidateId}`, memberCandidateIds: [c.candidateId], confidence: "low", suggestedName: c.name, rationale: "归组输出遗漏，宽容修复为独立组" });
    }
  }
  if (repaired > 0) console.warn(`[govern] 归组输出修复 ${repaired} 处（重复/遗漏/非法组）——宁可保守独立，不中断治理`);
  return proposals;
}

/** 应用归组建议时执行治理规则：队列超限 → 暂停而不是让人吞队列。 */
export function applyGovernanceRules(proposals: GroupingProposal[]): { reviewQueue: GroupingProposal[]; autoGroups: GroupingProposal[]; paused: boolean } {
  const medium = proposals.filter((p) => p.confidence === "medium" && p.memberCandidateIds.length > 1);
  const paused = medium.length > REVIEW_QUEUE_LIMIT;
  return {
    reviewQueue: paused ? [] : medium,
    autoGroups: proposals.filter((p) => p.confidence === "high"),
    paused,
  };
}
