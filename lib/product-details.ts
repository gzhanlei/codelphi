import { createHash } from "node:crypto";
import { defaultExecute, getDb, type Execute } from "./db";
import { evidenceItems } from "./evidence";
import { loadFeatureFlowErrors, loadFeatureFlowGraphs } from "./feature-flow-store";
import { evidenceUrl } from "./evidence-url";
import { parseJsonValue } from "./json";
import { loadProductPresentation, normalizeFeatureName, type ProductPresentationRow } from "./product-presentation";
import { RELEASE_PAGE_SIZE, type ReleasePagePayload } from "./release-client";
import { loadRegressionTasks } from "./regression-tasks";
import { annotateSuspectedRenames } from "./spec-rename";
import { diffSpecWithFolded, specFeatureKey, type DiffSpecOptions, type FoldedSpecChange, type SpecFeature, type SpecScenario } from "./spec-diff";
import { loadBaseVersionMap, loadVersionFeatureMap } from "./spec-versions";
import type { VersionIdentities } from "./spec-identity";
import { loadVersionIdentityMaps } from "./spec-identity-store";
import { loadCoverageReceipt, type CoverageReceiptRow } from "./analysis-coverage";
import { loadCompletenessLedgerBySpecVersion } from "./completeness-ledger";
import { selectFeature } from "./feature-tree";
import type { BehaviorChangeRow, ChangeRow, FeatureRow, FoldedBehaviorChangeRow, ReleaseRow, ReleaseStats, ScenarioRow } from "./types";
import { clientProvenanceOf } from "./version-provenance";

/** 发布清单连同每一版的来源信息：只有客户端分析的版本带 provenance_json，托管分析的版本是空的。 */
const RELEASE_SELECT = "SELECT r.id, r.title, r.summary, r.sha, r.url, r.committed_at AS committedAt, r.spec_version_id AS specVersionId, sv.provenance_json AS provenance";
const RELEASE_FROM = "FROM releases r LEFT JOIN spec_versions sv ON sv.id = r.spec_version_id WHERE r.product_id = ?";

function releaseRowsOf(raw: unknown): ReleaseRow[] {
  return (raw as Array<Omit<ReleaseRow, "provenance"> & { provenance?: unknown }>).map((row) => {
    const provenance = clientProvenanceOf(row.provenance);
    return provenance ? { ...row, provenance } : { ...row, provenance: null };
  });
}

interface EvidenceSource {
  owner: string;
  name: string;
  revision: string;
}

/** 给证据条目补上可点击的 blob 链接（AI 已给 url 的不覆盖；无 revision 时原样返回）。 */
function decorateEvidence(value: unknown, source?: EvidenceSource): unknown {
  if (!source) return value;
  const items = evidenceItems(value);
  if (items.length === 0) return value;
  return items.map((item) => {
    const url = item.url ?? evidenceUrl(source, source.revision, item);
    return url ? { ...item, url } : item;
  });
}

/** 行为变化的 before/after 主体内嵌 evidence 字段，一并装饰。 */
function decorateSubject(value: unknown, source?: EvidenceSource): unknown {
  if (!source || typeof value !== "object" || value === null || !("evidence" in value)) return value;
  const subject = value as Record<string, unknown>;
  return { ...subject, evidence: decorateEvidence(subject.evidence, source) };
}

/** 页面只渲染主体的一小部分：场景取 reference + 三段式，功能取 name + summary，两者都带 evidence（证据链接用）。
 *  快照里其余字段（嵌套 scenarios 数组、id/source/parentKey 等）没有任何渲染或下游消费方，
 *  却是页面载荷的大头（6545 条 before/after 里 scenarios 占 ~5MB），组装视图时一律不外发。 */
function projectSubject(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const subject = value as Record<string, unknown>;
  const keys = "reference" in subject ? ["reference", "context", "action", "outcome", "evidence"] : ["name", "summary", "evidence"];
  return Object.fromEntries(keys.filter((key) => key in subject).map((key) => [key, subject[key]]));
}

function projectChangeSubjects<T extends { before: unknown; after: unknown }>(change: T): T {
  return { ...change, before: projectSubject(change.before), after: projectSubject(change.after) };
}

async function queryByIds<T>(ids: number[], query: string) {
  if (ids.length === 0) return [] as T[];
  const placeholders = ids.map(() => "?").join(",");
  const [rows] = await getDb().execute(query.replace("{{placeholders}}", placeholders), ids);
  return rows as T[];
}

const SCENARIO_SELECT = "SELECT id, feature_id AS featureId, reference, context, action, outcome, category, step_order AS step, source, evidence, stale_since AS staleSince, stale_change_id AS staleChangeId, verified_at AS verifiedAt, verified_by AS verifiedBy, last_edited_by AS lastEditedBy, last_edited_at AS lastEditedAt FROM scenarios";

async function loadScenarios(features: FeatureRow[]) {
  if (features.length === 0) return [] as ScenarioRow[];
  return queryByIds<ScenarioRow>(features.map((feature) => feature.id), `${SCENARIO_SELECT} WHERE active = 1 AND feature_id IN ({{placeholders}}) ORDER BY reference`);
}

