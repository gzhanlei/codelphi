import type { StructuredCompletionClient } from "../llm-client.js";
import type { SpecFeature } from "../spec-diff.js";
import type { CanonicalFeature, ReconciliationEntry } from "./types.js";

/** B 线阅读面（决策稿 §8）：对账数据装配 + 确定性 HTML 渲染 + AI 摘要卡起草。
 *  渲染全程确定性；唯一用模型的是摘要卡，产物必须带「AI 起草 · 待发布负责人核准」标注。 */

export interface EvidenceSpot {
  path: string;
  startLine: number;
}

export interface ReadingEntry extends Omit<ReconciliationEntry, "canonicalId"> {
  canonicalId: string | null;
  userFacing: "user-visible" | "internal";
  behaviorChanged: boolean;
  wordingOnly: boolean;
  disposition: { plain: string; action: string; urgency: "release-owner" | "module-owner" | "backlog" };
  evidence: EvidenceSpot[];
  scenarioDelta: {
    addedCount: number;
    removedCount: number;
    added: string[];
    removed: string[];
    pairs: Array<{ before: string; after: string }>;
    foldedWordingCount: number;
    foldedWording: Array<{ before: string; after: string }>;
  };
  driftHint?: string;
}

export interface ReadingData {
  beforeRev: string;
  afterRev: string;
  generatedAt: string;
  entries: ReadingEntry[];
  catalog: Array<{ stableId: string; name: string; purpose: string; touched: boolean }>;
  stats: Record<string, number>;
  testsOnly: Array<{ name: string }>;
  verification: { status: "not_available"; note: string };
}

export interface ReadingDigest {
  draftedBy: string;
  reviewedBy: string | null;
  topChanges: Array<{ name: string; why: string; userVisible: boolean }>;
  overall: string;
  actions: string[];
}

const URGENCY_ZH: Record<string, string> = { "release-owner": "发布负责人", "module-owner": "模块负责人", backlog: "可入待办" };
const UF_ZH: Record<string, string> = { "user-visible": "用户可见", internal: "内部实现" };
const CATEGORY_ZH: Record<string, string> = { happy: "正常", edge: "边界", error: "异常" };

