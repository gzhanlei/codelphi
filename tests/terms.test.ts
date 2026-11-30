import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionMock = vi.hoisted(() => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSessionUser: sessionMock.getSessionUser }));
vi.mock("@/lib/ui-locale-server", () => ({ resolveUiLocale: vi.fn() }));
vi.mock("@/components/language-switcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => createElement("main", { "data-shell": "app" }, children),
}));
vi.mock("@/components/public-shell", () => ({
  PublicShell: ({ children }: { children: ReactNode }) => createElement("main", { "data-shell": "public" }, children),
}));

const { default: TermsPage } = await import("../app/terms/page");
const { resolveUiLocale } = await import("@/lib/ui-locale-server");

async function renderTerms(locale: "zh-CN" | "en") {
  vi.mocked(resolveUiLocale).mockResolvedValue(locale);
  return renderToStaticMarkup(await TermsPage());
}

describe("terms content and presentation", () => {
  beforeEach(() => {
    sessionMock.getSessionUser.mockReset();
    sessionMock.getSessionUser.mockResolvedValue(null);
  });

  it("describes encrypted Chandler access and refresh token storage in both languages", async () => {
    const zh = await renderTerms("zh-CN");
    expect(zh).toContain("Chandler access token 和 refresh token 加密存储");
    expect(zh).toContain("不保存 Chandler 密码");
    expect(zh).not.toContain("不保存 Chandler 密码或 OAuth token");

    const en = await renderTerms("en");
    expect(en).toContain("Chandler access and refresh tokens are stored encrypted");
    expect(en).toContain("Chandler passwords are not stored");
    expect(en).not.toContain("OAuth tokens are never stored");
  });

  it("keeps refunds, invoices and retention explicitly pending instead of stating invented policies", async () => {
    const zh = await renderTerms("zh-CN");
    expect(zh).toContain("退款条件、金额计算与处理时限：待业务确认");
    expect(zh).toContain("发票开具条件与处理时限：待业务确认");
    expect(zh).toContain("账务流水的具体保留期限：待业务确认");
    expect(zh).not.toContain("不删除、不倒改");
    expect(zh).not.toContain("退款按剩余天数 / 剩余额度折算");

    const en = await renderTerms("en");
    expect(en).toContain("Refund eligibility, amount calculation and processing time: pending business confirmation");
    expect(en).toContain("Invoice eligibility and processing time: pending business confirmation");
    expect(en).toContain("Retention period for billing ledger entries: pending business confirmation");
    expect(en).not.toContain("never deleted or rewritten");
    expect(en).not.toContain("refunds are prorated");
  });

  it("uses a readable article and the public shell for signed-out readers", async () => {
    const html = await renderTerms("zh-CN");
    expect(html).toContain("data-shell=\"public\"");
    expect(html).toContain("<article");
    expect(html).toContain("max-width:760px");
    expect(html).toContain("line-height:1.75");
  });

  it("uses the existing app shell for signed-in readers without changing the article", async () => {
    sessionMock.getSessionUser.mockResolvedValue({ sub: "user-1", email: "reader@example.test", name: "Reader" });
    const html = await renderTerms("en");
    expect(html).toContain("data-shell=\"app\"");
    expect(html).toContain("Terms of Service &amp; Data Processing");
    expect(html).toContain("Refund eligibility");
  });
});