async function loadFocusScenarios(features: FeatureRow[], manualFeatureIds: number[]) {
  const featureIds = features.map((feature) => feature.id);
  if (featureIds.length === 0) return [] as ScenarioRow[];
  const placeholders = featureIds.map(() => "?").join(",");
  const manualPlaceholders = manualFeatureIds.map(() => "?").join(",");
  const conditions = ["stale_since IS NOT NULL", "verified_at IS NULL"];
  if (manualFeatureIds.length > 0) conditions.push(`feature_id IN (${manualPlaceholders})`);
  const [rows] = await getDb().execute(
    `${SCENARIO_SELECT} WHERE active = 1 AND feature_id IN (${placeholders}) AND (${conditions.join(" OR ")}) ORDER BY reference`,
    [...featureIds, ...manualFeatureIds],
  );
  return rows as ScenarioRow[];
}

async function loadBehavioralReleaseIds(releaseIds: number[]) {
  const rows = await queryByIds<{ releaseId: number }>(releaseIds, "SELECT DISTINCT r.id AS releaseId FROM spec_changes c JOIN releases r ON r.spec_version_id = c.spec_version_id WHERE r.id IN ({{placeholders}}) AND c.wording_only = 0");
  const changed = new Set(rows.map((row) => Number(row.releaseId)));
  return releaseIds.filter((id) => changed.has(id));
}

async function loadChanges(releases: ReleaseRow[]) {
  return queryByIds<ChangeRow>(releases.map((release) => release.id), "SELECT id, release_id AS releaseId, feature_name AS featureName, kind, description, user_impact AS userImpact, evidence FROM changes WHERE release_id IN ({{placeholders}}) ORDER BY id");
}

async function loadReviewedChanges(releases: ReleaseRow[]): Promise<ChangeRow[]> {
  const rows = await queryByIds<Omit<ChangeRow, "kind" | "userImpact">>(releases.map((release) => release.id), "SELECT id, release_id AS releaseId, feature_name AS featureName, description, evidence FROM release_reviewed_items WHERE release_id IN ({{placeholders}}) ORDER BY id");
  return rows.map((row) => ({ ...row, kind: "reviewed", userImpact: "" }));
}

async function loadBehaviorChanges(releaseIds: number[]) {
  if (releaseIds.length === 0) return [];
  const ids = releaseIds;
  const placeholders = ids.map(() => "?").join(",");
  const [rows] = await getDb().execute(
    `SELECT c.id, r.id AS releaseId, c.kind, c.entity_type AS entityType,
            c.feature_name AS featureName, c.scenario_reference AS scenarioReference,
            c.summary, c.highlight_type AS highlightType, c.highlight_reason AS highlightReason,
            c.before_json AS beforeJson, c.after_json AS afterJson
     FROM spec_changes c JOIN releases r ON r.spec_version_id = c.spec_version_id
     WHERE r.id IN (${placeholders}) AND c.wording_only = 0 ORDER BY c.id`,
    ids,
  );
  return (rows as Array<Omit<BehaviorChangeRow, "before" | "after"> & { beforeJson: unknown; afterJson: unknown }>).map((row) => ({
    id: row.id,
    releaseId: row.releaseId,
    kind: row.kind,
    entityType: row.entityType,
    featureName: row.featureName,
    scenarioReference: row.scenarioReference,
    summary: row.summary,
    highlightType: row.highlightType,
    highlightReason: row.highlightReason,
    before: parseJsonValue(row.beforeJson),
    after: parseJsonValue(row.afterJson),
  }));
}

/** 发布行级聚合（懒加载：折叠卡也要显示计数与筛选归属，明细行不在载荷里）。
 *  口径与按已加载条目推导完全一致：hasHighlight = Boolean(highlightType)（非空字符串），
 *  foldedCount 来自 loadFoldedChanges 的现算行——折叠机制本来就为计数在跑。 */
