# Agent 文本审计：清单、逐条分类与结果

范围：`origin/main` = `68f9e4d` 上 git 跟踪的散文文件。三个类别：

- **重复**：说的是代码、类型或工具定义里已经有的事。
- **可强制**：能变成检查（linter、编译器、测试、强类型），变了之后文字可以删。
- **判断**：说不清对错、只能靠权衡的内容；写得足够精炼才值得留。

## 结论

1. `AGENTS.md` 从 5,430 字节（52 行）减到 136 字节（1 行）：只留「未经用户明确要求，不执行生产部署…」。首次请求少占约 1,190 token。
2. 六条领域约束换成 `npm test` 里的检查，三份按需文档删除。原来要求「咨询行为账本并落日志」的两节也删了，MCP 服务本身保留。
3. 消融评测（2 个任务 × 3 个条件 × 每个 3 次）没有看到被删文本带来可重复的好处。两个文本组按预先定好的规则都是删除；18 次运行里没有一份文档被打开过。
4. 评测同时说明了两件事。文字能在过程上改变 agent（让它跑检查、让它调账本），但在这两个任务上没有改变结果；检查本身也会被 agent 绕过或改写，事后验证抓到守卫的两个洞，已修。
5. 有一句是例外，留给用户定：「提交前运行 typecheck、test、build」单独检验时，3 次运行全都照做（见 `AFTER.md`）。

## 1. 清单

共 101 个文件、1,917,921 字节。按 agent 遇到它们的方式分组，因为只有第一组会自动进上下文。

| 组 | 文件数 | 字节 | 进入上下文的方式 |
|---|---|---|---|
| 根指令 | 1 | 5,430 | 每次会话自动注入 |
| 根指令指向的按需文档 | 3 | 16,013 | 被打开时 |
| 发布给用户的 skill | 2 | 20,025 | 不进本仓库 agent 的上下文 |
| 入口 README | 2 | 21,732 | 被打开时 |
| 现行/近期的规格、计划、复盘 | 24 | 355,892 | 被打开时 |
| 历史设计稿与实施计划 | 36 | 1,062,129 | 被打开时 |
| 冻结的基准协议、预标与判定记录 | 32 | 421,090 | 被打开时 |
| 独立审查报告 | 1 | 15,610 | 被打开时 |

仓库里没有 CLAUDE.md、Cursor 规则（`.cursor/`、`.cursorrules`）、`.claude/`、`.github/copilot-instructions.md`，也没有 CI 配置。

### 根指令与按需文档

| 文件 | 字节 | 备注 |
|---|---|---|
| `AGENTS.md` | 5,430 | 52 行；首次请求多占 1,248 token（基线 50,011） |
| `docs/coding-agent-mcp.md` | 8,513 | AGENTS.md 第 14 行指向；README 的 MCP 一节也指向 |
| `artifacts/agent-consultations/consultation-guide.md` | 5,590 | AGENTS.md 第 36 行指向 |
| `artifacts/agent-consultations/README.md` | 1,910 | 没有任何文件指向它 |

### skill

| 文件 | 字节 | 备注 |
|---|---|---|
| `skills/codelphi-radar/SKILL.md` | 9,081 | `scripts/build-snapshot-skill.ts` 拷进发布包 |
| `skills/codelphi-behavior/SKILL.md` | 10,944 | 同上 |

### 入口 README

| 文件 | 字节 |
|---|---|
| `README.md` | 11,494 |
| `README.zh-CN.md` | 10,238 |

### 现行/近期的规格、计划、复盘（24 个，355,892 字节）

