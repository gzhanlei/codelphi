"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import type { UiLocale } from "@/lib/ui-locale";
import { pick } from "@/lib/ui-locale";
import { RELEASE_CARD } from "@/lib/ui-strings/product";
import { formatDateIn } from "@/lib/format";
import type { BehaviorChangeRow, ChangeRow, FoldedBehaviorChangeRow, ReleaseRow } from "@/lib/types";
import { hitTypeLabel, regressionStatusLabel, type RegressionTaskStatus, type RegressionTaskView } from "@/lib/regression-task-view";
import { regressionSummary, RELEASE_CHANGE_VIEW } from "@/lib/release-change-view";
import { errorMessage } from "@/lib/error-message";
import { BehaviorChangeItem } from "./behavior-change-item";
import { ChangeItem } from "./change-item";
import { useDemoGuard } from "./demo-mode";

function QuietRelease({ specVersionId, locale = "zh-CN" }: { specVersionId: number | null; locale?: UiLocale }) {
  return specVersionId
    ? <p className="quiet-release">{pick(locale, RELEASE_CARD.quietRelease)}</p>
    : null;
}

function ReasonTags({ task, locale = "zh-CN" }: { task: RegressionTaskView; locale?: UiLocale }) {
  const tags = task.reasons.filter((reason) => reason.hitType !== "behavior_change");
  const extra = task.sources.length > 1 ? [<span className="regression-reason" key="sources">{pick(locale, RELEASE_CARD.fromChanges).replace("{count}", String(task.sources.length))}</span>] : [];
  if (tags.length === 0 && extra.length === 0) return null;
  return (
    <span className="regression-reasons">
      {extra}
      {tags.map((reason, index) => (
        <span className="regression-reason" key={index} title={reason.matchedPath ?? undefined}>
          {hitTypeLabel(reason.hitType, locale)}
          {reason.matchedPath ? <code>{reason.matchedPath}</code> : null}
        </span>
      ))}
    </span>
  );
}