async function loadReleaseStats(releaseIds: number[], foldedCounts: Map<number, number>): Promise<Map<number, ReleaseStats>> {
  const stats = new Map<number, ReleaseStats>();
  if (releaseIds.length === 0) return stats;
  const execute = getDb().execute.bind(getDb());
  const placeholders = releaseIds.map(() => "?").join(",");
  const [behaviorRows, notesRows, reviewedRows, regressionRows] = await Promise.all([
    execute(
      `SELECT r.id AS releaseId, COUNT(*) AS n, MAX(c.highlight_type IS NOT NULL AND c.highlight_type <> '') AS hasHighlight
       FROM spec_changes c JOIN releases r ON r.spec_version_id = c.spec_version_id
       WHERE r.id IN (${placeholders}) AND c.wording_only = 0 GROUP BY r.id`,
      releaseIds,
    ),
    execute(`SELECT release_id AS releaseId, COUNT(*) AS n FROM changes WHERE release_id IN (${placeholders}) GROUP BY release_id`, releaseIds),
    execute(`SELECT release_id AS releaseId, COUNT(*) AS n FROM release_reviewed_items WHERE release_id IN (${placeholders}) GROUP BY release_id`, releaseIds),
    execute(
      `SELECT release_id AS releaseId, COUNT(*) AS total, SUM(status = 'pending') AS pending, SUM(status = 'failed') AS failed
       FROM regression_tasks WHERE release_id IN (${placeholders}) GROUP BY release_id`,
      releaseIds,
    ),
  ]);
  const behaviorByRelease = new Map((behaviorRows[0] as Array<{ releaseId: number; n: number; hasHighlight: number }>).map((row) => [Number(row.releaseId), row]));
  const notesByRelease = new Map<number, number>();
  for (const rows of [notesRows[0], reviewedRows[0]] as Array<Array<{ releaseId: number; n: number }>>) {
    for (const row of rows) notesByRelease.set(Number(row.releaseId), (notesByRelease.get(Number(row.releaseId)) ?? 0) + Number(row.n));
  }
  const regressionByRelease = new Map((regressionRows[0] as Array<{ releaseId: number; total: number; pending: number; failed: number }>).map((row) => [Number(row.releaseId), row]));
  for (const id of releaseIds) {
    const behavior = behaviorByRelease.get(id);
    const regression = regressionByRelease.get(id);
    stats.set(id, {
      behaviorCount: Number(behavior?.n ?? 0),
      notesCount: notesByRelease.get(id) ?? 0,
      foldedCount: foldedCounts.get(id) ?? 0,
      hasHighlight: Boolean(Number(behavior?.hasHighlight ?? 0)),
      hasRegressionTasks: Number(regression?.total ?? 0) > 0,
      regressionTotal: Number(regression?.total ?? 0),
      regressionPending: Number(regression?.pending ?? 0),
      regressionFailed: Number(regression?.failed ?? 0),
    });
  }
  return stats;
}

/** 折叠差异的展示摘要（发布变化视图的审计说明）。 */
function foldedSummary(folded: FoldedSpecChange) {
  if (folded.reason === "renumber") {
    const before = folded.before as SpecScenario;
    const after = folded.after as SpecScenario;
    return `场景编号调整：${before.reference} → ${after.reference}（行为等价，未计入行为变化）`;
  }
  if (folded.reason === "tests-only") {
    return "新增功能的证据全部来自测试/文档，行为性证据不足（未计入行为变化）";
  }
  return folded.entityType === "feature" ? "功能描述仅措辞调整（行为等价，未计入行为变化）" : "场景表述仅措辞差异（行为等价，未计入行为变化）";
}

/** 逐发布读取行为性变更文件集（patch-scan 落库标志）：折叠重算与保存期判定共用同一口径。 */
async function loadBehavioralPathsByRelease(releaseIds: number[]): Promise<Map<number, Set<string>>> {
  const map = new Map<number, Set<string>>();
  if (releaseIds.length === 0) return map;
  const placeholders = releaseIds.map(() => "?").join(",");
  const [rows] = await getDb().execute(
    `SELECT release_id, path FROM release_files WHERE behavioral_change = 1 AND release_id IN (${placeholders})`,
    releaseIds,
  ) as [Array<{ release_id: number; path: string }>, unknown];
  for (const row of rows) {
    let set = map.get(Number(row.release_id));
    if (!set) {
      set = new Set<string>();
      map.set(Number(row.release_id), set);
    }
    set.add(row.path);
  }
  return map;
}

/** 比对的可选上下文：有行为变更文件集就带上，有基线版本就带上两边的身份。什么都没有时不传，和以前一样。 */
function foldedDiffOptions(behavioral: Set<string> | undefined, before: VersionIdentities | undefined, after: VersionIdentities | undefined): DiffSpecOptions | undefined {
  const options: DiffSpecOptions = {};
  if (behavioral) options.behavioralChangePaths = behavioral;
  // 身份列是空的版本读出来是空映射，比对会退回按名称键配对。
  if (before && after) options.identities = { before: before.features, after: after.features };
  return Object.keys(options).length === 0 ? undefined : options;
}

/** 逐发布重算被等价判定折叠的差异（落库行只有变化，折叠项不落库，现算是唯一完整口径）。 */
// 折叠差异按发布与身份输入缓存；身份回填会改变键并触发重算。
// 上限 400 个发布（FIFO）。changes 页的重复访问不再重读 20 个版本快照与逐发布 diff。
const foldedByRelease = new Map<string, FoldedBehaviorChangeRow[]>();