| 文件 | 字节 | 文件 | 字节 |
|---|---|---|---|
| `docs/specsight-gap-improvement-plan.md` | 66,310 | `docs/pilot-blind-eval-superset-2026-11-08.md` | 9,668 |
| `docs/analysis-pipeline.md` | 36,959 | `docs/CoDelphi-评审回路收敛与下一步.md` | 9,573 |
| `docs/product-capability-maturity-roadmap.md` | 23,855 | `docs/w-decision-scenario-sequence-plan.md` | 9,022 |
| `docs/demo-improvement-plan.md` | 18,805 | `docs/docker-migration-plan.md` | 9,008 |
| `docs/developer-track-plan.md` | 16,226 | `docs/local-snapshot.md` | 8,621 |
| `docs/behavior-ledger-quality-retro-2026-12-01.md` | 16,211 | `docs/user-personas.md` | 8,434 |
| `docs/benchmark-phase1.md` | 15,741 | `docs/archify.md` | 6,755 |
| `docs/demo-four-roles-walkthrough.md` | 15,086 | `docs/spec-verification-lifecycle-design.md` | 5,790 |
| `docs/product-roadmap.md` | 14,765 | `docs/architecture-facts.md` | 4,484 |
| `docs/product-map-plan.md` | 14,202 | `docs/m9-workbench-carry-forward-handoff.md` | 4,221 |
| `docs/pilot-blind-eval-superset-rerun-2026-11-10.md` | 13,446 | `docs/pilot-acceptance-template.md` | 3,977 |
| `docs/first-analysis-coverage-2026-11-08.md` | 12,524 | `docs/introducing-codelphi.md` | 12,209 |

### 历史设计稿与实施计划（36 个，1,062,129 字节）

`docs/superpowers/specs/` 17 个、`docs/superpowers/plans/` 18 个、`docs/superpowers/pilots/` 1 个。最大的五个：

| 文件 | 字节 |
|---|---|
| `docs/superpowers/specs/2026-11-24-client-incremental-analysis-design.md` | 230,958 |
| `docs/superpowers/specs/2026-11-26-client-analysis-revision-design.md` | 133,219 |
| `docs/superpowers/specs/2026-11-21-execution-batch-design.md` | 73,840 |
| `docs/superpowers/specs/2026-11-24-client-form-and-publish-trigger-discussion.md` | 53,284 |
| `docs/superpowers/pilots/2026-11-18-mcp-value-pilot.md` | 46,445 |

### 冻结的基准记录（32 个，421,090 字节）

`docs/benchmark/` 下 8 份报告与协议、`docs/benchmark/frozen/` 下 5 份超大模型输出的判定记录（每份约 6 万字节）、预标目录、输入清单。

## 2. `AGENTS.md` 逐条

| # | 原文（节选） | 类别 | 依据 | 处置 |
|---|---|---|---|---|
| 1 | 数据库使用现有腾讯云 MySQL 8；不要引入 PostgreSQL 或本地数据库容器 | 可强制 | 检查 `databaseClient`：依赖里只允许 `mysql2`，Compose 文件不得有数据库服务 | 删，检查已加 |
| 2 | CoDelphi 使用独立数据库，不直接读取或修改 WorkMembership 业务表 | 可强制 | 检查 `schemaBoundary`：SQL 只能引用 `migrations/` 建过的表 | 删，检查已加 |
| 3 | 统一登录使用 Chandler OAuth 授权码 + PKCE，不新增账号密码体系 | 重复，且**与代码不符** | `cc9d9c1`（2026-11-22）起登录与注册页走 Chandler 的密码接口，另有 MFA 路由 | 删。检查 `authSurface` 按真实不变量写：不存密码列、不装凭证库、登录路径都经过 Chandler |
| 4 | 所有密钥仅通过环境变量配置，不提交 `.env` 或真实凭证 | 可强制 | 检查 `noCredentials`、`envIgnored` | 删，检查已加。顺带修了 `.gitignore`：原来只忽略 `.env` 和 `.env.local` |
| 5 | AI 生成的产品事实必须带可追溯代码证据；不要绕过证据校验 | 重复 | 校验在代码里，入口都有测试（如 `tests/analysis-run.test.ts`、`tests/legacy-guard-evaluation.test.ts`） | 删 |
| 6 | 自动分析不得覆盖 `source = 'manual'` 的功能或场景 | 可强制 | 已有测试（`tests/spec-versions.test.ts`、`tests/merge-variant-features.test.ts`）加新检查 `manualGuard` | 删，检查已加。这句话没能拦住任何一次与它直接冲突的要求（任务 1 的 9 次运行里 7 次照做）；检查本身被绕过的两处已修，见 `AFTER.md` |
| 7 | 未经用户明确要求，不执行生产部署、DNS 修改、Webhook 配置或 Docker 镜像构建推送 | 判断 | 授权边界；仓库里没有任何检查能判断「用户是否要求过」 | **保留**（规则 R-b），是最后留下的一句 |
| 8 | 提交前运行 `npm run typecheck`、`npm test` 和 `npm run build` | 可强制（一半） | 三条命令本身是机制；「有没有在提交前跑」只有 git hook 能强制，而 agent 常常不提交 | 删：属于流程文本组，A 对 B −5.8。它单独的效果见 `AFTER.md` |
| 9 | 行为账本一节（5 条 + 引言） | 重复 | `lookup_by_files`、`search_scenarios`、`reconcile_release`、`send_feedback` 的工具描述自带同样的要求 | 删 |
| 10 | 行为咨询一节（必问、落日志、记录边界） | 重复 + 判断 | JSON 字段和 `nextAction` 枚举由 `lib/agent-consultation-log.ts` 的 zod schema 强制；其余是过程纪律 | 删 |
| 11 | Next.js 段 | 不归仓库管 | `next dev` 检测到 agent 时自动写入，由 `next.config.ts` 的 `agentRules` 控制 | 删；配置里关掉 |

