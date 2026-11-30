import { AppShell } from "@/components/app-shell";
import { currentOrganization } from "@/lib/organizations";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { requireSessionUser } from "@/lib/session";
import { buildCostReport } from "@/lib/billing/cost-observability";
import { getDb } from "@/lib/db";
import { resolveUiLocale } from "@/lib/ui-locale-server";
import { formatDateTimeIn } from "@/lib/format";
import { pick, type UiLocale } from "@/lib/ui-locale";
import { ADMIN_COSTS as L } from "@/lib/ui-strings/admin";

export const dynamic = "force-dynamic";

interface CostSearchParams {
  days?: string;
  workspace?: string;
  product?: string;
}

interface RunAttribution {
  runId: number;
  productName: string;
  productSlug: string;
  organizationName: string;
  organizationSlug: string;
}

function money(value: number) {
  return `¥${value.toFixed(4)}`;
}

function text(locale: UiLocale, entry: (typeof L)[keyof typeof L], values: Record<string, string> = {}) {
  return Object.entries(values).reduce((value, [key, replacement]) => value.replace(`{${key}}`, replacement), pick(locale, entry));
}

function costHref(days: number, workspace = "", product = "") {
  const params = new URLSearchParams({ days: String(days) });
  if (workspace) params.set("workspace", workspace);
  if (product) params.set("product", product);
  return `/admin/costs?${params.toString()}`;
}

