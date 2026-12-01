import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anchorsInScope, applyDecisions, featuresOutsideWindow, qualityFlags, readDecisions, registerCanonicalGroups, releaseSummary, seedAnchorsFromFeatures, unresolvedFlags } from "../lib/behavior-engine/quality.js";
import { prepareBehaviorWorkspace } from "../lib/behavior-engine/workspace.js";
import { publishBehaviorWorkspace } from "../lib/behavior-engine/upload.js";
import { fetchContext } from "../lib/client-publish/server.js";
import type { SpecFeature, SpecScenario } from "../lib/spec-diff.js";

// 2026-12-01 检讨（docs/behavior-ledger-quality-retro-2026-12-01.md）里的几件事，逐条钉住：
// 范围越过账本基线的窗口要被拒绝；裁决要决定上传什么；借错名字的候选没处理不传；摘要不再是模板句。

vi.mock("../lib/client-publish/server.js", () => ({ fetchContext: vi.fn(), uploadProposal: vi.fn() }));

const exec = promisify(execFile);
const git = (cwd: string, ...args: string[]) => exec("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

const scenario = (path: string): SpecScenario => ({ reference: "HP-1", context: "c", action: "a", outcome: "o", category: "happy", evidence: [{ path, startLine: 1 }] });
const feature = (name: string, ...paths: string[]): SpecFeature => ({ name, summary: `${name} 的摘要`, scenarios: paths.map(scenario) });

describe("behavior-engine quality: seeded anchors", () => {
  it("turns the previous run into anchors with full scenario text plus a name → evidence map", () => {
    const seed = seedAnchorsFromFeatures([feature("规格核实", "lib/spec-verification.ts"), feature("规格核实", "components/verify-spec-button.tsx"), feature("没场景的功能")]);
    expect(seed.anchors).toHaveLength(1);
    expect(seed.anchors[0]).toMatchObject({ name: "规格核实", scenarios: [{ reference: "HP-1", context: "c", action: "a", outcome: "o" }] });
    // 同名功能的证据并在一起；没有场景的功能进不了锚，证据照样登记。
    expect([...(seed.evidence.get("规格核实") ?? [])].sort()).toEqual(["components/verify-spec-button.tsx", "lib/spec-verification.ts"]);
    expect(seed.evidence.get("没场景的功能")).toEqual(new Set());
  });

  it("flags a candidate that reuses a seeded name but shares no evidence with that feature", () => {
    const seed = seedAnchorsFromFeatures([feature("规格核实", "lib/spec-verification.ts")]);
    const flags = qualityFlags([feature("规格核实", "lib/spec-verification.ts", "lib/intro-material.ts"), feature("规格核实", "lib/intro-material.ts"), feature("新功能", "lib/a.ts")], seed.evidence);
    // 2026-12-01 的 c067：名字是「规格核实」，内容是介绍材料草稿的锚定校验。
    expect(flags).toEqual([expect.objectContaining({ candidateId: "c002", name: "规格核实", flag: "name-mismatch" })]);
    // 没带锚就查不出借名，只能查证据种类。
    expect(qualityFlags([feature("规格核实", "lib/intro-material.ts")])).toEqual([]);
  });

  it("flags a candidate that reuses the name of a feature whose files are not even in this run's scope", () => {
    // 2026-12-01 端到端时抓到：发布稿在 #39 下线后，「发布稿面板」仍被提取出来——模型照着锚把场景抄过来，挂到本次范围的文件上。
    const previous = [feature("发布稿面板", "lib/ui-strings/product.ts", "components/release-notes-panel.tsx"), feature("发布变化列表", "components/product-changes.tsx")];
    const seed = seedAnchorsFromFeatures(previous);
    const scope = new Set(["components/release-card.tsx", "components/product-changes.tsx"]);
    expect(anchorsInScope(seed, scope).map((anchor) => anchor.name)).toEqual(["发布变化列表"]);
    const flags = qualityFlags([feature("发布稿面板", "components/release-card.tsx"), feature("发布变化列表", "components/product-changes.tsx", "components/release-card.tsx")], seed.evidence, scope);
    expect(flags).toEqual([expect.objectContaining({ candidateId: "c001", name: "发布稿面板", flag: "name-mismatch", detail: expect.stringContaining("都不在本次范围里") })]);
    // 不给范围时不做「文件不在范围里」的判断，只凭证据相交：证据对不上照样标记。
    expect(qualityFlags([feature("发布稿面板", "components/release-card.tsx")], seed.evidence)).toEqual([expect.objectContaining({ candidateId: "c001", flag: "name-mismatch", detail: expect.stringContaining("沿用了") })]);
  });

  it("flags candidates whose every evidence path is a UI copy table or a stylesheet", () => {
    const flags = qualityFlags([feature("全局界面", "app/globals.css"), feature("面板文案", "lib/ui-strings/product.ts"), feature("混合", "lib/ui-strings/product.ts", "components/panel.tsx"), feature("正常", "components/panel.tsx")]);
    expect(flags.map((flag) => flag.candidateId)).toEqual(["c001", "c002"]);
    expect(flags.every((flag) => flag.flag === "non-behavior-evidence")).toBe(true);
  });

  it("also registers canonical group names, so a borrowed group name is caught too", () => {
    const previous = [feature("发布稿起草", "lib/release-notes.ts"), feature("发布稿面板", "components/release-notes-panel.tsx")];
    const seed = registerCanonicalGroups(seedAnchorsFromFeatures(previous), { canonical: [{ name: "发布稿生命周期管理", members: [{ candidateId: "c001" }, { candidateId: "c002" }] }] }, previous);
    // 锚不变：组名不进提示词；只补核对用的证据。
    expect(seed.anchors.map((anchor) => anchor.name)).toEqual(["发布稿起草", "发布稿面板"]);
    // 2026-12-01 的 c037：规范组名被套在 get_feedback 上。两边都引到了文案表也不算重叠——只比分析目标。
    const previousWithCopy = [feature("发布稿起草", "lib/release-notes.ts", "lib/ui-strings/product.ts"), feature("发布稿面板", "components/release-notes-panel.tsx")];
    const withCopy = registerCanonicalGroups(seedAnchorsFromFeatures(previousWithCopy), { canonical: [{ name: "发布稿生命周期管理", members: [{ candidateId: "c001" }, { candidateId: "c002" }] }] }, previousWithCopy);
    const flags = qualityFlags([feature("发布稿生命周期管理", "lib/mcp/server.ts", "lib/ui-strings/product.ts"), feature("发布稿生命周期管理", "components/release-notes-panel.tsx", "lib/x.ts")], withCopy.evidence);
    expect(flags.filter((flag) => flag.flag === "name-mismatch")).toEqual([expect.objectContaining({ candidateId: "c001", flag: "name-mismatch" })]);
    // 旧版证据只在文案表里时无从比较，不标记。
    const noiseOnly = seedAnchorsFromFeatures([feature("旧文案功能", "lib/ui-strings/product.ts")]);
    expect(qualityFlags([feature("旧文案功能", "lib/analysis-target.ts")], noiseOnly.evidence)).toEqual([]);
  });
});

describe("behavior-engine quality: decisions decide what gets uploaded", () => {
  const canonical = { canonical: [{ stableId: "C01", name: "产品移除入口与权限" }], decisions: [
    { decisionId: "d1", at: "now", actor: "human:t", kind: "reject-candidate", subjectCandidateIds: ["c002"], rationale: "", evidencePaths: [] },
    { decisionId: "d2", at: "now", actor: "human:t", kind: "rename", subjectCandidateIds: ["c003"], targetCanonicalId: "C01", rationale: "", evidencePaths: [] },
    { decisionId: "d3", at: "now", actor: "human:t", kind: "rename", subjectCandidateIds: ["c004"], revisedContent: { name: "分析目标判定" }, rationale: "", evidencePaths: [] },
    { candidateId: "c005", action: "scope-reject", note: "简写形状" },
    { candidateId: "c006", action: "rename", name: "改名后的", note: "简写形状" },
    { candidateId: "c001", action: "keep-independent", note: "只影响本地规范层" },
  ] };

  it("reads both the typed shape and the shorthand used since 2026-11-30", () => {
    const decisions = readDecisions(canonical);
    expect([...decisions.excluded].sort()).toEqual(["c002", "c005"]);
    expect([...decisions.renames]).toEqual([["c003", "产品移除入口与权限"], ["c004", "分析目标判定"], ["c006", "改名后的"]]);
  });

  it("drops rejected candidates and renames the rest without touching the raw list", () => {
    const raw = ["a", "b", "c", "d", "e", "f"].map((name) => feature(name, "lib/x.ts"));
    const uploaded = applyDecisions(raw, readDecisions(canonical));
    expect(uploaded.map((f) => f.name)).toEqual(["a", "产品移除入口与权限", "分析目标判定", "改名后的"]);
    expect(raw.map((f) => f.name)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("a flag counts as handled once the candidate is rejected, or a borrowed name is replaced", () => {
    const flags = qualityFlags([feature("借名", "lib/other.ts"), feature("文案", "lib/ui-strings/product.ts")], seedAnchorsFromFeatures([feature("借名", "lib/spec.ts")]).evidence);
    const renamed = readDecisions({ canonical: [], decisions: [{ candidateId: "c001", action: "rename", name: "新名字" }] });
    // 错名的改了名就算处理；文案候选改名也没用，只能拒绝。
    expect(unresolvedFlags(flags, renamed).map((flag) => flag.candidateId)).toEqual(["c002"]);
    expect(unresolvedFlags(flags, readDecisions({ canonical: [], decisions: [{ candidateId: "c002", action: "scope-reject" }] })).map((flag) => flag.candidateId)).toEqual(["c001"]);
    expect(unresolvedFlags(flags, readDecisions({ canonical: [], decisions: [{ candidateId: "c001", action: "scope-reject" }, { candidateId: "c002", action: "scope-reject" }] }))).toEqual([]);
    // 人看过、确认没问题：confirm 让任何标记到此为止，候选原名上传。
    const confirmed = readDecisions({ canonical: [], decisions: [{ candidateId: "c001", action: "confirm" }, { decisionId: "d", at: "now", actor: "human:t", kind: "confirm-candidate", subjectCandidateIds: ["c002"], rationale: "", evidencePaths: [] }] });
    expect(unresolvedFlags(flags, confirmed)).toEqual([]);
    expect(applyDecisions(["a", "b"].map((name) => feature(name, "lib/x.ts")), confirmed).map((f) => f.name)).toEqual(["a", "b"]);
  });
});

describe("behavior-engine quality: window and summary", () => {
  it("finds features whose evidence lies entirely outside the release window", () => {
    const features = [feature("窗口内", "src/b.ts"), feature("窗口外", "src/old.ts"), feature("跨两边", "src/old.ts", "src/b.ts"), feature("无证据")];
    expect(featuresOutsideWindow(features, new Set(["src/b.ts", "app/globals.css"])).map((f) => f.name)).toEqual(["窗口外"]);
  });

  it("builds the release summary from the digest card and never from a template", () => {
    expect(releaseSummary({ digest: null, windowFiles: 3, addedFiles: 1, features: 4 })).toContain("未起草对账摘要");
    const drafted = releaseSummary({ digest: { reviewedBy: null, overall: "以内部能力重组为主。", topChanges: [{ name: "发布变化列表" }, { name: "产品设置" }] }, windowFiles: 3, addedFiles: 1, features: 4 });
    expect(drafted).toContain("（AI 起草 · 待发布负责人核准）以内部能力重组为主。 重点：发布变化列表、产品设置。");
    const reviewed = releaseSummary({ digest: { reviewedBy: "lei", overall: "以内部能力重组为主。", topChanges: [] }, windowFiles: 3, addedFiles: 1, features: 4 });
    expect(reviewed.startsWith("以内部能力重组为主。")).toBe(true);
    for (const summary of [drafted, reviewed]) {
      expect(summary).toContain("变更窗口 3 个文件（新增 1）；本提案 4 个功能");
      expect(summary).not.toContain("行为对账引擎");
    }
  });
});

describe("behavior-engine prepare against the ledger baseline", () => {
  let root: string;
  let repo: string;
  let base: string;
  let head: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "behavior-prepare-"));
    repo = join(root, "repo");
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src", "old.ts"), "export const old = 1;\n");
    await writeFile(join(repo, "src", "a.ts"), "export const a = 1;\n");
    await git(repo, "init", "-q", "-b", "main");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "base");
    base = (await git(repo, "rev-parse", "HEAD")).stdout.trim();
    await writeFile(join(repo, "src", "a.ts"), "export const a = 2;\n");
    await mkdir(join(repo, "lib", "ui-strings"), { recursive: true });
    await mkdir(join(repo, "app"), { recursive: true });
    await writeFile(join(repo, "src", "b.ts"), "export const b = 1;\n");
    await writeFile(join(repo, "lib", "ui-strings", "x.ts"), "export const X = { \"zh-CN\": \"文案\" };\n");
    await writeFile(join(repo, "app", "globals.css"), "body { margin: 0; }\n");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "change");
    head = (await git(repo, "rev-parse", "HEAD")).stdout.trim();
  }, 60_000);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("takes the analysis targets changed since the baseline as the scope when no scope is given", async () => {
    const workdir = join(root, "w-auto");
    const outcome = await prepareBehaviorWorkspace({ workdir, repoRoot: repo, revision: head, scope: { dirs: [], files: [] }, base });
    expect(outcome.baseline).toEqual({ sha: base, source: "flag" });
    expect(outcome.windowFiles).toBe(4);
    // 样式表和文案表在窗口里，但不是分析目标，进不了提取。
    expect(outcome.manifest.scope.files).toEqual(["src/a.ts", "src/b.ts"]);
    expect(outcome.sources).toBe(2);
    expect(outcome.manifest.baseline?.sha).toBe(base);
  }, 60_000);

  it("refuses a scope that reaches outside the window unless the operator insists", async () => {
    const scope = { dirs: [], files: ["src/a.ts", "src/old.ts"] };
    await expect(prepareBehaviorWorkspace({ workdir: join(root, "w-wide"), repoRoot: repo, revision: head, scope, base })).rejects.toMatchObject({ name: "window_scope_mismatch", message: expect.stringContaining("src/old.ts") });
    const outcome = await prepareBehaviorWorkspace({ workdir: join(root, "w-wide-ok"), repoRoot: repo, revision: head, scope, base, allowWiderWindow: true });
    expect(outcome.sources).toBe(2);
    // 没有基线就不核对（离线 prepare 仍然可用）。
    const offline = await prepareBehaviorWorkspace({ workdir: join(root, "w-offline"), repoRoot: repo, revision: head, scope });
    expect(offline.baseline).toBeNull();
    expect(offline.sources).toBe(2);
  }, 60_000);

  it("skips stylesheets and copy tables even when they are named explicitly", async () => {
    const outcome = await prepareBehaviorWorkspace({ workdir: join(root, "w-noise"), repoRoot: repo, revision: head, scope: { dirs: [], files: ["src/a.ts", "app/globals.css", "lib/ui-strings/x.ts"] }, base });
    expect(outcome.sources).toBe(1);
    expect(outcome.manifest.scope.files).toEqual(["src/a.ts", "app/globals.css", "lib/ui-strings/x.ts"]);
  }, 60_000);
});