function identityFingerprint(identities: VersionIdentities | undefined): string {
  if (!identities) return "";
  const features = [...identities.features.entries()].sort(([left], [right]) => left.localeCompare(right));
  const scenarios = [...identities.scenarios.entries()]
    .map(([feature, rows]) => [feature, [...rows.entries()].sort(([left], [right]) => left.localeCompare(right))] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256").update(JSON.stringify([features, scenarios])).digest("hex");
}

/** 测试隔离用：清空折叠差异缓存；生产按发布与身份输入键失效。 */
export function __clearFoldedCacheForTests(): void {
  foldedByRelease.clear();
}

async function loadFoldedChanges(releases: ReleaseRow[]): Promise<FoldedBehaviorChangeRow[]> {
  const foldStarted = PAGE_TIMING ? Date.now() : 0;
  const versionIds = [...new Set(releases.map((release) => release.specVersionId).filter((id): id is number => id !== null))];
  if (versionIds.length === 0) return [];
  const execute = getDb().execute.bind(getDb());
  const stageOf = (label: string) => async <T>(fn: () => Promise<T>): Promise<T> => {
    const s = Date.now();
    const v = await fn();
    if (PAGE_TIMING) console.error(`[page-timing] folded.${label}: ${Date.now() - s}ms`);
    return v;
  };
  const baseMap = await stageOf("baseVersionMap")(() => loadBaseVersionMap(execute, versionIds));
  const needed = [...new Set([...versionIds, ...[...baseMap.values()].filter((id): id is number => id !== null)])];
  const [featureMap, identityMap] = await Promise.all([
    stageOf("versionFeatureMap")(() => loadVersionFeatureMap(execute, needed)),
    stageOf("versionIdentityMaps")(() => loadVersionIdentityMaps(execute, needed)),
  ]);
  const behavioralByRelease = await stageOf("behavioralPaths")(() => loadBehavioralPathsByRelease(releases.map((release) => release.id)));
  const folded: FoldedBehaviorChangeRow[] = [];
  const diffStarted = PAGE_TIMING ? Date.now() : 0;
  let cachedItems = 0;
  for (const release of releases) {
    if (release.specVersionId === null) continue;
    const base = baseMap.get(release.specVersionId);
    const baseIdentities = base === null || base === undefined ? undefined : identityMap.get(base);
    const currentIdentities = identityMap.get(release.specVersionId);
    const cacheKey = `${release.id}:${identityFingerprint(baseIdentities)}:${identityFingerprint(currentIdentities)}`;
    const hit = foldedByRelease.get(cacheKey);
    if (hit) {
      cachedItems += hit.length;
      folded.push(...hit);
      continue;
    }
    const behavioral = behavioralByRelease.get(release.id);
    const baseFeatures = base === null || base === undefined ? null : featureMap.get(base) ?? null;
    const outcome = diffSpecWithFolded(
      baseFeatures,
      featureMap.get(release.specVersionId) ?? [],
      foldedDiffOptions(behavioral, baseIdentities, currentIdentities),
    );
    const items: FoldedBehaviorChangeRow[] = [];
    for (const item of outcome.folded) {
      items.push({
        id: 0,
        releaseId: release.id,
        kind: "changed",
        entityType: item.entityType,
        featureName: item.featureName,
        scenarioReference: item.scenarioReference ?? "",
        summary: foldedSummary(item),
        before: item.before,
        after: item.after,
        reason: item.reason,
      });
    }
    foldedByRelease.set(cacheKey, items);
    cachedItems += items.length;
    folded.push(...items);
  }
  // 合成 id 在组装后统一编号（缓存命中的条目同样参与，负数 id 不与真实 changes 冲突）
  let syntheticId = 0;
  for (const item of folded) item.id = --syntheticId;
  if (PAGE_TIMING) console.error(`[page-timing] folded.diff 循环: ${Date.now() - diffStarted}ms（${releases.length} 发布，其中缓存复用 ${cachedItems} 条 folded）`);
  if (PAGE_TIMING) console.error(`[page-timing] folded 总计: ${Date.now() - foldStarted}ms`);
  while (foldedByRelease.size > 400) {
    const oldest = foldedByRelease.keys().next().value;
    if (oldest === undefined) break;
    foldedByRelease.delete(oldest);
  }
  return folded;
}

export type ProductDetailsView = "overview" | "map" | "spec" | "changes";

const PAGE_TIMING = process.env.CODELPHI_PAGE_TIMING === "1";
const timed = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  if (!PAGE_TIMING) return fn();
  const started = Date.now();
  const value = await fn();
  console.error(`[page-timing] ${label}: ${Date.now() - started}ms`);
  return value;
};