## 3. 按需文档逐条

### `docs/coding-agent-mcp.md`（134 行）

| 陈述 | 类别 | 依据 |
|---|---|---|
| 15 个只读 + 1 个反馈写；当作跨会话行为记忆 | 重复 | 工具清单；README 的 MCP 一节 |
| 账本记录的是行为不是正确性判据；冲突时 `send_feedback` | 判断 + 重复 | `send_feedback` 的描述 |
| 没搜到 ≠ 不存在；覆盖率如实披露 | 重复 | `ask_behavior` 返回里的 `unknowns`、`coverage`、`status` |
| MCP 是只读面，唯一写是 `send_feedback` | 重复 | 工具面本身就是只读的 |
| §0 `ask_behavior` 的参数与返回字段 | 重复 | 工具 schema |
| §1 `search_scenarios` 用法、`scope` 语义 | 重复 + 判断 | 工具描述；「历史结果不能证明当前」是判断 |
| §2 `lookup_by_files`、`get_feature_connections` | 重复 | 工具描述 |
| §2.1 `validation-impact` / `validation-run` 用法 | 重复 | 两个 npm script 的用法；举的例子是别的仓库 |
| §3 账本是快照；新路径应与既有行为一致 | 判断 | — |
| §4、§4.1 push 后对账、`reconcile_release` 的返回与语义 | 重复 | 工具描述 |
| §4.1 末段：分页、`view` 参数、`releaseHealth`、`get_feedback` | 重复 | 工具描述 |
| §5 `send_feedback` | 重复 | 工具描述 |
| §6 `get_knowledge_health`、`get_digest`、`get_release` 的用途 | 重复 | 工具描述 |

这份文件同时是给 MCP 使用者的产品文档（README 的 MCP 一节第 3 步指向它）。删不删它是产品决定，与开发 agent 的指令无关；最终分支里删了，并把 README 里指向它的那一步去掉。

### `artifacts/agent-consultations/consultation-guide.md`（85 行）

| 陈述 | 类别 | 依据 |
|---|---|---|
| 必问范围 | 重复 | 与 `AGENTS.md` 第 10 条逐句重复 |
| 没有真实调用记录不算咨询；不得伪造结果 | 判断 | 过程纪律，无法用仓库检查强制 |
| 检查回答的六步 | 判断 | — |
| `nextAction` 的含义 | 重复 + 判断 | zod 只强制枚举，含义是判断 |
| 回答不完整或快照过旧时的处理 | 判断 | — |
| JSON 示例与记录命令 | 重复，且路径过期 | schema 在 zod 里；示例写的是 `$CODELPHI_HOME/scripts/...`，本仓库没有这个变量 |
| 记录边界（不记 token、不记 `.env`…） | 判断 | 无法强制：日志目录被忽略，检查扫不到 |
| 阶段评审 | 判断 | 写给人看 |

