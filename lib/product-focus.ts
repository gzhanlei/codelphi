import { evidenceItems } from "./evidence";
import { changeGroupLabel } from "./product-overview";
import type { buildProductOverview } from "./product-overview";

type Input = Parameters<typeof buildProductOverview>[0];

function evidenceFromSubject(value: unknown): string[] {
  if (typeof value !== "object" || value === null) return [];
  const evidence = (value as { evidence?: unknown }).evidence;
  return evidenceItems(evidence).map((item) => item.path);
}

export function buildProductFocus(input: Input) {
  const manualChangeScenarios = input.manualChangeScenarios ?? input.scenarios;
  const displayNames = new Map(input.features.map((feature) => [feature.name, feature.displayName || feature.name]));
  const displayName = (name: string) => displayNames.get(name) ?? name;
  const latestRelease = input.releases[0];
  const behaviorChanges = latestRelease ? input.behaviorChanges.filter((change) => change.releaseId === latestRelease.id) : [];
  const changeGroups = new Map<string, {
    releaseId: number;
    featureName: string;
    counts: { added: number; removed: number; changed: number; uncertain: number };
    userImpacts: string[];
    fallbackSummaries: string[];
    evidencePaths: string[];
  }>();
  for (const change of behaviorChanges) {
    const group = changeGroups.get(change.featureName) ?? {
      releaseId: change.releaseId,
      featureName: change.featureName,
      counts: { added: 0, removed: 0, changed: 0, uncertain: 0 },
      userImpacts: [],
      fallbackSummaries: [],
      evidencePaths: [],
    };
    group.counts[change.kind] += 1;
    const userImpact = (input.changes ?? []).find((item) => item.releaseId === change.releaseId && item.featureName === change.featureName && item.userImpact.trim())?.userImpact.trim();
    if (userImpact) group.userImpacts.push(userImpact);
    else if (change.summary.trim()) group.fallbackSummaries.push(change.summary);
    group.evidencePaths.push(...evidenceFromSubject(change.kind === "removed" || change.kind === "uncertain" ? change.before : change.after));
    changeGroups.set(change.featureName, group);
  }
  const releaseChanges = [...changeGroups.values()].map((group) => {
    const summaries = [...new Set(group.userImpacts.length > 0 ? group.userImpacts : group.fallbackSummaries)];
    return {
      id: `release-${group.releaseId}-${group.featureName}`,
      releaseId: group.releaseId,
      featureName: displayName(group.featureName),
      kind: "changed" as const,
      summary: summaries[0] ?? "",
      summaries,
      evidencePaths: [...new Set(group.evidencePaths)],
      groupLabel: changeGroupLabel(group.counts),
    };
  });
  const manualFeatures = latestRelease ? input.features.filter((feature) => feature.lastEditedAt && new Date(feature.lastEditedAt) >= latestRelease.committedAt) : [];
  const manualChanges = latestRelease && manualFeatures.length > 0 ? [{
    id: `manual-${latestRelease.id}`,
    releaseId: latestRelease.id,
    featureName: `${manualFeatures.length} 项产品知识维护`,
    kind: "changed" as const,
    summary: manualFeatures.map((feature) => `${displayName(feature.name)}：${feature.summary}`).join("；"),
    summaries: manualFeatures.map((feature) => `${displayName(feature.name)}：${feature.summary}`),
    evidencePaths: [...new Set(manualFeatures.flatMap((feature) => manualChangeScenarios.filter((scenario) => scenario.featureId === feature.id).flatMap((scenario) => evidenceItems(scenario.evidence).map((item) => item.path))))],
    groupLabel: "人工维护",
  }] : [];

  return { changes: [...manualChanges, ...releaseChanges].slice(0, 5) };
}