function userFacingHeuristic(paths: string[]): "user-visible" | "internal" {
  return paths.some((p) => /\/api\/|\/web\/|presentation\//.test(p)) ? "user-visible" : "internal";
}

function dispositionFor(entry: { verdict: string; proof?: string }, driftHint?: string): ReadingEntry["disposition"] {
  if (entry.verdict === "suspect-vanished") {
    if (driftHint) {
      return {
        plain: `本次分析没有找到这个功能的延续证据，但它的证据代码位置与「${driftHint}」高度重叠——疑似同一功能换了名字，而不是消失。`,
        action: "对照两侧证据位置确认是否同一能力；确认后在治理层合并规范身份（不阻塞发版）。",
        urgency: "backlog",
      };
    }
    return {
      plain: "本次分析没有找到这个功能的延续证据——可能是功能真的移除了，也可能是命名漂移导致没匹配上。",
      action: "先核对该功能的证据代码位置是否仍存在于当前提交，再确认是否移除；确认前不得当作已删除。",
      urgency: "module-owner",
    };
  }
  if (entry.verdict === "changed") {
    return {
      plain: "该功能下有场景发生了实质变化（新增或消失的场景），不是单纯措辞调整。",
      action: "对照「原有→现在」确认业务规则是否改变；属于规则变化的要更新规格并通知依赖方。",
      urgency: "module-owner",
    };
  }
  if (entry.verdict === "added") {
    return { plain: "本次分析首次观测到的功能。", action: "模块负责人确认边界与命名是否进入规范层。", urgency: "module-owner" };
  }
  return { plain: "", action: "", urgency: "backlog" };
}

const escapeHtml = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const scenarioText = (s: { context: string; action: string; outcome: string }) => `${s.context} → ${s.action} → ${s.outcome}`;

/** 对账数据装配（v3：五桶统计、原有→现在对照对、等价折叠透明化、疑似消失漂移提示）。 */
export function buildReadingData(input: {
  before: SpecFeature[];
  after: SpecFeature[];
  canon: Array<Pick<CanonicalFeature, "stableId" | "name" | "purpose" | "members">>;
  beforeRev: string;
  afterRev: string;
  outcome: {
    entries: ReconciliationEntry[];
    changes: Array<{ kind: string; entityType: string; featureName: string; before: unknown; after: unknown }>;
    folded: Array<{ reason: string; entityType: string; featureName: string; before: unknown; after: unknown }>;
  };
}): ReadingData {
  const { before, after, canon, outcome } = input;
  // 跨运行映射按「规范名 = 候选名」对齐（种子重生成保证候选沿用规范名）；成员 candidateId 是运行本地 ID，不跨运行。
  const canonicalOfCandidate = new Map<string, string>();
  for (const c of canon) canonicalOfCandidate.set(c.name, c.stableId);
  const evidenceOf = new Map<string, EvidenceSpot[]>();
  for (const feature of after) {
    evidenceOf.set(feature.name, feature.scenarios.flatMap((s) => s.evidence.map((e) => ({ path: e.path, startLine: e.startLine ?? 0 }))).slice(0, 3));
  }
  const evidenceOfBefore = new Map<string, EvidenceSpot[]>();
  for (const feature of before) {
    evidenceOfBefore.set(feature.name, feature.scenarios.flatMap((s) => s.evidence.map((e) => ({ path: e.path, startLine: e.startLine ?? 0 }))));
  }

  const delta = new Map<string, { added: string[]; removed: string[]; pairs: Array<{ before: string; after: string }> }>();
  for (const change of outcome.changes) {
    if (change.entityType !== "scenario") continue;
    const bucket = delta.get(change.featureName) ?? { added: [], removed: [], pairs: [] };
    if (change.kind === "added" && change.after) bucket.added.push(scenarioText(change.after as { context: string; action: string; outcome: string }));
    if (change.kind === "removed" && change.before) bucket.removed.push(scenarioText(change.before as { context: string; action: string; outcome: string }));
    if (change.kind === "changed" && change.before && change.after) bucket.pairs.push({ before: scenarioText(change.before as { context: string; action: string; outcome: string }), after: scenarioText(change.after as { context: string; action: string; outcome: string }) });
    delta.set(change.featureName, bucket);
  }
  const foldedByFeature = new Map<string, Array<{ reason: string; before: unknown; after: unknown }>>();
  for (const f of outcome.folded) {
    const list = foldedByFeature.get(f.featureName) ?? [];
    list.push(f);
    foldedByFeature.set(f.featureName, list);
  }

  const driftHintFor = (name: string): string | undefined => {
    const paths = new Set((evidenceOfBefore.get(name) ?? []).map((e) => e.path));
    if (paths.size === 0) return undefined;
    let best: { name: string; overlap: number } | null = null;
    for (const feature of after) {
      const featurePaths = new Set(feature.scenarios.flatMap((s) => s.evidence.map((e) => e.path)));
      let overlap = 0;
      for (const p of paths) if (featurePaths.has(p)) overlap += 1;
      if (overlap > 0 && (!best || overlap > best.overlap)) best = { name: feature.name, overlap };
    }
    return best ? `${best.name}（证据位置重叠 ${best.overlap} 处）` : undefined;
  };

  const entries: ReadingEntry[] = outcome.entries.map((entry) => {
    const evidence = evidenceOf.get(entry.name) ?? [];
    const d = delta.get(entry.name) ?? { added: [], removed: [], pairs: [] };
    const folded = foldedByFeature.get(entry.name) ?? [];
    const foldedWording = folded.filter((f) => f.reason === "wording" || f.reason === "variant");
    const behaviorChanged = d.added.length > 0 || d.removed.length > 0 || d.pairs.length > 0;
    const driftHint = entry.verdict === "suspect-vanished" ? driftHintFor(entry.name) : undefined;
    return {
      ...entry,
      canonicalId: canonicalOfCandidate.get(entry.name) ?? null,
      userFacing: evidence.length > 0 ? userFacingHeuristic(evidence.map((e) => e.path)) : "internal",
      behaviorChanged,
      wordingOnly: !behaviorChanged && foldedWording.length > 0,
      disposition: dispositionFor(entry, driftHint),
      evidence,
      scenarioDelta: {
        addedCount: d.added.length,
        removedCount: d.removed.length,
        added: d.added.slice(0, 6),
        removed: d.removed.slice(0, 6),
        pairs: d.pairs.slice(0, 6),
        foldedWordingCount: foldedWording.length,
        foldedWording: foldedWording.slice(0, 4).map((f) => ({
          before: f.before ? scenarioText(f.before as { context: string; action: string; outcome: string }) : "",
          after: f.after ? scenarioText(f.after as { context: string; action: string; outcome: string }) : "",
        })),
      },
      driftHint,
    };
  });

  const stats: Record<string, number> = {};
  for (const e of entries) {
    const bucket =
      e.verdict === "suspect-vanished"
        ? "疑似消失（待人工裁决）"
        : e.verdict === "added"
          ? e.userFacing === "user-visible" ? "用户可见能力新增" : "内部机制新增"
          : e.verdict === "changed"
            ? (e.wordingOnly || (!e.behaviorChanged && e.scenarioDelta.foldedWordingCount > 0)) ? "仅描述规范化" : e.userFacing === "user-visible" ? "用户可见行为改变" : "内部规则改变"
            : "保持";
    stats[bucket] = (stats[bucket] ?? 0) + 1;
  }

  const catalog = canon.map((c) => {
    const touched = entries.some((e) => e.canonicalId === c.stableId && e.verdict !== "kept");
    return { stableId: c.stableId, name: c.name, purpose: c.purpose, touched };
  });

  const testsOnly = outcome.folded.filter((f) => f.reason === "tests-only").map((f) => ({ name: f.featureName }));
  return {
    beforeRev: input.beforeRev,
    afterRev: input.afterRev,
    generatedAt: new Date().toISOString(),
    entries,
    catalog,
    stats,
    testsOnly,
    verification: { status: "not_available", note: "验证通道尚未建设：本报告所有场景均为「已记录、未验证」状态。测试结果与人工验收接入后此处分列已验证/未验证/验证失败。" },
  };
}

/** 发布摘要卡（唯一的 AI 起草部件）：选业务影响最大的 3-5 项 + 整体判断 + 建议动作。 */
export async function draftDigest(client: StructuredCompletionClient, data: ReadingData): Promise<ReadingDigest> {
  const listing = data.entries
    .map((e) => `${e.verdict}|${e.userFacing}|+${e.scenarioDelta.addedCount}/-${e.scenarioDelta.removedCount}|${e.name}${e.proof ? `（${e.proof}）` : ""}`)
    .join("\n");
  const prompt = `你是软件发布对账的起草助手。下面是某模块两次分析对账后的行为差异清单（格式：判定|用户可见性|场景增删|功能名）：

${listing}

任务：为「第一次接触本项目的团队成员」起草发布导读。他们不熟悉实现，想知道这次发版要关注什么。输出严格 JSON：
{"topChanges":[{"name":"功能名","why":"两句话：变化意味着什么、对使用者/团队的影响","userVisible":true}],"overall":"两三句整体判断：这次发版的性质与风险水位","actions":["团队成员要做的具体动作，1-3 条"]}
要求：topChanges 选 3-5 项**业务影响最大**的（优先用户可见、场景增删多、疑似消失），不要选纯内部字段调整；overall 如实描述不确定性（人工确认项很多就说很多）；actions 必须可执行。不要发明清单外的事实。`;
  const content = await client.complete([{ role: "user", content: prompt }]);
  const jsonText = content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1);
  const parsed = JSON.parse(jsonText) as Omit<ReadingDigest, "draftedBy" | "reviewedBy">;
  return { draftedBy: "ai", reviewedBy: null, ...parsed };
}