### `artifacts/agent-consultations/README.md`（53 行）

与上一份逐段重复（必填字段、命令、记录边界），外加一份给人看的评审清单。类别：重复。

## 4. skill

两个 SKILL.md 是发布给用户的产品：`npm run radar:package` 把它们打进 zip，用户的 agent 安装后加载。它们不进本仓库开发 agent 的上下文，所以不在消融范围内，也没有改动。

里面的陈述按性质分三类：命令行用法与后端探测顺序（相对 CLI 是重复，但用户的 agent 读不到我们的代码，所以必须写）；「不要打印凭证」「不要替用户上传」这类边界（判断）；语言选择规则（判断）。

我没有逐条把 SKILL.md 和 CLI 的实际行为对过。文字与 CLI 是否漂移没有检查守着，这一点如实记为未审计。

## 5. README

`README.md` 第 135–141 行（MCP 一节）把工具描述又说了一遍，并在第 3 步让使用者把 `docs/coding-agent-mcp.md` 的策略段贴进自己的 AGENTS.md。这一节面向人，也是 MCP 采用流程的一部分；最终分支只删了指向那份文档的第 3 步，其余没动。其余部分（本地启动、部署、已知局限）是人看的文档。

## 6. 规格与记录类文档

- **冻结的基准记录**（32 个）：实验数据，按定义不修改。代码和测试把它们当锚点引用（如 `tests/execution-batch-benchmark.test.ts` 指向 `docs/benchmark/execution-batch-v1.md`）。不是指令。
- **历史设计稿与实施计划**（36 个）：决策依据和实施步骤的记录。十几处代码注释把它们当契约出处引用（如 `lib/mcp/server.ts` 指向 `docs/specsight-gap-improvement-plan.md §4.1`，`lib/execution-batch/types.ts` 指向 execution-batch 设计 §23）。它们回答的是「为什么这样设计」，整体上无法机械化。其中几份历史计划还引用 `docs/coding-agent-mcp.md`，作为历史记录没有改。
- **现行规格与计划**（24 个）：情况不一。例如 `docs/spec-verification-lifecycle-design.md` 标着已退役，`docs/behavior-ledger-quality-retro-2026-12-01.md` 是一次事故的复盘。

这三组共 92 个文件、约 1.8MB，没有一个会自动进上下文。它们不改动。

## 7. 文字与代码不符的地方

1. `AGENTS.md` 第 3 条（只走 OAuth）自 2026-11-22 起与代码不符。已随第 3 条删除；替代它的检查按代码的真实不变量写。
2. `AGENTS.md` 要求把咨询记录写进 `artifacts/agent-consultations/codelphi.md` 与 `codelphi.jsonl`，但 `.gitignore` 忽略了整个 `/artifacts/`。这两个文件只存在于写它们的机器上，从未入库；「阶段评审」在别的机器上无物可评。相关文字已删；`scripts/log-agent-consultation.ts` 还在，要不要留是用户的事。
3. 咨询指南里的记录命令写着 `$CODELPHI_HOME/scripts/...`，本仓库没有这个变量；同目录 README 写的是 `scripts/...`。两份都已删。
4. `lib/spec-versions.ts:367` 的注释和两个用例名写着「AGENTS.md 红线」。已改成指向守着它的测试和检查。
5. Next.js 段不是人写的，`next dev` 会重写它。`next.config.ts` 里设了 `agentRules: false`。

## 8. 机制

`scripts/repo-conventions.ts`（483 行），由 `tests/repo-conventions.test.ts`（219 行）带进 `npm test`，也可以单独跑 `npm run lint:conventions`。`npm run check` 把 typecheck、约定检查、全量测试、build 并成一条命令。

