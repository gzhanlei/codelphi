import { describe, expect, it } from "vitest";
import { collectEvidencePaths, publishOrder, stripScenarioRefs, type BehaviorChangeCopy } from "../lib/change-copy";

const change = (id: number, highlightType: string | null): BehaviorChangeCopy => ({
  id,
  kind: "changed",
  entityType: "scenario",
  featureName: "统一登录",
  scenarioReference: "HP-1",
  summary: "跳转页调整",
  highlightType,
  evidencePaths: [],
});

describe("shared change copy helpers", () => {
  it("orders highlights without mutating the source list", () => {
    const changes = [change(1, null), change(2, "Security"), change(3, "News"), change(4, "Pricing")];
    expect(publishOrder(changes).map((item) => item.id)).toEqual([4, 2, 3, 1]);
    expect(changes.map((item) => item.id)).toEqual([1, 2, 3, 4]);
  });

  it("collects evidence paths from scenario subjects and ignores malformed input", () => {
    expect(collectEvidencePaths({ scenarios: [{ evidence: [{ path: "lib/a.ts" }, { path: "lib/b.ts" }, {}, { path: "" }] }, { evidence: null }] })).toEqual(["lib/a.ts", "lib/b.ts"]);
    expect(collectEvidencePaths(null)).toEqual([]);
    expect(collectEvidencePaths({ scenarios: [] })).toEqual([]);
  });

  it("removes scenario references from display copy only", () => {
    expect(stripScenarioRefs("统一登录（HP-1）  涉及场景。支持工作区")).toBe("统一登录支持工作区");
    expect(stripScenarioRefs("保留 lib/auth.ts 与稳定链接")).toBe("保留 lib/auth.ts 与稳定链接");
  });
});
