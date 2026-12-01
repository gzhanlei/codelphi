import type { RegressionTaskView } from "./regression-task-view";
import type { ReleasePagePayload } from "./release-client";
import type { LocaleEntry } from "./ui-locale";
import type { BehaviorChangeRow, ChangeRow, FoldedBehaviorChangeRow, ReleaseRow } from "./types";

export type ReleaseChangeFilter = "highlights" | "all" | "needs-regression";

export interface ReleaseChangeCollection {
  releases: ReleaseRow[];
  changes: ChangeRow[];
  reviewedChanges: ChangeRow[];
  behaviorChanges: BehaviorChangeRow[];
  foldedChanges: FoldedBehaviorChangeRow[];
  regressionTasks: RegressionTaskView[];
}

export interface ReleaseChangeCounts {
  highlights: number;
  all: number;
  needsRegression: number;
}

export interface ReleaseChangeProjection {
  releases: ReleaseRow[];
  releaseIds: number[];
  counts: ReleaseChangeCounts;
  loadedReleaseCount: number;
}

const needsRegression = (task: RegressionTaskView) => task.status === "pending" || task.status === "failed";

/** 懒加载下筛选走行级统计标志；stats 缺失（旧载荷/首屏最新发布）时回退按已加载条目推导，口径不变。 */
function releaseIsHighlighted(release: ReleaseRow, behaviorChanges: BehaviorChangeRow[]): boolean {
  if (release.stats) return release.stats.hasHighlight;
  return behaviorChanges.some((change) => change.releaseId === release.id && Boolean(change.highlightType));
}

function releaseNeedsRegression(release: ReleaseRow, regressionTasks: RegressionTaskView[]): boolean {
  if (release.stats) return release.stats.regressionPending > 0 || release.stats.regressionFailed > 0;
  return regressionTasks.some((task) => task.releaseId === release.id && needsRegression(task));
}

/** Filter whole releases; card contents stay intact and all counts use loaded rows only. */
export function projectReleaseChanges(input: Pick<ReleaseChangeCollection, "releases" | "behaviorChanges" | "regressionTasks">, filter: ReleaseChangeFilter): ReleaseChangeProjection {
  const counts = { highlights: 0, all: input.releases.length, needsRegression: 0 };
  const releases = input.releases.filter((release) => {
    const hasHighlight = releaseIsHighlighted(release, input.behaviorChanges);
    const hasRegression = releaseNeedsRegression(release, input.regressionTasks);
    if (hasHighlight) counts.highlights += 1;
    if (hasRegression) counts.needsRegression += 1;
    return filter === "all" || (filter === "highlights" ? hasHighlight : hasRegression);
  });

  return {
    releases,
    releaseIds: releases.map((release) => release.id),
    counts,
    loadedReleaseCount: input.releases.length,
  };
}

/** Append every collection from the same server page as one immutable snapshot. */
export function appendReleasePage(current: ReleaseChangeCollection, page: ReleasePagePayload): ReleaseChangeCollection {
  return {
    releases: [...current.releases, ...page.releases],
    changes: [...current.changes, ...page.changes],
    reviewedChanges: [...current.reviewedChanges, ...page.reviewedChanges],
    behaviorChanges: [...current.behaviorChanges, ...page.behaviorChanges],
    foldedChanges: [...current.foldedChanges, ...page.foldedChanges],
    regressionTasks: [...current.regressionTasks, ...page.regressionTasks],
  };
}

/** 懒加载展开后合并单发布明细：该发布的旧行（若有）整组替换，其余发布不受影响。 */
export function mergeReleaseDetail(current: ReleaseChangeCollection, detail: ReleasePagePayload): ReleaseChangeCollection {
  const releasedId = detail.releases[0]?.id;
  const dropRelease = <T extends { releaseId: number }>(rows: T[]): T[] => rows.filter((row) => row.releaseId !== releasedId);
  return {
    releases: current.releases.map((release) => (release.id === releasedId && detail.releases[0] ? detail.releases[0] : release)),
    changes: [...dropRelease(current.changes), ...detail.changes],
    reviewedChanges: [...dropRelease(current.reviewedChanges), ...detail.reviewedChanges],
    behaviorChanges: [...dropRelease(current.behaviorChanges), ...detail.behaviorChanges],
    foldedChanges: [...dropRelease(current.foldedChanges), ...detail.foldedChanges],
    regressionTasks: [...dropRelease(current.regressionTasks), ...detail.regressionTasks],
  };
}

export function forceAllForReleaseHash(hash: string): boolean {
  return /^#(?:release|regression)-\d+$/.test(hash);
}

export function regressionSummary(tasks: RegressionTaskView[], releaseId: number) {
  const summary = { total: 0, pending: 0, failed: 0, passed: 0, skipped: 0 };
  for (const task of tasks) {
    if (task.releaseId !== releaseId) continue;
    summary.total += 1;
    summary[task.status] += 1;
  }
  return summary;
}

export const RELEASE_CHANGE_VIEW = {
  filtersAria: { "zh-CN": "发布变化筛选", en: "Filter release changes" },
  highlights: { "zh-CN": "精选变化", en: "Highlights" },
  all: { "zh-CN": "全部", en: "All" },
  needsRegression: { "zh-CN": "待回归", en: "Needs regression" },
  loadedScope: { "zh-CN": "筛选计数仅统计已加载的 {count} 个发布", en: "Counts cover {count} loaded releases only" },
  emptyFilter: { "zh-CN": "当前筛选没有匹配的发布", en: "No releases match this filter" },
  showAll: { "zh-CN": "显示全部", en: "Show all" },
  deepLinkNotFound: { "zh-CN": "这个链接没有找到对应发布；已显示当前已加载的全部发布。", en: "No matching release was found for this link; all currently loaded releases are shown." },
  regressionSummary: {
    "zh-CN": "回归 {total} 项 · 待验证 {pending} · 未通过 {failed}",
    en: "{total} regression checks · {pending} pending · {failed} failed",
  },
  behaviorHeading: { "zh-CN": "行为变化", en: "Behavior changes" },
} satisfies Record<string, LocaleEntry>;
