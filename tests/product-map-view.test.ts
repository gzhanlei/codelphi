import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProductMapView } from "../components/product-map-view";
import type { ProductMap, ProductMapNode } from "../lib/product-map";

const node = (id: number, name: string): ProductMapNode => ({ id, name, label: name, summary: `${name} summary`, kind: "feature", scenarioCount: 1, childCount: 0, x: id * 100, y: id * 10, w: 200, h: 64 });
const map: ProductMap = {
  width: 900,
  height: 500,
  nodes: [node(1, "Login"), node(2, "Export"), node(3, "Isolated feature")],
  edges: [{ id: "1-2", sourceId: 1, sourceName: "Login", targetId: 2, targetName: "Export", sharedFiles: [{ path: "shared.ts", sourceScenarios: ["HP-1"], targetScenarios: ["HP-2"] }], weight: 2, visible: true }],
  stats: { featureCount: 3, topLevelCount: 3, childCount: 0, scenarioCount: 3, edgeCount: 1, truncatedEdgeCount: 0, visibleEdgeCount: 1 },
};

describe("product map view", () => {
  it("renders the connected default with an accessible HTML feature list", () => {
    const html = renderToStaticMarkup(createElement(ProductMapView, { map }));

    expect(html).toContain("显示 2 / 3 个功能");
    expect(html).toContain("map-feature-list");
    expect(html).toContain('href="?view=spec&amp;feature=1"');
    expect(html).toContain("Login");
    expect(html).toContain("Export");
    expect(html).not.toContain("Isolated feature");
    expect(html).toContain("显示全部功能");
  });

  it("keeps every node visible in the zero-edge fallback and explains why", () => {
    const html = renderToStaticMarkup(createElement(ProductMapView, { map: { ...map, edges: [], stats: { ...map.stats, edgeCount: 0, visibleEdgeCount: 0 } } }));

    expect(html).toContain("显示 3 / 3 个功能");
    expect(html).toContain("Isolated feature");
    expect(html).toContain("没有共享证据连接，因此显示全部功能");
    expect(html).not.toContain(">显示全部功能（");
  });

  it("renders search matches from isolated nodes and an explicit show-all state", () => {
    const searched = renderToStaticMarkup(createElement(ProductMapView, { map, initialQuery: "Isolated feature", locale: "en" }));
    const all = renderToStaticMarkup(createElement(ProductMapView, { map, initialShowAll: true, locale: "en" }));

    expect(searched).toContain("Showing 1 of 3 features");
    expect(searched).toContain("Isolated feature");
    expect(searched).not.toContain(">Login</a>");
    expect(searched).toContain('value="Isolated feature"');
    expect(all).toContain("Showing 3 of 3 features");
    expect(all).toContain("Isolated feature");
    expect(all).toContain("Show connected features only");
  });

  it("localizes controls, counts, accessible lists, and the shared-evidence disclaimer", () => {
    const html = renderToStaticMarkup(createElement(ProductMapView, { map, locale: "en" }));

    expect(html).toContain("Showing 2 of 3 features");
    expect(html).toContain("Search features");
    expect(html).toContain("Show all features");
    expect(html).toContain("Feature list");
    expect(html).toContain("Connection evidence");
    expect(html).toContain("shared evidence");
    expect(html).toContain("not dependencies");
    expect(html).not.toContain("最近");
  });
});
