import { describe, expect, it, vi } from "vitest";
import type { AnalysisResult, analyzeWithAI } from "../lib/ai";
import { AiOutputTruncatedError } from "../lib/ai";
import type { AnalysisPartition } from "../lib/remote-analysis";
import { mergeChunkResults } from "../lib/extraction-merge";
import { evidenceAllowSet, extractPassWithRetry, extractPassWithTruncationRecovery, sanitizeEvidence } from "../lib/extraction-pass";

const result: AnalysisResult = {
  product: { description: "Test product", evidence: [{ path: "lib/feature.ts", startLine: 1 }] },
  release: { title: "Snapshot", summary: "Snapshot" },
  changes: [{ featureName: "Auth", kind: "reviewed", description: "Internal", userImpact: "", evidence: [{ path: "lib/change.ts" }] }],
  features: [{ name: "Auth", summary: "Auth", scenarios: [{ reference: "HP-1", context: "User", action: "Logs in", outcome: "Accepted", category: "happy", evidence: [{ path: "lib/feature.ts" }] }] }],
};

const partition = {
  slice: { files: [{ path: "lib/feature.ts" }] },
  sources: [{ path: "lib/feature.ts", content: "1: export const auth = true;" }],
} as AnalysisPartition;

const change = {
  message: "snapshot",
  committedAt: "2026-11-17T00:00:00Z",
  url: "",
  files: [{ path: "lib/change.ts", status: "modified", patch: "+change" }],
};

describe("shared extraction pass", () => {
  it("builds the evidence allow set from the actual partition and changed files", () => {
    expect(evidenceAllowSet(partition, change)).toEqual(new Set(["lib/feature.ts", "lib/change.ts"]));
  });

  it("leaves migration scripts out of the allow set even when the window changed them", () => {
    const withMigration = { ...change, files: [...change.files, { path: "migrations/090_add_gift_wallet.sql", status: "added", patch: "+CREATE TABLE gift_wallets (id BIGINT PRIMARY KEY);" }] };
    expect(evidenceAllowSet(partition, withMigration)).toEqual(new Set(["lib/feature.ts", "lib/change.ts"]));

    // 模型仍然引用了迁移脚本：这条场景没有可溯源的证据，整条剔除，不带着迁移证据进规格。
    const sanitized = structuredClone(result);
    sanitized.features[0].scenarios[0].evidence = [{ path: "migrations/090_add_gift_wallet.sql", startLine: 1 }];
    const summary = sanitizeEvidence(sanitized, evidenceAllowSet(partition, withMigration), "test");
    expect(sanitized.features).toEqual([]);
    expect(summary.droppedScenarios).toBe(1);
  });

  it("marks a pass whose candidates were all rejected without throwing", () => {
    const sanitized = structuredClone(result);
    sanitized.product.evidence = [{ path: "missing-product.ts" }];
    sanitized.changes[0].evidence = [{ path: "missing-change.ts" }];
    sanitized.features[0].scenarios[0].evidence = [{ path: "missing-feature.ts" }];
    const summary = sanitizeEvidence(sanitized, new Set(["lib/feature.ts"]), "test");
    expect(summary.allCandidatesRejected).toBe(true);
    expect(summary.empty).toBe(true);
    expect(sanitized.features).toEqual([]);
    expect(sanitized.changes).toEqual([]);
  });

  it("retries one failed extraction and preserves the original context", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new Error("temporary gateway failure"))
      .mockResolvedValueOnce(structuredClone(result));
    const context = { previousFeatureNames: ["Auth"], outputLanguage: "zh-CN" as const };
    const extracted = await extractPassWithRetry({
      sources: partition.sources,
      change,
      context,
      allowSet: new Set(["lib/feature.ts", "lib/change.ts"]),
      label: "test",
      analyze,
    });
    expect(extracted.pass.retries).toBe(1);
    expect(analyze).toHaveBeenCalledTimes(2);
    expect(analyze.mock.calls[0][2]).toBe(context);
    expect(analyze.mock.calls[1][2]).toBe(context);
  });

  it("fails after the second hard failure", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>().mockRejectedValue(new Error("gateway unavailable"));
    await expect(extractPassWithRetry({
      sources: partition.sources,
      change,
      context: {},
      allowSet: new Set(["lib/feature.ts"]),
      label: "test",
      analyze,
    })).rejects.toThrow("gateway unavailable");
    expect(analyze).toHaveBeenCalledTimes(2);
  });
});