function RegressionChecklist({ slug, release, changes, tasks, canEdit, open = false, loaded = true, loading = false, detailError = "", onExpand, locale = "zh-CN" }: {
  slug: string;
  release: ReleaseRow;
  changes: BehaviorChangeRow[];
  tasks: RegressionTaskView[];
  canEdit: boolean;
  open?: boolean;
  /** 懒加载：本发布明细是否已取回；未取回时只画骨架与加载占位。 */
  loaded?: boolean;
  loading?: boolean;
  detailError?: string;
  onExpand?: () => void;
  locale?: UiLocale;
}) {
  const router = useRouter();
  const guard = useDemoGuard();
  const [error, setError] = useState("");

  const save = async (taskId: number, status: RegressionTaskStatus, note?: string) => {
    if (guard()) return;
    setError("");
    try {
      const response = await fetch(`/api/products/${slug}/regression-tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          releaseId: release.id,
          taskId,
          status,
          ...(status === "skipped" && note !== undefined ? { skipReason: note } : {}),
          ...(status === "failed" && note !== undefined ? { failureNote: note } : {}),
        }),
      });
      if (!response.ok) {
        const data = await response.json() as { error?: string };
        throw new Error(data.error ?? pick(locale, RELEASE_CARD.saveFailed));
      }
      router.refresh();
    } catch (cause: unknown) {
      setError(errorMessage(cause, pick(locale, RELEASE_CARD.saveFailed)));
    }
  };

  const changeById = new Map(changes.map((change) => [change.id, change]));
  const byFeature = new Map<string, RegressionTaskView[]>();
  for (const task of tasks) {
    const list = byFeature.get(task.featureName) ?? [];
    list.push(task);
    byFeature.set(task.featureName, list);
  }

  const statuses: RegressionTaskStatus[] = ["pending", "passed", "failed", "skipped"];

  return (
    <details className="behavior-section regression-section" id={`regression-${release.id}`} open={open} onToggle={(event) => { if (event.currentTarget.open) onExpand?.(); }}>
      <summary><h3>
        {pick(locale, RELEASE_CARD.regressionHeading)}
        <a className="overview-text-link" href={`/api/products/${slug}/releases/${release.id}/regression`}>{pick(locale, RELEASE_CARD.exportMarkdown)}</a>
      </h3></summary>
      {!loaded ? (
        <p className={detailError ? "overview-error" : "overview-note"} role="status">{detailError || pick(locale, RELEASE_CARD.loadingDetail)}</p>
      ) : [...byFeature.entries()].map(([featureName, featureTasks]) => (
        <div className="regression-feature" key={featureName}>
          <h4>{featureName}</h4>
          {featureTasks.map((task) => {
            const primary = task.primaryChangeId !== null ? changeById.get(task.primaryChangeId) : undefined;
            const subjectRef = task.reference ?? pick(locale, RELEASE_CARD.scenarioRef).replace("{id}", String(task.subject.kind === "scenario" ? task.subject.scenarioId : ""));
            return (
              <div className="regression-item" key={task.taskId}>
                {primary ? <BehaviorChangeItem change={primary} /> : (
                  <div className="change-item">
                    <strong>{subjectRef}</strong>
                    <span className="regression-impact-hint">{pick(locale, RELEASE_CARD.impactHint)}</span>
                  </div>
                )}
                <div className="regression-controls">
                  <ReasonTags task={task} locale={locale} />
                  {canEdit ? <select
                    aria-label={pick(locale, RELEASE_CARD.statusAria).replace("{feature}", featureName).replace("{reference}", task.reference ?? "")}
                    className={`regression-status ${task.status}`}
                    value={task.status}
                    onChange={(event) => void save(task.taskId, event.target.value as RegressionTaskStatus)}
                  >
                    {statuses.map((value) => (
                      <option key={value} value={value}>{regressionStatusLabel(value, locale)}</option>
                    ))}
                  </select> : <span className={`regression-status ${task.status}`}>{regressionStatusLabel(task.status, locale)}</span>}
                  {canEdit && task.status === "skipped" ? (
                    <input
                      className="regression-note"
                      placeholder={pick(locale, RELEASE_CARD.skipPlaceholder)}
                      defaultValue={task.skipReason ?? ""}
                      aria-label={pick(locale, RELEASE_CARD.skipAria).replace("{feature}", featureName).replace("{reference}", task.reference ?? "")}
                      onBlur={(event) => {
                        if ((task.skipReason ?? "") !== event.target.value) void save(task.taskId, "skipped", event.target.value);
                      }}
                    />
                  ) : null}
                  {canEdit && task.status === "failed" ? (
                    <input
                      className="regression-note"
                      placeholder={pick(locale, RELEASE_CARD.failPlaceholder)}
                      defaultValue={task.failureNote ?? ""}
                      aria-label={pick(locale, RELEASE_CARD.failAria).replace("{feature}", featureName).replace("{reference}", task.reference ?? "")}
                      onBlur={(event) => {
                        if ((task.failureNote ?? "") !== event.target.value) void save(task.taskId, "failed", event.target.value);
                      }}
                    />
                  ) : null}
                  {task.status !== "pending" && task.checkedBy ? <span className="regression-checked-by">{pick(locale, RELEASE_CARD.markedBy).replace("{name}", task.checkedBy)}</span> : null}
                </div>
              </div>
            );
          })}
        </div>
      ))}
      {error ? <p className="description-dialog-error" role="alert">{error}</p> : null}
    </details>
  );
}

function BehaviorList({ slug, release, changes, tasks, canEdit, open, loaded, loading, detailError, onExpand, locale = "zh-CN" }: {
  slug: string;
  release: ReleaseRow;
  changes: BehaviorChangeRow[];
  tasks: RegressionTaskView[];
  canEdit: boolean;
  open: boolean;
  loaded?: boolean;
  loading?: boolean;
  detailError?: string;
  onExpand?: () => void;
  locale?: UiLocale;
}) {
  const stats = release.stats;
  // 懒加载：回归区骨架按行级标志画（tasks 未取回时也要有落点）；安静判定按统计，回退已加载行。
  const hasTasks = tasks.length > 0 || (stats?.hasRegressionTasks ?? false);
  if (hasTasks) return <RegressionChecklist slug={slug} release={release} changes={changes} tasks={tasks} canEdit={canEdit} open={open} loaded={loaded} loading={loading} detailError={detailError} onExpand={onExpand} locale={locale} />;
  const noBehavior = stats ? stats.behaviorCount === 0 : changes.length === 0;
  return noBehavior ? <QuietRelease specVersionId={release.specVersionId} locale={locale} /> : null;
}

function AiChangeList({ changes, locale = "zh-CN" }: { changes: ChangeRow[]; locale?: UiLocale }) {
  if (changes.length === 0) return null;
  return <div className="ai-change-section"><h3>{pick(locale, RELEASE_CARD.aiChangeHeading)}</h3>{changes.map((change) => <ChangeItem change={change} key={change.id} />)}</div>;
}

function TechnicalBehaviorList({ changes, locale = "zh-CN" }: { changes: BehaviorChangeRow[]; locale?: UiLocale }) {
  if (changes.length === 0) return null;
  return <div className="behavior-section technical-behavior-section"><h3>{pick(locale, RELEASE_CHANGE_VIEW.behaviorHeading)}</h3>{changes.map((change) => <BehaviorChangeItem change={change} key={change.id} />)}</div>;
}

export function ReleaseCard({ slug, release, changes, reviewedChanges = [], behaviorChanges, foldedChanges = [], tasks = [], canEdit = false, defaultOpen = false, deepLinkHash = "", detailLoaded = true, detailLoading = false, detailError = "", onExpand, locale = "zh-CN" }: {
  slug: string;
  release: ReleaseRow;
  changes: ChangeRow[];
  reviewedChanges?: ChangeRow[];
  behaviorChanges: BehaviorChangeRow[];
  foldedChanges?: FoldedBehaviorChangeRow[];
  tasks?: RegressionTaskView[];
  canEdit?: boolean;
  defaultOpen?: boolean;
  /** Current URL hash supplied by ProductChanges after hydration/hash navigation. */
  deepLinkHash?: string;
  /** 懒加载：本发布明细是否已取回（首屏默认展开的最新发布由服务端随页下发，视为已取回）。 */
  detailLoaded?: boolean;
  detailLoading?: boolean;
  detailError?: string;
  /** 任一披露块展开时触发一次明细拉取；父组件按 releaseId 去重。 */
  onExpand?: () => void;
  locale?: UiLocale;
}) {
  const releaseChanges = changes.filter((change) => change.releaseId === release.id);
  const releaseReviewedChanges = reviewedChanges.filter((change) => change.releaseId === release.id);
  // Both entry points open the technical details; the checklist itself remains outside that disclosure.
  const openByHash = deepLinkHash === `#release-${release.id}` || deepLinkHash === `#regression-${release.id}`;
  const sectionRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!openByHash) return;
    const target = document.getElementById(deepLinkHash.slice(1)) ?? sectionRef.current;
    target?.scrollIntoView({ block: "start" });
  }, [deepLinkHash, openByHash]);
  const releaseBehaviorChanges = behaviorChanges.filter((change) => change.releaseId === release.id);
  const releaseFolded = foldedChanges.filter((change) => change.releaseId === release.id);
  const releaseTasks = tasks.filter((task) => task.releaseId === release.id);
  const stats = release.stats;
  // 折叠态也要显示计数与回归摘要：优先行级统计，stats 缺失（旧载荷兜底）回退已加载行。
  const behaviorCount = stats?.behaviorCount ?? releaseBehaviorChanges.length;
  const notesCount = stats?.notesCount ?? (releaseChanges.length + releaseReviewedChanges.length);
  const foldedCount = stats?.foldedCount ?? releaseFolded.length;
  const regression = stats
    ? { total: stats.regressionTotal, pending: stats.regressionPending, failed: stats.regressionFailed }
    : regressionSummary(releaseTasks, release.id);
  const isOpen = defaultOpen || openByHash;
  const hasDetails = behaviorCount > 0 || notesCount > 0;
  // 明细已取回（或首屏随页下发）才渲染列表；否则披露块里显示加载/错误占位。
  const detailVisible = detailLoaded || releaseBehaviorChanges.length > 0 || releaseChanges.length > 0 || releaseReviewedChanges.length > 0;
  const expandDetail = () => onExpand?.();
  // 深链/翻页后卡片带着 open=true 挂载，不发生 toggle 事件，这里补一次拉取。
  const mountFetchDone = useRef(false);
  useEffect(() => {
    if (!openByHash || detailLoaded || mountFetchDone.current) return;
    mountFetchDone.current = true;
    expandDetail();
  }, [openByHash, detailLoaded]);
  const onExpandToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    if (event.currentTarget.open) expandDetail();
  };
  const detailPlaceholder = !detailVisible ? (
    detailError
      ? <p className="overview-error" role="alert">{detailError}</p>
      : <p className="overview-note" role="status">{pick(locale, RELEASE_CARD.loadingDetail)}</p>
  ) : null;
  return (
    <section className="release-card" id={`release-${release.id}`} ref={sectionRef}>
      <div className="release-header">
        <div>
          <time>{formatDateIn(locale, release.committedAt, { dateStyle: "long" })}</time><h2>{release.title}</h2>
          {release.provenance
            ? <span className="release-provenance">{"entry" in release.provenance ? pick(locale, RELEASE_CARD.importedSnapshot) : pick(locale, RELEASE_CARD.clientAnalysis).replace("{model}", release.provenance.model)}</span>
            : null}
        </div>
        {/* 仓库只存在于租户自己的机器上时没有可以点开的地址，就不放链接。 */}
        {release.url
          ? <a href={release.url} target="_blank" rel="noreferrer"><code>{release.sha.slice(0, 7)}</code> ↗</a>
          : <code>{release.sha.slice(0, 7)}</code>}
      </div>
      <p className="release-summary">{release.summary}</p>
      {regression.total > 0 ? (
        <a className="release-regression-summary" href={`#regression-${release.id}`}>
          {pick(locale, RELEASE_CHANGE_VIEW.regressionSummary)
            .replace("{total}", String(regression.total))
            .replace("{pending}", String(regression.pending))
            .replace("{failed}", String(regression.failed))}
        </a>
      ) : null}
      {hasDetails ? (
        <details className="release-details" open={isOpen} onToggle={onExpandToggle}>
          <summary>
            <span>{pick(locale, RELEASE_CARD.detailsSummary).replace("{behavior}", String(behaviorCount)).replace("{notes}", String(notesCount))}</span>
            <span className="release-details-toggle">{isOpen ? pick(locale, RELEASE_CARD.collapse) : pick(locale, RELEASE_CARD.expand)}</span>
          </summary>
          {detailPlaceholder}
          {detailVisible ? (
            <>
              <TechnicalBehaviorList changes={releaseBehaviorChanges} locale={locale} />
              <AiChangeList changes={[...releaseChanges, ...releaseReviewedChanges]} locale={locale} />
            </>
          ) : null}
        </details>
      ) : null}
      <BehaviorList slug={slug} release={release} changes={releaseBehaviorChanges} tasks={releaseTasks} canEdit={canEdit} open={isOpen} loaded={detailLoaded} loading={detailLoading} detailError={detailError} onExpand={expandDetail} locale={locale} />
      {foldedCount > 0 ? (
        <details className="release-details folded-changes" onToggle={onExpandToggle}>
          <summary>
            <span>{pick(locale, RELEASE_CARD.foldedSummary).replace("{count}", String(foldedCount))}</span>
            <span className="release-details-toggle">{pick(locale, RELEASE_CARD.expand)}</span>
          </summary>
          {detailPlaceholder}
          {detailVisible ? releaseFolded.map((change) => <BehaviorChangeItem change={change} key={change.id} />) : null}
        </details>
      ) : null}
    </section>
  );
}
