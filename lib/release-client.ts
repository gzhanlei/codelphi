import type { RegressionTaskView } from "./regression-task-view";
import type { BehaviorChangeRow, ChangeRow, FoldedBehaviorChangeRow, ReleaseRow } from "./types";

/** 发布变化列表的分页大小：首屏与每次「加载更多」各取一页。 */
export const RELEASE_PAGE_SIZE = 10;

/** 分页接口只发布行 + 行级统计（懒加载）；列表字段保留为空数组以维持同构，明细走 loadReleaseDetail。 */
export interface ReleasePagePayload {
  total: number;
  releases: ReleaseRow[];
  changes: ChangeRow[];
  behaviorChanges: BehaviorChangeRow[];
  reviewedChanges: ChangeRow[];
  foldedChanges: FoldedBehaviorChangeRow[];
  regressionTasks: RegressionTaskView[];
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** 发布变化页的「加载更多」：按 offset 取下一页（行级统计在服务端聚合）。 */
export async function loadMoreReleases(slug: string, offset: number, fetcher: Fetcher = fetch): Promise<ReleasePagePayload> {
  const response = await fetcher(`/api/products/${slug}/releases?offset=${offset}&limit=${RELEASE_PAGE_SIZE}`, { cache: "no-store" });
  const data = await response.json() as ReleasePagePayload & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "加载更多发布失败");
  return data;
}

/** 展开发布卡时按发布拉取明细（列表/折叠差异/回归任务，服务端已完成证据与改名装饰）。 */
export async function loadReleaseDetail(slug: string, releaseId: number, fetcher: Fetcher = fetch): Promise<ReleasePagePayload> {
  const response = await fetcher(`/api/products/${slug}/releases?release=${releaseId}`, { cache: "no-store" });
  const data = await response.json() as ReleasePagePayload & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "发布明细加载失败");
  return data;
}