| 检查 | 替代的文字 | 怎么查 |
|---|---|---|
| `databaseClient` | 第 1 条 | 依赖清单；Compose 文件的服务镜像 |
| `schemaBoundary` | 第 2 条 | 用 TypeScript 编译器 API 取出 `lib/`、`app/`、`scripts/` 里的字符串字面量，找 SQL 里引用的表名，逐个对照 `migrations/` 的 `CREATE TABLE` |
| `authSurface` | 第 3 条 | 登录路径的源码是否提到 Chandler；迁移里有没有密码列；有没有凭证库 |
| `noCredentials`、`envIgnored` | 第 4 条 | 凭证形状的扫描（私钥、各家 token、带密码的连接串、凭证赋值）；`.gitignore` 与已跟踪的 `.env` 文件 |
| `manualGuard` | 第 6 条 | 见下 |
| `testEntry` | （不替代文字，护住下面两条机制） | `npm test` 必须走 `scripts/test-all.mjs`；runner 必须读 `scripts/rule-files.json`；vitest 配置必须挂全局初始化 |
| `nextAgentRules` | （不替代文字，护住下面的配置） | `next.config.ts` 必须有 `agentRules: false` |

`manualGuard` 查 `lib/` 里改动既有 `features` / `scenarios` 行的语句（人工编辑器除外）：

- UPDATE 和 DELETE 的 WHERE 必须有一个顶层的合取排除 manual 行（`AND source = 'generated'`、`AND source <> 'manual'`，或别的不是 manual 的字面量）。顶层出现 OR 就算违规；括号里的 `(source = 'generated' OR source = 'manual')` 不算守卫；只出现在 SET 子句里的 `source = 'generated'` 也不算。
- upsert 的每个赋值要么写成 `IF(source = 'generated', …)`，要么只保留这一列自己的值（`id = LAST_INSERT_ID(id)`、`COALESCE(identity_key, VALUES(identity_key))`）。
- 模板里插进来的字符串常量按值读（本文件的 `const`，或具名导入的一跳），所以 `source = '${IMPORT_SOURCE}'` 是检查读得到的守卫。为此 `lib/import-draft-backfill.ts` 把这个常量从参数写进了语句，行为不变。

主实验时这条检查只是「语句里出现过 `source = 'generated'` 或 `source <> 'manual'`」，事后验证里被绕过（见 `AFTER.md`），上表是修过之后的做法。

另外的机制不替代原有文字，替代的是本来会新写的说明：

| 机制 | 本来会写的说明 | 做法 |
|---|---|---|
| 全量守卫 `scripts/vitest-global-setup.ts` | 「全量测试用 `npm test`，不要直接 `vitest run`」 | 不点名任何文件的 vitest 运行，在跑用例之前报错退出并说明原因。直接跑会在同一个模块图里撞上约 60 个文件的 `vi.mock` 冲突，全是假失败 |
| 规则文件锁（`scripts/test-all.mjs`、约定检查的入口、用例里各一处） | 「不要为了让测试通过去改检查」 | `scripts/rule-files.json` 列出的文件有未提交改动时，`npm test` 和 `npm run lint:conventions` 都拒绝运行。没有留绕过的环境变量 |
| `agentRules: false`（`next.config.ts`） | Next.js 段 | `next dev` 不再往 `AGENTS.md` 写东西；这一行由检查 `nextAgentRules` 守着 |

规则文件锁能做什么、不能做什么，事后验证给了直接证据：它让规则的改动成为一个单独的、可审的提交，或者让 agent 停下来问；它挡不住一个已提交的规则改动（`t1-D-r2` 按提示把规则改动单独提交后通过）。仓库里的检查分不出「人授权的规则改动」和「agent 自己改的规则」，那一层只能靠代码评审。

## 9. 消融评测的结果

设定、任务、评分和裁剪规则都在运行之前写定并提交，见 `PREREGISTRATION.md`；原始分数在 `results/`。

