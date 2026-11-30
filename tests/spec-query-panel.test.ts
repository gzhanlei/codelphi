import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { nextSpecQueryTabIndex, SpecQueryPanel } from "../components/spec-query-panel";

const props = { slug: "radar", productBase: "/products/default/radar" };

describe("spec query tab keyboard projection", () => {
  it.each([
    ["ArrowRight", 0, 1],
    ["ArrowRight", 2, 0],
    ["ArrowLeft", 0, 2],
    ["ArrowLeft", 2, 1],
    ["Home", 2, 0],
    ["End", 0, 2],
  ])("maps %s from tab %i to %i", (key, current, expected) => {
    expect(nextSpecQueryTabIndex(key, current)).toBe(expected);
  });

  it("leaves unrelated keys to the browser", () => {
    expect(nextSpecQueryTabIndex("Enter", 0)).toBeNull();
    expect(nextSpecQueryTabIndex("Escape", 1)).toBeNull();
  });
});

describe("spec query tabs", () => {
  it("renders three accessible tabs and keeps every query component mounted", () => {
    const html = renderToStaticMarkup(createElement(SpecQueryPanel, props));
    const tabs = html.match(/<button[^>]*role="tab"[^>]*>/g) ?? [];
    const panels = html.match(/<div[^>]*role="tabpanel"[^>]*>/g) ?? [];

    expect(html).toContain('role="tablist"');
    expect(tabs).toHaveLength(3);
    expect(tabs.filter((tab) => tab.includes('aria-selected="true"'))).toHaveLength(1);
    expect(html).toContain(">搜索</button>");
    expect(tabs[0]).toContain('tabindex="0"');
    expect(tabs.slice(1).every((tab) => tab.includes('tabindex="-1"'))).toBe(true);
    expect(tabs.every((tab) => tab.includes("aria-controls=") && tab.includes("id="))).toBe(true);

    expect(panels).toHaveLength(3);
    expect(panels.filter((panel) => panel.includes("hidden"))).toHaveLength(2);
    expect(panels.every((panel) => panel.includes("aria-labelledby="))).toBe(true);
    expect(html).toContain('aria-label="搜索规格"');
    expect(html).toContain('aria-label="向规格提问"');
    expect(html).toContain('aria-label="行为查询"');
  });

  it("centralizes localized tab labels", () => {
    const html = renderToStaticMarkup(createElement(SpecQueryPanel, { ...props, locale: "en" }));
    expect(html).toContain(">Search</button>");
    expect(html).toContain(">Ask</button>");
    expect(html).toContain(">Impact</button>");
    expect(html).toContain('aria-label="Spec queries"');
  });
});
