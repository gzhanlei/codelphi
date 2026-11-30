import { describe, expect, it } from "vitest";
import { projectRunStatus } from "../lib/run-status-view";

describe("shared run status projection", () => {
  it.each([
    ["queued", "等待分析", "Analysis queued"],
    ["running", "正在分析", "Analyzing"],
    ["succeeded", "最近分析成功", "Latest analysis succeeded"],
    ["failed", "最近分析失败", "Latest analysis failed"],
  ])("localizes %s without changing its status kind", (status, zh, en) => {
    expect(projectRunStatus(status, "zh-CN")).toEqual({ kind: status, label: zh });
    expect(projectRunStatus(status, "en")).toEqual({ kind: status, label: en });
  });

  it("keeps an unrecognized status visible under a localized unknown label", () => {
    expect(projectRunStatus("degraded", "zh-CN")).toEqual({ kind: "unknown", label: "分析状态：degraded" });
    expect(projectRunStatus("paused", "en")).toEqual({ kind: "unknown", label: "Analysis status: paused" });
  });

  it("distinguishes a missing run from a recognized run state", () => {
    expect(projectRunStatus(undefined, "zh-CN")).toEqual({ kind: "unknown", label: "尚无分析记录" });
    expect(projectRunStatus(undefined, "en")).toEqual({ kind: "unknown", label: "No analysis yet" });
  });
});
