export interface BehaviorChangeCopy {
  id: number;
  kind: string;
  entityType: string;
  featureName: string;
  scenarioReference: string;
  summary: string;
  highlightType: string | null;
  evidencePaths: string[];
}

const HIGHLIGHT_ORDER = ["Heads-up", "Pricing", "Limits", "Privacy", "Security", "Access", "Integrations", "Beta", "News"];

/** Shared display ordering for changes. The input collection is never mutated. */
export function publishOrder<T extends BehaviorChangeCopy>(changes: T[]): T[] {
  return [...changes].sort((a, b) => {
    const rankA = a.highlightType ? HIGHLIGHT_ORDER.indexOf(a.highlightType) : HIGHLIGHT_ORDER.length;
    const rankB = b.highlightType ? HIGHLIGHT_ORDER.indexOf(b.highlightType) : HIGHLIGHT_ORDER.length;
    if (rankA !== rankB) return rankA - rankB;
    return a.id - b.id;
  });
}

export function collectEvidencePaths(subject: unknown): string[] {
  if (typeof subject !== "object" || subject === null) return [];
  const scenarios = (subject as { scenarios?: unknown }).scenarios;
  if (!Array.isArray(scenarios)) return [];
  return scenarios.flatMap((scenario) => {
    const evidence = (scenario as { evidence?: unknown }).evidence;
    if (!Array.isArray(evidence)) return [];
    return evidence.map((item) => String((item as { path?: string }).path ?? "")).filter(Boolean);
  });
}

/** Remove internal scenario identifiers from generated display copy, not stored evidence. */
export function stripScenarioRefs(text: string): string {
  let out = text.replace(/[（(]?\s*(?:场景\s*)?(?:EC|ER|HP)-\d+\s*[）)]?\s*/g, "");
  out = out.replace(/涉及场景[。，；]?/g, "").replace(/场景。/g, "。");
  return out.replace(/\s{2,}/g, " ").trim();
}

export type CopyCompletion = (
  messages: Array<{ role: string; content: string }>,
  billing: { runId: number | null; accountId: number | null; chargeComponent: "main" | "platform_shadow"; callKind?: string | null },
) => Promise<string>;
