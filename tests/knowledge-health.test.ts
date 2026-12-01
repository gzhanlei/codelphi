import { describe, expect, it } from "vitest";
import { buildKnowledgeHealth } from "../lib/knowledge-health";
import type { RegressionTaskView } from "../lib/regression-task-view";

const task = (overrides: Partial<RegressionTaskView> & { taskId: number; releaseId: number; status: RegressionTaskView["status"] }): RegressionTaskView =>
  ({
    primaryChangeId: null,
    featureName: "f",
    reference: "HP-1",
    subject: { kind: "scenario" as const, scenarioId: 1 },
    reasons: [],
    sources: [],
    checkedBy: null,
    skipReason: null,
    failureNote: null,
    ...overrides,
  }) as RegressionTaskView;

describe("knowledge health machine facts", () => {
  const now = new Date("2026-11-11T00:00:00Z");
  const features = [
    { lastEditedBy: "alice", lastEditedAt: new Date("2026-11-06T00:00:00Z") },
    { lastEditedBy: "bob", lastEditedAt: new Date("2026-07-01T00:00:00Z") },
    { lastEditedBy: null, lastEditedAt: null },
  ];
  const scenarios = [
    { lastEditedBy: "alice", lastEditedAt: new Date("2026-11-06T00:00:00Z") },
    { lastEditedBy: null, lastEditedAt: null },
  ];

  it("counts regression four-state for the latest release only", () => {
    const report = buildKnowledgeHealth({
      features,
      scenarios,
      regressionTasks: [
        task({ taskId: 1, releaseId: 9, status: "passed" }),
        task({ taskId: 2, releaseId: 9, status: "failed" }),
        task({ taskId: 3, releaseId: 9, status: "pending" }),
        task({ taskId: 4, releaseId: 8, status: "passed" }),
      ],
      latestReleaseId: 9,
      now,
    });
    expect(report.regression).toEqual({ total: 3, passed: 1, failed: 1, skipped: 0, pending: 1 });
  });

  it("aggregates maintenance attribution inside the window and discloses unattributed edits", () => {
    const report = buildKnowledgeHealth({ features, scenarios, regressionTasks: [], now, maintenanceWindowDays: 90 });
    // alice（11-06，窗口内 2 次）计入；bob（07-01，>90 天前）不计
    expect(report.maintenance).toEqual([{ editor: "alice", edits: 2 }]);
    expect(report.unattributedEdits).toBe(0);
  });

  it("counts edits without attribution as disclosed, never inferred", () => {
    const report = buildKnowledgeHealth({
      features: [{ lastEditedBy: null, lastEditedAt: new Date("2026-11-07T00:00:00Z") }],
      scenarios: [],
      regressionTasks: [],
      now,
    });
    expect(report.maintenance).toEqual([]);
    expect(report.unattributedEdits).toBe(1);
  });

  it("handles an empty product without stale or human-verification metrics", () => {
    const report = buildKnowledgeHealth({ features: [], scenarios: [], regressionTasks: [], now });
    expect(report).toEqual({
      regression: { total: 0, passed: 0, failed: 0, skipped: 0, pending: 0 },
      maintenance: [],
      maintenanceWindowDays: 90,
      unattributedEdits: 0,
    });
    expect(report).not.toHaveProperty("staleCount");
    expect(report).not.toHaveProperty("verifiedCount");
    expect(report).not.toHaveProperty("latestVerifiedAt");
  });
});
