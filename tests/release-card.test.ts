import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReleaseCard } from "../components/release-card";
import type { RegressionTaskView } from "../lib/regression-tasks";
import type { BehaviorChangeRow, ChangeRow, ReleaseRow } from "../lib/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./demo-mode", () => ({ useDemoGuard: () => () => false }));
vi.mock("../components/demo-mode", () => ({ useDemoGuard: () => () => false }));

const release: ReleaseRow = { id: 7, title: "v2026.11.07", summary: "发布摘要", sha: "abc1234def5678", url: "https://github.com/o/r/commit/abc", committedAt: new Date("2026-11-07T00:00:00Z"), specVersionId: 44 };

const behaviorChanges: BehaviorChangeRow[] = [
  { id: 101, releaseId: 7, kind: "changed", entityType: "scenario", featureName: "统一登录", scenarioReference: "HP-1", summary: "跳转页改为 /workspace", before: null, after: null },
  { id: 102, releaseId: 7, kind: "added", entityType: "scenario", featureName: "统一登录", scenarioReference: "HP-2", summary: "新增记住登录状态", before: null, after: null },
];
const aiChanges: ChangeRow[] = [{ id: 201, releaseId: 7, featureName: "统一登录", kind: "changed", description: "登录跳转逻辑调整", userImpact: "", evidence: [] }];

function renderCard(overrides: { defaultOpen?: boolean; behaviorChanges?: BehaviorChangeRow[]; aiChanges?: ChangeRow[]; reviewedChanges?: ChangeRow[]; tasks?: RegressionTaskView[]; canEdit?: boolean; deepLinkHash?: string } = {}) {
  return renderToStaticMarkup(createElement(ReleaseCard, {
    slug: "codelphi",
    release,
    changes: overrides.aiChanges ?? aiChanges,
    behaviorChanges: overrides.behaviorChanges ?? behaviorChanges,
    reviewedChanges: overrides.reviewedChanges,
    tasks: overrides.tasks ?? tasks,
    canEdit: overrides.canEdit ?? false,
    defaultOpen: overrides.defaultOpen,
    deepLinkHash: overrides.deepLinkHash,
  }));
}

const tasks: RegressionTaskView[] = [
  { taskId: 9, releaseId: 7, subject: { kind: "scenario", scenarioId: 501 }, status: "pending", checkedBy: null, checkedAt: null, skipReason: null, failureNote: null, featureName: "统一登录", reference: "HP-1", primaryChangeId: 101, scenarioContext: null, scenarioAction: null, sources: [101], reasons: [{ hitType: "behavior_change", matchedPath: null, featureId: 11, scenarioId: 501 }] },
  { taskId: 10, releaseId: 7, subject: { kind: "scenario", scenarioId: 502 }, status: "pending", checkedBy: null, checkedAt: null, skipReason: null, failureNote: null, featureName: "统一登录", reference: "HP-2", primaryChangeId: 102, scenarioContext: null, scenarioAction: null, sources: [102], reasons: [{ hitType: "behavior_change", matchedPath: null, featureId: 11, scenarioId: 502 }] },
];

