import type { SpecAnchorFeature } from "../ai.js";
import type { SpecFeature } from "../spec-diff.js";
import { isAnalysisTarget } from "../analysis-target.js";

/**
 * 发布前的确定性检查（2026-12-01 检讨 docs/behavior-ledger-quality-retro-2026-12-01.md 的修法 2、3、4、5、7）。
 * 全是纯函数：不联网、不调模型，拿工作目录里的文件就能测。候选的编号规则和治理层一致：按 candidates.json 的顺序 c001、c002…
 */

export const candidateIdOf = (index: number): string => `c${String(index + 1).padStart(3, "0")}`;

const evidencePathsOf = (feature: SpecFeature): string[] => [...new Set(feature.scenarios.flatMap((scenario) => scenario.evidence.map((evidence) => evidence.path)))];

// ───────────────────────────── 种子带锚（修法 5） ─────────────────────────────

export interface SeedAnchors {
  /** 进提示词的规格锚：名字 + 摘要 + 场景全文（lib/ai.ts 的 specAnchoringSection）。 */
  anchors: SpecAnchorFeature[];
  /** 每个既有功能登记过的证据路径，提取后用来核对「沿用了这个名字的候选说的是不是同一件事」。 */
  evidence: Map<string, Set<string>>;
}

/** 上一版工作目录的候选 → 种子锚。没有场景的功能进不了锚（提示词那边也会滤掉），但证据照样登记。 */
export function seedAnchorsFromFeatures(features: SpecFeature[]): SeedAnchors {
  const anchors: SpecAnchorFeature[] = [];
  const evidence = new Map<string, Set<string>>();
  for (const feature of features) {
    const name = feature.name.trim();
    if (!name) continue;
    const paths = evidencePathsOf(feature);
    evidence.set(name, new Set([...(evidence.get(name) ?? []), ...paths]));
    if (feature.scenarios.length === 0) continue;
    if (anchors.some((anchor) => anchor.name === name)) continue;
    anchors.push({
      name,
      summary: feature.summary,
      scenarios: feature.scenarios.map((scenario) => ({
        reference: scenario.reference,
        context: scenario.context,
        action: scenario.action,
        outcome: scenario.outcome,
        category: scenario.category,
        ...(scenario.step ? { step: scenario.step } : {}),
      })),
    });
  }
  return { anchors, evidence };
}

/**
 * 规范组的名字也登记证据（成员证据的并集）。组名只存在于本地的 canonical.json，模型本来看不到；但操作者把它写进 --seed 的
 * 名字清单时，模型就可能借来套在别的内容上（2026-12-01：「发布稿生命周期管理」被套在 get_feedback 上）。锚不变，只补核对用的证据。
 */
export function registerCanonicalGroups(seed: SeedAnchors, canonical: { canonical?: Array<{ name: string; members?: Array<{ candidateId: string }> }> } | null | undefined, features: SpecFeature[]): SeedAnchors {
  const evidence = new Map(seed.evidence);
  for (const group of canonical?.canonical ?? []) {
    const name = group.name?.trim();
    if (!name) continue;
    const paths = new Set(evidence.get(name) ?? []);
    for (const member of group.members ?? []) {
      const match = /^c(\d+)$/.exec(member.candidateId ?? "");
      const memberFeature = match ? features[Number(match[1]) - 1] : undefined;
      if (memberFeature) for (const path of evidencePathsOf(memberFeature)) paths.add(path);
    }
    if (paths.size > 0) evidence.set(name, paths);
  }
  return { anchors: seed.anchors, evidence };
}

// ───────────────────────────── 质量标记 ─────────────────────────────

export type QualityFlagKind = "name-mismatch" | "non-behavior-evidence";

export interface QualityFlag {
  candidateId: string;
  name: string;
  flag: QualityFlagKind;
  detail: string;
}

/**
 * 提取之后立刻能确定的两类问题：
 *  - name-mismatch：候选沿用了种子里的既有名字，证据却和那个功能登记的证据路径没有一处重叠。服务端按名字定键，
 *    同名的新版本会整体顶替旧版本——传上去就是把真功能换成别的东西（2026-12-01：五个这样的候选）。
 *  - non-behavior-evidence：全部证据都在文案表或样式表里，描述的是标签文字而不是行为。
 * 疑似 ≠ 确认：标记只要求人看一眼，处理方式记在裁决里（改名或拒绝）就算解决。
 */
