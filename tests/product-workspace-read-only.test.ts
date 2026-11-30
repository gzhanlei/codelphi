import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProductView } from "../components/product-navigation";
import { ScenarioContent } from "../components/scenario-content";
import { buildProductOverview } from "../lib/product-overview";
import type { FeatureRow, ScenarioRow } from "../lib/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// These two panels initially render null and load their contents in useEffect.
// Mark their mount points while leaving every workspace/action leaf component real.
vi.mock("../components/feature-history", () => ({
  FeatureHistory: () => createElement("div", { "data-private-history": true }, "私有变迁史"),
}));
vi.mock("../components/feature-connections-panel", () => ({
  FeatureConnectionsPanel: () => createElement("div", { "data-private-connections": true }, "私有功能连接"),
}));

const productBase = "/products/default/codelphi";
const feature: FeatureRow = {
  id: 11,
  name: "统一登录",
  summary: "使用 OAuth 登录",
  parentId: null,
  source: "manual",
  verifiedAt: new Date("2026-11-01T00:00:00Z"),
  verifiedBy: "pm@example.com",
};
const scenario: ScenarioRow = {
  id: 21,
  featureId: feature.id,
  reference: "HP-1",
  context: "已有账号",
  action: "完成授权",
  outcome: "进入工作台",
  category: "happy",
  source: "generated",
  evidence: [{ path: "lib/auth.ts", startLine: 12, endLine: 18, url: "https://example.test/auth#L12" }],
  verifiedAt: new Date("2026-11-01T00:00:00Z"),
  verifiedBy: "pm@example.com",
};

function renderSpec(permissions: { canEdit: boolean; isDemo?: boolean }, withFeature = true) {
  const features = withFeature ? [feature] : [];
  const scenarios = withFeature ? [scenario] : [];
  const overview = buildProductOverview({
    productBase,
    product: { id: 1, slug: "codelphi", name: "CoDelphi", description: "" },
    features,
    scenarios,
    releases: [],
    behaviorChanges: [],
  });
  return renderToStaticMarkup(createElement(ProductView, {
    view: "spec",
    productSlug: "codelphi",
    productBase,
    features,
    scenarios,
    releases: [],
    changes: [],
    behaviorChanges: [],
    overview,
    ...permissions,
  }));
}

function expectReadOnlyActions(html: string) {
  expect(html).not.toContain("＋ 新功能");
  expect(html).not.toContain("＋ 子功能");
  expect(html).not.toContain("＋ 新场景");
  expect(html).not.toContain(">编辑</button>");
  expect(html).not.toContain(">删除</button>");
  expect(html).not.toContain("标记已核实");
  expect(html).not.toContain(">重新核实</button>");
}

function expectReadContent(html: string) {
  expect(html).toContain('aria-label="搜索规格"');
  expect(html).toContain('aria-label="搜索场景"');
  expect(html).toContain('aria-label="按核实状态筛选"');
  expect(html).toContain("稳定链接");
  expect(html).toContain("流程图");
  expect(html).toContain("lib/auth.ts:12");
  expect(html).toContain("verification-badge verified");
  expect(html).toContain(">列表</button>");
  expect(html).toContain(">表格</button>");
}

describe("product spec workspace read-only SSR", () => {
  it("hides every spec and scenario write action and private read panels for anonymous demo", () => {
    const html = renderSpec({ canEdit: false, isDemo: true });
    expectReadOnlyActions(html);
    expectReadContent(html);
    expect(html).not.toContain("data-private-history");
    expect(html).not.toContain("data-private-connections");
  });

  it("keeps private history and connections available to a signed-in viewer", () => {
    const html = renderSpec({ canEdit: false, isDemo: false });
    expectReadOnlyActions(html);
    expectReadContent(html);
    expect(html).toContain("data-private-history");
    expect(html).toContain("data-private-connections");
  });

  it("does not invite read-only users to create a feature in an empty spec", () => {
    const html = renderSpec({ canEdit: false, isDemo: true }, false);
    expect(html).toContain("选择一个功能");
    expect(html).not.toContain("新建顶级功能");
    expect(html).not.toContain("＋ 新功能");
    expect(html).not.toContain("create a new top-level feature");
  });

  it("keeps edit actions and private panels for editors", () => {
    const html = renderSpec({ canEdit: true, isDemo: false });
    expect(html).toContain("＋ 新功能");
    expect(html).toContain("＋ 子功能");
    expect(html).toContain("＋ 新场景");
    expect(html).toContain(">编辑</button>");
    expect(html).toContain(">删除</button>");
    expect(html).toContain("重新核实");
    expect(html).toContain("data-private-history");
    expect(html).toContain("data-private-connections");
  });

  it("removes the action column from the read-only scenario table without removing scenario data", () => {
    const html = renderToStaticMarkup(createElement(ScenarioContent, {
      slug: "codelphi",
      scenarios: [scenario],
      view: "table",
      featureId: feature.id,
      canEdit: false,
      onClose: () => {},
      onSaved: () => {},
      onEdit: () => {},
      onDelete: () => {},
    }));
    expect(html).toContain("scenario-table");
    expect(html).toContain("已有账号");
    expect(html).toContain("完成授权");
    expect(html).not.toContain(">编辑</button>");
    expect(html).not.toContain(">删除</button>");
  });
});