function uniqueAttributions(rows: RunAttribution[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.organizationSlug}/${row.productSlug}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function matchesProduct(row: RunAttribution, selectedProduct: string) {
  return !selectedProduct || row.productSlug === selectedProduct || `${row.organizationSlug}/${row.productSlug}` === selectedProduct;
}

/** R5 成本分布观测（超管后台）：每 run 实际成本、分位、影子/独立生成拆分——单 SAU 毛利复核的数据基础。 */
export default async function CostAdminPage({ searchParams }: { searchParams: Promise<CostSearchParams> }) {
  const locale = await resolveUiLocale();
  const user = await requireSessionUser();
  const organization = await currentOrganization(user);
  await requirePlatformAdmin(user, organization);
  const params = await searchParams;
  const days = Math.min(90, Math.max(1, Number(params.days ?? 14) || 14));
  const selectedWorkspace = params.workspace?.trim() ?? "";
  const selectedProduct = params.product?.trim() ?? "";
  const db = getDb();
  const report = await buildCostReport(db.execute.bind(db), days);

  // 仅补充展示归属，不参与金额汇总；成本计算仍完全由 buildCostReport 负责。
  const [attributionRows] = await db.execute(
    `SELECT r.id AS runId, p.name AS productName, p.slug AS productSlug,
            o.name AS organizationName, o.slug AS organizationSlug
     FROM llm_call_receipts c
     JOIN analysis_runs r ON r.id = c.run_id
     JOIN repositories repo ON repo.id = r.repository_id
     JOIN products p ON p.id = repo.product_id
     JOIN organizations o ON o.id = p.organization_id
     WHERE c.created_at >= DATE_SUB(NOW(3), INTERVAL ? DAY)
     GROUP BY r.id, p.name, p.slug, o.name, o.slug, r.created_at
     ORDER BY r.created_at DESC
     LIMIT 500`,
    [days],
  );
  const attributions = (attributionRows as Array<RunAttribution & { runId: number | string }>).map((row) => ({ ...row, runId: Number(row.runId) }));
  const visibleAttributions = attributions.filter((row) =>
    (!selectedWorkspace || row.organizationSlug === selectedWorkspace) && matchesProduct(row, selectedProduct));
  const visibleRunIds = new Set(visibleAttributions.map((row) => row.runId));
  const visibleProductNames = new Set(visibleAttributions.map((row) => row.productName));
  const visibleRuns = report.runs.filter((run) => visibleRunIds.has(run.runId));
  const visibleProducts = report.byProduct.filter((entry) => visibleProductNames.has(entry.productName));
  const attributionByRun = new Map(attributions.map((row) => [row.runId, row]));
  const productOptions = uniqueAttributions(attributions);
  const workspaceOptions = [...new Map(attributions.map((row) => [row.organizationSlug, row.organizationName])).entries()];
  const hasFilters = Boolean(selectedWorkspace || selectedProduct);

  return (
    <AppShell user={user} organizationName={organization.name}>
      <div className="page-heading">
        <div><span className="eyebrow">COST ADMIN</span><h1>{pick(locale, L.heading)}</h1><p>{text(locale, L.body, { days: String(days) })}</p></div>
        <div className="page-actions">
          {[7, 14, 30].map((option) => (
            <a key={option} className={`secondary-button${option === days ? " active" : ""}`} href={costHref(option, selectedWorkspace, selectedProduct)}>{text(locale, L.days, { days: String(option) })}</a>
          ))}
        </div>
      </div>

      <form className="page-actions" action="/admin/costs" method="get">
        <input type="hidden" name="days" value={days} />
        <label className="field">
          <span>{pick(locale, L.filterWorkspace)}</span>
          <select name="workspace" defaultValue={selectedWorkspace}>
            <option value="">{pick(locale, L.allWorkspaces)}</option>
            {workspaceOptions.map(([slug, name]) => <option value={slug} key={slug}>{name} ({slug})</option>)}
          </select>
        </label>
        <label className="field">
          <span>{pick(locale, L.filterProduct)}</span>
          <select name="product" defaultValue={selectedProduct}>
            <option value="">{pick(locale, L.allProducts)}</option>
            {productOptions.map((row) => <option value={`${row.organizationSlug}/${row.productSlug}`} key={`${row.organizationSlug}/${row.productSlug}`}>{row.productName} — {row.organizationName}</option>)}
          </select>
        </label>
        <button className="secondary-button" type="submit">{pick(locale, L.applyFilter)}</button>
        {hasFilters ? <a className="text-button" href={costHref(days)}>{pick(locale, L.clearFilter)}</a> : null}
      </form>
      {hasFilters ? <p className="overview-note">{pick(locale, L.filterNote)}</p> : null}

      <section className="overview-panel">
        <div className="overview-panel-heading"><span>01</span><h2>{pick(locale, L.summary)}</h2></div>
        <div className="stats-grid">
          <div className="stat-card"><span>{pick(locale, L.mainCost)}</span><strong>{money(report.totalMainCost)}</strong><small>{text(locale, L.runCountValue, { count: String(report.runCount) })}</small></div>
          <div className="stat-card"><span>{pick(locale, L.shadowCost)}</span><strong>{money(report.totalShadowCost)}</strong><small>{text(locale, L.shareOfTotal, { share: (report.shadowShare * 100).toFixed(1) })}</small></div>
          <div className="stat-card"><span>{pick(locale, L.standaloneCost)}</span><strong>{money(report.totalStandaloneCost)}</strong><small>{pick(locale, L.standaloneNote)}</small></div>
          <div className="stat-card"><span>{pick(locale, L.mainPerRun)}</span><strong>P50 {money(report.percentiles.p50)}</strong><small>P95 {money(report.percentiles.p95)} · P99 {money(report.percentiles.p99)}</small></div>
        </div>
        {report.unpricedCalls > 0 ? <p className="overview-error">{text(locale, L.unpriced, { count: String(report.unpricedCalls) })}</p> : <p className="overview-note">{pick(locale, L.noUnpriced)}</p>}
      </section>

      <section className="overview-panel">
        <div className="overview-panel-heading"><span>02</span><h2>{pick(locale, L.byProduct)}</h2></div>
        <table className="data-table">
          <thead><tr><th>{pick(locale, L.product)}</th><th>{pick(locale, L.workspace)}</th><th>{pick(locale, L.runCount)}</th><th>{pick(locale, L.main)}</th><th>{pick(locale, L.shadow)}</th><th>{pick(locale, L.averagePerRun)}</th></tr></thead>
          <tbody>
            {visibleProducts.length === 0 ? <tr><td colSpan={6}>{hasFilters ? pick(locale, L.noFilterMatches) : pick(locale, L.emptyProducts)}</td></tr> : visibleProducts.map((entry) => {
              const rows = uniqueAttributions(visibleAttributions.filter((row) => row.productName === entry.productName));
              return (
                <tr key={entry.productName}>
                  <td>{entry.productName}</td>
                  <td>{rows.map((row) => <div key={`${row.organizationSlug}/${row.productSlug}`}><a href={`/products/${row.organizationSlug}/${row.productSlug}`}>{row.productName}</a><br /><small>{row.organizationName} ({row.organizationSlug})</small></div>)}</td>
                  <td>{entry.runCount}</td>
                  <td>{money(entry.mainCost)}</td>
                  <td>{money(entry.shadowCost)}</td>
                  <td>{money(entry.avgCostPerRun)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="overview-panel">
        <div className="overview-panel-heading"><span>03</span><h2>{pick(locale, L.recentRuns)}</h2></div>
        <table className="data-table">
          <thead><tr><th>{pick(locale, L.run)}</th><th>{pick(locale, L.product)}</th><th>{pick(locale, L.workspace)}</th><th>{pick(locale, L.time)}</th><th>{pick(locale, L.main)}</th><th>{pick(locale, L.shadow)}</th><th>{pick(locale, L.tokenUsage)}</th></tr></thead>
          <tbody>
            {visibleRuns.length === 0 ? <tr><td colSpan={7}>{hasFilters ? pick(locale, L.noFilterMatches) : pick(locale, L.emptyRuns)}</td></tr> : visibleRuns.map((run) => {
              const attribution = attributionByRun.get(run.runId);
              return (
                <tr key={run.runId} id={`run-${run.runId}`}>
                  <td>{run.runId}</td>
                  <td>{attribution ? <a href={`/products/${attribution.organizationSlug}/${attribution.productSlug}`}>{run.productName}</a> : run.productName}</td>
                  <td>{attribution ? <>{attribution.organizationName}<br /><small>{attribution.organizationSlug}</small></> : "—"}</td>
                  <td>{formatDateTimeIn(locale, run.createdAt)}</td>
                  <td>{money(run.mainCost)}</td>
                  <td>{money(run.shadowCost)}</td>
                  <td>{run.inputTokens} / {run.outputTokens} / {run.cacheHitTokens}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="overview-note">{pick(locale, L.pricingNote)}</p>
      </section>
    </AppShell>
  );
}
