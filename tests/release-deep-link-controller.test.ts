import { describe, expect, it, vi } from "vitest";
import { openReleaseDeepLink } from "../components/product-changes";
import type { ReleaseChangeCollection } from "../lib/release-change-view";
import type { ReleasePagePayload } from "../lib/release-client";

const collection: ReleaseChangeCollection = { releases: [], changes: [], reviewedChanges: [], behaviorChanges: [], foldedChanges: [], regressionTasks: [] };

describe("release deep-link controller", () => {
  it("clears loading when the hash is removed while a request is pending", async () => {
    let resolvePage!: (page: ReleasePagePayload) => void;
    const loadPage = vi.fn(() => new Promise<ReleasePagePayload>((resolve) => { resolvePage = resolve; }));
    let current = true;
    const setLoading = vi.fn();
    const setData = vi.fn();
    const controls = {
      setDeepLinkHash: vi.fn(),
      setDeepLinkMissing: vi.fn(),
      setFilterAll: vi.fn(),
      setData,
      setLoading,
      setError: vi.fn(),
      isCurrent: () => current,
    };
    const pending = openReleaseDeepLink({ hash: "#release-25", slug: "radar", collection, releaseTotal: 30, controls, loadPage });
    expect(setLoading).toHaveBeenLastCalledWith(true);

    current = false;
    await openReleaseDeepLink({ hash: "", slug: "radar", collection, releaseTotal: 30, controls, loadPage });
    expect(setLoading).toHaveBeenLastCalledWith(false);

    resolvePage({ total: 30, releases: [], changes: [], reviewedChanges: [], behaviorChanges: [], foldedChanges: [], regressionTasks: [] });
    await pending;
    expect(setData).not.toHaveBeenCalled();
    expect(setLoading).toHaveBeenLastCalledWith(false);
  });
});
