import { PublicShell } from "@/components/public-shell";
import { resolveUiLocale } from "@/lib/ui-locale-server";

const ZIP_URL = "https://github.com/gzhanlei/codelphi/releases/latest/download/codelphi-radar.zip";

export async function generateMetadata() {
  const locale = await resolveUiLocale();
  return { title: locale === "en" ? "CoDelphi Radar skill" : "CoDelphi Radar Skill" };
}

export default async function RadarInstallPage() {
  const locale = await resolveUiLocale();
  const t = (zh: string, en: string) => locale === "en" ? en : zh;
  return (
    <PublicShell activeHref="/skills/codelphi-radar">
      <div className="page-heading">
        <div>
          <span className="eyebrow">CODELPHI RADAR</span>
          <h1>{t("从代码理解产品", "Understand a product from its code")}</h1>
          <p>{t("在你的 agent 宿主中分析本地 Git 仓库或公开 GitHub 仓库，生成一份可离线打开、带源码证据的产品简报。", "Analyze a local Git repository or public GitHub repository in your agent host and generate an offline product brief with source evidence.")}</p>
        </div>
      </div>

      <section className="overview-panel">
        <h2>{t("一句话安装", "Install in one sentence")}</h2>
        <p>{t("在支持技能的 agent 宿主（Claude Code、Kimi Code 等）里，直接对它说：", "In a skill-capable agent host (Claude Code, Kimi Code, etc.), just tell it:")}</p>
        <pre><code>{t(`安装 ${ZIP_URL} 这个 skill`, `Install this skill: ${ZIP_URL}`)}</code></pre>
        <p>{t("宿主会下载 zip 并解压到自己的技能目录（Claude Code 为 ~/.claude/skills/codelphi-radar/）。也可以手动下载后自行解压到对应目录。", "The host downloads and unpacks the zip in its skill directory (~/.claude/skills/codelphi-radar/ for Claude Code). You can also download and unpack it manually.")}</p>
        <p><a href={ZIP_URL}>{t("下载 codelphi-radar.zip（GitHub Releases）", "Download codelphi-radar.zip (GitHub Releases)")}</a></p>
      </section>

      <section className="overview-panel">
        <h2>{t("一句话使用", "Use in one sentence")}</h2>
        <p>{t("安装后对宿主说：", "After installation, tell your host:")}</p>
        <pre><code>{t("用 codelphi radar skill 分析 https://github.com/owner/repo", "Use the codelphi radar skill to analyze https://github.com/owner/repo")}</code></pre>
        <p>{t("目标也可以是本地仓库路径。宿主会固定 commit、切分工作单并生成 radar.html，默认写在工作目录的 .radar-work/ 下。", "The target can also be a local repository path. The host pins a commit, splits work orders and writes radar.html under .radar-work/ in the working directory.")}</p>
      </section>

      <details className="overview-panel">
        <summary>{t("高级命令与发布方式", "Advanced commands and publishing")}</summary>

        <section>
          <h2>{t("三步命令（宿主原生）", "The three commands (host-native)")}</h2>
          <p>{t("以下命令从技能安装目录的上一级运行，或将 codelphi-radar/scripts/snapshot.cjs 换成安装后的绝对路径。", "Run these commands from the directory containing codelphi-radar, or replace codelphi-radar/scripts/snapshot.cjs with its absolute installed path.")}</p>
          <pre><code>{`node codelphi-radar/scripts/snapshot.cjs prepare /path/to/repo --workdir .radar-work --language zh-CN
CODELPHI_SKILL_HOST=claude-code node codelphi-radar/scripts/snapshot.cjs complete --workdir .radar-work --concurrency 4
node codelphi-radar/scripts/snapshot.cjs finalize --workdir .radar-work`}</code></pre>
          <p>{t("complete 按序探测完成通道：standalone AI 配置 → 宿主注入的显式桥 → 当前宿主自己的 headless CLI。全部不可用时输出原因并回退为宿主逐个执行工作单。", "complete probes standalone AI configuration, an explicit host bridge, then the host's own headless CLI. If none is available it explains why and falls back to host-led work orders.")}</p>
          <p>{t("公开 GitHub 仓库直接把目标换成 https://github.com/owner/repo。可用 --ref 指定版本，用重复的 --scope 限定 monorepo 范围，用 --language en 生成英文报告。", "For a public GitHub repository, use https://github.com/owner/repo. Use --ref for a revision, repeat --scope to limit a monorepo, and --language en for an English report.")}</p>
        </section>

        <section>
          <h2>{t("把分析发布到 CoDelphi（客户端分析）", "Publish an analysis to CoDelphi (client-side analysis)")}</h2>
          <p>{t("原始仓库文件和补丁不上传到 CoDelphi；上传的是提案（功能、场景、证据路径和行号）。使用远程模型时，分析所需的源码上下文会发送给你选择的模型服务商，不经过 CoDelphi。只有使用完全本地的模型时，源码上下文才不离开本机。", "Raw repository files and patches are not uploaded to CoDelphi; only the proposal (features, scenarios, evidence paths and line numbers) is uploaded. With a remote model, source context required for analysis is sent to your selected model provider, not through CoDelphi. Source context stays on your machine only when using a fully local model.")}</p>
          <pre><code>{`node codelphi-radar/scripts/snapshot.cjs config
node codelphi-radar/scripts/snapshot.cjs publish /path/to/repo --slug <product-slug> --language zh-CN --workdir .codelphi-publish --prepare
node codelphi-radar/scripts/snapshot.cjs publish /path/to/repo --slug <product-slug> --language zh-CN --workdir .codelphi-publish --finalize`}</code></pre>
          <p>{t("config 只需运行一次：填服务端地址和上传 key、模型凭证，两组各做一次真实验证，保存在仓库之外（~/.config/codelphi/credentials.env）。--prepare 只分析并保存，中断后重跑沿用完成部分；--finalize 只上传、不调模型。不带 --workdir 就一步做完。", "Run config once to validate and store the server, upload key and model credentials outside the repository (~/.config/codelphi/credentials.env). --prepare analyzes and saves, resuming completed work after interruption; --finalize only uploads and does not call a model. Without --workdir it runs end to end.")}</p>
        </section>

        <section>
          <h2>{t("可选 standalone 模式", "Optional standalone mode")}</h2>
          <p>{t("没有 agent 宿主时，可显式选择 standalone，由 CLI 使用 AI_BASE_URL、AI_API_KEY、AI_MODEL 完成分析。只有明确选择该模式时才需要这些配置。", "Without an agent host, explicitly select standalone so the CLI can analyze with AI_BASE_URL, AI_API_KEY and AI_MODEL. These settings are needed only in that mode.")}</p>
          <pre><code>{`node codelphi-radar/scripts/snapshot.cjs https://github.com/owner/repo --standalone --language en --output radar.html`}</code></pre>
        </section>
      </details>
    </PublicShell>
  );
}
