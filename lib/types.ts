import type { VersionProvenanceBadge } from "./version-provenance";

export interface Evidence {
  path: string;
  startLine?: number;
  endLine?: number;
  url?: string;
  note?: string;
}

export interface SessionUser {
  sub: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface ProductRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
}

export interface RepositoryRecord {
  id: string;
  productId: string;
  owner: string;
  name: string;
  defaultBranch: string;
}

export interface FeatureRow {
  id: number;
  name: string;
  displayName?: string | null;
  summary: string;
  parentId: number | null;
  source: "generated" | "manual";
  staleSince?: Date | string | null;
  staleChangeId?: number | null;
  verifiedAt?: Date | string | null;
  verifiedBy?: string | null;
  /** P2 编辑归因（migration 064）：最后一次人工编辑者与时间；自动分析不写。 */
  lastEditedBy?: string | null;
  lastEditedAt?: Date | string | null;
  /** 行创建时间（业务域「新增未分组」提示用：晚于最晚父节点=分组建立后新出现）。 */
  createdAt?: Date | string | null;
}

export interface ScenarioRow {
  id: number;
  featureId: number;
  reference: string;
  context: string;
  action: string;
  outcome: string;
  category: "happy" | "edge" | "error";
  /** W-DECISION 最小序列版：主步骤链序号/分支归属步骤；null=未标注（判定面之外，仅呈现）。 */
  step?: number | null;
  source: "generated" | "manual";
  evidence: unknown;
  staleSince?: Date | string | null;
  staleChangeId?: number | null;
  verifiedAt?: Date | string | null;
  verifiedBy?: string | null;
  /** P2 编辑归因（migration 064）：最后一次人工编辑者与时间；自动分析不写。 */
  lastEditedBy?: string | null;
  lastEditedAt?: Date | string | null;
}

export interface ReleaseRow {
  id: number;
  title: string;
  summary: string;
  sha: string;
  url: string;
  committedAt: Date;
  specVersionId: number | null;
  /** 这一版是客户端分析出来的才有；托管分析的版本没有（来源信息为空就是托管）。 */
  provenance?: VersionProvenanceBadge | null;
  /** 发布行级聚合（changes 页懒加载：折叠卡也要显示计数与筛选归属，SQL 聚合得出，随发布行一起下发）。 */
  stats?: ReleaseStats;
}

/** 发布明细懒加载后，折叠态仍需展示的计数与筛选标志；语义与按已加载条目推导完全一致。 */
export interface ReleaseStats {
  /** spec_changes（wording_only=0）条数 = 折叠摘要里的「行为变化 N 条」。 */
  behaviorCount: number;
  /** changes + release_reviewed_items 条数 = 折叠摘要里的「变更说明 M 条」。 */
  notesCount: number;
  /** 等价折叠差异条数（folded 机制现算，页面上「另有 N 条仅措辞」）。 */
  foldedCount: number;
  /** 存在 highlight_type 非空的条目 = 「精选变化」筛选的归属标志。 */
  hasHighlight: boolean;
  hasRegressionTasks: boolean;
  regressionTotal: number;
  regressionPending: number;
  regressionFailed: number;
}

export interface BehaviorChangeRow {
  id: number;
  releaseId: number;
  kind: "added" | "changed" | "removed" | "uncertain";
  entityType: "feature" | "scenario";
  featureName: string;
  scenarioReference: string;
  summary: string;
  /** A3 Highlight 九类分类（确定性规则打标，绝大多数 change 为 NULL）。 */
  highlightType?: string | null;
  highlightReason?: string | null;
  before: unknown;
  after: unknown;
  /** C-lite 展示信号：与本条构成疑似改名的对侧功能名（不改数据）。 */
  suspectedRenameWith?: string;
}

/** 被等价判定折叠、未计入行为变化的差异（发布变化视图的审计展示；id 为负数合成键，不对应落库行）。 */
export interface FoldedBehaviorChangeRow extends BehaviorChangeRow {
  reason: "wording" | "renumber" | "tests-only" | "variant";
}

export interface ChangeRow {
  id: number;
  releaseId: number;
  featureName: string;
  kind: string;
  description: string;
  userImpact: string;
  evidence: unknown;
}
