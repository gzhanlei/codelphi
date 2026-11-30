import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "../app/settings/page";

const { execute, currentOrganization } = vi.hoisted(() => ({ execute: vi.fn(), currentOrganization: vi.fn() }));
vi.mock("../lib/session", () => ({ requireSessionUser: vi.fn(async () => ({ sub: "owner", email: "owner@example.com" })) }));
vi.mock("../lib/organizations", () => ({ currentOrganization }));
vi.mock("../lib/db", () => ({ getDb: () => ({ execute }) }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: async () => "zh-CN" }));
vi.mock("../lib/organization-model", () => ({ describeOrganizationModel: vi.fn(async () => null) }));
vi.mock("../lib/mcp/api-keys", () => ({ listApiKeys: vi.fn(async () => []) }));
vi.mock("../lib/analysis-trigger", () => ({ getWorkspaceTriggerDefault: vi.fn(async () => "push"), getWorkspaceOutputLanguageDefault: vi.fn(async () => "zh-CN") }));
vi.mock("../components/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => createElement("main", null, children) }));
vi.mock("../components/workspace-trigger-default-settings", () => ({ WorkspaceTriggerDefaultSettings: () => createElement("section", null, "默认触发设置") }));
vi.mock("../components/workspace-output-language-settings", () => ({ WorkspaceOutputLanguageSettings: () => createElement("section", null, "默认输出语言") }));
vi.mock("../components/mcp-keys-settings", () => ({ McpKeysSettings: () => createElement("section", null, "MCP 集成") }));
vi.mock("../components/organization-model-settings", () => ({ OrganizationModelSettings: () => createElement("section", null, "模型配置") }));

describe("settings page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentOrganization.mockResolvedValue({ id: 7, slug: "default", name: "Default", role: "owner" });
    execute.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM billing_accounts")) return [[{ plan_status: "active", plan_id: "creator", current_period_start: null, current_period_end: null, grace_until: null, reconciliation_hold: 0 }]];
      if (sql.includes("FROM billing_quota_wallets")) return [[{ wallet_id: 1, quota_type: "plan", remaining_sau: 10, reserved_sau: 2, status: "active", expires_at: null, source_key: null, period_id: null }]];
      if (sql.includes("FROM skipped_pushes")) return [[]];
      if (sql.includes("FROM billing_ledger")) return [[{ count: 0 }]];
      if (sql.includes("FROM payment_orders")) return [[{ order_no: "order-full-1234567890", kind: "subscription", status: "paid", refund_status: "none", amount: 9900, created_at: new Date("2026-11-01"), paid_at: new Date("2026-11-01") }]];
      if (sql.includes("FROM billing_settlement_exceptions")) return [[{ count: 0 }]];
      if (sql.includes("FROM products")) return [[]];
      if (sql.includes("FROM repositories")) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    });
  });

  it("groups settings in task order and keeps low-frequency billing details collapsed", async () => {
    const html = renderToStaticMarkup(await SettingsPage());
    for (const text of ["套餐与额度", "默认触发设置", "默认输出语言", "各产品分析设置", "MCP 集成", "模型配置", "额度钱包", "最近订单"]) expect(html).toContain(text);
    expect(html.indexOf("套餐与额度")).toBeLessThan(html.indexOf("默认触发设置"));
    expect(html.indexOf("默认输出语言")).toBeLessThan(html.indexOf("各产品分析设置"));
    expect(html.indexOf("各产品分析设置")).toBeLessThan(html.indexOf("MCP 集成"));
    expect(html.indexOf("MCP 集成")).toBeLessThan(html.indexOf("额度钱包"));
    expect(html).toContain("<details");
  });

  it("shows full order identifiers, a copy action and localized payment states", async () => {
    const html = renderToStaticMarkup(await SettingsPage());
    expect(html).toContain("order-full-1234567890");
    expect(html).toContain("复制订单号");
    expect(html).toContain("已支付");
    expect(html).toContain("套餐订阅");
    expect(html).toContain("scenario-table-wrapper");
  });
});
