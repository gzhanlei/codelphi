import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { CopyBlock } from "@/components/copy-block";
import { PublicShell } from "@/components/public-shell";
import { getSessionUser } from "@/lib/session";
import { appUrl } from "@/lib/env";
import { mcpServersJson } from "@/lib/mcp/connect-configs";
import { resolveUiLocale } from "@/lib/ui-locale-server";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const locale = await resolveUiLocale();
  return { title: locale === "en" ? "MCP connection guide" : "MCP 连接指南" };
}

type GuideToolGroup = { heading: string; tools: Array<{ name: string; desc: string }> };

const MCP_GUIDE_TOOL_GROUPS: Record<"zh" | "en", GuideToolGroup[]> = {
  zh: [
    { heading: "产品与规格", tools: [
      { name: "list_projects", desc: "列出工作区内的产品" },
      { name: "get_project_summary", desc: "产品概要、规格快照、证据覆盖与最新发布" },
      { name: "ask_behavior", desc: "咨询既有产品行为，返回答案、证据和未覆盖项" },
      { name: "get_feature", desc: "按稳定键读取功能及其场景" },
      { name: "get_scenario", desc: "按功能稳定键和场景引用读取单个场景" },
      { name: "search_scenarios", desc: "检索规格原文与历史行为" },
      { name: "lookup_by_files", desc: "按文件反查受影响的功能与场景" },
    ] },
    { heading: "发布、对账与反馈状态", tools: [
      { name: "list_releases", desc: "列出产品的发布" },
      { name: "get_release", desc: "读取单次发布的行为变化" },
      { name: "reconcile_release", desc: "按开发意图核对发布变化" },
      { name: "get_feedback", desc: "读取反馈裁决与修复复验状态" },
      { name: "wait_for_release", desc: "等待某次提交的分析与发布落库" },
    ] },
    { heading: "知识与摘要", tools: [
      { name: "get_knowledge_health", desc: "漂移、核实覆盖与回归状态" },
      { name: "get_feature_connections", desc: "功能间的共享证据连接" },
      { name: "get_digest", desc: "最近一期周期行为摘要" },
    ] },
    { heading: "反馈（唯一写入口）", tools: [
      { name: "send_feedback", desc: "上报账本与代码不一致，账本本身保持只读" },
    ] },
  ],
  en: [
    { heading: "Products & spec", tools: [
      { name: "list_projects", desc: "List products in the workspace" },
      { name: "get_project_summary", desc: "Product summary, spec snapshot, evidence coverage and latest release" },
      { name: "ask_behavior", desc: "Ask about existing product behavior with evidence and coverage limits" },
      { name: "get_feature", desc: "Get a feature and its scenarios by stable key" },
      { name: "get_scenario", desc: "Get one scenario by feature stable key and scenario reference" },
      { name: "search_scenarios", desc: "Search current and historical behavior wording" },
      { name: "lookup_by_files", desc: "Reverse-lookup affected features and scenarios by file" },
    ] },
    { heading: "Releases, reconciliation & feedback state", tools: [
      { name: "list_releases", desc: "List product releases" },
      { name: "get_release", desc: "Read behavior changes for one release" },
      { name: "reconcile_release", desc: "Reconcile a release against development intent" },
      { name: "get_feedback", desc: "Read feedback adjudication and verification state" },
      { name: "wait_for_release", desc: "Wait for analysis and release persistence for a commit" },
    ] },
    { heading: "Knowledge & digests", tools: [
      { name: "get_knowledge_health", desc: "Drift, verification coverage and regression states" },
      { name: "get_feature_connections", desc: "Shared-evidence connections between features" },
      { name: "get_digest", desc: "Latest periodic behavior digest" },
    ] },
    { heading: "Feedback (the only write tool)", tools: [
      { name: "send_feedback", desc: "Report ledger-vs-code mismatches while the ledger stays read-only" },
    ] },
  ],
};

