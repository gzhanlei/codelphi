import { describe, expect, it } from "vitest";
import {
  appendReleasePage,
  forceAllForReleaseHash,
  projectReleaseChanges,
  regressionSummary,
  type ReleaseChangeCollection,
} from "../lib/release-change-view";
import type { RegressionTaskView } from "../lib/regression-task-view";
import type { BehaviorChangeRow, ReleaseRow } from "../lib/types";

const release = (id: number): ReleaseRow => ({ id, title: `v${id}`, summary: "", sha: `sha${id}`, url: "", committedAt: new Date(`2026-11-${String(id).padStart(2, "0")}T00:00:00Z`), specVersionId: id });
const change = (id: number, releaseId: number, highlightType: string | null = null): BehaviorChangeRow => ({ id, releaseId, kind: "changed", entityType: "scenario", featureName: "Login", scenarioReference: `HP-${id}`, summary: `Change ${id}`, highlightType, before: null, after: null });
const task = (taskId: number, releaseId: number, status: RegressionTaskView["status"]): RegressionTaskView => ({ taskId, releaseId, subject: { kind: "scenario", scenarioId: taskId }, status, checkedBy: null, checkedAt: null, skipReason: null, failureNote: null, featureName: "Login", reference: `HP-${taskId}`, primaryChangeId: null, scenarioContext: null, scenarioAction: null, sources: [], reasons: [] });

const collection = (overrides: Partial<ReleaseChangeCollection> = {}): ReleaseChangeCollection => ({
  releases: [release(1), release(2), release(3), release(4)],
  changes: [],
  reviewedChanges: [],
  behaviorChanges: [change(11, 1, "Security"), change(12, 2)],
  foldedChanges: [],
  regressionTasks: [task(21, 2, "pending"), task(22, 3, "failed"), task(23, 4, "passed"), task(24, 99, "pending")],
  ...overrides,
});

describe("release change view", () => {
  it("counts and filters explicitly loaded releases for all three views", () => {
    const input = collection();

    expect(projectReleaseChanges(input, "highlights")).toMatchObject({
      releaseIds: [1],
      counts: { highlights: 1, all: 4, needsRegression: 2 },
      loadedReleaseCount: 4,
    });
    expect(projectReleaseChanges(input, "all").releaseIds).toEqual([1, 2, 3, 4]);
    expect(projectReleaseChanges(input, "needs-regression").releaseIds).toEqual([2, 3]);
  });

  it("does not count tasks or changes belonging only to unloaded releases", () => {
    const input = collection({ releases: [release(1)], behaviorChanges: [], regressionTasks: [task(21, 2, "pending")] });

    expect(projectReleaseChanges(input, "all").counts).toEqual({ highlights: 0, all: 1, needsRegression: 0 });
    expect(projectReleaseChanges(input, "needs-regression").releaseIds).toEqual([]);
  });

  it("appends a page immutably and recomputes the active filter", () => {
    const first = collection({ releases: [release(1)], behaviorChanges: [change(11, 1, "Security")], regressionTasks: [] });
    const page = {
      total: 2,
      releases: [release(2)],
      changes: [],
      reviewedChanges: [],
      behaviorChanges: [change(12, 2)],
      foldedChanges: [],
      regressionTasks: [task(21, 2, "failed")],
    };
    const appended = appendReleasePage(first, page);

    expect(first.releases).toHaveLength(1);
    expect(appended.releases.map((item) => item.id)).toEqual([1, 2]);
    expect(projectReleaseChanges(appended, "needs-regression")).toMatchObject({
      releaseIds: [2],
      counts: { highlights: 1, all: 2, needsRegression: 1 },
    });
  });

  it("forces All only for release and regression deep links", () => {
    expect(forceAllForReleaseHash("#release-12")).toBe(true);
    expect(forceAllForReleaseHash("#regression-12")).toBe(true);
    expect(forceAllForReleaseHash("#feature-12")).toBe(false);
    expect(forceAllForReleaseHash("")).toBe(false);
  });

  it("summarizes pending and failed regression work by release", () => {
    expect(regressionSummary(collection().regressionTasks, 2)).toEqual({ total: 1, pending: 1, failed: 0, passed: 0, skipped: 0 });
    expect(regressionSummary(collection().regressionTasks, 3)).toEqual({ total: 1, pending: 0, failed: 1, passed: 0, skipped: 0 });
    expect(regressionSummary(collection().regressionTasks, 100)).toEqual({ total: 0, pending: 0, failed: 0, passed: 0, skipped: 0 });
  });
});
