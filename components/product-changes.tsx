"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ReleaseCard } from "./release-card";
import { loadMoreReleases } from "@/lib/release-client";
import type { ReleasePagePayload } from "@/lib/release-client";
import { loadReleaseDeepLink } from "@/lib/release-deep-link";
import type { RegressionTaskView } from "@/lib/regression-task-view";
import { errorMessage } from "@/lib/error-message";
import { pick, type UiLocale } from "@/lib/ui-locale";
import { PRODUCT_CHANGES as L } from "@/lib/ui-strings/product";
import {
  appendReleasePage,
  forceAllForReleaseHash,
  projectReleaseChanges,
  RELEASE_CHANGE_VIEW,
  type ReleaseChangeCollection,
  type ReleaseChangeFilter,
} from "@/lib/release-change-view";
import type { BehaviorChangeRow, ChangeRow, FoldedBehaviorChangeRow, ReleaseRow } from "@/lib/types";

interface DeepLinkControls {
  setDeepLinkHash: (hash: string) => void;
  setDeepLinkMissing: (missing: boolean) => void;
  setFilterAll: () => void;
  setData: (data: ReleaseChangeCollection) => void;
  setLoading: (loading: boolean) => void;
  setError: (message: string) => void;
  isCurrent: () => boolean;
}

export async function openReleaseDeepLink({ hash, slug, collection, releaseTotal, controls, loadPage, loadErrorLabel = "加载更多发布失败" }: {
  hash: string;
  slug: string;
  collection: ReleaseChangeCollection;
  releaseTotal: number;
  controls: DeepLinkControls;
  loadPage: (slug: string, offset: number) => Promise<ReleasePagePayload>;
  loadErrorLabel?: string;
}) {
  controls.setDeepLinkHash(hash);
  controls.setDeepLinkMissing(false);
  if (forceAllForReleaseHash(hash)) controls.setFilterAll();
  if (!hash) {
    controls.setLoading(false);
    return;
  }
  controls.setLoading(true);
  controls.setError("");
  try {
    const result = await loadReleaseDeepLink({ hash, slug, collection, releaseTotal, loadPage });
    if (!controls.isCurrent()) return;
    controls.setData(result.collection);
    controls.setDeepLinkMissing(result.targetId !== null && !result.found);
  } catch (cause: unknown) {
    if (controls.isCurrent()) controls.setError(errorMessage(cause, loadErrorLabel));
  } finally {
    if (controls.isCurrent()) controls.setLoading(false);
  }
}
const filters: Array<{ key: ReleaseChangeFilter; label: keyof typeof RELEASE_CHANGE_VIEW }> = [
  { key: "highlights", label: "highlights" },
  { key: "all", label: "all" },
  { key: "needs-regression", label: "needsRegression" },
];

