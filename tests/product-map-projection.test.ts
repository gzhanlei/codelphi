import { describe, expect, it } from "vitest";
import { projectProductMap } from "../lib/product-map-projection";
import type { ProductMap, ProductMapNode } from "../lib/product-map";

const node = (id: number, name: string, summary = `${name} summary`): ProductMapNode => ({
  id,
  name,
  label: name,
  summary,
  kind: "feature",
  scenarioCount: id,
  childCount: 0,
  x: id * 100,
  y: id * 10,
  w: 200,
  h: 64,
});

const map = (): ProductMap => ({
  width: 900,
  height: 500,
  nodes: [node(1, "Login"), node(2, "Export"), node(3, "Isolated search target", "Unique isolated summary")],
  edges: [{
    id: "1-2",
    sourceId: 1,
    sourceName: "Login",
    targetId: 2,
    targetName: "Export",
    sharedFiles: [{ path: "shared.ts", sourceScenarios: ["HP-1"], targetScenarios: ["HP-2"] }],
    weight: 2,
    visible: true,
  }],
  stats: { featureCount: 3, topLevelCount: 3, childCount: 0, scenarioCount: 6, edgeCount: 1, truncatedEdgeCount: 0, visibleEdgeCount: 1 },
});

describe("product map projection", () => {
  it("shows connected nodes by default without changing layout or edges", () => {
    const input = map();
    const original = structuredClone(input);
    const projected = projectProductMap(input);

    expect(projected.nodes.map((item) => item.id)).toEqual([1, 2]);
    expect(projected.edges).toEqual(input.edges);
    expect(projected.nodes[0]).toMatchObject({ x: 100, y: 10, w: 200, h: 64 });
    expect(projected).toMatchObject({ shownNodeCount: 2, totalNodeCount: 3, zeroEdgeFallback: false });
    expect(input).toEqual(original);
  });

  it("falls back to every node when the map has no edges", () => {
    const input = { ...map(), edges: [], stats: { ...map().stats, edgeCount: 0, visibleEdgeCount: 0 } };
    const projected = projectProductMap(input);

    expect(projected.nodes.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(projected.zeroEdgeFallback).toBe(true);
    expect(projected.shownNodeCount).toBe(3);
  });

  it("searches every node, including isolated nodes hidden by the default", () => {
    const projected = projectProductMap(map(), { query: "  UNIQUE ISOLATED  " });

    expect(projected.nodes.map((item) => item.id)).toEqual([3]);
    expect(projected.edges).toEqual([]);
    expect(projected.searchActive).toBe(true);
  });

  it("show all includes isolated nodes while preserving the original coordinates", () => {
    const input = map();
    const projected = projectProductMap(input, { showAll: true });

    expect(projected.nodes.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(projected.nodes.map((item) => [item.x, item.y])).toEqual(input.nodes.map((item) => [item.x, item.y]));
    expect(projected.edges[0].visible).toBe(true);
  });

  it("returns an honest empty projection for a query with no matches", () => {
    const projected = projectProductMap(map(), { query: "does not exist", showAll: true });

    expect(projected.nodes).toEqual([]);
    expect(projected.edges).toEqual([]);
    expect(projected).toMatchObject({ shownNodeCount: 0, totalNodeCount: 3, searchActive: true });
  });
});
