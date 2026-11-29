/** 三层身份与治理的数据结构（决策稿 §4/§5）。所有列表可逆：合并/拆分只写决策记录，原始候选永不覆盖。 */

/** 功能候选：提取管线的原始观察，永不删除。 */
export interface FeatureCandidate {
  candidateId: string;
  name: string;
  summary: string;
  /** 证据路径（模块内相对路径）；空数组 = 无证据候选，不得进入规范层。 */
  evidencePaths: string[];
  /** 来源：哪个分区/入口通道产出的。 */
  origin: string;
}

/** 复合候选按场景拆分的成员条目：scenarioRefs 缺省 = 整个候选（govern-1 审查确立的原则）。 */
export interface CanonicalMember {
  candidateId: string;
  scenarioRefs?: string[];
}

/** 规范功能：跨候选对齐后的功能身份。stableId 一经分配不因改名变化。 */
export interface CanonicalFeature {
  stableId: string;
  name: string;
  purpose: string;
  members: CanonicalMember[];
  status: "active" | "merged-into" | "split-from" | "retired";
  mergedIntoId?: string;
}

/** 人工/自动的规范化决策记录——决策本身是知识，后续对账继承而不是重问。 */
export interface GovernanceDecision {
  decisionId: string;
  at: string;
  /** 谁做的：human:<名字> | auto:<策略版本> */
  actor: string;
  kind: "merge" | "split" | "rename" | "reject-candidate" | "confirm-candidate" | "revise-candidate";
  subjectCandidateIds: string[];
  targetCanonicalId?: string;
  rationale: string;
  /** 决策依据的证据摘要（不含源码原文）。 */
  evidencePaths: string[];
  /** revise-candidate：修订后的内容快照（原始候选永不覆盖，修订版挂在这里）。 */
  revisedContent?: unknown;
}

export type Confidence = "high" | "medium" | "low";

/** 自动归组的建议：高置信自动归组（可修订），中置信进人工队列，低置信保持独立。 */
export interface GroupingProposal {
  groupId: string;
  memberCandidateIds: string[];
  confidence: Confidence;
  suggestedName: string;
  rationale: string;
}

/** 预算与账单（决策稿 §9）。 */
export interface UsageRecord {
  at: string;
  stage: string;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  estimatedCostCny: number;
}

export interface BudgetState {
  capCny: number;
  spentCny: number;
  records: UsageRecord[];
}

/** 对账条目（决策稿 §7）。疑似消失 ≠ 确认删除。 */
export interface ReconciliationEntry {
  canonicalId: string;
  name: string;
  verdict: "kept" | "changed" | "added" | "suspect-vanished" | "confirmed-removed";
  /** 确认删除必须满足证明规则；suspect-vanished 必须带未决原因。 */
  proof?: string;
  needsHumanDecision: boolean;
}
