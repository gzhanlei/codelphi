import { specFeatureKey, featureVariantSimilar, diffSpecWithFolded, type SpecFeature, type SpecChange, type FoldedSpecChange } from "../spec-diff.js";
import type { ReconciliationEntry } from "./types.js";

/**
 * 对账（链条阶段 6）：两个独立提取的新旧规格做行为差异。
 * 跨名配对用 featureVariantSimilar 先建确定性身份映射（同一能力两次提取名字可能不同），
 * 再交给 diffSpecWithFolded —— 全程无 AI 通道，可重现。
 */

export interface ReconcileOutcome {
  entries: ReconciliationEntry[];
  changes: SpecChange[];
  folded: FoldedSpecChange[];
  foldedCount: number;
}

function buildIdentityMap(before: SpecFeature[], after: SpecFeature[]): { before: Map<string, string>; after: Map<string, string> } {
  const beforeMap = new Map<string, string>();
  const afterMap = new Map<string, string>();
  const usedBefore = new Set<string>();
  let next = 0;
  for (const current of after) {
    for (const previous of before) {
      if (usedBefore.has(previous.name)) continue;
      if (featureVariantSimilar(previous, current)) {
        const identity = `ident-${next++}`;
        beforeMap.set(specFeatureKey(previous.name), identity);
        afterMap.set(specFeatureKey(current.name), identity);
        usedBefore.add(previous.name);
        break;
      }
    }
  }
  return { before: beforeMap, after: afterMap };
}

export function reconcile(before: SpecFeature[], after: SpecFeature[]): ReconcileOutcome {
  const identities = buildIdentityMap(before, after);
  const outcome = diffSpecWithFolded(before, after, { identities });
  const changedKeys = new Map<string, SpecChange>();
  for (const change of outcome.changes) {
    if (change.entityType !== "feature") continue;
    changedKeys.set(`${change.kind}:${change.featureName}`, change);
  }
  const entries: ReconciliationEntry[] = [];
  const beforeOnly = new Map(before.map((f) => [f.name, f]));
  const afterOnly = new Map(after.map((f) => [f.name, f]));
  const uncertainFeatures = new Set<string>();
  for (const change of outcome.changes) {
    if (change.entityType !== "feature") continue;
    if (change.kind === "added") {
      afterOnly.delete(change.featureName);
      entries.push({ canonicalId: `F:${specFeatureKey(change.featureName)}`, name: change.featureName, verdict: "added", needsHumanDecision: false });
    } else if (change.kind === "removed") {
      beforeOnly.delete(change.featureName);
      // 消失证明规则（§7）：切片没有文件删除审计，removed 一律疑似消失、交人工。
      entries.push({
        canonicalId: `F:${specFeatureKey(change.featureName)}`,
        name: change.featureName,
        verdict: "suspect-vanished",
        needsHumanDecision: true,
        proof: change.reasonCodes?.join(","),
      });
      uncertainFeatures.add(change.featureName);
    } else if (change.kind === "changed") {
      afterOnly.delete(change.featureName);
      // 异名身份配对：change.featureName 是 AFTER 名，BEFORE 名要一并清掉，否则残留会被误判成疑似消失。
      const beforeName = (change.before as SpecFeature | null)?.name;
      if (beforeName) beforeOnly.delete(beforeName);
      entries.push({ canonicalId: `F:${specFeatureKey(change.featureName)}`, name: change.featureName, verdict: "changed", needsHumanDecision: change.judgment === "uncertain" });
    } else if (change.kind === "uncertain") {
      // diffSpec 对无删除证明的 before-only 功能发 uncertain（判定不出变没变）：按疑似消失进人工队列。
      beforeOnly.delete(change.featureName);
      uncertainFeatures.add(change.featureName);
      entries.push({ canonicalId: `F:${specFeatureKey(change.featureName)}`, name: change.featureName, verdict: "suspect-vanished", needsHumanDecision: true, proof: change.reasonCodes?.join(",") });
    }
  }
  for (const name of afterOnly.keys()) entries.push({ canonicalId: `F:${specFeatureKey(name)}`, name, verdict: "kept", needsHumanDecision: false });
  for (const name of beforeOnly.keys()) {
    entries.push({ canonicalId: `F:${specFeatureKey(name)}`, name, verdict: "suspect-vanished", needsHumanDecision: true, proof: "not_in_diff_but_unmatched" });
  }
  return { entries, changes: outcome.changes, folded: outcome.folded, foldedCount: outcome.folded.length };
}
