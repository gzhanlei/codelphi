import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../app/auth/logout/route";
import { clearSession } from "@/lib/session";

vi.mock("@/lib/session", () => ({ clearSession: vi.fn() }));

describe("POST /auth/logout continuation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("APP_URL", "https://codelphi.com");
    vi.mocked(clearSession).mockResolvedValue(undefined);
  });

  it("preserves a safe local login continuation for account switching", async () => {
    const next = `/login?next=${encodeURIComponent(`/invitations/accept?token=${"a".repeat(43)}`)}`;
    const form = new FormData();
    form.set("next", next);
    const response = await POST(new Request("https://codelphi.com/auth/logout", { method: "POST", body: form }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`https://codelphi.com${next}`);
    expect(clearSession).toHaveBeenCalledOnce();
  });

  it("keeps the existing empty-body logout behavior", async () => {
    const response = await POST(new Request("https://codelphi.com/auth/logout", { method: "POST" }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://codelphi.com/login");
    expect(clearSession).toHaveBeenCalledOnce();
  });

  it("falls back to the plain login page for an unsafe continuation", async () => {
    const form = new FormData();
    form.set("next", "https://evil.example/phish");
    const response = await POST(new Request("https://codelphi.com/auth/logout", { method: "POST", body: form }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://codelphi.com/login");
    expect(clearSession).toHaveBeenCalledOnce();
  });
});
