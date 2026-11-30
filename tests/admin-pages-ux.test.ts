import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CostAdminPage from "../app/admin/costs/page";
import FeedbackAdminPage from "../app/admin/feedback/page";
import PayAdminPage from "../app/admin/pay/page";
import { buildCostReport, type CostObservabilityReport } from "../lib/billing/cost-observability";
import { getDb } from "../lib/db";
import { listFeedbackReports, type FeedbackReport } from "../lib/feedback";
import { resolveUiLocale } from "../lib/ui-locale-server";

const dbExecute = vi.hoisted(() => vi.fn());
const capturedPayOrders = vi.hoisted(() => ({ value: [] as Array<Record<string, unknown>> }));

vi.mock("../components/app-shell", async () => {
  const { createElement: element } = await import("react");
  return { AppShell: ({ children }: { children: ReactNode }) => element("main", null, children) };
});
vi.mock("../components/admin-billing-grant", () => ({ AdminBillingGrant: () => null }));
vi.mock("../components/admin-pay-orders", () => ({
  AdminPayOrders: ({ orders }: { orders: Array<Record<string, unknown>> }) => {
    capturedPayOrders.value = orders;
    return null;
  },
}));
vi.mock("../lib/session", () => ({ requireSessionUser: vi.fn(async () => ({ sub: "admin", email: "admin@example.com" })) }));
vi.mock("../lib/organizations", () => ({ currentOrganization: vi.fn(async () => ({ id: 1, name: "Admin Workspace", slug: "admin" })) }));
vi.mock("../lib/platform-admin", () => ({ requirePlatformAdmin: vi.fn(async () => undefined) }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: vi.fn(async () => "zh-CN") }));
vi.mock("../lib/billing/cost-observability", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/billing/cost-observability")>();
  return { ...actual, buildCostReport: vi.fn() };
});
vi.mock("../lib/db", () => ({ getDb: () => ({ execute: dbExecute }) }));
vi.mock("../lib/feedback", () => ({ listFeedbackReports: vi.fn() }));

const report: CostObservabilityReport = {
  windowDays: 14,
  runCount: 2,
  unpricedCalls: 1,
  totalMainCost: 1.25,
  totalShadowCost: 0.25,
  totalStandaloneCost: 0,
  percentiles: { p50: 0.5, p95: 0.75, p99: 0.75 },
  shadowShare: 0.166667,
  byProduct: [
    { productName: "Radar", runCount: 1, mainCost: 0.5, shadowCost: 0.1, avgCostPerRun: 0.6 },
    { productName: "Other", runCount: 1, mainCost: 0.75, shadowCost: 0.15, avgCostPerRun: 0.9 },
  ],
  runs: [
    { runId: 11, productName: "Radar", mainCost: 0.5, shadowCost: 0.1, standaloneCost: 0, inputTokens: 10, outputTokens: 20, cacheHitTokens: 2, unpricedCalls: 1, createdAt: new Date("2026-11-30T12:00:00Z") },
    { runId: 22, productName: "Other", mainCost: 0.75, shadowCost: 0.15, standaloneCost: 0, inputTokens: 30, outputTokens: 40, cacheHitTokens: 3, unpricedCalls: 0, createdAt: new Date("2026-11-29T12:00:00Z") },
  ],
};

const attributions = [
  { runId: 11, productName: "Radar", productSlug: "radar", organizationName: "Acme Workspace", organizationSlug: "acme" },
  { runId: 22, productName: "Other", productSlug: "other", organizationName: "Beta Workspace", organizationSlug: "beta" },
];

function feedback(overrides: Partial<FeedbackReport> = {}): FeedbackReport {
  return {
    id: 5,
    organizationId: 1,
    organizationName: "Acme Workspace",
    productId: 2,
    productName: "Radar",
    repositoryFullName: "acme/radar",
    revision: "abcdef1234567890",
    errorMessage: "场景 HP-1 与代码证据不符",
    architectureError: "architecture excerpt",
    status: "failed",
    githubIssueUrl: null,
    submissionError: "GitHub 403: issues:write missing",
    reporterName: null,
    analysisRunId: null,
    kind: "bug",
    verdict: "needs_human",
    verdictReason: "需要人工核对未覆盖的代码分支",
    adjudicatedAt: new Date("2026-11-30T12:00:00Z"),
    correctiveRunId: null,
    createdAt: new Date("2026-11-30T12:00:00Z"),
    ...overrides,
  };
}

beforeEach(() => {
  dbExecute.mockReset();
  capturedPayOrders.value = [];
  vi.mocked(buildCostReport).mockReset().mockResolvedValue(report);
  vi.mocked(listFeedbackReports).mockReset().mockResolvedValue([]);
  vi.mocked(resolveUiLocale).mockReset().mockResolvedValue("zh-CN");
});

