import { describe, expect, it, vi } from "vitest";
import { loadReleaseDeepLink } from "../lib/release-deep-link";
import type { ReleaseChangeCollection } from "../lib/release-change-view";
import type { ReleasePagePayload } from "../lib/release-client";
import type { ReleaseRow } from "../lib/types";

const release = (id: number): ReleaseRow => ({ id, title: `v${id}`, summary: "", sha: `sha${id}`, url: "", committedAt: new Date("2026-11-01"), specVersionId: id });
const collection = (ids: number[]): ReleaseChangeCollection => ({ releases: ids.map(release), changes: [], reviewedChanges: [], behaviorChanges: [], foldedChanges: [], regressionTasks: [] });
const page = (ids: number[], total = 30): ReleasePagePayload => ({ ...collection(ids), total });

describe("release deep-link loading", () => {
  it("loads pages until an unloaded release and its regression anchor exist", async () => {
    const loadPage = vi.fn(async (_slug: string, offset: number) => page(offset === 10 ? [11, 12, 13, 14, 15, 16, 17, 18, 19, 20] : [21, 22, 23, 24, 25, 26, 27, 28, 29, 30]));
    const result = await loadReleaseDeepLink({ hash: "#regression-25", slug: "radar", collection: collection([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), releaseTotal: 30, loadPage });
    expect(loadPage.mock.calls.map((call) => call[1])).toEqual([10, 20]);
    expect(result.targetId).toBe(25);
    expect(result.found).toBe(true);
    expect(result.collection.releases.map((item) => item.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
  });

  it("stops at the last page when the target does not exist", async () => {
    const loadPage = vi.fn(async () => page([]));
    const result = await loadReleaseDeepLink({ hash: "#release-99", slug: "radar", collection: collection([7, 8]), releaseTotal: 12, loadPage });
    expect(loadPage).toHaveBeenCalledTimes(1);
    expect(result.found).toBe(false);
  });

  it("does not fetch for an unrelated or malformed hash", async () => {
    const loadPage = vi.fn();
    const result = await loadReleaseDeepLink({ hash: "#other-25", slug: "radar", collection: collection([7]), releaseTotal: 30, loadPage });
    expect(loadPage).not.toHaveBeenCalled();
    expect(result.targetId).toBeNull();
    expect(result.found).toBe(false);
  });
});
