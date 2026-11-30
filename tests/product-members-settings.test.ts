import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProductInviteResult } from "../components/product-invite-result";
import { ProductMembersSettings } from "../components/product-members-settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

describe("product member invitation UI", () => {
  it("offers open and copy actions for a manually shared invitation", () => {
    const html = renderToStaticMarkup(createElement(ProductInviteResult, { url: "https://codelphi.test/invitations/accept?token=abc", emailSent: false }));
    expect(html).toContain("打开邀请链接");
    expect(html).toContain("复制邀请链接");
    expect(html).toContain("请复制链接发送给对方");
  });

  it("localizes role options instead of exposing raw enum values", () => {
    const html = renderToStaticMarkup(createElement(ProductMembersSettings, {
      slug: "radar",
      organizationMembers: [],
      productMembers: [],
      invitations: [],
      canManage: true,
      canInvite: true,
      locale: "zh-CN",
    }));
    expect(html).toContain(">编辑者</option>");
    expect(html).toContain(">查看者</option>");
    expect(html).not.toContain(">editor</option>");
    expect(html).not.toContain(">viewer</option>");
  });
});