describe("cost admin workspace attribution and filtering", () => {
  it("labels product and run rows with workspace names and links only to existing product routes", async () => {
    dbExecute.mockResolvedValue([attributions, []]);
    const page = await CostAdminPage({ searchParams: Promise.resolve({ days: "14" }) });
    const html = renderToStaticMarkup(page);

    expect(html).toContain("Acme Workspace");
    expect(html).toContain("Beta Workspace");
    expect(html).toContain('href="/products/acme/radar"');
    expect(html).toContain('href="/products/beta/other"');
    expect(html).toContain("未定价调用 1");
    expect(html).toContain("未定价 ≠ 零成本");
    expect(dbExecute).toHaveBeenCalledOnce();
    expect(String(dbExecute.mock.calls[0][0])).toContain("organizations");
  });

  it("filters display rows by workspace without silently changing the whole-window totals", async () => {
    dbExecute.mockResolvedValue([attributions, []]);
    const page = await CostAdminPage({ searchParams: Promise.resolve({ days: "14", workspace: "acme" }) });
    const html = renderToStaticMarkup(page);

    expect(html).toContain("Acme Workspace");
    expect(html).toContain("run-11");
    expect(html).not.toContain("run-22");
    expect(html).toContain("筛选仅作用于");
    expect(html).toContain("¥1.2500");
  });

  it("localizes the previously hardcoded cost labels", async () => {
    vi.mocked(resolveUiLocale).mockResolvedValue("en");
    dbExecute.mockResolvedValue([attributions, []]);
    const page = await CostAdminPage({ searchParams: Promise.resolve({ days: "7" }) });
    const html = renderToStaticMarkup(page);

    expect(html).toContain("Summary");
    expect(html).toContain("By product");
    expect(html).toContain("Recent runs");
    expect(html).toContain("Workspace");
    expect(html).toContain("7 days");
    expect(html).not.toContain("汇总");
    expect(html).not.toContain("窗口内无未定价调用");
  });
});

describe("payment admin workspace attribution", () => {
  it("loads workspace labels through the existing billing account organization relationship", async () => {
    const order = {
      order_no: "order-1",
      platform_order_no: null,
      kind: "test",
      channel: "wechat",
      amount: 1,
      status: "pending",
      refund_status: "none",
      refund_amount: null,
      created_at: "2026-11-30 12:00:00",
      paid_at: null,
      fulfilled_at: null,
      organization_name: "Acme Workspace",
      organization_slug: "acme",
    };
    dbExecute.mockResolvedValue([[order], []]);
    renderToStaticMarkup(await PayAdminPage());

    const sql = String(dbExecute.mock.calls[0][0]);
    expect(sql).toContain("JOIN organizations");
    expect(sql).toContain("payment_orders");
    expect(sql).toContain("account_id");
    expect(capturedPayOrders.value[0]).toMatchObject({
      order_no: "order-1",
      organization_name: "Acme Workspace",
      organization_slug: "acme",
    });
  });
});

describe("feedback admin truthful actions and evidence", () => {
  it("shows existing report evidence/details and does not advertise an unsupported ignore action", async () => {
    vi.mocked(listFeedbackReports).mockResolvedValue([feedback()]);
    const html = renderToStaticMarkup(await FeedbackAdminPage());

    expect(html).toContain("证据 / 详情");
    expect(html).toContain("GitHub 403: issues:write missing");
    expect(html).toContain("需要人工核对未覆盖的代码分支");
    expect(html).toContain("创建 GitHub Issue");
    expect(html).not.toContain("或忽略");
  });

  it("uses distinct truthful empty states instead of claiming AI handled everything", async () => {
    const html = renderToStaticMarkup(await FeedbackAdminPage());

    expect(html).toContain("当前没有待人工裁决的报告");
    expect(html).toContain("暂无 AI 自动处置记录");
    expect(html).not.toContain("AI 已全部处置");
  });

  it("keeps pending reports first and automatic/run-failure sections folded", async () => {
    vi.mocked(listFeedbackReports).mockResolvedValue([
      feedback({ id: 1, verdict: "confirmed_defect" }),
      feedback({ id: 2, analysisRunId: 99, verdict: null }),
    ]);
    const html = renderToStaticMarkup(await FeedbackAdminPage());

    expect(html.indexOf("<h2>需人工裁决")).toBeLessThan(html.indexOf("AI 已自动处置（审计面）"));
    expect(html.match(/<details>/g)).toHaveLength(4);
    expect(html).toContain("分析失败记录");
  });
});
