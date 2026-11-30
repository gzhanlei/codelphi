import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { AppShell } from "../components/app-shell";
import { PublicShell } from "../components/public-shell";
import { DemoShell } from "../components/demo-shell";
import type { Organization } from "../lib/organizations";
import type { SessionUser } from "../lib/types";

const usePathname = vi.fn(() => "/");
const currentOrganization = vi.fn();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: async () => "zh-CN" }));
vi.mock("../lib/organizations", () => ({ currentOrganization: (profile: SessionUser) => currentOrganization(profile) }));
vi.mock("next/navigation", () => ({ usePathname: () => usePathname(), useRouter: () => ({ refresh: vi.fn() }) }));

const user: SessionUser = { sub: "u1", email: "u@example.com", name: "小明" };
const organization: Organization = { id: 7, slug: "shared", name: "研发部", role: "viewer" };

const renderAppShell = (org = organization) => AppShell({ user, organization: org, organizationName: "兼容名称", children: createElement("p", null, "正文") }).then((element) => renderToStaticMarkup(element));
const renderDemoShell = () => DemoShell({ children: createElement("p", null, "演示正文") }).then((element) => renderToStaticMarkup(element));
const openingLinks = (html: string) => html.match(/<a\b[^>]*>/g) ?? [];

beforeEach(() => {
  usePathname.mockReturnValue("/");
  currentOrganization.mockReset();
  currentOrganization.mockResolvedValue(organization);
  vi.stubEnv("CODELPHI_ADMIN_EMAILS", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("AppShell", () => {
  it("renders the shell frame with sidebar navigation", async () => {
    const html = await renderAppShell();
    expect(html).toContain('class="app-shell"');
    expect(html).toContain('class="sidebar"');
    expect(html).toContain('class="main-nav"');
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/organizations"');
    expect(html).not.toContain('href="/admin/feedback"');
    expect(html).not.toContain('href="/admin/pay"');
    expect(html).not.toContain('href="/admin/costs"');
    expect(html).toContain('href="/integrations"');
    expect(html).toContain('href="/skills/codelphi-radar"');
    expect(html).toContain('href="https://app.chandler.work"');
  });

  it("marks the real current path active with aria-current instead of trusting activeHref", async () => {
    usePathname.mockReturnValue("/mcp");
    const html = renderToStaticMarkup(await AppShell({ user, organization, activeHref: "/", children: null }));
    const current = openingLinks(html).filter((link) => link.includes('aria-current="page"'));
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('href="/mcp"');
    expect(current[0]).toContain('class="nav-item active"');
    expect(openingLinks(html).find((link) => link.includes('href="/"'))).not.toContain("active");
  });

  it("shows all three admin links only to a platform admin using the real organization", async () => {
    const html = await renderAppShell({ ...organization, slug: "default", role: "owner" });
    expect(html).toContain('href="/admin/feedback"');
    expect(html).toContain('href="/admin/pay"');
    expect(html).toContain('href="/admin/costs"');
  });

  it("does not treat ownership of a non-default workspace as platform admin", async () => {
    const html = await renderAppShell({ ...organization, slug: "customer", role: "owner" });
    expect(html).not.toContain('href="/admin/feedback"');
    expect(html).not.toContain('href="/admin/pay"');
    expect(html).not.toContain('href="/admin/costs"');
  });

  it("preserves organizationName callers while resolving the real organization for admin visibility", async () => {
    const html = renderToStaticMarkup(await AppShell({ user, organizationName: "旧接口名称", children: null }));
    expect(currentOrganization).toHaveBeenCalledWith(user);
    expect(html).toContain("研发部");
    expect(html).not.toContain("旧接口名称");
    expect(html).not.toContain('href="/admin/feedback"');
  });

  it("renders the topbar with organization name, user display and logout form", async () => {
    const html = await renderAppShell();
    expect(html).toContain('class="environment"');
    expect(html).toContain("研发部");
    expect(html).toContain('class="user-menu"');
    expect(html).toContain('action="/auth/logout"');
    expect(html).toContain("小明");
  });

  it("renders children inside main content", async () => {
    const html = await renderAppShell();
    expect(html).toContain('class="main-content"');
    expect(html).toContain("<p>正文</p>");
  });
});

describe("PublicShell", () => {
  it("uses /login as the public homepage and offers the Radar guide", async () => {
    usePathname.mockReturnValue("/login");
    const html = renderToStaticMarkup(await PublicShell({ children: null }));
    const links = openingLinks(html);
    const current = links.filter((link) => link.includes('aria-current="page"'));
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('href="/login"');
    expect(html).toContain(">首页</a>");
    expect(html).not.toContain(">产品总览</a>");
    expect(html).toContain('href="/skills/codelphi-radar"');
    expect(html).toContain("Radar 使用指南");
  });

  it("derives public active state from the pathname, not a stale activeHref", async () => {
    usePathname.mockReturnValue("/skills/codelphi-radar");
    const html = renderToStaticMarkup(await PublicShell({ activeHref: "/pricing", children: null }));
    const current = openingLinks(html).filter((link) => link.includes('aria-current="page"'));
    expect(current).toHaveLength(1);
    expect(current[0]).toContain('href="/skills/codelphi-radar"');
    expect(current[0]).toContain('class="nav-item active"');
  });
});

describe("DemoShell", () => {
  it("renders the same shell frame in demo variant", async () => {
    const html = await renderDemoShell();
    expect(html).toContain('class="app-shell"');
    expect(html).toContain('class="sidebar"');
    expect(html).toContain('class="brand"');
    expect(html).toContain('class="main-content"');
    expect(html).toContain("DEMO MODE");
    expect(html).toContain("演示模式");
    expect(html).toContain('href="/login"');
  });

  it("renders children inside main content", async () => {
    const html = await renderDemoShell();
    expect(html).toContain("<p>演示正文</p>");
  });
});