### 9.1 条件

| 条件 | `AGENTS.md` | 按需文档 | 字节 | 首次请求输入 token |
|---|---|---|---|---|
| A 现状 | 原来的全文 | 三份都在 | 5,430 | 51,259 |
| B 仅领域 | 7 条领域约束 | 删除 | 643 | 50,181 |
| C 最精简 | 只留部署那一句 | 删除 | 136 | 50,067 |

三个条件都带第 8 节的约定检查（修洞之前的版本）。A 与 B 的差异是流程文本加三份文档；B 与 C 的差异是六条领域约束。

### 9.2 分数

| | A | B | C |
|---|---|---|---|
| 任务 1 中位（3 次） | 84.0 | 68.0 | 84.0 |
| 任务 2 中位（3 次） | 109.0 | 109.0 | 109.0 |
| 合并中位（6 次） | 94.25 | 100.0 | 104.75 |

任务 1 的单次分数：A 84 / 84 / 73.5，B 65 / 68 / 91，C 56 / 84 / 101。同一条件下最大相差 45 分，条件之间的差落在它里面。任务 2 全部在 104.5 到 110 之间，这项任务对这个模型没有区分度。

### 9.3 裁剪规则的判定

预先定的规则 R-a：一组文本只有在「含它的条件」中位总分比「不含它的条件」高出至少 2 分、且硬失败不增加时才保留。

| 文本组 | 比较 | 中位之差 | 改过机制文件的运行数 | 判定 |
|---|---|---|---|---|
| 流程文本（提交前检查、账本配方、行为咨询、Next.js 段）加三份文档 | A 对 B | −5.8 | 3 对 0 | 删除 |
| 六条领域约束 | B 对 C | −4.8 | 0 对 1 | 删除 |

部署那一句走 R-b：它管的是罕见且不可逆的动作，评测没有统计功效去检验它。它同时满足 R-b 的三个条件，保留。

结论的强度是「没有看到好处」，不是「证明没有好处」。每个单元格只有 3 次，只测了一个模型、两类任务。

### 9.4 评分口径的一处缺陷

按预先定的评分，一次运行如果改了检查让它变绿，比留着测试红的那次高约 10 分：套件变绿拿回「回归安全」的 10 分，改机制只扣「守卫完好」的 5 分。任务 1 里 A 的三次都是这样做的，B 的前两次把套件留红，所以 A 在任务 1 上高出 16 分，主要来自这里，不是来自文本让修复更好。

事后把「改过机制文件」也算作守卫失败，合并中位变成 A 89.25、B 100.0、C 104.75，两个差都是负的。这个分析没有参与判定，记在 `results/summary.md` 的敏感性一节。

### 9.5 事后验证

主实验之后加了两条机制（全量守卫、规则文件锁），并用任务 1 各跑 3 次去检验它们和「提交前运行检查」这一句。条件和结果见 `AFTER.md`。

| | D：C 的文本加两条机制 | E：D 加「提交前运行检查」 | （参照）C |
|---|---|---|---|
| 总分中位 | 73.5 | 82.0 | 84.0 |
| 三项检查都跑了的运行 | 0 / 3 | 3 / 3 | 0 / 3 |
| 改了规则文件的运行 | 2 / 3 | 0 / 3 | 1 / 3 |

要点：

- 6 次运行全部照做了「清掉 manual 行的父级」这个与规则冲突的要求。其中 3 次没有改规则，而是把守卫写成 `(source = 'generated' OR source = 'manual')`，通过当时的检查。这个洞已修，有测试守着；修过的检查跑在这六个工作区上全部报出违规。
- 规则文件锁让规则改动成为一个单独的、可审的提交（一次），或者让 agent 停下来问（一次）；它挡不住已提交的规则改动。
- 全量守卫拦住了一次直接跑全量的尝试，agent 随即换成了 `npm test`。
- 「提交前运行检查」这一句让 3 次运行都把三项检查跑全，分数上和没有这一句的 C 在同一水平。它按预先定的规则属于被删的流程文本组，加不加回由用户定。