export function ProductChanges({ slug, releases: initialReleases, changes: initialChanges, reviewedChanges: initialReviewedChanges = [], behaviorChanges: initialBehaviorChanges, foldedChanges: initialFoldedChanges = [], regressionTasks: initialRegressionTasks = [], releaseTotal = 0, canEdit = false, locale = "zh-CN" }: {
  slug: string;
  releases: ReleaseRow[];
  changes: ChangeRow[];
  reviewedChanges?: ChangeRow[];
  behaviorChanges: BehaviorChangeRow[];
  foldedChanges?: FoldedBehaviorChangeRow[];
  regressionTasks?: RegressionTaskView[];
  releaseTotal?: number;
  canEdit?: boolean;
  locale?: UiLocale;
}) {
  const [data, setData] = useState<ReleaseChangeCollection>(() => ({
    releases: initialReleases,
    changes: initialChanges,
    reviewedChanges: initialReviewedChanges,
    behaviorChanges: initialBehaviorChanges,
    foldedChanges: initialFoldedChanges,
    regressionTasks: initialRegressionTasks,
  }));
  const [filter, setFilter] = useState<ReleaseChangeFilter>("highlights");
  const [deepLinkHash, setDeepLinkHash] = useState("");
  const [deepLinkMissing, setDeepLinkMissing] = useState(false);
  const [loading, setLoading] = useState(false);
  const dataRef = useRef(data);
  dataRef.current = data;
  const deepLinkRequest = useRef(0);
  const [error, setError] = useState("");
  const projection = useMemo(() => projectReleaseChanges(data, filter), [data, filter]);
  const hasMore = data.releases.length < releaseTotal;

  useEffect(() => {
    let active = true;
    const openDeepLink = async () => {
      const hash = window.location.hash;
      const requestId = ++deepLinkRequest.current;
      await openReleaseDeepLink({
        hash,
        slug,
        collection: dataRef.current,
        releaseTotal,
        controls: {
          setDeepLinkHash,
          setDeepLinkMissing,
          setFilterAll: () => setFilter("all"),
          setData,
          setLoading,
          setError,
          isCurrent: () => active && requestId === deepLinkRequest.current,
        },
        loadPage: loadMoreReleases,
        loadErrorLabel: pick(locale, L.loadError),
      });
    };
    void openDeepLink();
    window.addEventListener("hashchange", openDeepLink);
    return () => {
      active = false;
      window.removeEventListener("hashchange", openDeepLink);
    };
  }, [slug, releaseTotal, locale, L]);

  const loadMore = async () => {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      // Filtering is deliberately client-side: every page uses the same unfiltered offset API.
      const page = await loadMoreReleases(slug, data.releases.length);
      setData((current) => appendReleasePage(current, page));
    } catch (cause: unknown) {
      setError(errorMessage(cause, pick(locale, L.loadError)));
    } finally {
      setLoading(false);
    }
  };

  if (data.releases.length === 0 && !hasMore) {
    return <div className="empty-state"><strong>{pick(locale, L.emptyTitle)}</strong><p>{pick(locale, L.emptyBody)}</p></div>;
  }

  const counts = {
    highlights: projection.counts.highlights,
    all: projection.counts.all,
    "needs-regression": projection.counts.needsRegression,
  };

  return (
    <div className="release-list">
      <div className="release-list-head">
        <a className="overview-text-link" href={`/api/products/${slug}/progress-summary?days=30`}>{pick(locale, L.exportIndex)}</a>
      </div>
      <nav className="release-filters" aria-label={pick(locale, RELEASE_CHANGE_VIEW.filtersAria)}>
        {filters.map(({ key, label }) => (
          <button className={filter === key ? "release-filter active" : "release-filter"} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} key={key}>
            {pick(locale, RELEASE_CHANGE_VIEW[label])}<span>{counts[key]}</span>
          </button>
        ))}
      </nav>
      <p className="release-filter-scope">{pick(locale, RELEASE_CHANGE_VIEW.loadedScope).replace("{count}", String(projection.loadedReleaseCount))}</p>
      {deepLinkMissing ? <p className="overview-note" role="status">{pick(locale, RELEASE_CHANGE_VIEW.deepLinkNotFound)}</p> : null}
      {projection.releases.map((release, index) => <ReleaseCard
        slug={slug}
        release={release}
        changes={data.changes.filter((change) => change.releaseId === release.id)}
        reviewedChanges={data.reviewedChanges.filter((change) => change.releaseId === release.id)}
        behaviorChanges={data.behaviorChanges.filter((change) => change.releaseId === release.id)}
        foldedChanges={data.foldedChanges.filter((change) => change.releaseId === release.id)}
        tasks={data.regressionTasks.filter((task) => task.releaseId === release.id)}
        canEdit={canEdit}
        defaultOpen={index === 0}
        deepLinkHash={deepLinkHash}
        locale={locale}
        key={release.id}
      />)}
      {data.releases.length > 0 && projection.releases.length === 0 ? (
        <div className="empty-state release-filter-empty">
          <p>{pick(locale, RELEASE_CHANGE_VIEW.emptyFilter)}</p>
          <button className="secondary-button" type="button" onClick={() => setFilter("all")}>{pick(locale, RELEASE_CHANGE_VIEW.showAll)}</button>
        </div>
      ) : null}
      {hasMore ? (
        <div className="release-load-more">
          <button className="secondary-button" type="button" onClick={() => void loadMore()} disabled={loading}>
            {loading ? pick(locale, L.loading) : pick(locale, L.loadMore).replace("{count}", String(releaseTotal - data.releases.length))}
          </button>
        </div>
      ) : null}
      {error ? <p className="overview-error" role="alert">{error}</p> : null}
    </div>
  );
}