const WORKFLOW_AGENTS_SNIPPET = `## 行为账本（CoDelphi MCP）——门控生效

凡会话中可见 mcp__codelphi__ 前缀工具，且当前仓库 git remote 能在 list_projects 结果中按 owner/name 匹配到产品（slug 取匹配值），即本仓库已接入 CoDelphi 行为账本，自觉执行下述约定；工具不可用或匹配不到时本段不适用，直接跳过：

- 做计划时（早于任何文件改动）：lookup_by_files 反查计划要改文件的爆炸半径，把回归红线场景与 push 后对账锚点写进计划；必要时 get_feature_connections(path) 看共享邻域。方案已定但未反查 = 计划未完成，不得动手。
- 需要理解既有行为时：先 ask_behavior 咨询，再用 search_scenarios 检索规格原文，用 stableKey 深入 get_feature，不要只靠读代码猜约定。
- push 后：wait_for_release 等待本次提交落库，reconcile_release 按开发意图对账；需要原始差异时再 get_release，计划外变化回查并报告。
- 发现账本与代码不符：send_feedback 上报，AI 裁决管线自动核实处置；账本是只读面，「没搜到 ≠ 不存在」。`;

const WORKFLOW_AGENTS_SNIPPET_EN = `## Behavior ledger (CoDelphi MCP) — gated

Whenever mcp__codelphi__ tools are visible and the current repository's git remote matches a product in list_projects, follow these rules. Otherwise skip this section:

- Before editing: use lookup_by_files to map the blast radius and get_feature_connections(path) when shared neighbors matter.
- To understand existing behavior: ask_behavior first, then search_scenarios and get_feature for exact wording and evidence instead of guessing.
- After a push: wait_for_release, then reconcile_release against development intent; use get_release for the raw diff when needed and investigate unexpected changes.
- When the ledger disagrees with code: use send_feedback. The ledger is read-only, and no search hit does not prove absence.`;

