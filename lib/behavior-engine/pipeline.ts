import { join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { llmGroupingStrategy, applyGovernanceRules } from "./canonicalize.js";
import { reconcile } from "./reconcile.js";
import { buildReadingData, draftDigest, renderReadingHtml } from "./reading.js";
import { readMergedFeatures } from "./workspace.js";
import type { QualityFlag } from "./quality.js";
import type { StructuredCompletionClient } from "../llm-client.js";
import type { SpecFeature } from "../spec-diff.js";
import type { CanonicalFeature, FeatureCandidate, GovernanceDecision, GroupingProposal } from "./types.js";

/** 治理与对账的阶段编排（工作区之上的每一步业务动作）。 */

export interface GovernanceState {
  candidates: FeatureCandidate[];
  proposals: GroupingProposal[];
  decisions: GovernanceDecision[];
}

export function loadGovernanceState(path: string): Promise<GovernanceState> {
  return readFile(path, "utf8").then((text) => JSON.parse(text) as GovernanceState).catch(() => ({ candidates: [], proposals: [], decisions: [] }));
}

export function saveGovernanceState(path: string, state: GovernanceState): Promise<void> {
  return writeFile(path, JSON.stringify(state, null, 2));
}

export function candidatesFromFeatures(features: SpecFeature[], origin: string): FeatureCandidate[] {
  return features.map((feature, index) => ({
    candidateId: `c${String(index + 1).padStart(3, "0")}`,
    name: feature.name,
    summary: feature.summary,
    evidencePaths: [...new Set(feature.scenarios.flatMap((scenario) => scenario.evidence.map((evidence) => evidence.path)))],
    origin,
  }));
}

/** 阶段 3 govern：一次 LLM 归组 + 人审单 + 规范层草案（canonical-draft.json，核准后改名为 canonical.json）。
 *  人审单最前面先列 complete 留下的质量标记（quality.json）：那是确定性检查的结果，要在归组之前处理。 */
export async function governBehaviorWorkspace(options: { workdir: string; client: StructuredCompletionClient; excludes?: string[] }): Promise<{ groups: number; high: number; medium: number; low: number; paused: boolean; flagged: number; proposalPath: string }> {
  const features = await readMergedFeatures(options.workdir);
  const quality = await readFile(join(options.workdir, "quality.json"), "utf8").then((text) => JSON.parse(text) as { flags?: QualityFlag[] }).catch(() => ({ flags: [] as QualityFlag[] }));
  const flags = quality.flags ?? [];
  const candidates = candidatesFromFeatures(features, "current").filter((c) => !options.excludes?.some((pattern) => new RegExp(pattern, "i").test(c.name)));
  const rejected = candidatesFromFeatures(features, "current").filter((c) => options.excludes?.some((pattern) => new RegExp(pattern, "i").test(c.name)));
  const decisions: GovernanceDecision[] = rejected.map((c) => ({
    decisionId: `dec-scope-${c.candidateId}`,
    at: new Date().toISOString(),
    actor: "human:scope-ruling",
    kind: "reject-candidate" as const,
    subjectCandidateIds: [c.candidateId],
    rationale: "范围裁决排除：按 ruling.json 的排除清单",
    evidencePaths: c.evidencePaths.slice(0, 3),
  }));
  const state = await loadGovernanceState(join(options.workdir, "govern", "state.json"));
  state.candidates = candidates;
  const proposals = await llmGroupingStrategy(options.client).propose(candidates);
  state.proposals = proposals;
  state.decisions = [...state.decisions, ...decisions];
  const rules = applyGovernanceRules(proposals);
  const canonicalDraft: CanonicalFeature[] = rules.autoGroups.map((group, index) => ({
    stableId: `C${String(index + 1).padStart(2, "0")}`,
    name: group.suggestedName,
    purpose: group.rationale,
    members: group.memberCandidateIds.map((candidateId) => ({ candidateId })),
    status: "active" as const,
  }));
  await mkdir(join(options.workdir, "govern"), { recursive: true });
  await saveGovernanceState(join(options.workdir, "govern", "state.json"), state);
  const byId = new Map(candidates.map((c) => [c.candidateId, c] as const));
  const groupLines = (title: string, groups: GroupingProposal[]) => [
    `## ${title}（${groups.length}）`,
    "",
    ...groups.flatMap((group) => [`### 建议：${group.suggestedName}（${group.confidence}）`, `理由：${group.rationale}`, ...group.memberCandidateIds.map((id) => `- ${id} ${byId.get(id)?.name ?? "?"} — ${(byId.get(id)?.summary ?? "").slice(0, 80)}`), ""]),
  ].join("\n");
  const proposal = [
    "# 规范化审查单",
    "",
    `输入 ${candidates.length} 候选（范围拒绝 ${rejected.length}）；**medium 队列 ${rules.reviewQueue.length} 组${rules.paused ? `，超过 20 上限 → 暂停自动归并，先把范围裁决切细` : "，未超限"}**`,
    "",
    "人审裁决方式：对每组给出「按建议合并 / 拆分 / 改派」；复合候选必须按场景拆分（govern-1 审查确立的原则）。裁决后把 canonical-draft.json 修订为 canonical.json。",
    "",
    ...(flags.length > 0 ? [
      `## 质量标记（${flags.length}，先处理这些再看归组）`,
      "",
      "提取之后的确定性检查结果，不是归组建议。处理方式记进 decisions：内容对但借错了名字 → rename（写上新名字）；不该进账本 → scope-reject；看过确认没问题 → confirm-candidate。没处理的 publish 不上传。",
      "",
      ...flags.map((flag) => `- ${flag.candidateId} ${flag.name} — **${flag.flag === "name-mismatch" ? "名字与内容不符" : "证据只在文案/样式里"}**：${flag.detail}`),
      "",
    ] : []),
    groupLines("自动归组建议（high，可修订）", rules.autoGroups),
    groupLines("人工审查队列（medium，待裁决）", rules.paused ? proposals.filter((p) => p.confidence === "medium") : rules.reviewQueue),
    groupLines("保持独立（low）", proposals.filter((p) => p.confidence === "low")),
    decisions.length > 0 ? `## 范围拒绝（${decisions.length}）\n\n${decisions.map((d) => `- ${d.subjectCandidateIds.join(",")} — ${d.rationale}`).join("\n")}` : "",
  ].join("\n");
  const proposalPath = join(options.workdir, "govern", "PROPOSAL.md");
  await writeFile(proposalPath, proposal);
  await writeFile(join(options.workdir, "govern", "canonical-names.txt"), proposals.map((p) => p.suggestedName).join("\n"));
  await writeFile(join(options.workdir, "govern", "canonical-draft.json"), JSON.stringify({ reviewedBy: null, canonical: canonicalDraft, decisions }, null, 2));
  return { groups: proposals.length, high: rules.autoGroups.length, medium: proposals.filter((p) => p.confidence === "medium").length, low: proposals.filter((p) => p.confidence === "low").length, paused: rules.paused, flagged: flags.length, proposalPath };
}

/** 人审定稿：把（修订过的）canonical-draft.json 确立为 canonical.json。要求每个范围内候选都被成员引用或显式拒绝。 */
export async function finalizeCanonical(options: { workdir: string; reviewedBy: string }): Promise<{ canonical: CanonicalFeature[]; uncovered: string[] }> {
  const features = await readMergedFeatures(options.workdir);
  const draft = JSON.parse(await readFile(join(options.workdir, "govern", "canonical-draft.json"), "utf8")) as { canonical: CanonicalFeature[]; decisions: GovernanceDecision[] };
  const rejected = new Set(draft.decisions.filter((d) => d.kind === "reject-candidate").flatMap((d) => d.subjectCandidateIds));
  const covered = new Set(draft.canonical.flatMap((c) => c.members.map((m) => m.candidateId)));
  const all = features.map((_, index) => `c${String(index + 1).padStart(3, "0")}`);
  const uncovered = all.filter((id) => !covered.has(id) && !rejected.has(id));
  if (uncovered.length > 0) {
    throw new Error(`规范层未覆盖 ${uncovered.length} 个候选（${uncovered.join(", ")}）：把它们归组、或作为范围拒绝记入 decisions，再定稿。`);
  }
  const canonical = { reviewedBy: options.reviewedBy, reviewedAt: new Date().toISOString(), canonical: draft.canonical, decisions: draft.decisions };
  await mkdir(join(options.workdir), { recursive: true });
  await writeFile(join(options.workdir, "canonical.json"), JSON.stringify(canonical, null, 2));
  return { canonical: draft.canonical, uncovered: [] };
}

/** 阶段 4 reconcile：与上一版候选做行为对账，产出阅读面 HTML（+ 可选 AI 摘要卡）。 */
export async function reconcileBehaviorWorkspace(options: {
  workdir: string;
  beforeFeatures: SpecFeature[];
  beforeRev: string;
  client?: StructuredCompletionClient;
  repoBlobUrl?: string;
  moduleTitle?: string;
}): Promise<{ entries: number; htmlPath: string; dataPath: string }> {
  const after = await readMergedFeatures(options.workdir);
  const canonState = JSON.parse(await readFile(join(options.workdir, "canonical.json"), "utf8")) as { canonical: Array<Pick<CanonicalFeature, "stableId" | "name" | "purpose" | "members">> };
  const outcome = reconcile(options.beforeFeatures, after);
  const data = buildReadingData({
    before: options.beforeFeatures,
    after,
    canon: canonState.canonical,
    beforeRev: options.beforeRev,
    afterRev: "current",
    outcome,
  });
  const digest = options.client ? await draftDigest(options.client, data) : undefined;
  const html = renderReadingHtml({
    data,
    digest,
    repoBlobUrl: options.repoBlobUrl,
    moduleTitle: options.moduleTitle ?? "行为对账",
  });
  const reconciliationDir = join(options.workdir, "reconciliation");
  await mkdir(join(reconciliationDir, "reading"), { recursive: true });
  const dataPath = join(reconciliationDir, "data.json");
  await writeFile(dataPath, JSON.stringify({ ...data, digest }, null, 2));
  const htmlPath = join(reconciliationDir, "reading", "index.html");
  await writeFile(htmlPath, html);
  return { entries: data.entries.length, htmlPath, dataPath };
}