describe("behavior-engine publish gates (dry run, server context mocked)", () => {
  let root: string;
  let repo: string;
  let base: string;
  let head: string;
  let workdir: string;
  const product = { slug: "demo", name: "Demo", description: "已有的简介", currentVersionId: 1, currentRevisionSha: "", analysisExecutor: "client", sourceRoots: [], repository: { repositoryId: 1, provider: "local", host: null, owner: null, name: null } };

  const writeWorkspace = async (options: { decisions?: unknown[]; flags?: unknown[]; baseline?: string }) => {
    await rm(workdir, { recursive: true, force: true });
    await mkdir(join(workdir, "work-orders"), { recursive: true });
    const features = [feature("窗口里的功能", "src/b.ts"), feature("窗口外的功能", "src/old.ts"), feature("借错名字", "src/b.ts")];
    await writeFile(join(workdir, "manifest.json"), JSON.stringify({ engine: "behavior", repositoryRoot: repo, revision: head, treeSha: "t", branch: "main", message: "feat: something", baseline: { sha: options.baseline ?? base, source: "server" } }));
    await writeFile(join(workdir, "candidates.json"), JSON.stringify({ revision: head, partitions: 1, features, changes: [] }));
    await writeFile(join(workdir, "canonical.json"), JSON.stringify({ reviewedBy: "tester", canonical: [], decisions: options.decisions ?? [] }));
    await writeFile(join(workdir, "quality.json"), JSON.stringify({ flags: options.flags ?? [{ candidateId: "c003", name: "借错名字", flag: "name-mismatch", detail: "证据对不上" }] }));
    await writeFile(join(workdir, "work-orders", "partition-001.json"), JSON.stringify({ sources: [{ path: "src/b.ts", content: "1: export const b = 1;" }] }));
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "behavior-publish-"));
    workdir = join(root, "run");
    // publish 读配置会打开凭据文件：指到一个只有假 key 的临时文件，别碰本机真实的。
    vi.stubEnv("CODELPHI_CREDENTIALS_FILE", join(root, "credentials.env"));
    await writeFile(join(root, "credentials.env"), "CODELPHI_SNAPSHOT_KEY=test-key\n");
    repo = join(root, "repo");
    await mkdir(join(repo, "src"), { recursive: true });
    await writeFile(join(repo, "src", "old.ts"), "export const old = 1;\n");
    await writeFile(join(repo, "src", "a.ts"), "export const a = 1;\n");
    await git(repo, "init", "-q", "-b", "main");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "base");
    base = (await git(repo, "rev-parse", "HEAD")).stdout.trim();
    await writeFile(join(repo, "src", "b.ts"), "export const b = 1;\n");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "change");
    head = (await git(repo, "rev-parse", "HEAD")).stdout.trim();
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.mocked(fetchContext).mockResolvedValue({ contractVersion: "2.0.0", supportedContractVersions: ["2.0.0"], minSupportedContractVersion: "2.0.0", organization: { name: "Acme" }, products: [{ ...product, currentRevisionSha: base }] });
  });

  it("refuses to upload while a flagged candidate is neither rejected nor renamed", async () => {
    await writeWorkspace({});
    await expect(publishBehaviorWorkspace({ workdir, slug: "demo", dryRun: true })).rejects.toMatchObject({ name: "unresolved_quality_flags" });
  }, 60_000);

  it("refuses features that lie entirely outside the window since the ledger baseline", async () => {
    await writeWorkspace({ decisions: [{ candidateId: "c003", action: "scope-reject" }] });
    await expect(publishBehaviorWorkspace({ workdir, slug: "demo", dryRun: true })).rejects.toMatchObject({ name: "window_scope_mismatch", message: expect.stringContaining("窗口外的功能") });
  }, 60_000);

  it("uploads what the decisions leave: rejected ones dropped, renamed ones under their new name", async () => {
    await writeWorkspace({ decisions: [{ candidateId: "c002", action: "scope-reject" }, { candidateId: "c003", action: "rename", name: "产品移除入口与权限" }] });
    const outcome = await publishBehaviorWorkspace({ workdir, slug: "demo", dryRun: true });
    expect(outcome).toMatchObject({ dryRun: true, features: 2, excluded: 1, renamed: 1, specVersionId: null });
    const plan = JSON.parse(await readFile(outcome.receiptPath, "utf8")) as { uploaded: Array<{ name: string }>; summary: string; windowFiles: number };
    expect(plan.uploaded.map((f) => f.name)).toEqual(["窗口里的功能", "产品移除入口与权限"]);
    expect(plan.windowFiles).toBe(1);
    expect(plan.summary).not.toContain("行为对账引擎");
  }, 60_000);

  it("widens the window only when the operator insists, so the release still accounts for those features", async () => {
    await writeWorkspace({ flags: [] });
    const outcome = await publishBehaviorWorkspace({ workdir, slug: "demo", dryRun: true, allowWiderWindow: true });
    const plan = JSON.parse(await readFile(outcome.receiptPath, "utf8")) as { widenedWindow: string[]; outsideWindow: string[]; windowFiles: number };
    expect(plan.outsideWindow).toEqual(["窗口外的功能"]);
    expect(plan.widenedWindow).toEqual(["src/old.ts"]);
    expect(plan.windowFiles).toBe(2);
  }, 60_000);

  it("stops when the ledger head moved on after prepare", async () => {
    await writeWorkspace({ flags: [], decisions: [{ candidateId: "c002", action: "scope-reject" }, { candidateId: "c003", action: "scope-reject" }] });
    vi.mocked(fetchContext).mockResolvedValue({ contractVersion: "2.0.0", supportedContractVersions: ["2.0.0"], minSupportedContractVersion: "2.0.0", organization: { name: "Acme" }, products: [{ ...product, currentRevisionSha: head }] });
    await expect(publishBehaviorWorkspace({ workdir, slug: "demo", dryRun: true })).rejects.toMatchObject({ name: "baseline_moved" });
  }, 60_000);
});
