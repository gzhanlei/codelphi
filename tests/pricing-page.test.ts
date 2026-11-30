import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionMock = vi.hoisted(() => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSessionUser: sessionMock.getSessionUser }));
vi.mock("@/lib/organizations", () => ({ currentOrganization: vi.fn(async () => ({ name: "Workspace" })) }));
vi.mock("@/lib/ui-locale-server", () => ({ resolveUiLocale: vi.fn() }));
vi.mock("@/components/pricing-panel", () => ({ PricingPanel: () => createElement("div", null, "pricing-panel") }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => createElement("main", { "data-shell": "app" }, children),
}));
vi.mock("@/components/public-shell", () => ({
  PublicShell: ({ children }: { children: ReactNode }) => createElement("main", { "data-shell": "public" }, children),
}));

const { default: PricingPage } = await import("../app/pricing/page");
const { resolveUiLocale } = await import("@/lib/ui-locale-server");

async function renderPricing(locale: "zh-CN" | "en") {
  vi.mocked(resolveUiLocale).mockResolvedValue(locale);
  return renderToStaticMarkup(await PricingPage());
}

describe("pricing page content", () => {
  beforeEach(() => {
    sessionMock.getSessionUser.mockReset();
    sessionMock.getSessionUser.mockResolvedValue(null);
  });

  it("explains SAU using the implemented standard-analysis unit without placeholder pricing or permanent retention", async () => {
    const zh = await renderPricing("zh-CN");
    expect(zh).toContain("1 次成功完成的标准分析消耗 1 SAU");
    expect(zh).toContain("SAU 是计费额度单位，不等于 token");
    expect(zh).toContain("失败分析不扣额度");
    expect(zh).toContain("消费封顶可配");
    expect(zh).not.toContain("校准");
    expect(zh).not.toContain("占位");
    expect(zh).not.toContain("永久保留");

    const en = await renderPricing("en");
    expect(en).toContain("One successfully completed standard analysis consumes 1 SAU");
    expect(en).toContain("SAU is a billing quota unit, not a token count");
    expect(en).toContain("Failed analyses are not charged");
    expect(en).toContain("spend caps are configurable");
    expect(en).not.toContain("calibrat");
    expect(en).not.toContain("placeholder");
    expect(en).not.toContain("kept forever");
  });

  it("uses the existing session-aware shells and retains the terms link", async () => {
    const publicHtml = await renderPricing("zh-CN");
    expect(publicHtml).toContain("data-shell=\"public\"");
    expect(publicHtml).toContain("href=\"/terms\"");

    sessionMock.getSessionUser.mockResolvedValue({ sub: "user-1", email: "reader@example.test", name: "Reader" });
    const appHtml = await renderPricing("en");
    expect(appHtml).toContain("data-shell=\"app\"");
    expect(appHtml).toContain("href=\"/terms\"");
  });
});
