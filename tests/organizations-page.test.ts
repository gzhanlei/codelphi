import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OrganizationsPage from "../app/organizations/page";

const { currentOrganization, listUserOrganizations } = vi.hoisted(() => ({ currentOrganization: vi.fn(), listUserOrganizations: vi.fn() }));
vi.mock("../lib/session", () => ({ requireSessionUser: vi.fn(async () => ({ sub: "owner", email: "owner@example.com" })) }));
vi.mock("../lib/organizations", () => ({ currentOrganization, listUserOrganizations }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: async () => "zh-CN" }));
vi.mock("../components/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => createElement("main", null, children) }));

describe("organization invitation form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentOrganization.mockResolvedValue({ id: 1, slug: "default", name: "Default", role: "owner" });
    listUserOrganizations.mockResolvedValue([]);
  });

  it("preserves the invited email, localizes roles and shows a safe inline error", async () => {
    const html = renderToStaticMarkup(await OrganizationsPage({ searchParams: Promise.resolve({ error: "invite_failed", email: "partner@example.com", role: "viewer" }) }));
    expect(html).toContain('value="partner@example.com"');
    expect(html).toContain("查看者");
    expect(html).toContain('role="alert"');
    expect(html).toContain("邀请发送失败，请检查邮箱后重试");
  });

  it("offers a copy action for a manually shared invitation", async () => {
    const html = renderToStaticMarkup(await OrganizationsPage({ searchParams: Promise.resolve({ invited: "invitation_pending", inviteUrl: "https://codelphi.test/invitations/accept?token=abc", emailSent: "false" }) }));
    expect(html).toContain("复制邀请链接");
    expect(html).toContain("打开邀请链接");
  });
});