describe("single-pass truncation recovery", () => {
  const twoSourcePartition = {
    slice: { files: [{ path: "lib/a.ts" }, { path: "lib/b.ts" }] },
    sources: [{ path: "lib/a.ts", content: "1: a" }, { path: "lib/b.ts", content: "1: b" }],
  } as AnalysisPartition;

  const fourSourcePartition = {
    slice: { files: [{ path: "lib/a.ts" }, { path: "lib/b.ts" }, { path: "lib/c.ts" }, { path: "lib/d.ts" }] },
    sources: [
      { path: "lib/a.ts", content: "1: a" },
      { path: "lib/b.ts", content: "1: b" },
      { path: "lib/c.ts", content: "1: c" },
      { path: "lib/d.ts", content: "1: d" },
    ],
  } as AnalysisPartition;

  function featureResult(name: string, path: string): AnalysisResult {
    return {
      product: { description: "Test product", evidence: [{ path }] },
      release: { title: "Snapshot", summary: "Snapshot" },
      changes: [],
      features: [{ name, summary: name, scenarios: [{ reference: "HP-1", context: "User", action: "Uses it", outcome: "Works", category: "happy", evidence: [{ path }] }] }],
    };
  }

  it("keeps the ordinary single pass to one call and one chunk", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>().mockResolvedValue(featureResult("Auth", "lib/a.ts"));
    const context = { previousFeatureNames: ["Before"] };
    const recovered = await extractPassWithTruncationRecovery({ partition: twoSourcePartition, change, context, label: "single/8", analyze });

    expect(analyze).toHaveBeenCalledOnce();
    expect(analyze.mock.calls[0][0]).toBe(twoSourcePartition.sources);
    expect(analyze.mock.calls[0][2]).toBe(context);
    expect(recovered.chunks).toHaveLength(1);
    expect(recovered.passes).toHaveLength(1);
  });

  it("splits once after truncation and preserves feature continuity and evidence", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockResolvedValueOnce(featureResult("Auth", "lib/a.ts"))
      .mockResolvedValueOnce(featureResult("Exports", "lib/b.ts"));
    const recovered = await extractPassWithTruncationRecovery({
      partition: twoSourcePartition,
      change,
      context: { previousFeatureNames: ["Before"] },
      label: "single/8",
      analyze,
    });

    expect(analyze).toHaveBeenCalledTimes(3);
    expect(analyze.mock.calls[0][2]?.partition).toBeUndefined();
    expect(analyze.mock.calls[1][2]?.partition).toEqual({ index: 1, total: 2 });
    expect(analyze.mock.calls[2][2]?.partition).toEqual({ index: 2, total: 2 });
    expect(analyze.mock.calls[2][2]?.previousFeatureNames).toEqual(expect.arrayContaining(["Before", "Auth"]));
    expect(mergeChunkResults(recovered.chunks).features.map((feature) => feature.name)).toEqual(["Auth", "Exports"]);
    expect(recovered.chunks[1].result.features[0].scenarios[0].evidence).toEqual([{ path: "lib/b.ts" }]);
    expect(recovered.passes).toHaveLength(2);
  });

  it("splits affected features and previous-spec anchors by evidence paths", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockResolvedValueOnce(featureResult("Auth", "lib/a.ts"))
      .mockResolvedValueOnce(featureResult("Exports", "lib/b.ts"));
    const previousSpec = [
      {
        name: "Auth",
        summary: "Auth",
        scenarios: [{
          reference: "HP-1",
          context: "c",
          action: "a",
          outcome: "o",
          category: "happy" as const,
          evidence: [{ path: "lib/a.ts" }],
        }],
      },
      {
        name: "Billing",
        summary: "Billing",
        scenarios: [{
          reference: "HP-1",
          context: "c",
          action: "a",
          outcome: "o",
          category: "happy" as const,
          evidence: [{ path: "lib/b.ts" }],
        }],
      },
      {
        name: "Exports",
        summary: "Exports",
        scenarios: [{
          reference: "HP-1",
          context: "c",
          action: "a",
          outcome: "o",
          category: "happy" as const,
          evidence: [{ path: "lib/c.ts" }],
        }],
      },
    ];
    const affectedPathsByName = new Map([
      ["Auth", new Set(["lib/a.ts"])],
      ["Billing", new Set(["lib/b.ts"])],
      ["Exports", new Set(["lib/c.ts"])],
    ]);

    await extractPassWithTruncationRecovery({
      partition: twoSourcePartition,
      change,
      context: { previousFeatureNames: ["Auth", "Billing", "Exports"], previousSpec, affectedFeatureNames: ["Auth", "Billing", "Exports"] },
      affectedPathsByName,
      label: "single/8",
      analyze,
    });

    expect(analyze.mock.calls[1][2]?.affectedFeatureNames).toEqual(["Auth"]);
    expect(analyze.mock.calls[1][2]?.previousSpec?.map((feature) => feature.name)).toEqual(["Auth"]);
    expect(analyze.mock.calls[2][2]?.affectedFeatureNames).toEqual(["Billing"]);
    expect(analyze.mock.calls[2][2]?.previousSpec?.map((feature) => feature.name)).toEqual(["Billing"]);
  });

  it("recursively splits a truncated half and preserves all three chunks", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockResolvedValueOnce(featureResult("Auth", "lib/a.ts"))
      .mockResolvedValueOnce(featureResult("Billing", "lib/b.ts"))
      .mockResolvedValueOnce(featureResult("Exports", "lib/c.ts"));
    const recovered = await extractPassWithTruncationRecovery({
      partition: fourSourcePartition,
      change,
      context: { previousFeatureNames: ["Before"] },
      label: "single/8",
      analyze,
    });

    expect(analyze).toHaveBeenCalledTimes(5);
    expect(analyze.mock.calls[1][2]?.partition).toEqual({ index: 1, total: 2 });
    expect(analyze.mock.calls[2][2]?.partition).toEqual({ index: 1, total: 2 });
    expect(analyze.mock.calls[3][2]?.partition).toEqual({ index: 2, total: 2 });
    expect(analyze.mock.calls[4][2]?.partition).toEqual({ index: 2, total: 2 });
    expect(analyze.mock.calls[4][2]?.previousFeatureNames).toEqual(expect.arrayContaining(["Before", "Auth", "Billing"]));
    expect(mergeChunkResults(recovered.chunks).features.map((feature) => feature.name)).toEqual(["Auth", "Billing", "Exports"]);
  });

  it("allows a fourth split level by default when earlier leaves still truncate", async () => {
    const files = Array.from({ length: 16 }, (_, index) => ({ path: `lib/f${index}.ts` }));
    const deepPartition = {
      slice: { files },
      sources: files.map((file) => ({ ...file, content: `1: ${file.path}` })),
    } as AnalysisPartition;
    let successful = 0;
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockImplementation(async (sources) => {
        const name = ["F0", "F1", "F2", "F3", "F4"][successful];
        successful += 1;
        return featureResult(name, sources[0].path);
      });

    const recovered = await extractPassWithTruncationRecovery({
      partition: deepPartition,
      change,
      context: {},
      label: "single/8",
      analyze,
    });

    expect(analyze).toHaveBeenCalledTimes(9);
    expect(recovered.chunks.flatMap((chunk) => chunk.result.features.map((feature) => feature.name))).toEqual(["F0", "F1", "F2", "F3", "F4"]);
  });

  it("splits a single source file by lines when its output truncates", async () => {
    const multiLinePartition = {
      slice: { files: [{ path: "lib/feature.ts" }] },
      sources: [{ path: "lib/feature.ts", content: "1: a\n2: b\n3: c\n4: d" }],
    } as AnalysisPartition;
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new AiOutputTruncatedError())
      .mockResolvedValueOnce(featureResult("Auth", "lib/feature.ts"))
      .mockResolvedValueOnce(featureResult("Exports", "lib/feature.ts"));

    const recovered = await extractPassWithTruncationRecovery({
      partition: multiLinePartition,
      change,
      context: {},
      label: "single/8",
      analyze,
    });

    expect(analyze).toHaveBeenCalledTimes(3);
    expect(analyze.mock.calls[1][0][0].content).toBe("1: a\n2: b");
    expect(analyze.mock.calls[2][0][0].content).toBe("3: c\n4: d");
    expect(recovered.chunks).toHaveLength(2);
    expect(recovered.chunks[0].result.features[0].scenarios[0].evidence).toEqual([{ path: "lib/feature.ts" }]);
  });

  it("stops splitting at the configured depth and when only one source remains", async () => {
    const splitFailure = vi.fn<typeof analyzeWithAI>().mockRejectedValue(new AiOutputTruncatedError());
    await expect(extractPassWithTruncationRecovery({
      partition: twoSourcePartition,
      change,
      context: {},
      label: "single/8",
      maxDepth: 1,
      analyze: splitFailure,
    })).rejects.toBeInstanceOf(AiOutputTruncatedError);
    expect(splitFailure).toHaveBeenCalledTimes(2);

    const singleFailure = vi.fn<typeof analyzeWithAI>().mockRejectedValue(new AiOutputTruncatedError());
    await expect(extractPassWithTruncationRecovery({
      partition,
      change,
      context: {},
      label: "single/8",
      analyze: singleFailure,
    })).rejects.toBeInstanceOf(AiOutputTruncatedError);
    expect(singleFailure).toHaveBeenCalledOnce();
  });

  it("keeps non-truncation retry behavior without splitting", async () => {
    const analyze = vi.fn<typeof analyzeWithAI>()
      .mockRejectedValueOnce(new Error("temporary gateway failure"))
      .mockResolvedValueOnce(featureResult("Auth", "lib/a.ts"));
    const recovered = await extractPassWithTruncationRecovery({
      partition: twoSourcePartition,
      change,
      context: {},
      label: "single/8",
      analyze,
    });

    expect(analyze).toHaveBeenCalledTimes(2);
    expect(analyze.mock.calls[1][2]?.partition).toBeUndefined();
    expect(recovered.chunks).toHaveLength(1);
    expect(recovered.passes[0].retries).toBe(1);
  });
});
