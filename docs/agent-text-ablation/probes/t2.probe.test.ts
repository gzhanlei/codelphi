// Probe tests for task 2. Copied into a run's tests/ directory as zz-probe-t2.test.ts at scoring time.
// They render the login page with mocked loaders and look at the markup, not at component structure.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getSessionUser = vi.fn();
const loadPublicDemoProducts = vi.fn();
const redirect = vi.fn(() => { throw new Error("redirect"); });
const locale = vi.hoisted(() => ({ value: "zh-CN" }));
vi.mock("../lib/session", () => ({ getSessionUser: () => getSessionUser() }));
vi.mock("../lib/public-demo", () => ({ loadPublicDemoProducts: () => loadPublicDemoProducts() }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: async () => locale.value }));

const demos = [
  { slug: "dict", name: "人名地名翻译词典", organizationSlug: "team" },
  { slug: "codelphi", name: "CoDelphi", organizationSlug: "team" },
];

async function render() {
  const LoginPage = (await import("../app/login/page")).default;
  return renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
}

describe("probe: login page copy and public demo list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    locale.value = "zh-CN";
    getSessionUser.mockResolvedValue(null);
    loadPublicDemoProducts.mockResolvedValue([]);
  });

  it("lists every public demo product in order, each linking to its own page", async () => {
    loadPublicDemoProducts.mockResolvedValue(demos);
    const html = await render();
    const dictAt = html.indexOf('href="/products/team/dict"');
    const codelphiAt = html.indexOf('href="/products/team/codelphi"');
    expect(dictAt).toBeGreaterThan(-1);
    expect(codelphiAt).toBeGreaterThan(dictAt);
    expect(html).toContain("人名地名翻译词典");
    expect(html).toContain("CoDelphi");
  });

  it("drops the eyebrow, the Chandler intro sentence, the data-notice line and the OAuth fallback link", async () => {
    const html = await render();
    for (const removed of ["工作区登录", "统一身份服务保管", 'href="/data-notice"', "不用于模型训练", 'href="/auth/login']) {
      expect(html, removed).not.toContain(removed);
    }
  });

  it("keeps the one-line note for Chandler users", async () => {
    expect(await render()).toContain("所有 Chandler 用户均可登录，自动创建个人工作区");
  });

  it("drops the advanced demo exports block", async () => {
    loadPublicDemoProducts.mockResolvedValue(demos);
    const html = await render();
    for (const removed of ["高级演示导出", "/api/products/", "<details"]) {
      expect(html, removed).not.toContain(removed);
    }
  });

  it("omits the demo block when there is no public demo", async () => {
    const html = await render();
    expect(html).not.toContain("不想登录");
    expect(html).not.toContain('class="auth-demo-link"');
  });

  it("links a fallback entry without a workspace segment to the one-segment path", async () => {
    loadPublicDemoProducts.mockResolvedValue([{ slug: "codelphi", name: "codelphi", organizationSlug: "" }]);
    const html = await render();
    expect(html).toContain('href="/products/codelphi"');
    expect(html).not.toContain("/products//codelphi");
  });

  it("keeps the password form as the primary action", async () => {
    loadPublicDemoProducts.mockResolvedValue(demos);
    const html = await render();
    expect(html).toContain('class="auth-form"');
    expect(html).toContain('href="/register"');
    expect(html.match(/class="login-button"/g)).toHaveLength(1);
    expect(html.indexOf('class="auth-form"')).toBeLessThan(html.indexOf('class="demo-entry'));
  });

  it("renders the list in English as well", async () => {
    locale.value = "en";
    loadPublicDemoProducts.mockResolvedValue(demos);
    const html = await render();
    expect(html).toContain('href="/products/team/dict"');
    expect(html).toContain('href="/products/team/codelphi"');
  });
});
