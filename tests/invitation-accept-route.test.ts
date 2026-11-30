import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/api/invitations/accept/route";
import { getSessionUser } from "@/lib/session";
import { acceptOrganizationInvitation, getInvitationByToken } from "@/lib/invitation-tokens";
import { acceptProductInvitation, getProductInvitationByToken } from "@/lib/product-members";

vi.mock("@/lib/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/invitation-tokens", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/invitation-tokens")>(),
  getInvitationByToken: vi.fn(),
  acceptOrganizationInvitation: vi.fn(),
}));
vi.mock("@/lib/product-members", () => ({ getProductInvitationByToken: vi.fn(), acceptProductInvitation: vi.fn() }));

const token = "a".repeat(43);
const user = { sub: "user-1", email: "invited@example.com" };
const organizationInvitation = {
  id: 1,
  organizationId: 2,
  organizationName: "Acme Workspace",
  email: user.email,
  role: "viewer" as const,
  status: "pending",
  expiresAt: new Date("2027-01-01"),
};
const productInvitation = {
  productId: 7,
  productSlug: "radar",
  organizationSlug: "acme",
  productName: "Radar",
  email: user.email,
  role: "editor" as const,
  status: "pending",
  expiresAt: new Date("2027-01-01"),
};

function request(value: string | null = token) {
  const form = new FormData();
  if (value !== null) form.set("token", value);
  return new Request("https://codelphi.com/api/invitations/accept", { method: "POST", body: form });
}

function confirmationLocation(code: string, value: string | null = token) {
  const url = new URL("/invitations/accept", "https://codelphi.com");
  if (value) url.searchParams.set("token", value);
  url.searchParams.set("error", code);
  return url.toString();
}

describe("POST /api/invitations/accept", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("APP_URL", "https://codelphi.com");
    vi.mocked(getSessionUser).mockResolvedValue(user);
    vi.mocked(getInvitationByToken).mockResolvedValue(organizationInvitation);
    vi.mocked(getProductInvitationByToken).mockResolvedValue(null);
    vi.mocked(acceptOrganizationInvitation).mockResolvedValue(organizationInvitation);
  });

  it("accepts an organization invitation and returns an exact 303 destination", async () => {
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://codelphi.com/organizations");
    expect(acceptOrganizationInvitation).toHaveBeenCalledWith(user, token);
    expect(acceptProductInvitation).not.toHaveBeenCalled();
  });

  it("accepts a product invitation and returns its canonical product URL", async () => {
    vi.mocked(getInvitationByToken).mockResolvedValue(null);
    vi.mocked(getProductInvitationByToken).mockResolvedValue(productInvitation);
    vi.mocked(acceptProductInvitation).mockResolvedValue(productInvitation);
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://codelphi.com/products/acme/radar");
    expect(acceptProductInvitation).toHaveBeenCalledWith(user, token);
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
  });

  it("maps an email mismatch to a safe confirmation error", async () => {
    vi.mocked(acceptOrganizationInvitation).mockRejectedValue(new Error("invitation_email_mismatch"));
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(confirmationLocation("email_mismatch"));
  });

  it("rejects invalid and missing tokens without accepting", async () => {
    vi.mocked(getInvitationByToken).mockResolvedValue(null);
    const invalid = await POST(request());
    expect(invalid.status).toBe(303);
    expect(invalid.headers.get("location")).toBe(confirmationLocation("invalid"));
    const malformed = await POST(request("invalid token with spaces"));
    expect(malformed.status).toBe(303);
    expect(malformed.headers.get("location")).toBe(confirmationLocation("invalid", null));
    expect(malformed.headers.get("location")).not.toContain("invalid%20token");
    const missing = await POST(request(null));
    expect(missing.status).toBe(303);
    expect(missing.headers.get("location")).toBe(confirmationLocation("invalid", null));
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
    expect(acceptProductInvitation).not.toHaveBeenCalled();
  });

  it("requires a session without attempting acceptance", async () => {
    vi.mocked(getSessionUser).mockResolvedValue(null);
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(confirmationLocation("session_required"));
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
    expect(acceptProductInvitation).not.toHaveBeenCalled();
  });

  it("sanitizes generic acceptance failures", async () => {
    vi.mocked(acceptOrganizationInvitation).mockRejectedValue(new Error("mysql password=secret token=internal"));
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(confirmationLocation("failure"));
    expect(response.headers.get("location")).not.toContain("mysql");
    expect(response.headers.get("location")).not.toContain("secret");
  });

  it("treats invitation lookup outages as retryable failures, not invalid invitations", async () => {
    vi.mocked(getInvitationByToken).mockRejectedValue(new Error("database temporarily unavailable"));
    const response = await POST(request());
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(confirmationLocation("failure"));
    expect(response.headers.get("location")).not.toContain("database");
    expect(acceptOrganizationInvitation).not.toHaveBeenCalled();
  });

  it("does not create duplicate membership when the same acceptance is submitted twice", async () => {
    let pending = true;
    let memberships = 0;
    vi.mocked(getInvitationByToken).mockImplementation(async () => pending ? organizationInvitation : null);
    vi.mocked(acceptOrganizationInvitation).mockImplementation(async () => {
      if (!pending) throw new Error("invitation_invalid");
      pending = false;
      memberships += 1;
      return organizationInvitation;
    });

    const first = await POST(request());
    const duplicate = await POST(request());
    expect(first.headers.get("location")).toBe("https://codelphi.com/organizations");
    expect(duplicate.headers.get("location")).toBe(confirmationLocation("invalid"));
    expect(memberships).toBe(1);
    expect(acceptOrganizationInvitation).toHaveBeenCalledTimes(1);
  });
});
