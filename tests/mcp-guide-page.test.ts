import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import McpGuidePage from "../app/mcp/page";
import { MCP_TOOLS } from "../lib/mcp/server";

const state = vi.hoisted(() => ({ locale: "zh-CN" as "zh-CN" | "en" }));
vi.mock("../lib/ui-locale-server", () => ({ resolveUiLocale: async () => state.locale }));
vi.mock("../lib/session", () => ({ getSessionUser: vi.fn(async () => null) }));
vi.mock("../lib/env", () => ({ appUrl: () => "https://codelphi.test" }));
vi.mock("../components/public-shell", () => ({ PublicShell: ({ children }: { children: React.ReactNode }) => createElement("main", null, children) }));
vi.mock("../components/app-shell", () => ({ AppShell: ({ children }: { children: React.ReactNode }) => createElement("main", null, children) }));

describe("MCP connection guide", () => {
  it("lists exactly the registered tools and retires release notes", async () => {
    state.locale = "zh-CN";
    const html = renderToStaticMarkup(await McpGuidePage());
    for (const tool of MCP_TOOLS) expect(html).toContain(`<code>${tool.name}</code>`);
    expect(MCP_TOOLS).toHaveLength(16);
    expect(html).toContain("工具目录（16 个");
    expect(html).toContain("ask_behavior");
    expect(html).toContain("reconcile_release");
    expect(html).toContain("wait_for_release");
    expect(html).toContain("get_feedback");
    expect(html).not.toContain("get_release_notes");
    expect(html).not.toContain("13 个");
  });

  it("puts a three-step quick start before advanced reference and localizes the count", async () => {
    state.locale = "zh-CN";
    const html = renderToStaticMarkup(await McpGuidePage());
    expect(html.indexOf("快速开始")).toBeLessThan(html.indexOf("完整工具目录"));
    expect(html).toContain("签发只读 key");
    expect(html).toContain("验证连接");
    expect(html).toContain("<details");

    state.locale = "en";
    const english = renderToStaticMarkup(await McpGuidePage());
    expect(english).toContain("Tool catalog (16 tools)");
    expect(english).toContain("Quick start");
    expect(english).not.toContain("get_release_notes");
  });
});
