import { describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Budget, BudgetExhaustedError, estimateCostCny, loadPricing } from "../lib/behavior-engine/budget.js";
import { applyGovernanceRules, llmGroupingStrategy, loadState, saveState } from "../lib/behavior-engine/canonicalize.js";
import { reconcile } from "../lib/behavior-engine/reconcile.js";
import { buildReadingData, renderReadingHtml } from "../lib/behavior-engine/reading.js";
import type { FeatureCandidate, GroupingProposal } from "../lib/behavior-engine/types.js";
import type { SpecFeature, SpecScenario } from "../lib/spec-diff.js";

const scenario = (reference: string, context: string, outcome: string): SpecScenario => ({
  reference,
  context,
  action: "操作",
  outcome,
  category: "happy",
  evidence: [{ path: "src/mod/a.ts", startLine: 1 }],
});
const feature = (name: string, summary: string, scenarios: SpecScenario[]): SpecFeature => ({ name, summary, scenarios });

const candidate = (id: string, name: string, summary: string): FeatureCandidate => ({
  candidateId: id,
  name,
  summary,
  evidencePaths: ["src/mod/a.ts"],
  origin: "test",
});

describe("behavior-engine budget", () => {
  it("stops at the cap: exceeded flips after recording past the limit", async () => {
    const dir = await mkdtemp(join(tmpdir(), "behavior-budget-"));
    try {
      const budget = new Budget(join(dir, "budget.json"), 1);
      expect(budget.exceeded).toBe(false);
      budget.record({ at: "now", stage: "s", promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cachedTokens: 0, estimatedCostCny: 0.9 });
      expect(budget.exceeded).toBe(false);
      budget.record({ at: "now", stage: "s", promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cachedTokens: 0, estimatedCostCny: 0.2 });
      expect(budget.exceeded).toBe(true);
      // 状态落盘：重建后仍然超限（到顶即停是持久状态）
      const reloaded = new Budget(join(dir, "budget.json"), 1);
      expect(reloaded.exceeded).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("prices cached input tokens at the cache-hit rate", () => {
    const pricing = loadPricing();
    const cost = estimateCostCny({ promptTokens: 1_000_000, completionTokens: 0, reasoningTokens: 0, cachedTokens: 500_000 }, pricing);
    const expected = (500_000 / 1_000_000) * pricing.inputPerMTokCny + (500_000 / 1_000_000) * pricing.inputCacheHitPerMTokCny;
    expect(cost).toBeCloseTo(expected, 6);
    // 内置默认价必须与核对过的官方页一致（峰值守保守）
    expect(pricing.inputPerMTokCny).toBe(2.16);
    expect(pricing.outputPerMTokCny).toBe(8.64);
  });
});

describe("behavior-engine governance", () => {
  it("pauses auto-merging when the medium queue exceeds 20 groups", () => {
    const many: GroupingProposal[] = Array.from({ length: 25 }, (_, i) => ({
      groupId: `g${i}`,
      memberCandidateIds: [`c${i}a`, `c${i}b`],
      confidence: "medium",
      suggestedName: `g${i}`,
      rationale: "",
    }));
    const rules = applyGovernanceRules(many);
    expect(rules.paused).toBe(true);
    expect(rules.reviewQueue).toHaveLength(0);
  });

  it("keeps the queue actionable at or below the limit", () => {
    const few: GroupingProposal[] = Array.from({ length: 8 }, (_, i) => ({
      groupId: `g${i}`,
      memberCandidateIds: [`c${i}a`, `c${i}b`],
      confidence: "medium",
      suggestedName: `g${i}`,
      rationale: "",
    }));
    const rules = applyGovernanceRules(few);
    expect(rules.paused).toBe(false);
    expect(rules.reviewQueue).toHaveLength(8);
  });

  it("repairs sloppy grouping output instead of failing: duplicates dropped, missing candidates become independent low groups", async () => {
    const candidates = [candidate("c1", "登录", "账号登录"), candidate("c2", "密码校验", "校验密码"), candidate("c3", "计费", "扣款")];
    const sloppyClient = {
      async complete() {
        // c1 被分配两次、c3 被遗漏——宽容修复：保留首次、c3 自成独立组
        return JSON.stringify({
          groups: [
            { suggestedName: "认证", candidateIds: ["c1", "c2", "c1"], confidence: "high", rationale: "同一能力" },
            { suggestedName: "幽灵组", candidateIds: ["c9"], confidence: "high", rationale: "发明的候选" },
          ],
        });
      },
    };
    const proposals = await llmGroupingStrategy(sloppyClient).propose(candidates);
    const merged = proposals.find((p) => p.suggestedName === "认证");
    expect(merged?.memberCandidateIds).toEqual(["c1", "c2"]);
    const singleton = proposals.find((p) => p.memberCandidateIds.includes("c3"));
    expect(singleton?.confidence).toBe("low");
    expect(proposals.every((p) => p.memberCandidateIds.every((id) => candidates.some((c) => c.candidateId === id)))).toBe(true);
  });

  it("persists governance state to disk and reads it back", async () => {
    const dir = await mkdtemp(join(tmpdir(), "behavior-govern-"));
    try {
      const state = { candidates: [candidate("c1", "登录", "x")], proposals: [], decisions: [] };
      saveState(join(dir, "state.json"), state);
      const loaded = loadState(join(dir, "state.json"));
      expect(loaded.candidates[0].name).toBe("登录");
      expect(await readFile(join(dir, "state.json"), "utf8")).toContain("c1");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("behavior-engine reconcile", () => {
  it("classifies added / changed / suspect-vanished and never confirms removal without proofs", () => {
    const before = [
      feature("登录", "旧摘要", [scenario("HP-1", "已连接", "放行")]),
      feature("旧导出", "将被移除", [scenario("HP-1", "导出", "完成")]),
    ];
    const after = [
      feature("登录", "新摘要", [scenario("HP-1", "已连接", "放行并记录")]),
      feature("计费", "新能力", [scenario("HP-1", "有金额", "扣款")]),
    ];
    const outcome = reconcile(before, after);
    const verdicts = Object.fromEntries(outcome.entries.map((e) => [e.name, e.verdict]));
    expect(verdicts["计费"]).toBe("added");
    expect(verdicts["旧导出"]).toBe("suspect-vanished");
    expect(outcome.entries.find((e) => e.name === "旧导出")?.needsHumanDecision).toBe(true);
    const changedEntry = outcome.entries.find((e) => e.verdict === "changed");
    expect(changedEntry).toBeDefined();
  });

  it("pairs renamed variants of the same capability through identity matching", () => {
    const before = [feature("邮件采集地址", "专属收件地址管理", [scenario("HP-1", "新用户", "分配地址")])];
    const after = [feature("采集地址管理", "专属收件地址管理", [scenario("HP-1", "新用户", "分配地址")])];
    const outcome = reconcile(before, after);
    // 变体相似配对成功 → 不产生新增/疑似消失，而是同一能力的对照
    expect(outcome.entries.some((e) => e.verdict === "suspect-vanished")).toBe(false);
    expect(outcome.entries.some((e) => e.verdict === "added")).toBe(false);
  });
});

describe("behavior-engine reading", () => {
  const canon = [{ stableId: "C01", name: "登录", purpose: "认证能力", members: [{ candidateId: "c1" }] }];

  const data = buildReadingData({
    before: [feature("登录", "旧", [scenario("HP-1", "已连接", "放行")])],
    after: [feature("登录", "新", [scenario("HP-1", "已连接", "放行并审计")])],
    canon,
    beforeRev: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    afterRev: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    outcome: {
      entries: [{ canonicalId: "C01", name: "登录", verdict: "changed", needsHumanDecision: true, proof: "not_observed" }],
      changes: [{ kind: "changed", entityType: "scenario", featureName: "登录", before: scenario("HP-1", "已连接", "放行"), after: scenario("HP-1", "已连接", "放行并审计") }],
      folded: [],
    },
  });

  it("buckets entries into the five-way statistics", () => {
    expect(data.stats["内部规则改变"] ?? data.stats["用户可见行为改变"]).toBeDefined();
    expect(Object.values(data.stats).reduce((t, n) => t + n, 0)).toBe(1);
  });

  it("renders the before→now pair for changed scenarios", () => {
    const html = renderReadingHtml({ data, moduleTitle: "测试模块" });
    expect(html).toContain("原有：已连接 → 操作 → 放行");
    expect(html).toContain("现在：已连接 → 操作 → 放行并审计");
  });

  it("marks the digest card as AI-drafted until reviewed", () => {
    const html = renderReadingHtml({
      data,
      moduleTitle: "测试模块",
      digest: { draftedBy: "ai:deepseek-flash", reviewedBy: null, topChanges: [{ name: "登录", why: "规则变化", userVisible: false }], overall: "低风险", actions: ["核对归属规则"] },
    });
    expect(html).toContain("AI 起草 · 待发布负责人核准");
    expect(html).toContain("核对归属规则");
  });

  it("keeps the verification section honestly empty", () => {
    const html = renderReadingHtml({ data, moduleTitle: "测试模块" });
    expect(html).toContain("已记录、未验证");
  });
});

describe("behavior-engine consolidateDomains", () => {
  it("merges fragmented capabilities into top-level domains and remaps journeys", async () => {
    const { consolidateDomains } = await import("../lib/behavior-engine/consolidate.js");
    // 碎片化输入：15 个能力（>14 触发归并；≤14 直通）
    const caps = Array.from({ length: 15 }, (_, i) => ({
      name: `碎片能力${i + 1}`,
      summary: `能力 ${i + 1} 的描述`,
      featureNames: [i % 2 === 0 ? "登录页" : "支付页"],
    }));
    const journeys = [
      { name: "登录旅程", steps: [{ featureName: "登录页", reference: "HP-1" }] },
      { name: "支付旅程", steps: [{ featureName: "支付页", reference: "HP-1" }] },
    ];
    const client = {
      async complete() {
        return JSON.stringify({ domains: [
          { name: "认证与安全", summary: "身份认证", members: ["碎片能力1", "碎片能力3", "碎片能力5"] },
          { name: "计费与支付", summary: "支付能力", members: ["碎片能力2", "碎片能力4"] },
          { name: "其他能力", summary: "其余", members: ["碎片能力6", "碎片能力7", "碎片能力8", "碎片能力9", "碎片能力10", "碎片能力11", "碎片能力12", "碎片能力13", "碎片能力14", "碎片能力15"] },
        ] });
      },
    };
    const result = await consolidateDomains(client as never, caps, journeys);
    expect(result.capabilities).toHaveLength(3);
    // featureNames 求并集保持全覆盖
    const auth = result.capabilities.find((d) => d.name === "认证与安全")!;
    expect(auth.featureNames).toEqual(["登录页"]);
    // journeys 的 capabilityNames 按步骤功能名归属重算
    expect(result.journeys[0].capabilityNames).toEqual(["认证与安全"]);
    expect(result.journeys[1].capabilityNames).toEqual(["计费与支付"]);
  });

  it("keeps capabilities unchanged when already at top-level granularity", async () => {
    const { consolidateDomains } = await import("../lib/behavior-engine/consolidate.js");
    const caps = [
      { name: "认证", summary: "a", featureNames: ["x"] },
      { name: "计费", summary: "b", featureNames: ["y"] },
    ];
    const result = await consolidateDomains({ async complete() { throw new Error("不应调用"); } } as never, caps, []);
    expect(result.capabilities).toEqual(caps);
  });
});
