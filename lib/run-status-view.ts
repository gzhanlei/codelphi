import { pick, type UiLocale } from "./ui-locale";
import { OVERVIEW_DATA } from "./ui-strings/product";

export type RunStatusKind = "queued" | "running" | "succeeded" | "failed" | "unknown";

export interface RunStatusView {
  kind: RunStatusKind;
  label: string;
}

/** Shared localized run-state projection for product chrome and overview metadata. */
export function projectRunStatus(status: string | undefined, locale: UiLocale = "zh-CN"): RunStatusView {
  if (!status) return { kind: "unknown", label: pick(locale, OVERVIEW_DATA.analysisNone) };
  const labels = {
    queued: OVERVIEW_DATA.analysisQueued,
    running: OVERVIEW_DATA.analysisRunning,
    succeeded: OVERVIEW_DATA.analysisSucceeded,
    failed: OVERVIEW_DATA.analysisFailed,
  } as const;
  const label = labels[status as keyof typeof labels];
  return label
    ? { kind: status as RunStatusKind, label: pick(locale, label) }
    : { kind: "unknown", label: `${pick(locale, OVERVIEW_DATA.analysisStatus)}${status}` };
}