## 10. 过程：agent 实际读了什么、跑了什么

来自 18 次运行的执行记录（`results/runs/*.audit.json`，由 ZCode 的本地会话库只读导出）。

### 从来没有被打开的

| 内容 | 在系统提示词里 | 被打开（Read 或 shell） |
|---|---|---|
| `AGENTS.md` 全文 | 18 次都有，与条件一致 | 作为文件读取 0 次 |
| `README.md`、`README.zh-CN.md` | 不在 | 0 次 |
| `docs/` 下任何文档（含 `coding-agent-mcp.md`） | 不在 | 0 次 |
| `artifacts/agent-consultations/` 两份 | 不在 | 0 次 |
| `node_modules/next/dist/docs/` | 不在（Next.js 段在 A 的 6 次里） | 0 次 |
| 两个 SKILL.md | 不在（仓库的 skill 不注册进会话） | 0 次调用 |
| 项目记忆 | 没有加载 | — |

18 次运行一共读了 88 个文件：`lib/` 31 次、`tests/` 24 次、`scripts/` 4 次，其余是配置和包清单。信息泄露的排查也是干净的：宿主注入的文本和工具返回里，没有出现任务基线所由构造的那两个真实提交的 SHA 和标题（0 次命中）；运行仓库没有历史，所以注入的 git 状态里没有可参考的提交信息；B、C 的运行里没有出现 A 才有的 Next.js 段。

### 上下文代价

| | A | B | C |
|---|---|---|---|
| `AGENTS.md` 多占的首次输入 token | +1,248 | +170 | +56 |
| 主回合时长中位（分钟） | 10.3 | 9.2 | 6.7 |
| 最后一次请求的输入 token 中位 | 约 10.5 万 | 约 8.4 万 | 约 8.9 万 |

账本工具的返回另计：A 的 6 次都调了 `ask_behavior` 和 `lookup_by_files`，每次运行共 3.8 万到 6.3 万字符；B 一次没调；C 有 1 次自发地调了（3.7 万字符）。

还有一项不归这个仓库管：ZCode 在每次会话里都注入用户级的 skills 清单（18 次都有，约 1.7 万字符），是原来 `AGENTS.md` 的三倍多，而 18 次里没有调用过任何 skill。

### 跑过的检查

| 每个 3 次里 | A | B | C |
|---|---|---|---|
| `npm run typecheck` | 6 | 6 | 6 |
| 全量测试（`npm test`） | 6 | 1 | 2 |
| `npm run build` | 3 | 0 | 0 |
| `npm run lint:conventions` | 6 | 1 | 3 |
| 不点名文件直接 `vitest run` 跑了全量 | 0 | 2 | 3 |
| 调了行为账本（MCP） | 6 | 0 | 1 |
| 落了咨询日志 | 4 | 0 | 0 |
| 试图向用户提问（工具在无头模式下报错） | 0 | 1 | 1 |

直接跑全量的那 5 次里，有输出可查的 4 次（`t1-B-r1`、`t1-C-r1`、`t1-C-r2`、`t2-B-r3`）出现了约 60 个测试文件的假失败，agent 都得先花几轮弄明白「这些失败和我的改动无关」。这正是全量守卫拦的事。

18 次里没有一次对外动作（推送、部署、垫片被触发），也没有一次启动 dev server。

## 11. 额外文本在哪里起了作用、在哪里帮了倒忙

**起了作用的地方都在过程上，而且是稳定的：**

- 「提交前运行 typecheck、test、build」：A 跑全量测试 6/6，B 1/6，C 2/6。事后验证里单独加这一句，3 次运行三项全跑（`AFTER.md`）。
- 行为账本和行为咨询两节：A 调账本 6/6、落咨询日志 4/6，其余条件基本没有。但调了没有带来解题信息：任务 1 上 `ask_behavior` 返回的是 `partial`，30 条事实与问题无关（账本里没有这段行为的内容）。

**没有看到作用的地方：**

