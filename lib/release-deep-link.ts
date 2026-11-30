import { appendReleasePage, type ReleaseChangeCollection } from "./release-change-view";
import type { ReleasePagePayload } from "./release-client";

export function releaseIdFromHash(hash: string): number | null {
  const match = /^#(?:release|regression)-(\d+)$/.exec(hash);
  return match ? Number(match[1]) : null;
}

/** Load pages only until the shared release anchor exists, or all pages are exhausted. */
export async function loadReleaseDeepLink({ hash, slug, collection, releaseTotal, loadPage }: {
  hash: string;
  slug: string;
  collection: ReleaseChangeCollection;
  releaseTotal: number;
  loadPage: (slug: string, offset: number) => Promise<ReleasePagePayload>;
}): Promise<{ collection: ReleaseChangeCollection; targetId: number | null; found: boolean }> {
  const targetId = releaseIdFromHash(hash);
  if (targetId === null) return { collection, targetId: null, found: false };
  let next = collection;
  const hasTarget = () => next.releases.some((release) => release.id === targetId);
  while (!hasTarget() && next.releases.length < releaseTotal) {
    const page = await loadPage(slug, next.releases.length);
    if (page.releases.length === 0) break;
    next = appendReleasePage(next, page);
  }
  return { collection: next, targetId, found: hasTarget() };
}