export function qualityFlags(features: SpecFeature[], seedEvidence?: ReadonlyMap<string, Set<string>>, scopePaths?: ReadonlySet<string>): QualityFlag[] {
  const flags: QualityFlag[] = [];
  features.forEach((feature, index) => {
    const paths = evidencePathsOf(feature);
    if (paths.length > 0 && paths.every((path) => !isAnalysisTarget(path))) {
      flags.push({ candidateId: candidateIdOf(index), name: feature.name, flag: "non-behavior-evidence", detail: `全部证据都在非分析目标里：${paths.slice(0, 3).join("、")}` });
    }
    const registeredAll = seedEvidence?.get(feature.name.trim());
    if (!registeredAll || registeredAll.size === 0) return;
    // 那个功能登记过的文件一处都不在本次范围里，锚里也没有给它。候选却叫这个名字：要么是照着别处抄的，要么是借了名字，
    // 要么是旧登记只有文案文件、这次才第一次有了真实证据（2026-12-01 三种都遇到过：「发布稿面板」在 #39 下线后仍被提取出来）。
    // 标记只要求人确认：是同一功能就用 confirm-candidate 放行，不是就改名或拒绝。
    if (scopePaths && scopePaths.size > 0 && ![...registeredAll].some((path) => scopePaths.has(path))) {
      flags.push({ candidateId: candidateIdOf(index), name: feature.name, flag: "name-mismatch", detail: `「${feature.name}」登记的文件（${[...registeredAll].slice(0, 3).join("、")}）都不在本次范围里。确认是同一功能的新证据就 confirm，不是就 rename 或 reject` });
      return;
    }
    // 只比分析目标：文案表两边都常出现，把它算作重叠会让「借了名字」漏过去（2026-12-01 的 c037 就是这样）。
    const registered = [...registeredAll].filter(isAnalysisTarget);
    const candidates = paths.filter(isAnalysisTarget);
    if (registered.length > 0 && candidates.length > 0 && !candidates.some((path) => registered.includes(path))) {
      flags.push({
        candidateId: candidateIdOf(index),
        name: feature.name,
        flag: "name-mismatch",
        detail: `沿用了「${feature.name}」，证据却在 ${candidates.slice(0, 3).join("、")}；那个功能登记的证据是 ${registered.slice(0, 3).join("、")}`,
      });
    }
  });
  return flags;
}

/** 只把证据落在本次范围里的功能放进锚。范围外的功能（包括已经下线的）不进提示词，模型也就不会照着抄。 */
export function anchorsInScope(seed: SeedAnchors, scopePaths: ReadonlySet<string>): SpecAnchorFeature[] {
  return seed.anchors.filter((anchor) => [...(seed.evidence.get(anchor.name) ?? [])].some((path) => scopePaths.has(path)));
}

// ───────────────────────────── 裁决生效（修法 4） ─────────────────────────────

export interface AppliedDecisions {
  /** 不上传的候选。 */
  excluded: Set<string>;
  /** 改名后上传的候选。 */
  renames: Map<string, string>;
  /** 人看过、确认没问题的候选：质量标记到此为止。 */
  confirmed: Set<string>;
}

type AnyDecision = Record<string, unknown>;

/**
 * 读 canonical.json 的 decisions。两种写法都认：
 *  - 治理层的正式形状（lib/behavior-engine/types.ts 的 GovernanceDecision）：kind + subjectCandidateIds，改名后的名字取
 *    targetCanonicalId 指向的规范组名，或 revisedContent.name；
 *  - 2026-11-30 起两份 canonical.json 实际用的简写：candidateId + action（merge / keep-independent / scope-reject / rename / confirm）+ name。
 * merge、keep-independent 只影响本地规范层，对上传没有作用。
 */
