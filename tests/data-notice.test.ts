import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sessionMock = vi.hoisted(() => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSessionUser: sessionMock.getSessionUser }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/components/language-switcher", () => ({ LanguageSwitcher: () => null }));
vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children }: { children: ReactNode }) => createElement("main", { "data-shell": "app" }, children),
}));
vi.mock("@/components/public-shell", () => ({
  PublicShell: ({ children }: { children: ReactNode }) => createElement("main", { "data-shell": "public" }, children),
}));
vi.mock("@/lib/ui-locale-server", () => ({ resolveUiLocale: vi.fn() }));

const { default: DataNoticePage } = await import("../app/data-notice/page");
const { resolveUiLocale } = await import("@/lib/ui-locale-server");

async function renderNotice(locale: "zh-CN" | "en") {
  vi.mocked(resolveUiLocale).mockResolvedValue(locale);
  return renderToStaticMarkup(await DataNoticePage());
}

describe("the data notice", () => {
  beforeEach(() => {
    sessionMock.getSessionUser.mockReset();
    sessionMock.getSessionUser.mockResolvedValue(null);
  });

  it("tells readers, in both languages, that a workspace's own model key is stored encrypted and where server-side analysis sends code when one is configured", async () => {
    const zh = await renderNotice("zh-CN");
    expect(zh).toContain("工作区配置了自己的模型时，服务端分析所需的代码文件与 diff 发送到工作区指定的模型服务地址，不经过部署方的网关");
    expect(zh).toContain("工作区自己配置的模型 API key 加密存储，只用于替这个工作区调用它指定的模型服务");
    const en = await renderNotice("en");
    expect(en).toContain("When a workspace configures its own model, the code files and diffs needed for server-side analysis go to the model service address the workspace chose, not through the deployment&#x27;s gateway");
    expect(en).toContain("The API key of a workspace&#x27;s own model is stored encrypted and is used only to call the model service that workspace chose");
    expect(zh).toContain("最后更新：2026-11-30");
  });

  it("correctly discloses encrypted Chandler access and refresh token storage in both languages", async () => {
    const zh = await renderNotice("zh-CN");
    expect(zh).toContain("Chandler access token 和 refresh token 加密存储");
    expect(zh).toContain("不保存 Chandler 密码");
    expect(zh).not.toContain("不保存 Chandler 密码或 OAuth token");

    const en = await renderNotice("en");
    expect(en).toContain("Chandler access and refresh tokens are stored encrypted");
    expect(en).toContain("Chandler passwords are not stored");
    expect(en).not.toContain("OAuth tokens are never stored");
  });

  it("does not promise permanent analysis-data retention and marks the retention policy as pending", async () => {
    const zh = await renderNotice("zh-CN");
    expect(zh).toContain("分析数据的具体保留期限与自动清理规则：待业务确认");
    expect(zh).not.toContain("无自动过期");
    expect(zh).not.toContain("永久");

    const en = await renderNotice("en");
    expect(en).toContain("Retention period and automatic cleanup rules for analysis data: pending business confirmation");
    expect(en).not.toContain("no automatic expiry");
    expect(en).not.toContain("permanently");
  });

  it("retains readable sections and uses the public shell for signed-out readers", async () => {
    const html = await renderNotice("zh-CN");
    expect(html).toContain("data-shell=\"public\"");
    expect(html).toContain("我们读取什么");
    expect(html).toContain("发送到哪里");
    expect(html).toContain("我们存储什么");
    expect(html).toContain("删除与留存");
    expect(html).toContain("事件通知");
    expect(html).toContain("结论边界");
  });

  it("uses the existing app shell for signed-in readers", async () => {
    sessionMock.getSessionUser.mockResolvedValue({ sub: "user-1", email: "reader@example.test", name: "Reader" });
    const html = await renderNotice("en");
    expect(html).toContain("data-shell=\"app\"");
    expect(html).toContain("What we read");
    expect(html).toContain("Conclusion boundaries");
  });
});