/** 确定性渲染 v3 四段式阅读面（发布导读 → 行为变化明细 → 场景目录 → 验证与待处理）。 */
export function renderReadingHtml(input: { data: ReadingData; digest?: ReadingDigest; repoBlobUrl?: string; costCny?: number; moduleTitle: string; catalogFeatureByName?: Map<string, SpecFeature> }): string {
  const { data, digest } = input;
  const blob = (e: EvidenceSpot) => `${input.repoBlobUrl ?? ""}/${data.afterRev.slice(0, 12)}/${escapeHtml(e.path)}#L${e.startLine}`;
  const chips = (evidence?: EvidenceSpot[]) => (evidence ?? []).map((e) => `<a class="ev" href="${blob(e)}" target="_blank">${escapeHtml(e.path.split("/").pop())}:${e.startLine}</a>`).join(" ");
  const URG = URGENCY_ZH;

  const entryRows = (items: ReadingEntry[], showDelta: boolean) =>
    items
      .map((e) => {
        const uf = e.verdict !== "kept" ? `<span class="uf uf-${e.userFacing}">${escapeHtml(UF_ZH[e.userFacing] ?? "")}</span>` : "";
        const parts: string[] = [];
        if (showDelta) {
          for (const pair of e.scenarioDelta.pairs) parts.push(`<div class="pair"><div class="d-del">原有：${escapeHtml(pair.before)}</div><div class="d-add">现在：${escapeHtml(pair.after)}</div></div>`);
          for (const s of e.scenarioDelta.added) parts.push(`<div class="d-add">＋ 新增场景 ${escapeHtml(s)}</div>`);
          for (const s of e.scenarioDelta.removed) parts.push(`<div class="d-del">－ 消失场景 ${escapeHtml(s)}</div>`);
        }
        const d = parts.length > 0 ? `<div class="delta">${parts.join("")}</div>` : "";
        const fwCount = e.scenarioDelta.foldedWordingCount;
        const w =
          fwCount > 0
            ? `<details class="wording"><summary>另有 ${fwCount} 处仅措辞规范化（行为等价，不计为变化）</summary>${e.scenarioDelta.foldedWording.map((x) => `<div class="d-word">「${escapeHtml(x.before)}」→「${escapeHtml(x.after)}」</div>`).join("")}</details>`
            : "";
        const a = e.disposition.action
          ? `<div class="action">▸ ${escapeHtml(e.disposition.action)} <span class="owner">（${escapeHtml(URG[e.disposition.urgency] ?? "待办")}）</span></div>`
          : "";
        return `<div class="entry"><b>${escapeHtml(e.name)}</b>${uf} <span class="proof">${escapeHtml(e.proof ?? "")}</span><div class="plain">${escapeHtml(e.disposition.plain)}</div>${d}${w}${a}<div class="chips">${chips(e.evidence)}</div></div>`;
      })
      .join("\n");

  const digestHtml = digest
    ? `<div class="digest"><div class="draft-tag">本卡由 AI（${escapeHtml(digest.draftedBy)}）起草，状态：${digest.reviewedBy ? "已核准" : '<b style="color:var(--amber)">AI 起草 · 待发布负责人核准</b>'}</div><h3>这次发版你需要知道的事</h3><p class="overall">${escapeHtml(digest.overall)}</p>${digest.topChanges.map((t) => `<div class="entry"><b>${escapeHtml(t.name)}</b>${t.userVisible ? '<span class="uf uf-user-visible">用户可见</span>' : ""}<div class="plain">${escapeHtml(t.why)}</div></div>`).join("")}<p class="overall"><b>建议动作：</b></p><ul>${digest.actions.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>`
    : "";

  const changedCatalog = new Map(data.catalog.map((c) => [c.stableId, c.touched] as const));
  const touchedCount = data.catalog.filter((c) => c.touched).length;

  const banner = [
    { key: "用户可见能力新增", color: "var(--green)", label: "用户可见<br>能力新增" },
    { key: "用户可见行为改变", color: "var(--blue)", label: "用户可见<br>行为改变" },
    { key: "内部机制新增", color: "var(--dim)", label: "内部机制<br>新增" },
    { key: "内部规则改变", color: "var(--dim)", label: "内部规则<br>改变" },
    { key: "疑似消失（待人工裁决）", color: "var(--amber)", label: "疑似消失<br>待人工裁决" },
    { key: "仅描述规范化", color: "var(--dim)", label: "仅描述<br>规范化" },
  ]
    .map((b) => `<div><b style="color:${b.color}">${data.stats[b.key] ?? 0}</b>${b.label}</div>`)
    .join("");

  const kept = data.entries.filter((e) => e.verdict === "kept");
  const added = data.entries.filter((e) => e.verdict === "added");
  const changed = data.entries.filter((e) => e.verdict === "changed");
  const vanished = data.entries.filter((e) => e.verdict === "suspect-vanished");
  const needs = data.entries.filter((e) => e.needsHumanDecision);
  const userVisibleCount = data.entries.filter((e) => e.userFacing === "user-visible" && e.verdict !== "kept").length;

  const catalogHtml = data.catalog
    .map((c) => {
      const feature = input.catalogFeatureByName?.get(c.name);
      const badge = changedCatalog.get(c.stableId) ? '<span class="touched">本次变化</span>' : '<span class="untouched">未变</span>';
      const rows = (feature?.scenarios ?? [])
        .map((s) => {
          const cat = CATEGORY_ZH[s.category] ?? s.category;
          return `<div class="scen"><span class="ref">${escapeHtml(s.reference)}</span><span class="cat">${escapeHtml(cat)}</span><div class="flow"><b>${escapeHtml(s.context)}</b> → ${escapeHtml(s.action)} → ${escapeHtml(s.outcome)}</div><div class="chips">${chips(s.evidence.map((e) => ({ path: e.path, startLine: e.startLine ?? 0 })))}</div></div>`;
        })
        .join("");
      return `<div class="card" id="${escapeHtml(c.stableId)}"><h3>${escapeHtml(c.stableId)} · ${escapeHtml(c.name)} ${badge}</h3><p class="purpose">${escapeHtml(c.purpose ?? "")}</p>${rows || '<p class="missing">（该功能没有产出场景）</p>'}</div>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>${escapeHtml(input.moduleTitle)} · 发布对账与场景目录</title>
<style>
:root { --bg:#0f1115; --panel:#171a21; --line:#2a2f3a; --text:#dfe3ea; --dim:#8b93a3; --amber:#e6b450; --green:#7fbf7f; --red:#e07b7b; --blue:#6ca4d8; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:14px/1.6 -apple-system,"PingFang SC",sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 40px; border-bottom:1px solid var(--line); padding-bottom:8px; } h3 { font-size: 14px; }
.banner { display:flex; gap:12px; margin:16px 0; }
.banner div { flex:1; background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:12px; text-align:center; }
.banner b { font-size:22px; display:block; }
.digest { background:var(--panel); border:1px solid var(--blue); border-radius:8px; padding:14px 16px; margin:16px 0; }
.draft-tag { font-size:12px; color:var(--dim); margin-bottom:8px; }
.human { background:var(--panel); border:1px solid var(--amber); border-radius:8px; padding:12px 14px; margin:10px 0; }
.entry { padding:10px 0; border-bottom:1px solid var(--line); }
.plain { color:var(--dim); margin-top:2px; }
.action { margin-top:4px; color:var(--amber); font-size:13px; } .owner { color:var(--dim); }
.proof { color:var(--dim); font-size:12px; }
.delta { margin-top:6px; border-left:2px solid var(--line); padding-left:8px; }
.pair { border-left:2px solid var(--blue); padding-left:8px; margin:4px 0; }
.d-add { color:var(--green); font-size:13px; } .d-del { color:var(--amber); font-size:13px; }
.d-word { color:var(--dim); font-size:12px; }
.wording { margin-top:6px; } .wording summary { color:var(--dim); cursor:pointer; font-size:13px; }
.chips { margin-top:4px; } .ev { color:var(--blue); text-decoration:none; font-size:12px; margin-right:10px; font-family:ui-monospace,monospace; }
.uf { font-size:11px; border-radius:4px; padding:1px 6px; margin-left:6px; }
.uf-user-visible { border:1px solid var(--green); color:var(--green); }
.uf-internal { border:1px solid var(--line); color:var(--dim); }
.card { background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:14px 16px; margin:12px 0; }
.card h3 { margin:0 0 6px; font-size:15px; } .purpose { color:var(--dim); margin:0 0 10px; }
.touched { font-size:11px; border:1px solid var(--amber); color:var(--amber); border-radius:4px; padding:1px 6px; }
.untouched { font-size:11px; border:1px solid var(--line); color:var(--dim); border-radius:4px; padding:1px 6px; }
.scen { padding:8px 0; border-top:1px dashed var(--line); }
.ref { font-family:ui-monospace,monospace; color:var(--dim); margin-right:8px; }
.cat { font-size:11px; border:1px solid var(--line); border-radius:4px; padding:1px 6px; margin-right:8px; }
.legend { background:var(--panel); border:1px solid var(--line); border-radius:8px; padding:10px 14px; margin:12px 0; color:var(--dim); font-size:13px; }
.legend code { color:var(--amber); }
.verification { background:var(--panel); border:1px dashed var(--red); border-radius:8px; padding:12px 14px; margin:10px 0; color:var(--dim); }
footer { margin-top:48px; color:var(--dim); font-size:12px; border-top:1px solid var(--line); padding-top:12px; }
nav a { color:var(--blue); text-decoration:none; margin-right:16px; }
</style></head><body><main>
<h1>${escapeHtml(input.moduleTitle)} — 发布对账</h1>
<nav><a href="#digest">① 发布导读</a><a href="#recon">② 行为变化明细</a><a href="#catalog">③ 场景目录</a><a href="#verify">④ 验证与待处理</a></nav>
<p class="purpose">提交锚点 <code>${data.afterRev.slice(0, 12)}</code>（对比 ${data.beforeRev.slice(0, 12)}）；生成 ${escapeHtml(data.generatedAt.slice(0, 16).replace("T", " "))}</p>

<h2 id="digest">① 发布导读</h2>
${digestHtml}
<div class="legend"><b>状态图例（为什么没观测到）</b><br>
<code>not_observed</code>：两次分析都存在该功能，但本版下有些场景没有观测到延续证据——行为可能变了，也可能只是表述变了。<br>
<code>not_in_diff_but_unmatched</code>：本版的功能清单里找不到同名项，疑似换名而非消失——两次提取的措辞差异超出了匹配阈值。<br>
<code>疑似消失</code>：本版完全没找到该功能。按规则不当作删除，需人工对照代码确认。</div>

<h2 id="recon">② 行为变化明细</h2>
<div class="banner">${banner}</div>
<h3>需要人工确认（${needs.length}）——含全部疑似消失与实质行为变化</h3>
${entryRows(needs, true)}
<h3>新增（${added.length}）</h3>
${entryRows(added, true)}
<h3>行为变化（${changed.length}）</h3>
${entryRows(changed, true)}
<h3>疑似消失（${vanished.length}）</h3>
<p class="purpose">疑似消失 ≠ 确认删除：需要核对入口、证据覆盖与代码生命周期后人工裁决。</p>
${entryRows(vanished, true)}
<h3>保持不变（${kept.length}）</h3>
<details><summary>展开 ${kept.length} 条</summary>${entryRows(kept, false)}</details>

<h2 id="catalog">③ 场景目录（规范层：${data.catalog.length} 个功能，${touchedCount} 个受本次变化影响）</h2>
${catalogHtml}

<h2 id="verify">④ 验证与待处理</h2>
<div class="verification">${escapeHtml(data.verification.note)}</div>
<p class="purpose">另有 ${data.testsOnly.length} 个功能的证据全部来自测试/文档（行为性证据不足），被等价层折叠、未计入新增。「需人工确认」项（${needs.length} 条）的裁决结果应回写治理层，成为下一版对账的既定事实。</p>

<footer>
全部对账条目、前后场景对照、处置指引与目录徽章由确定性程序生成；${digest ? "唯「发布导读」为 AI 起草并标注待核准状态。" : "本次未生成 AI 摘要卡。"}
${input.costCny !== undefined ? `模型用量累计 ¥${input.costCny.toFixed(2)}。` : ""}
</footer>
</main></body></html>`;
}
