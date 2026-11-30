import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProductPage from "../app/products/[slug]/[product]/page";
import { publicDemoSlugs } from "@/lib/env";
import { getProductDetails } from "@/lib/product-details";
import { requireProductAccess } from "@/lib/product-access";
import { resolvePublicDemoProduct } from "@/lib/public-demo";
import { getSessionUser } from "@/lib/session";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); }),
}));
vi.mock("@/lib/public-demo", () => ({
  resolvePublicDemoProduct: vi.fn(async () => null),
  readPublicDemoCache: vi.fn(async (_key: string, loader: () => Promise<unknown>) => loader()), readProductDetailsCached: vi.fn(async (_org: number, _slug: string, _view: string, loader: () => Promise<unknown>) => loader()) }));
vi.mock("@/lib/ui-locale-server", () => ({ resolveUiLocale: async () => "zh-CN" }));
vi.mock("@/lib/session", () => ({ getSessionUser: vi.fn(async () => null) }));
vi.mock("@/lib/product-access", () => ({ requireProductAccess: vi.fn() }));
vi.mock("@/lib/product-details", () => ({ getProductDetails: vi.fn() }));
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
vi.mock("@/components/demo-shell", () => ({ DemoShell: ({ children }: { children: ReactNode }) => createElement("main", null, children) }));
vi.mock("@/components/analyze-button", () => ({
  AnalyzeButton: ({ slug, writeAccess }: { slug: string; writeAccess?: string }) =>
    writeAccess === "demo" ? null : createElement("button", { "data-analyze": slug }, "立即分析"),
}));
vi.mock("@/components/analysis-feedback-button", () => ({ AnalysisFeedbackButton: () => null }));
vi.mock("@/components/remove-product-button", () => ({ RemoveProductButton: () => null }));
vi.mock("@/components/product-navigation", () => ({
  ProductTabs: ({ productBase }: { productBase: string }) => createElement("span", { "data-base": productBase }),
  ProductView: ({ canEdit, isDemo }: { canEdit: boolean; isDemo?: boolean }) => createElement("div", { "data-can-edit": String(canEdit), "data-is-demo": String(isDemo) }),
  RepositoryLink: () => null,
  RunStatus: () => null,
}));

const demo = { id: 9, slug: "reporadar", name: "Radar", organizationId: 3, organizationSlug: "default" };

const details = {
  product: { id: 9, slug: "reporadar", name: "Radar", description: "demo", descriptionSource: "generated", descriptionEvidence: null },
  repository: { owner: "gzhanlei", name: "radar", defaultBranch: "main" },
  features: [], scenarios: [], releases: [], changes: [], behaviorChanges: [], latestRun: undefined,
} as never;

async function renderPage(org: string, slug: string, searchParams: Record<string, string> = {}) {
  return renderToStaticMarkup(await ProductPage({ params: Promise.resolve({ slug: org, product: slug }), searchParams: Promise.resolve(searchParams) }));
}

describe("public demo product page (canonical org-qualified route)", () => {
  beforeEach(() => {
    vi.mocked(getProductDetails).mockResolvedValue(details);
  });
  afterEach(() => { delete process.env.PUBLIC_DEMO_SLUGS; });

  it("renders anonymously for a demo product resolved under the URL org", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    const html = await renderPage("default", "reporadar");
    expect(html).toContain(">Radar ");
    // 设计 §11.1：demo 匿名只读，编辑控件不再为展示而伪装成可编辑（canEdit=false），
    // 匿名 demo 不渲染写入口；demo guard + 服务端校验仍是最终边界。
    expect(html).toContain('data-can-edit="false"');
    expect(html).toContain('data-is-demo="true"');
    expect(html).not.toContain("登录后可分析");
    expect(html).not.toContain("data-remove-product");
    expect(resolvePublicDemoProduct).toHaveBeenCalledWith("default", "reporadar");
    // demo 详情按 (org, slug) 精确解析，不再有全局 slug 兜底
    expect(getProductDetails).toHaveBeenCalledWith("reporadar", 3, { view: "overview" });
  });

  it("links demo view tabs through the canonical org-qualified base path", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    const html = await renderPage("default", "reporadar");
    expect(html).toContain('data-base="/products/default/reporadar"');
  });

  it("serves the use cases view to anonymous demo visitors with the overview data shape (migration 083)", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    const html = await renderPage("default", "reporadar", { view: "journeys" });
    // 使用场景与总览共用同一加载形态（理解层随总览形态一起读出），仍是只读演示
    expect(getProductDetails).toHaveBeenCalledWith("reporadar", 3, { view: "overview" });
    expect(html).toContain('data-can-edit="false"');
    expect(html).not.toContain("?view=settings");
  });

  it("loads the full-scenario profile for the map instead of the journey-only overview subset", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    await renderPage("default", "reporadar", { view: "map" });
    expect(getProductDetails).toHaveBeenCalledWith("reporadar", 3, { view: "map" });
  });

  it("no longer renders the generic product-source note in the page heading", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    const html = await renderPage("default", "reporadar");
    expect(html).not.toContain("CoDelphi 根据此仓库的持续分析形成功能规格");
    expect(html).not.toContain("结论附源码证据，采纳前经人工核实");
  });

  it("hides the settings tab from anonymous demo visitors", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    const html = await renderPage("default", "reporadar");
    expect(html).not.toContain("?view=settings");
  });

  it("redirects a retired release-notes bookmark to release changes", async () => {
    await expect(renderPage("default", "reporadar", { view: "notes", mode: "flow", feature: "12" })).rejects.toThrow("NEXT_REDIRECT:/products/default/reporadar?view=changes&mode=flow&feature=12");
  });

  it("still redirects anonymous visitors for non-demo slugs", async () => {
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(null);
    await expect(renderPage("default", "other-product")).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("falls back to demo for signed-in users without access to a demo slug", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ sub: "someone-else", email: "x@example.com", name: "" });
    vi.mocked(requireProductAccess).mockResolvedValue(null);
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(demo);
    const html = await renderPage("default", "reporadar");
    expect(html).toContain('data-can-edit="false"');
    expect(html).toContain('data-is-demo="true"');
    expect(html).not.toContain("登录后可分析");
  });

  it("keeps 404 for signed-in users without access to a non-demo slug", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ sub: "someone-else", email: "x@example.com", name: "" });
    vi.mocked(requireProductAccess).mockResolvedValue(null);
    vi.mocked(resolvePublicDemoProduct).mockResolvedValue(null);
    await expect(renderPage("default", "other-product")).rejects.toThrow("NOT_FOUND");
  });

  it("keeps 404 when the access resolution lands on a different workspace than the URL org", async () => {
    vi.mocked(getSessionUser).mockResolvedValue({ sub: "product-member", email: "x@example.com", name: "" });
    vi.mocked(requireProductAccess).mockResolvedValue({
      product: { id: 9, slug: "reporadar", name: "Radar", description: "", organizationId: 5 },
      organization: { id: 5, slug: "another-workspace", name: "Another", role: "viewer" },
      role: "viewer",
      via: "product",
    });
    await expect(renderPage("default", "reporadar")).rejects.toThrow("NOT_FOUND");
  });
});

describe("publicDemoSlugs", () => {
  it("parses comma-separated slugs, lowercases them, and defaults to empty", () => {
    process.env.PUBLIC_DEMO_SLUGS = " Reporadar , demo-two ,";
    expect([...publicDemoSlugs()]).toEqual(["reporadar", "demo-two"]);
    delete process.env.PUBLIC_DEMO_SLUGS;
    expect(publicDemoSlugs().size).toBe(0);
  });
});
