import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getSessionUser,
  getInvitationByToken,
  getProductInvitationByToken,
  acceptOrganizationInvitation,
  acceptProductInvitation,
  redirect,
} = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  getInvitationByToken: vi.fn(),
  getProductInvitationByToken: vi.fn(),
  acceptOrganizationInvitation: vi.fn(),
  acceptProductInvitation: vi.fn(),
  redirect: vi.fn(() => { throw new Error("unexpected redirect"); }),
}));

vi.mock("@/lib/session", () => ({ getSessionUser }));
vi.mock("@/lib/invitation-tokens", () => ({
  getInvitationByToken,
  acceptOrganizationInvitation,
  invitationUrl: (token: string) => `https://codelphi.com/invitations/accept?token=${encodeURIComponent(token)}`,
}));
vi.mock("@/lib/product-members", () => ({ getProductInvitationByToken, acceptProductInvitation }));
vi.mock("@/lib/ui-locale-server", () => ({ resolveUiLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ redirect }));

const token = "a".repeat(43);
const next = `/invitations/accept?token=${token}`;
const organizationInvitation = {
  id: 1,
  organizationId: 2,
  organizationName: "Acme Workspace",
  email: "invited@example.com",
  role: "viewer",
  status: "pending",
  expiresAt: new Date("2027-01-01"),
};

describe("GET /invitations/accept", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("APP_URL", "https://codelphi.com");
    vi.stubEnv("CHANDLER_BASE_URL", "https://chandler.example");
    getSessionUser.mockResolvedValue(null);
    getInvitationByToken.mockResolvedValue(organizationInvitation);
    getProductInvitationByToken.mockResolvedValue(null);
  });

  it("shows invitation details and local auth links without accepting or writing membership", async () => {
    const Page = (await import("../app/invitations/accept/page")).default;
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ token }) }));

    expect(html).toContain("Acme Workspace");
    expect(html).toContain("Viewer");
    expect(html).toContain("invited@example.com");
    expect(html).toContain(`href="/login?next=${encodeURIComponent(next)}"`);
    expect(html).toContain(`href="/register?next=${encodeURIComponent(next)}"`);
    expect(html).not.toContain("chandler.example/user/register");
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
    expect(acceptProductInvitation).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("shows the current account and an explicit POST form with cancel and switch-account paths", async () => {
    getSessionUser.mockResolvedValue({ sub: "user-1", email: "current@example.com" });
    const Page = (await import("../app/invitations/accept/page")).default;
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ token }) }));

    expect(html).toContain("current@example.com");
    expect(html).toContain('action="/api/invitations/accept"');
    expect(html).toContain('method="post"');
    expect(html).toContain(`name="token" value="${token}"`);
    expect(html).toContain('href="/organizations"');
    expect(html).toContain('action="/auth/logout"');
    expect(html).toContain(`name="next" value="/login?next=${encodeURIComponent(next)}"`);
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
    expect(acceptProductInvitation).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it("localizes product roles and renders only an allowlisted acceptance error", async () => {
    getInvitationByToken.mockResolvedValue(null);
    getProductInvitationByToken.mockResolvedValue({
      productId: 7,
      productSlug: "radar",
      organizationSlug: "acme",
      productName: "Radar",
      email: "invited@example.com",
      role: "editor",
      status: "pending",
      expiresAt: new Date("2027-01-01"),
    });
    getSessionUser.mockResolvedValue({ sub: "user-1", email: "other@example.com" });
    const Page = (await import("../app/invitations/accept/page")).default;
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ token, error: "email_mismatch" }) }));

    expect(html).toContain("Radar");
    expect(html).toContain("Editor");
    expect(html).toContain("This invitation only accepts the account for invited@example.com");
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
    expect(acceptProductInvitation).not.toHaveBeenCalled();
  });

  it("shows a retryable failure when the invitation lookup fails", async () => {
    getInvitationByToken.mockRejectedValue(new Error("database unavailable"));
    const Page = (await import("../app/invitations/accept/page")).default;
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ token }) }));
    expect(html).toContain("Could not accept the invitation");
    expect(html).not.toContain("This invitation link is invalid or expired");
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
    expect(acceptProductInvitation).not.toHaveBeenCalled();
  });
});