export function readDecisions(canonical: { canonical?: Array<{ stableId: string; name: string }>; decisions?: unknown }): AppliedDecisions {
  const excluded = new Set<string>();
  const renames = new Map<string, string>();
  const confirmed = new Set<string>();
  const canonicalName = new Map((canonical.canonical ?? []).map((group) => [group.stableId, group.name] as const));
  for (const raw of (Array.isArray(canonical.decisions) ? canonical.decisions : []) as AnyDecision[]) {
    if (!raw || typeof raw !== "object") continue;
    const ids = Array.isArray(raw.subjectCandidateIds) ? raw.subjectCandidateIds.filter((id): id is string => typeof id === "string") : typeof raw.candidateId === "string" ? [raw.candidateId] : [];
    const kind = typeof raw.kind === "string" ? raw.kind : typeof raw.action === "string" ? raw.action : "";
    if (kind === "reject-candidate" || kind === "scope-reject") {
      for (const id of ids) excluded.add(id);
      continue;
    }
    if (kind === "confirm-candidate" || kind === "confirm") {
      for (const id of ids) confirmed.add(id);
      continue;
    }
    if (kind !== "rename") continue;
    const revised = raw.revisedContent && typeof raw.revisedContent === "object" ? (raw.revisedContent as AnyDecision).name : undefined;
    const target = typeof raw.targetCanonicalId === "string" ? raw.targetCanonicalId : typeof raw.canonicalId === "string" ? raw.canonicalId : undefined;
    const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : typeof revised === "string" && revised.trim() ? revised.trim() : target ? canonicalName.get(target) : undefined;
    if (!name) continue;
    for (const id of ids) renames.set(id, name);
  }
  return { excluded, renames, confirmed };
}

/** 按裁决得到实际上传的候选：拒绝的不传，改名的改名。原始 candidates.json 不动。 */
export function applyDecisions(features: SpecFeature[], decisions: AppliedDecisions): SpecFeature[] {
  return features.flatMap((feature, index) => {
    const id = candidateIdOf(index);
    if (decisions.excluded.has(id)) return [];
    const renamed = decisions.renames.get(id);
    return [renamed ? { ...feature, name: renamed } : feature];
  });
}

/** 还没处理的质量标记：候选既没被拒绝、没被确认，错名的也没改名。 */
export function unresolvedFlags(flags: QualityFlag[], decisions: AppliedDecisions): QualityFlag[] {
  return flags.filter((flag) => !decisions.excluded.has(flag.candidateId) && !decisions.confirmed.has(flag.candidateId) && !(flag.flag === "name-mismatch" && decisions.renames.has(flag.candidateId)));
}

// ───────────────────────────── 范围与窗口（修法 2） ─────────────────────────────

/** 证据一处都不在变更窗口里的功能。传上去会进规格，发布记录却不会为它记任何变化。 */
export function featuresOutsideWindow(features: SpecFeature[], windowPaths: ReadonlySet<string>): SpecFeature[] {
  return features.filter((feature) => {
    const paths = evidencePathsOf(feature);
    return paths.length > 0 && !paths.some((path) => windowPaths.has(path));
  });
}

// ───────────────────────────── 发布摘要（修法 3） ─────────────────────────────

export interface DigestCard {
  reviewedBy?: string | null;
  overall?: string;
  topChanges?: Array<{ name?: string }>;
}

/**
 * 发布摘要 = 对账摘要卡的整体判断 + 重点变化 + 窗口规模。摘要卡未经核准时带着「AI 起草」的标记，不冒充定稿；
 * 没起草就明说没起草。不再写「本版新增行为对账引擎」那句模板——那是 skill 自己第一次发布时的话，
 * 之后每次发布都照抄，读者看到的发布说明和内容无关。
 */
export function releaseSummary(input: { digest?: DigestCard | null; windowFiles: number; addedFiles: number; features: number }): string {
  const overall = input.digest?.overall?.trim() ?? "";
  const top = (input.digest?.topChanges ?? []).map((change) => change?.name?.trim()).filter((name): name is string => Boolean(name));
  const head = overall
    ? `${input.digest?.reviewedBy ? "" : "（AI 起草 · 待发布负责人核准）"}${overall}${top.length > 0 ? ` 重点：${top.slice(0, 5).join("、")}。` : ""}`
    : "（未起草对账摘要：先运行 behavior reconcile --digest。）";
  return `${head} 变更窗口 ${input.windowFiles} 个文件（新增 ${input.addedFiles}）；本提案 ${input.features} 个功能，功能清单见场景目录，每条场景带源码证据。`.slice(0, 8000);
}