describe("release card collapse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the latest release expanded with a count summary", () => {
    const html = renderCard({ defaultOpen: true });
    expect(html).toContain("release-details");
    expect(html).toContain('class="behavior-section regression-section" id="regression-7" open=""');
    expect(html).toContain("行为变化 2 条");
    expect(html).toContain("变更说明 1 条");
  });

  it("renders reviewed audit items alongside the canonical projection", () => {
    const html = renderCard({
      defaultOpen: true,
      reviewedChanges: [{ id: 301, releaseId: 7, featureName: "统一登录", kind: "reviewed", description: "内部实现已检查", userImpact: "", evidence: [] }],
    });
    expect(html).toContain("变更说明 2 条");
    expect(html).toContain("已检查");
    expect(html).toContain("内部实现已检查");
  });

  it("renders older releases collapsed", () => {
    const html = renderCard({ defaultOpen: false });
    expect(html).toContain("release-details");
    expect(html).not.toContain(' open=""');
    expect(html).not.toContain("open");
    expect(html).toContain("行为变化 2 条");
  });

  it("keeps quiet releases as inline text without a toggle", () => {
    const html = renderCard({ behaviorChanges: [], aiChanges: [], tasks: [] });
    expect(html).not.toContain("release-details");
    expect(html).toContain("未发现规格行为变化");
    expect(html).toContain("瘦身回归");
  });

  it("lists wording-folded differences in a separate audit section", () => {
    const html = renderToStaticMarkup(createElement(ReleaseCard, {
      slug: "codelphi",
      release,
      changes: [],
      behaviorChanges,
      foldedChanges: [
        { id: -1, releaseId: 7, kind: "changed", entityType: "scenario", featureName: "统一登录", scenarioReference: "HP-3", summary: "场景表述仅措辞差异（行为等价，未计入行为变化）", before: null, after: null, reason: "wording" },
        { id: -2, releaseId: 8, kind: "changed", entityType: "scenario", featureName: "统一登录", scenarioReference: "HP-4", summary: "其他发布的折叠项", before: null, after: null, reason: "renumber" },
      ],
      tasks,
      canEdit: false,
    }));
    expect(html).toContain("另有 1 条差异判定为仅措辞/编号调整");
    expect(html).toContain("场景表述仅措辞差异（行为等价，未计入行为变化）");
    expect(html).not.toContain("其他发布的折叠项");
  });
  it("opens for both release and regression deep links", () => {
    const releaseHash = renderCard({ defaultOpen: false, deepLinkHash: "#release-7" });
    const regressionHash = renderCard({ defaultOpen: false, deepLinkHash: "#regression-7" });
    const unrelatedHash = renderCard({ defaultOpen: false, deepLinkHash: "#release-8" });

    expect(releaseHash).toContain('<details class="release-details" open="">');
    expect(regressionHash).toContain('<details class="release-details" open="">');
    expect(unrelatedHash).not.toContain('<details class="release-details" open="">');
  });

  it("does not expose retired release-notes controls", () => {
    expect(renderCard({ defaultOpen: true })).not.toContain("release-notes");
  });
});

describe("regression task rendering", () => {
  it("shows pending and failed counts with a visible regression anchor outside technical details", () => {
    const html = renderCard({
      defaultOpen: false,
      tasks: [tasks[0], { ...tasks[1], status: "failed" }],
    });

    expect(html).toContain('class="release-regression-summary" href="#regression-7"');
    expect(html).toContain("回归 2 项 · 待验证 1 · 未通过 1");
    expect(html).toContain('id="regression-7"');
    expect(html).toContain('</details><details class="behavior-section regression-section" id="regression-7">');
  });

  it("shows a zero-attention summary without hiding passed work", () => {
    const html = renderCard({ tasks: [{ ...tasks[0], status: "passed" }] });
    expect(html).toContain("回归 1 项 · 待验证 0 · 未通过 0");
  });
  it("shows the marker for a non-pending task", () => {
    const html = renderCard({
      defaultOpen: true,
      tasks: [{ ...tasks[0], status: "passed", checkedBy: "pm@example.com" }],
    });
    expect(html).toContain("由 pm@example.com 标记");
  });

  it("shows reason tags and impact-only tasks without a change card", () => {
    const html = renderCard({
      defaultOpen: true,
      tasks: [
        { ...tasks[1], primaryChangeId: null, scenarioContext: null, scenarioAction: null, sources: [], reasons: [{ hitType: "evidence_path", matchedPath: "lib/token.ts", featureId: 11, scenarioId: 502 }] },
      ],
    });
    expect(html).toContain("影响面推荐");
    expect(html).toContain("证据路径命中");
    expect(html).toContain("lib/token.ts");
    expect(html).not.toContain("由 ");
  });

  it("renders read-only regression statuses as badges instead of disabled selects", () => {
    const html = renderCard({
      defaultOpen: true,
      tasks: [{ ...tasks[0], status: "passed" }],
    });
    expect(html).toContain('<span class="regression-status passed">已通过</span>');
    expect(html).not.toContain("<select");
    expect(html).not.toContain("disabled");
  });

  it("does not render skip or failure note inputs for read-only regression tasks", () => {
    const skipped = renderCard({ defaultOpen: true, tasks: [{ ...tasks[0], status: "skipped", skipReason: "不适用" }] });
    const failed = renderCard({ defaultOpen: true, tasks: [{ ...tasks[0], status: "failed", failureNote: "链接失效" }] });
    expect(skipped).not.toContain("regression-note");
    expect(failed).not.toContain("regression-note");
    expect(skipped).not.toContain("<select");
    expect(failed).not.toContain("<select");
  });

  it("keeps status selects and applicable note inputs for editors", () => {
    const html = renderCard({
      defaultOpen: true,
      canEdit: true,
      tasks: [{ ...tasks[0], status: "failed", failureNote: "链接失效" }],
    });
    expect(html).toContain("<select");
    expect(html).not.toContain("disabled");
    expect(html).toContain("regression-note");
  });
});
