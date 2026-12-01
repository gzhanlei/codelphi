"use client";

import { useEffect, useState } from "react";
import type { UiLocale } from "@/lib/ui-locale";
import { pick } from "@/lib/ui-locale";
import { KNOWLEDGE_HEALTH } from "@/lib/ui-strings/product";
import { errorMessage } from "@/lib/error-message";
import type { KnowledgeHealthReport } from "@/lib/knowledge-health";

/** 知识健康面板：只展示回归四态与维护分布，无综合分。 */
export function KnowledgeHealthPanel({ slug, locale = "zh-CN" }: { slug: string; locale?: UiLocale }) {
  const [report, setReport] = useState<KnowledgeHealthReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/products/${slug}/knowledge-health`, { cache: "no-store" });
        if (!response.ok) throw new Error((await response.json() as { error?: string }).error ?? pick(locale, KNOWLEDGE_HEALTH.loadFailed));
        if (!cancelled) setReport((await response.json() as { report: KnowledgeHealthReport }).report);
      } catch (cause: unknown) {
        if (!cancelled) setFailed(errorMessage(cause, pick(locale, KNOWLEDGE_HEALTH.loadFailed)));
      }
    })();
    return () => { cancelled = true; };
  }, [slug, locale]);

  if (failed) return null;
  if (!report) return null;

  return (
    <section className="overview-panel knowledge-health-panel">
      <div className="overview-panel-heading"><h2>{pick(locale, KNOWLEDGE_HEALTH.heading)}</h2></div>
      <p>{pick(locale, KNOWLEDGE_HEALTH.intro)}</p>
      <div className="stats-grid">
        <div className="stat-card"><span>{pick(locale, KNOWLEDGE_HEALTH.regressionLabel)}</span><strong>{report.regression.passed}/{report.regression.total}</strong><small>{pick(locale, KNOWLEDGE_HEALTH.regressionUnit).replace("{passed}", String(report.regression.passed)).replace("{failed}", String(report.regression.failed)).replace("{skipped}", String(report.regression.skipped)).replace("{pending}", String(report.regression.pending))}</small></div>
      </div>
      {report.maintenance.length > 0 ? (
        <div className="health-maintenance">
          <h3>{pick(locale, KNOWLEDGE_HEALTH.maintenanceHeading).replace("{days}", String(report.maintenanceWindowDays))}</h3>
          {report.maintenance.map((entry) => (
            <div className="health-maintenance-row" key={entry.editor}><span>{entry.editor}</span><span>{pick(locale, KNOWLEDGE_HEALTH.maintenanceEdits).replace("{count}", String(entry.edits))}</span></div>
          ))}
          {report.unattributedEdits > 0 ? <p className="overview-note">{pick(locale, KNOWLEDGE_HEALTH.maintenanceUnattributed).replace("{count}", String(report.unattributedEdits))}</p> : null}
          <p className="overview-note">{pick(locale, KNOWLEDGE_HEALTH.maintenanceDisclaimer)}</p>
        </div>
      ) : null}
    </section>
  );
}