export default async function McpGuidePage() {
  const user = await getSessionUser();
  const locale = await resolveUiLocale();
  const t = (zh: string, en: string) => (locale === "en" ? en : zh);
  const endpoint = `${appUrl()}/api/mcp`;
  const configJson = mcpServersJson(endpoint);
  const groups = MCP_GUIDE_TOOL_GROUPS[locale === "en" ? "en" : "zh"];
  const snippet = locale === "en" ? WORKFLOW_AGENTS_SNIPPET_EN : WORKFLOW_AGENTS_SNIPPET;
  const page = (
    <>
      <div className="page-heading">
        <div><span className="eyebrow">MCP</span><h1>{t("连接 CoDelphi MCP", "Connect CoDelphi MCP")}</h1><p>{t("把产品行为账本接入 coding agent：改代码前查影响面，push 后对账行为变化，让 AI 助手引用带证据的产品事实。", "Connect your product behavior ledger to your coding agent: check impact before edits, reconcile changes after pushes, and cite evidence-backed product facts.")}</p></div>
      </div>

      <section className="overview-panel">
        <h2>{t("快速开始", "Quick start")}</h2>
        <ol className="mcp-quickstart">
          <li>
            <h3>{t("1. 签发只读 key", "1. Issue a read-only key")}</h3>
            <p>{t("登录后到 ", "Sign in and open ")}<Link href="/settings">{t("设置页 · MCP 集成", "Settings · MCP integration")}</Link>{t(" 创建组织级 key。明文只显示一次，撤销后立即失效。", " to create an organization key. It is shown once and stops working immediately when revoked.")}</p>
          </li>
          <li>
            <h3>{t("2. 写入你的 coding agent", "2. Add it to your coding agent")}</h3>
            <p>{t("端点：", "Endpoint: ")}<code>{endpoint}</code>{t("。把占位符替换成刚签发的 key：", ". Replace the placeholder with your new key:")}</p>
            <CopyBlock label={t("通用 mcpServers JSON", "Generic mcpServers JSON")} text={configJson} locale={locale} />
          </li>
          <li>
            <h3>{t("3. 验证连接", "3. Verify the connection")}</h3>
            <p>{t("在 agent 里问「列出我的 CoDelphi 产品」。看到 ", "Ask your agent to list your CoDelphi products. A successful call triggers ")}<code>list_projects</code>{t(" 并返回当前工作区产品，就说明接入成功。", " and returns the products in your workspace.")}</p>
          </li>
        </ol>
        <details>
          <summary>{t("查看具体客户端配置", "Client-specific configuration")}</summary>
          <ul className="mcp-guide-notes">
            <li>{t("Claude Code：存为项目根目录 ", "Claude Code: save as ")}<code>.mcp.json</code>{t("，或执行 ", " in the project root, or run ")}<code>claude mcp add --transport http codelphi {endpoint} --header "Authorization: Bearer &lt;key&gt;"</code></li>
            <li>{t("ZCode：", "ZCode: ")}<code>~/.zcode/cli/config.json</code>{t(" 的 ", " under ")}<code>mcp.servers</code>{t("；团队共享可放仓库 ", "; for team sharing use ")}<code>.zcode/config.json</code></li>
            <li>Cursor: <code>~/.cursor/mcp.json</code> ({t("同样的 mcpServers 形状", "same mcpServers shape")})</li>
          </ul>
        </details>
      </section>

      <details className="overview-panel">
        <summary>{t("网页版连接器（OAuth）", "Web connectors (OAuth)")}</summary>
        <p>{t("ChatGPT / Claude 网页版连接器不走静态 key。添加自定义 MCP 连接器时填端点 ", "ChatGPT / Claude web connectors use OAuth instead of a static key. Enter ")}<code>{endpoint}</code>{t("，按授权页提示人工批准后生效；30 天不使用需重连。", " and approve the authorization page. Reconnect after 30 idle days.")}</p>
      </details>

      <details className="overview-panel">
        <summary>{t("完整工具目录（16 个）", "Tool catalog (16 tools)")}</summary>
        {groups.map((group) => (
          <section key={group.heading}>
            <h3>{group.heading}</h3>
            <ul className="mcp-guide-notes">{group.tools.map((tool) => <li key={tool.name}><code>{tool.name}</code> — {tool.desc}</li>)}</ul>
          </section>
        ))}
      </details>

      <details className="overview-panel">
        <summary>{t("给 agent 的工作流约定", "Workflow rules for your agent")}</summary>
        <ul className="mcp-guide-notes">
          <li>{t("设计前用 ask_behavior 咨询既有行为；改文件前用 lookup_by_files 查影响面。", "Use ask_behavior before design and lookup_by_files before edits.")}</li>
          <li>{t("push 后用 wait_for_release 等待落库，再用 reconcile_release 按开发意图对账。", "After a push, use wait_for_release and then reconcile_release against development intent.")}</li>
          <li>{t("发现账本与代码不符时用 send_feedback 上报；账本保持只读。", "Use send_feedback when the ledger disagrees with code; the ledger stays read-only.")}</li>
        </ul>
        <p>{t("可把下面的门控指令贴进用户级 AGENTS.md 或 CLAUDE.md；未连接或仓库匹配不到时会自动跳过。", "Paste this gated snippet into your user-level AGENTS.md or CLAUDE.md. It skips when disconnected or unmatched.")}</p>
        <CopyBlock label={t("用户级常驻指令段", "User-level instruction snippet")} text={snippet} locale={locale} />
      </details>

      <p><Link href="/settings" className="text-button">{t("去设置页签发 key →", "Issue a key on the settings page →")}</Link></p>
      {!user ? <p><Link href="/login" className="text-button">{t("← 返回首页", "← Back to home")}</Link></p> : null}
    </>
  );
  if (!user) return <PublicShell activeHref="/mcp">{page}</PublicShell>;
  return <AppShell user={user} activeHref="/mcp">{page}</AppShell>;
}