export async function getProductDetails(slug: string, organizationId?: number, options: { view?: ProductDetailsView; featureId?: number } = {}) {
  const view = options.view;
  const db = getDb();
  const [products] = await db.execute(
    organizationId === undefined
      ? "SELECT id, slug, name, description, description_source AS descriptionSource, description_evidence AS descriptionEvidence, positioning_json AS positioning, is_public_demo AS isPublicDemo, output_language AS outputLanguage FROM products WHERE slug = ?"
      : "SELECT id, slug, name, description, description_source AS descriptionSource, description_evidence AS descriptionEvidence, positioning_json AS positioning, is_public_demo AS isPublicDemo, output_language AS outputLanguage FROM products WHERE slug = ? AND organization_id = ?",
    organizationId === undefined ? [slug] : [slug, organizationId],
  );
  const product = (products as Array<{ id: number; slug: string; name: string; description: string; descriptionSource: "manual" | "generated"; descriptionEvidence: unknown; positioning?: unknown; isPublicDemo?: number; outputLanguage?: string }>)[0];
  if (!product) return null;

  const [repositories] = await db.execute("SELECT provider, owner, name, default_branch AS defaultBranch FROM repositories WHERE product_id = ?", [product.id]);
  const [runs] = await db.execute(
    `SELECT r.status, r.error_message AS errorMessage, r.after_sha AS afterSha FROM analysis_runs r
     JOIN repositories repo ON repo.id = r.repository_id WHERE repo.product_id = ? ORDER BY r.created_at DESC LIMIT 1`,
    [product.id],
  );
  const [featureRows] = await db.execute("SELECT id, name, display_name AS displayName, summary, parent_id AS parentId, source, stale_since AS staleSince, stale_change_id AS staleChangeId, verified_at AS verifiedAt, verified_by AS verifiedBy, last_edited_by AS lastEditedBy, last_edited_at AS lastEditedAt, created_at AS createdAt FROM features WHERE product_id = ? AND active = 1 ORDER BY name", [product.id]);
  const [releaseRows, countRows] = await Promise.all([
    db.execute(`${RELEASE_SELECT} ${RELEASE_FROM} ORDER BY r.committed_at DESC LIMIT ?`, [product.id, RELEASE_PAGE_SIZE]),
    db.execute("SELECT COUNT(*) AS total FROM releases WHERE product_id = ?", [product.id]),
  ]);
  const features = featureRows as FeatureRow[];
  const releases = releaseRowsOf(releaseRows[0]);
  const releaseTotal = Number((countRows[0] as Array<{ total: number }>)[0]?.total ?? 0);
  const loadReleaseOnlyData = view === undefined || view === "changes";
  const overviewFamily = view === "overview" || view === "map";
  // 懒加载（changes 族视图）：明细只随默认展开的最新发布下发；其余发布折叠态按行级统计渲染，
  // 展开时经 release=<id> 接口按发布拉取。总览/地图的装载范围不变；折叠差异仍全量现算——
  // 它是折叠计数的唯一来源，行本身只随最新发布下发。
  const detailReleases = loadReleaseOnlyData && releases.length > 0 ? [releases[0]] : [];
  const detailReleaseIds = detailReleases.map((release) => release.id);
  const behaviorReleaseIds = overviewFamily
    ? (view === "overview" && releases.length > 0 ? [releases[0].id] : releases.map((release) => release.id))
    : detailReleaseIds;
  const regressionReleaseIds = overviewFamily
    ? (view === "overview" && releases.length > 0 ? [releases[0].id] : releases.map((release) => release.id))
    : detailReleaseIds;
  // overview 只保留 journeys 引用的完整场景；map 的连线和计数仍需要全量场景。
  const lightScenarios = view === "overview";
  // 懒加载（spec 视图）：工作台一次只渲染选中功能的场景（+直接子功能的实现分布），
  // 功能树切换是 next/link 软导航重新渲染，因此服务端只需随选中功能下发明细；
  // focusScenarios（stale+未核实子集）随页下发，供页头 drift 横幅定位「去核实」目标。
  const specSelectedFeature = view === "spec" ? selectFeature(features, options.featureId) : undefined;
  const specDetailFeatures = specSelectedFeature
    ? [specSelectedFeature, ...features.filter((feature) => feature.parentId === specSelectedFeature.id)]
    : [];
  let scenarioCountByFeature: Record<number, number> = {};
  let scenarioTotal = 0;
  let scenarioManual = 0;
  let scenarioDrift = 0;
  let scenarioEvidencePaths: number | undefined = undefined;
  const latestRelease = releases[0];
  const manualFeatureIds = latestRelease ? features.filter((feature) => feature.lastEditedAt && new Date(feature.lastEditedAt) >= latestRelease.committedAt).map((feature) => feature.id) : [];
  const [scenarios, focusScenarios, changes, reviewedChanges, behaviorChanges, behavioralReleaseIds, regressionTasks, foldedChanges] = await Promise.all([
    lightScenarios ? (async () => {
      const featureIds = features.map((feature) => feature.id);
      if (featureIds.length === 0) return [] as ScenarioRow[];
      const placeholders = featureIds.map(() => "?").join(",");
      const [countRows] = await db.execute(
        `SELECT feature_id AS featureId, COUNT(*) AS n, SUM(source = 'manual') AS manual, SUM(stale_since IS NOT NULL) AS stale FROM scenarios WHERE active = 1 AND feature_id IN (${placeholders}) GROUP BY feature_id`,
        featureIds,
      );
      for (const row of countRows as Array<{ featureId: number; n: number; manual: number; stale: number }>) {
        scenarioCountByFeature[Number(row.featureId)] = Number(row.n);
        scenarioTotal += Number(row.n);
        scenarioManual += Number(row.manual);
        scenarioDrift += Number(row.stale);
      }
      // journeys 步骤引用的场景完整行（理解层视图解析步骤文字与证据）
      // 与理解层加载同一 best-effort 口径：表尚未创建或读取失败按「无 journeys」处理。
      let journeys: Array<{ steps?: Array<{ featureName?: unknown; reference?: unknown }> }> | null = null;
      try {
        const presentationRows = (await db.execute(
          "SELECT journeys_json FROM product_presentations WHERE product_id = ? ORDER BY id DESC LIMIT 1",
          [product.id],
        ))[0] as Array<{ journeys_json: unknown }>;
        journeys = parseJsonValue(presentationRows?.[0]?.journeys_json) as Array<{ steps?: Array<{ featureName?: unknown; reference?: unknown }> }> | null;
      } catch {
        journeys = null;
      }
      const featureIdByName = new Map(features.map((feature) => [normalizeFeatureName(feature.name), feature.id] as const));
      const wanted: Array<{ featureId: number; reference: string }> = [];
      const seenPairs = new Set<string>();
      for (const journey of Array.isArray(journeys) ? journeys : []) {
        for (const step of journey.steps ?? []) {
          if (typeof step.featureName !== "string" || typeof step.reference !== "string") continue;
          const featureId = featureIdByName.get(normalizeFeatureName(step.featureName));
          if (featureId === undefined) continue;
          const pairKey = `${featureId}:${step.reference}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          wanted.push({ featureId, reference: step.reference });
        }
      }
      // 证据去重路径数与 journeys 是否引用场景无关。
      const [evRows] = await db.execute(
        `SELECT evidence FROM scenarios WHERE active = 1 AND feature_id IN (${placeholders})`,
        featureIds,
      );
      const evidencePathSet = new Set<string>();
      for (const row of evRows as Array<{ evidence: unknown }>) {
        for (const item of evidenceItems(row.evidence)) if (item.path) evidencePathSet.add(item.path);
      }
      scenarioEvidencePaths = evidencePathSet.size;
      if (wanted.length === 0) return [] as ScenarioRow[];
      const pairs = wanted.map(() => "(feature_id = ? AND reference = ?)").join(" OR ");
      const params = wanted.flatMap((w) => [w.featureId, w.reference]);
      const [refRows] = await db.execute(
        `${SCENARIO_SELECT} WHERE active = 1 AND (${pairs})`,
        params,
      );
      return refRows as ScenarioRow[];
    })() : view === "spec" ? timed("loadScenarios 选中功能", () => loadScenarios(specDetailFeatures)) : timed("loadScenarios 全量", () => loadScenarios(features)),
    lightScenarios || view === "spec" ? loadFocusScenarios(features, manualFeatureIds) : Promise.resolve(undefined),
    view === "spec" ? Promise.resolve([]) : timed("loadChanges", () => loadChanges(loadReleaseOnlyData ? detailReleases : releases)),
    loadReleaseOnlyData ? timed("loadReviewedChanges", () => loadReviewedChanges(detailReleases)) : Promise.resolve([]),
    timed("loadBehaviorChanges", () => loadBehaviorChanges(behaviorReleaseIds)),
    view === "overview" ? loadBehavioralReleaseIds(releases.map((release) => release.id)) : Promise.resolve(undefined),
    view === "spec" ? Promise.resolve([]) : timed("loadRegressionTasks", () => loadRegressionTasks(product.id, defaultExecute, overviewFamily && latestRelease ? [latestRelease.id] : regressionReleaseIds)),
    loadReleaseOnlyData ? timed("loadFoldedChanges", () => loadFoldedChanges(releases)) : Promise.resolve([]),
  ]);
  // 折叠计数从现算行取（行只随最新发布下发，计数仍覆盖全部已加载发布）
  const foldedCountByRelease = new Map<number, number>();
  for (const row of foldedChanges) foldedCountByRelease.set(row.releaseId, (foldedCountByRelease.get(row.releaseId) ?? 0) + 1);
  const releaseStats = loadReleaseOnlyData ? await loadReleaseStats(releases.map((release) => release.id), foldedCountByRelease) : undefined;
  // B1 覆盖披露：最新发布对应的覆盖率回执（migration 054 之前的历史版本无回执，为 null）。
  // BM-10 沿用版本不落自有回执 → 沿版本链向上取最近有效回执（沿用版本的覆盖面 = 被沿用版本的
  // 覆盖面）；合成零回执（implFilesTotal = 0）同样视为无、跳过。
  const latestSpecVersionId = releases[0]?.specVersionId ?? null;
  let coverage: CoverageReceiptRow | null = null;
  if (latestSpecVersionId !== null) {
    const candidates = [...new Set([latestSpecVersionId, ...releases.map((release) => release.specVersionId).filter((id): id is number => typeof id === "number")])].slice(0, 6);
    for (const candidateId of candidates) {
      const receipt = await loadCoverageReceipt(db.execute.bind(db) as (sql: string, params?: unknown[]) => Promise<unknown>, candidateId);
      if (receipt && receipt.implFilesTotal > 0) { coverage = receipt; break; }
    }
  }
  // R1 分析完整性账本：与覆盖率回执同源同点加载（run 级 best-effort 写入，历史版本为 null）
  const completeness = latestSpecVersionId === null || !(view === undefined || view === "spec") ? null : await loadCompletenessLedgerBySpecVersion(db.execute.bind(db) as (sql: string, params?: unknown[]) => Promise<unknown>, latestSpecVersionId);
  // 按 featureId 预索引：账本规模下 632 功能 × 2781 场景的逐功能 filter 是 O(n²) 热点。
  const scenariosByFeatureId = new Map<number, ScenarioRow[]>();
  for (const scenario of scenarios) {
    const list = scenariosByFeatureId.get(scenario.featureId);
    if (list) list.push(scenario);
    else scenariosByFeatureId.set(scenario.featureId, [scenario]);
  }
  const fsStarted = PAGE_TIMING ? Date.now() : 0;
  const finalSpecFeatures: SpecFeature[] = features.map((feature) => ({
    name: feature.name,
    summary: feature.summary,
    source: feature.source,
    scenarios: (scenariosByFeatureId.get(feature.id) ?? []).map((scenario) => ({
      reference: scenario.reference,
      context: scenario.context,
      action: scenario.action,
      outcome: scenario.outcome,
      category: scenario.category,
      step: scenario.step,
      source: scenario.source,
      evidence: evidenceItems(scenario.evidence),
    })),
  }));
  if (PAGE_TIMING) console.error(`[page-timing] finalSpecFeatures: ${Date.now() - fsStarted}ms（${features.length} 功能 / ${scenarios.length} 场景行）`);
  const loadFlows = view === undefined || view === "spec";
  // spec 视图只为选中功能（+直接子功能）构建流程图；视图按 specFeatureKey 取用，其余功能的图不外发。
  const specFlowKeys = new Set(specDetailFeatures.map((feature) => specFeatureKey(feature.name)));
  const flowFeatures = view === "spec" ? finalSpecFeatures.filter((feature) => specFlowKeys.has(specFeatureKey(feature.name))) : finalSpecFeatures;
  const featureFlows = latestSpecVersionId === null || !loadFlows ? new Map() : await loadFeatureFlowGraphs(defaultExecute, latestSpecVersionId, flowFeatures);
  const featureFlowErrors = latestSpecVersionId === null || !loadFlows ? new Map() : await loadFeatureFlowErrors(defaultExecute, latestSpecVersionId, flowFeatures);

  const repository = (repositories as Array<{ provider?: string; owner: string; name: string; defaultBranch: string }>)[0];
  const afterSha = (runs as Array<{ status: string; errorMessage?: string; afterSha?: string | null }>)[0]?.afterSha;
  const source: EvidenceSource | undefined = repository && afterSha ? { owner: repository.owner, name: repository.name, revision: afterSha } : undefined;

  // 产品理解层（migration 083）：总览与地图都需要旅程计数；发布变化与各 API 调用方不需要。
  // best-effort——表尚未创建或读取失败按「尚未生成」处理，不影响产品页。
  const presentation: ProductPresentationRow | null = overviewFamily
    ? await loadProductPresentation(db.execute.bind(db) as unknown as Execute, product.id).catch(() => null)
    : null;

  return {
    product: { ...product, descriptionEvidence: decorateEvidence(parseJsonValue(product.descriptionEvidence), source) },
    presentation,
    repository,
    latestRun: (runs as Array<{ status: string; errorMessage?: string }>)[0],
    features,
    featureFlows,
    featureFlowErrors,
    scenarios: scenarios.map((scenario) => ({ ...scenario, evidence: decorateEvidence(scenario.evidence, source) })),
    focusScenarios: focusScenarios?.map((scenario) => ({ ...scenario, evidence: decorateEvidence(scenario.evidence, source) })),
    releases: releases.map((release) => ({ ...release, stats: releaseStats?.get(release.id) })),
    releaseTotal,
    changes: changes.map((change) => ({ ...change, evidence: decorateEvidence(change.evidence, source) })),
    reviewedChanges: reviewedChanges.map((change) => ({ ...change, evidence: decorateEvidence(change.evidence, source) })),
    behaviorChanges: annotateSuspectedRenames(behaviorChanges.map((change) => ({ ...change, before: decorateSubject(projectSubject(change.before), source), after: decorateSubject(projectSubject(change.after), source) }))),
    behavioralReleaseIds,
    regressionTasks,
    foldedChanges: foldedChanges.filter((change) => change.releaseId === releases[0]?.id).map((change) => ({ ...change, before: decorateSubject(projectSubject(change.before), source), after: decorateSubject(projectSubject(change.after), source) })),
    coverage,
    completeness,
    scenarioStats: lightScenarios ? { total: scenarioTotal, manual: scenarioManual, countByFeature: scenarioCountByFeature } : undefined,
    evidencePathCount: scenarioEvidencePaths,
    driftCount: features.filter((feature) => feature.staleSince).length + (lightScenarios ? scenarioDrift : scenarios.filter((scenario) => scenario.staleSince).length),
  };
}

/**
 * 发布变化列表的分页读取：「加载更多」按 offset 取下一页。懒加载下本接口只发布行 + 行级统计，
 * 明细由 release=<id> 接口按发布拉取；折叠差异仍现算（折叠计数的唯一来源）。
 * （证据 blob URL、疑似改名装饰均在服务端完成。）产品不存在时返回 null。
 */
export async function loadReleasePage(slug: string, organizationId: number | undefined, offset: number, limit: number): Promise<ReleasePagePayload | null> {
  const db = getDb();
  const [products] = await db.execute(
    organizationId === undefined
      ? "SELECT id FROM products WHERE slug = ?"
      : "SELECT id FROM products WHERE slug = ? AND organization_id = ?",
    organizationId === undefined ? [slug] : [slug, organizationId],
  );
  const product = (products as Array<{ id: number }>)[0];
  if (!product) return null;

  const [releaseRows, countRows] = await Promise.all([
    db.execute(`${RELEASE_SELECT} ${RELEASE_FROM} ORDER BY r.committed_at DESC LIMIT ? OFFSET ?`, [product.id, limit, offset]),
    db.execute("SELECT COUNT(*) AS total FROM releases WHERE product_id = ?", [product.id]),
  ]);
  const releases = releaseRowsOf(releaseRows[0]);
  const total = Number((countRows[0] as Array<{ total: number }>)[0]?.total ?? 0);
  // 折叠差异仍为计数现算（缓存在 foldedByRelease），行本身不外发。
  const foldedChanges = await loadFoldedChanges(releases);
  const foldedCountByRelease = new Map<number, number>();
  for (const row of foldedChanges) foldedCountByRelease.set(row.releaseId, (foldedCountByRelease.get(row.releaseId) ?? 0) + 1);
  const releaseStats = await loadReleaseStats(releases.map((release) => release.id), foldedCountByRelease);

  return {
    total,
    releases: releases.map((release) => ({ ...release, stats: releaseStats.get(release.id) })),
    changes: [],
    reviewedChanges: [],
    behaviorChanges: [],
    foldedChanges: [],
    regressionTasks: [],
  };
}

/** 单发布明细（changes 页懒加载的取数接口）：列表、折叠差异、回归任务按发布全量下发。产品或发布不存在时返回 null。 */
export async function loadReleaseDetail(slug: string, organizationId: number | undefined, releaseId: number): Promise<ReleasePagePayload | null> {
  const db = getDb();
  const [products] = await db.execute(
    organizationId === undefined
      ? "SELECT id FROM products WHERE slug = ?"
      : "SELECT id FROM products WHERE slug = ? AND organization_id = ?",
    organizationId === undefined ? [slug] : [slug, organizationId],
  );
  const product = (products as Array<{ id: number }>)[0];
  if (!product) return null;

  const [repositories] = await db.execute("SELECT provider, owner, name, default_branch AS defaultBranch FROM repositories WHERE product_id = ?", [product.id]);
  const [runs] = await db.execute(
    `SELECT r.after_sha AS afterSha FROM analysis_runs r
     JOIN repositories repo ON repo.id = r.repository_id WHERE repo.product_id = ? ORDER BY r.created_at DESC LIMIT 1`,
    [product.id],
  );
  const releaseResult = await db.execute(`${RELEASE_SELECT} ${RELEASE_FROM} AND r.id = ?`, [product.id, releaseId]);
  const releases = releaseRowsOf(releaseResult[0]);
  const release = releases[0];
  if (!release) return null;

  const [changes, reviewedChanges, behaviorChanges, foldedChanges, regressionTasks] = await Promise.all([
    loadChanges([release]),
    timed("loadReviewedChanges", () => loadReviewedChanges([release])),
    timed("loadBehaviorChanges", () => loadBehaviorChanges([release.id])),
    loadFoldedChanges([release]),
    loadRegressionTasks(product.id, defaultExecute, [release.id]),
  ]);

  const repository = (repositories as Array<{ owner: string; name: string }>)[0];
  const afterSha = (runs as Array<{ afterSha?: string | null }>)[0]?.afterSha;
  const source: EvidenceSource | undefined = repository && afterSha ? { owner: repository.owner, name: repository.name, revision: afterSha } : undefined;

  return {
    total: 1,
    releases: [release],
    changes: changes.map((change) => ({ ...change, evidence: decorateEvidence(change.evidence, source) })),
    reviewedChanges: reviewedChanges.map((change) => ({ ...change, evidence: decorateEvidence(change.evidence, source) })),
    behaviorChanges: annotateSuspectedRenames(behaviorChanges.map((change) => ({ ...change, before: decorateSubject(projectSubject(change.before), source), after: decorateSubject(projectSubject(change.after), source) }))),
    foldedChanges: foldedChanges.map((change) => ({ ...change, before: decorateSubject(projectSubject(change.before), source), after: decorateSubject(projectSubject(change.after), source) })),
    regressionTasks,
  };
}
