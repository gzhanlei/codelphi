import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi, beforeEach } from "vitest";

const getSessionUser = vi.fn();
const loadPublicDemoProduct = vi.fn();
const redirect = vi.fn(() => { throw new Error("redirect"); });
vi.mock("../lib/session", () => ({ getSessionUser: () => getSessionUser() }));
vi.mock("../lib/public-demo", () => ({ loadPublicDemoProduct: () => loadPublicDemoProduct() }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: async () => "zh-CN" }));

const invitationNext = `/invitations/accept?token=${"a".repeat(42)}_x`;

describe("自建登录页（Chandler 密码通道表单）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionUser.mockResolvedValue(null);
    loadPublicDemoProduct.mockResolvedValue(null);
  });

  it("渲染账号/密码表单、注册入口与 Chandler 授权页回退入口", async () => {
    const LoginPage = (await import("../app/login/page")).default;
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("auth-form");
    expect(html).toContain("邮箱或用户名");
    expect(html).toContain("密码");
    expect(html).toContain("登录");
    expect(html).toContain('href="/register"');
    expect(html).toContain('href="/auth/login"');
    expect(html).toContain("使用 Chandler 登录");
  });

  it("登录表单与公开演示入口可同屏渲染", async () => {
    loadPublicDemoProduct.mockResolvedValue({ slug: "codelphi", name: "CoDelphi" });
    const LoginPage = (await import("../app/login/page")).default;
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("auth-form");
    expect(html).toContain("不想登录？先看公开演示");
    expect(html).toContain('href="/products/codelphi"');
    expect(html).toContain("/api/products/codelphi/spec.json");
    expect(html).toContain("/api/products/codelphi/export/tests?format=gherkin");
    expect(html).toContain("/api/products/codelphi/export/tests?format=markdown");
    expect(html).toContain("/api/products/codelphi/progress-summary?days=30");
    expect(html).toContain("/api/products/codelphi/explainer");
    expect(html).toContain('class="demo-export-details"');
    expect(html).toContain("高级演示导出");
    expect(html).not.toContain("<details open");
  });

  it("keeps password login primary, then register, with OAuth and demo actions secondary", async () => {
    loadPublicDemoProduct.mockResolvedValue({ slug: "codelphi", name: "CoDelphi" });
    const LoginPage = (await import("../app/login/page")).default;
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    const formAt = html.indexOf('class="auth-form"');
    const registerAt = html.indexOf('href="/register"');
    const oauthAt = html.indexOf('href="/auth/login"');
    const demoAt = html.indexOf('class="demo-entry auth-secondary"');
    expect(html.match(/class="login-button"/g)).toHaveLength(1);
    expect(formAt).toBeGreaterThan(-1);
    expect(registerAt).toBeGreaterThan(formAt);
    expect(oauthAt).toBeGreaterThan(registerAt);
    expect(demoAt).toBeGreaterThan(oauthAt);
    expect(html.indexOf('class="auth-statement"')).toBeLessThan(formAt);
  });

  it("未配置公开演示时省略演示入口，保留 Chandler 授权页回退", async () => {
    loadPublicDemoProduct.mockResolvedValue(null);
    const LoginPage = (await import("../app/login/page")).default;
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).not.toContain("不想登录");
    expect(html).toContain("使用 Chandler 登录");
  });

  it("已登录用户访问登录页跳到安全 next，不安全 next 回退首页", async () => {
    getSessionUser.mockResolvedValue({ sub: "u1" });
    const LoginPage = (await import("../app/login/page")).default;
    await expect(LoginPage({ searchParams: Promise.resolve({ next: invitationNext }) })).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith(invitationNext);
    await expect(LoginPage({ searchParams: Promise.resolve({ next: "https://evil.example/phish" }) })).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenLastCalledWith("/");
  });

  it("把编码后的邀请 next 传递给本地注册页，并拒绝注册链接中的外部 next", async () => {
    const LoginPage = (await import("../app/login/page")).default;
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ next: invitationNext }) }));
    expect(html).toContain(`href="/register?next=${encodeURIComponent(invitationNext)}"`);
    expect(html).toContain(`href="/auth/login?next=${encodeURIComponent(invitationNext)}"`);
    const unsafe = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({ next: "https://evil.example/phish" }) }));
    expect(unsafe).toContain('href="/register"');
    expect(unsafe).not.toContain("evil.example");
  });
});

describe("自建注册页", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionUser.mockResolvedValue(null);
  });

  it("渲染邮箱验证码/密码/昵称表单与返回登录入口", async () => {
    const RegisterPage = (await import("../app/register/page")).default;
    const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("邮箱");
    expect(html).toContain("邮箱验证码");
    expect(html).toContain("发送验证码");
    expect(html).toContain("昵称");
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('href="/login"');
    expect(html).toContain("8-255 位");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("已阅读并同意 Chandler");
    expect(html).toContain("https://chandler.work/terms");
    expect(html).toContain("https://chandler.work/privacy");
  });

  it("注册与登录互链保留邀请 next", async () => {
    const RegisterPage = (await import("../app/register/page")).default;
    const html = renderToStaticMarkup(await RegisterPage({ searchParams: Promise.resolve({ next: invitationNext }) }));
    expect(html).toContain(`href="/login?next=${encodeURIComponent(invitationNext)}"`);
  });

  it("已登录用户访问注册页跳到安全 next，不安全 next 回退首页", async () => {
    getSessionUser.mockResolvedValue({ sub: "u1" });
    const RegisterPage = (await import("../app/register/page")).default;
    await expect(RegisterPage({ searchParams: Promise.resolve({ next: invitationNext }) })).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenCalledWith(invitationNext);
    await expect(RegisterPage({ searchParams: Promise.resolve({ next: "https://evil.example/phish" }) })).rejects.toThrow("redirect");
    expect(redirect).toHaveBeenLastCalledWith("/");
  });
});
