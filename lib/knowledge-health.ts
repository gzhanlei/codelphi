import type { RegressionTaskView } from "./regression-task-view";

/** 知识健康只汇总机器事实：最新发布回归四态与人工编辑归因，不做综合健康分或 Bus Factor。 */
export interface KnowledgeHealthReport {
  regression: { total: number; passed: number; failed: number; skipped: number; pending: number };
  maintenance: Array<{ editor: string; edits: number }>;
  maintenanceWindowDays: number;
  unattributedEdits: number;
}

interface MaintenanceRow {
  lastEditedBy?: string | null;
  lastEditedAt?: Date | string | null;
}

export function buildKnowledgeHealth(input: {
  features: MaintenanceRow[];
  scenarios: MaintenanceRow[];
  regressionTasks: RegressionTaskView[];
  latestReleaseId?: number;
  now?: Date;
  maintenanceWindowDays?: number;
}): KnowledgeHealthReport {
  const regression = { total: 0, passed: 0, failed: 0, skipped: 0, pending: 0 };
  for (const task of input.regressionTasks) {
    if (input.latestReleaseId !== undefined && task.releaseId !== input.latestReleaseId) continue;
    regression.total += 1;
    regression[task.status] += 1;
  }

  const windowDays = input.maintenanceWindowDays ?? 90;
  const cutoff = (input.now ?? new Date()).getTime() - windowDays * 24 * 3600 * 1000;
  const editsBy = new Map<string, number>();
  let unattributedEdits = 0;
  for (const item of [...input.features, ...input.scenarios]) {
    if (!item.lastEditedAt) continue;
    if (new Date(item.lastEditedAt).getTime() < cutoff) continue;
    if (item.lastEditedBy) {
      const editor = String(item.lastEditedBy);
      editsBy.set(editor, (editsBy.get(editor) ?? 0) + 1);
    } else {
      unattributedEdits += 1;
    }
  }

  return {
    regression,
    maintenance: [...editsBy.entries()].map(([editor, edits]) => ({ editor, edits })).sort((a, b) => b.edits - a.edits),
    maintenanceWindowDays: windowDays,
    unattributedEdits,
  };
}
