import { pick, type UiLocale } from "@/lib/ui-locale";
import type { buildProductFocus } from "@/lib/product-focus";

const COPY = {
  changesTitle: { "zh-CN": "最近重要变化", en: "Important recent changes" },
  changesNotice: { "zh-CN": "含 AI 提取的候选变化，请结合证据判断", en: "Includes AI-extracted candidates; use the linked evidence to assess them" },
  noChanges: { "zh-CN": "暂无重要变化", en: "No important changes yet" },
} as const;

export function ProductFocus({ data, locale = "zh-CN" }: { data: ReturnType<typeof buildProductFocus>; locale?: UiLocale }) {
  return (
    <div className="product-focus">
      <section className="overview-panel">
        <div className="overview-panel-heading"><h2>{pick(locale, COPY.changesTitle)}</h2></div>
        {data.changes.length > 0 ? <p className="overview-note">{pick(locale, COPY.changesNotice)}</p> : null}
        {data.changes.length === 0 ? <p className="overview-note">{pick(locale, COPY.noChanges)}</p> : data.changes.map((change) => (
          <details className="impact-item" key={change.id}>
            <summary><strong>{change.featureName}</strong> · {change.groupLabel}</summary>
            {change.summaries.map((summary) => <p key={summary}>{summary}</p>)}
            {change.evidencePaths.length > 0 ? <p>证据：{[...new Set(change.evidencePaths)].join("、")}</p> : null}
          </details>
        ))}
      </section>
    </div>
  );
}