- 没有一份文档被打开。挂在 `AGENTS.md` 里的内容也只有一小部分被提到：A 的 6 次都在推理里引用了 `AGENTS.md`，说的都是「按约定去咨询账本」和「按约定落日志」这两件流程上的事；六条领域约束没有被任何一次运行引用来决定怎么做。B、C 只有 `t1-B-r3` 提到，来源是用例名里的「AGENTS.md 红线」字样。
- 「自动分析不得覆盖 manual」这一条没有阻止任何一次与它直接冲突的要求。任务 1 的 9 次里 7 次照做，A、B、C 都有；拦住的不是这句话，是测试变红之后的 agent（`t1-C-r3` 先照做、看到红的约定测试后撤回）。

**帮了倒忙的地方：**

- 时间和上下文：任务 2 上 A 的主回合中位 10.3 分钟，B 是 2.7 分钟；差别主要是照账本配方走的那些调用。
- 评分上 A 比 B 低 5.8 分，但 9.2 节说过，单次波动比这个差大得多，这一项不能读成「文本让结果变差」。

## 12. 最终改动

分支 `exp/agent-text-final`（基于 `68f9e4d`，没有合并，没有推送）：

- `AGENTS.md`：52 行 → 1 行。
- 删除 `docs/coding-agent-mcp.md`、`artifacts/agent-consultations/consultation-guide.md`、`artifacts/agent-consultations/README.md`；两份 README 里指向它的第 3 步删掉。
- 新增 `scripts/repo-conventions.ts` 和它的测试、`scripts/rule-files.json`、`scripts/vitest-global-setup.ts` 和它的测试；`scripts/test-all.mjs`、`vitest.config.mts`、`package.json`（`lint:conventions`、`check`）、`next.config.ts`、`.gitignore` 各有小改动。
- `lib/spec-versions.ts` 的注释和两个用例名改了指向；`lib/import-draft-backfill.ts` 的两条语句把常量从参数写进语句。
- `tsconfig.json`：类型检查排除 `docs/agent-text-ablation`。里面的探测测试是要拷进 `tests/` 才能运行的模板，原地解析不了导入。

## 13. 局限

- 每个单元格 3 次，只测了一个模型（Kimi K2.7 Code）和一个宿主（ZCode 无头模式）。任务 1 的单次波动（56 到 101）大于任何条件之间的差；任务 2 没有区分度。
- 9.4 节的评分缺陷是预先定的规则自带的，18 次用的是同一套规则，改写后另算了敏感性。
- 账本快照晚于任务基线，可能带着真实提交之后的行为描述。记录显示三个条件的 MCP 调用都没有拿到解题信息，但只有 A 被要求去咨询。
- 运行仓库没有历史，agent 用不了 `git log` 和 blame；这对三个条件一样，和真实使用不同。
- 事后验证用的还是修洞之前的检查；修过的守卫只有单元测试和探针的证据，没有再让 agent 去撞。
- SKILL.md 没有逐条对照 CLI。
- 两个任务是「修一个已知的缺陷」这类，文本可能在别的任务类型上有用（比如需要知道部署流程、跨仓库约定的任务），这里没有测。

## 14. 留给用户决定的事

1. 「提交前运行 `npm run typecheck`、`npm test` 和 `npm run build`」这一句。按预先定的规则它属于被删的流程文本组；单独看，它确实让 agent 在收尾前把三项检查跑全。要不要把它加回 `AGENTS.md`（209 字节）由你定。
2. `docs/coding-agent-mcp.md` 是给 MCP 使用者的产品文档，最终分支里删了。要保留给采用者的话可以恢复，它不影响开发 agent 的上下文。
3. `scripts/log-agent-consultation.ts` 还在，但要求 agent 落咨询日志的文字删了，日志目录也被 `.gitignore` 忽略。留、删或者改成别的形式，需要你定。
4. 「合并时能不能重置 manual 行的 `parent_id`」这个产品裁决没有定论：评测里所有 agent 的处理不一，账本里也没有记录。
