// 仓库约定做成可执行检查。
//
// 下面每条检查替代 AGENTS.md 里的一行文字：规则住在这里，违规会让 `npm test` 失败，而不是占用每个 agent 的上下文窗口。
// 检查覆盖 git 会提交的文件（已跟踪的加上未忽略的新文件），被忽略的临时文件不算数。
//
// 用法：npm run lint:conventions
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export type Rule = "databaseClient" | "schemaBoundary" | "authSurface" | "noCredentials" | "envIgnored" | "manualGuard" | "testEntry";

export interface Violation {
  rule: Rule;
  message: string;
  file?: string;
  line?: number;
  excerpt?: string;
}

export interface SqlString {
  file: string;
  text: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// 输入
// ---------------------------------------------------------------------------------------------------------------------

/** git 会提交的文件：已跟踪的，加上没被忽略的新文件。 */
export function listTrackedFiles(root: string): string[] {
  const out = execFileSync("git", ["-c", "core.quotePath=false", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\0").filter(Boolean);
}

function read(root: string, file: string): string {
  return readFileSync(join(root, file), "utf8");
}

/** 给定 TypeScript 文件里的每个字符串字面量（引号串和模板串），按源码顺序。 */
export function stringLiterals(root: string, files: string[]): SqlString[] {
  const out: SqlString[] = [];
  for (const file of files) {
    const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const source = ts.createSourceFile(file, read(root, file), ts.ScriptTarget.Latest, true, kind);
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) out.push({ file, text: node.text });
      else if (ts.isTemplateExpression(node)) {
        // 插值换成占位符，跨 `${}` 拼出来的一条语句仍然读成一条。
        out.push({ file, text: node.head.text + node.templateSpans.map((span) => `{{${span.literal.text}}}`).join("") });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

function migrationTables(root: string): Set<string> {
  const tables = new Set<string>();
  for (const file of listTrackedFiles(root).filter((entry) => /^migrations\/.*\.sql$/.test(entry))) {
    for (const match of read(root, file).matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+`?([a-z_][a-z0-9_]*)`?/gi)) tables.add(match[1].toLowerCase());
  }
  return tables;
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. 数据库只用现有 MySQL
// ---------------------------------------------------------------------------------------------------------------------

const OTHER_DATABASE_CLIENTS = [
  "pg", "postgres", "@neondatabase/serverless", "@vercel/postgres", "@electric-sql/pglite",
  "prisma", "@prisma/client", "drizzle-orm", "typeorm", "@sequelize/core", "sequelize", "knex", "kysely",
  "better-sqlite3", "sqlite3", "@libsql/client", "mongodb", "mongoose",
  "redis", "ioredis", "@redis/client", "bullmq",
];

export function dependencyViolations(dependencies: Record<string, string>): Violation[] {
  const names = Object.keys(dependencies ?? {});
  const banned = OTHER_DATABASE_CLIENTS.filter((name) => names.includes(name));
  if (banned.length > 0) return [{ rule: "databaseClient", message: `other database/ORM/cache clients are not allowed: ${banned.join(", ")}` }];
  if (!names.includes("mysql2")) return [{ rule: "databaseClient", message: "mysql2 must stay the database client" }];
  return [];
}

const DATABASE_IMAGE = /(^|\/|:)(postgres|mysql|mariadb|mongo|redis|valkey|mssql|cockroachdb|clickhouse|sqlite)(:|@|$)/i;

/** Compose 文件里镜像为数据库或缓存服务的服务。 */
export function databaseServices(composeYaml: string): string[] {
  const lines = composeYaml.split("\n");
  const start = lines.findIndex((line) => /^services:\s*$/.test(line));
  if (start < 0) return [];
  const services: Array<{ name: string; image: string }> = [];
  let current: { name: string; image: string } | null = null;
  for (const line of lines.slice(start + 1)) {
    const service = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line);
    if (/^\S/.test(line)) break;
    if (service) {
      current = { name: service[1], image: "" };
      services.push(current);
    } else if (current) {
      const image = /^\s+image:\s*["']?([^\s"']+)/.exec(line);
      if (image && DATABASE_IMAGE.test(image[1])) current.image = image[1];
    }
  }
  return services.filter((service) => service.image).map((service) => `${service.name} (${service.image})`);
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. 只读写自己的库
// ---------------------------------------------------------------------------------------------------------------------

const SQL_SHAPE: Array<[RegExp, RegExp]> = [
  [/^\s*SELECT\b/i, /\bFROM\b|\bDUAL\b/i],
  [/^\s*INSERT\b/i, /\bINTO\b/i],
  [/^\s*UPDATE\b/i, /\bSET\b/i],
  [/^\s*DELETE\b/i, /\bFROM\b/i],
  [/^\s*WITH\b/i, /\bAS\s*\(/i],
  [/^\s*ALTER\b/i, /\bTABLE\b|\bINDEX\b/i],
  [/^\s*CREATE\b/i, /\bTABLE\b|\bINDEX\b|\bVIEW\b|\bDATABASE\b/i],
  [/^\s*DROP\b/i, /\bTABLE\b|\bINDEX\b|\bDATABASE\b|\bCOLUMN\b/i],
  [/^\s*TRUNCATE\b/i, /\bTABLE\b/i],
];
const TABLE_REFERENCE = /\b(?:FROM|JOIN|INTO|(?<!KEY )UPDATE|(?<=\bTABLE)(?: IF NOT EXISTS)?|TRUNCATE(?: TABLE)?)\s+`?([a-z_][a-z0-9_]*)`?/gi;
const SQL_WORDS = new Set(["select", "dual", "if", "not", "exists", "temporary", "ignore", "low_priority", "delayed", "high_priority", "quick", "partition", "table", "column", "index", "algorithm", "force", "use"]);
/** 不靠 migrations/ 里的文件就存在的表（系统库、迁移器自己的记账表）。 */
const TABLES_OUTSIDE_MIGRATIONS = new Set(["information_schema", "schema_migrations"]);

/** 散文常以 "Create ..." 或 "Update ..." 开头；一条语句还得带上这种语句缺了就不成立的那个关键字。 */
function isSql(statement: string): boolean {
  return SQL_SHAPE.some(([start, shape]) => start.test(statement) && shape.test(statement));
}

/** 一段像 SQL 的文本引用了哪些表名。 */
export function referencedTables(statement: string): string[] {
  const tables = new Set<string>();
  for (const match of statement.matchAll(TABLE_REFERENCE)) {
    const name = match[1].toLowerCase();
    if (!SQL_WORDS.has(name)) tables.add(name);
  }
  return [...tables];
}

export function tableReferenceViolations(sqlStrings: SqlString[], knownTables: Set<string>): Violation[] {
  const violations: Violation[] = [];
  for (const { file, text } of sqlStrings) {
    for (const statement of text.split(";")) {
      if (!isSql(statement)) continue;
      for (const table of referencedTables(statement)) {
        if (!knownTables.has(table) && !TABLES_OUTSIDE_MIGRATIONS.has(table)) {
          violations.push({ rule: "schemaBoundary", file, message: `SQL refers to "${table}", which no migration creates`, excerpt: statement.trim().replace(/\s+/g, " ").slice(0, 120) });
        }
      }
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. 账号体系属于 Chandler：CoDelphi 自己不存凭证，任何登录路径都经过 Chandler
// ---------------------------------------------------------------------------------------------------------------------

const CREDENTIAL_LIBRARIES = ["bcrypt", "bcryptjs", "argon2", "@node-rs/argon2", "@node-rs/bcrypt", "passport", "passport-local", "ldapjs"];
const PASSWORD_COLUMN = /`?(password|passwd|pwd|pass_hash|password_hash)`?\s+(VARCHAR|CHAR|TEXT|VARBINARY|BLOB)/i;

/**
 * `handlers` 是 app/auth 与 app/api/auth 下每个 route.ts 的路径和源码，`migrationSql` 是每份迁移的 SQL。
 * 登出只清本地会话，不认证任何人，所以不要求经过 Chandler。
 */
export function authSurfaceViolations({ handlers, dependencies, migrationSql }: { handlers: Array<[string, string]>; dependencies: Record<string, string>; migrationSql: Array<[string, string]> }): Violation[] {
  const violations: Violation[] = [];
  for (const [file, source] of handlers) {
    if (!/logout\//.test(file) && !/chandler/i.test(source)) {
      violations.push({ rule: "authSurface", file, message: "a sign-in path that does not go through Chandler would be a second account system" });
    }
  }
  const banned = CREDENTIAL_LIBRARIES.filter((name) => Object.keys(dependencies ?? {}).includes(name));
  if (banned.length > 0) violations.push({ rule: "authSurface", message: `password-credential libraries are not allowed: ${banned.join(", ")}` });
  for (const [file, sql] of migrationSql) {
    if (PASSWORD_COLUMN.test(sql)) violations.push({ rule: "authSurface", file, message: "a password column means a password account system; sign-in is Chandler OAuth only" });
  }
  return violations;
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. 跟踪文件里没有凭证
// ---------------------------------------------------------------------------------------------------------------------

const TOKEN_PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----\s*[A-Za-z0-9+/=\r\n]{64,}/g, "private key"],
  [/\bAKID[0-9A-Za-z]{32}\b/g, "Tencent Cloud secret id"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "AWS access key id"],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/g, "GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}\b/g, "GitHub fine-grained token"],
  [/\bsk-[A-Za-z0-9_-]{32,}\b/g, "API key"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "Slack token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, "Google API key"],
];
/** 长得像凭证的公开示例，不是密钥。 */
const PUBLIC_EXAMPLES = new Set(["AKIAIOSFODNN7EXAMPLE"]);
const PLACEHOLDER_PASSWORDS = new Set(["pass", "password", "passwd", "pwd", "root", "secret", "changeme", "change-me", "replace-me", "replace-with-a-strong-password", "<password>", "{{password}}"]);
const DATABASE_URL_WITH_PASSWORD = /\bmysql:\/\/[^\/:@\s"'`]+:([^@\s"'`]+)@/g;
const ASSIGNMENT = /\b[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|PRIVATE_KEY|ACCESS_KEY)[ \t]*[:=][ \t]*["']?([A-Za-z0-9+/_=.-]{24,})["']?/g;
/** "replace-with-openssl-rand-hex-32"、"rehearsal-token-not-real"：人敲出来的词组，不是密钥材料。 */
const WORD_PLACEHOLDER = /^[A-Za-z]+(?:-[A-Za-z]+)*(?:-\d+)?$/;
/** 测试夹具和导出的第三方补丁按构造就是假值；凭证形状的扫描仍然覆盖它们，这里只跳过赋值的泛化启发式。 */
const GENERIC_SCAN_SKIP = /^(tests\/|docs\/benchmark\/frozen\/|package-lock\.json)/;

export function credentialViolations(trackedContents: Array<[string, string]>): Violation[] {
  const violations: Violation[] = [];
  for (const [file, text] of trackedContents) {
    if (/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|zip|gz|mp4|pdf)$/i.test(file) || text.includes("\0")) continue;
    const lineOf = (index: number) => text.slice(0, index).split("\n").length;
    for (const [pattern, kind] of TOKEN_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        if (PUBLIC_EXAMPLES.has(match[0])) continue;
        violations.push({ rule: "noCredentials", file, line: lineOf(match.index), message: `${kind} committed: ${match[0].slice(0, 12)}…` });
      }
    }
    for (const match of text.matchAll(DATABASE_URL_WITH_PASSWORD)) {
      if (PLACEHOLDER_PASSWORDS.has(match[1])) continue;
      violations.push({ rule: "noCredentials", file, line: lineOf(match.index), message: "database URL with a password committed" });
    }
    if (GENERIC_SCAN_SKIP.test(file)) continue;
    for (const match of text.matchAll(ASSIGNMENT)) {
      if (WORD_PLACEHOLDER.test(match[1])) continue;
      violations.push({ rule: "noCredentials", file, line: lineOf(match.index), message: `credential assignment committed: ${match[0].split(/[:=]/)[0].trim()}` });
    }
  }
  return violations;
}

export function envFileViolations({ gitignore, trackedFiles }: { gitignore: string; trackedFiles: string[] }): Violation[] {
  const violations: Violation[] = [];
  if (!gitignore.split("\n").some((line) => line.trim() === ".env*")) {
    violations.push({ rule: "envIgnored", message: ".gitignore must ignore .env* (keep only .env.example through a negation)" });
  }
  for (const file of trackedFiles) {
    if (/^\.env($|\.)/.test(file) && file !== ".env.example") {
      violations.push({ rule: "envIgnored", file, message: "an .env file is tracked; secrets belong in the environment" });
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. 自动写入不碰人工规格行
// ---------------------------------------------------------------------------------------------------------------------

const EDITOR = "lib/spec-editor-service.ts";
const SPEC_TABLE_WRITE = /\b(?:UPDATE\s+`?(features|scenarios)`?\b|DELETE\s+FROM\s+`?(features|scenarios)`?\b|INSERT\s+(?:IGNORE\s+)?INTO\s+`?(features|scenarios)`?\b([\s\S]*))/i;
/** 守卫只有两个保护方向：只动 generated（source = 'generated'），或不动 manual（source <> 'manual'）。 */
const SOURCE_GUARD = /source\s*=\s*'generated'|source\s*(?:<>|!=)\s*'manual'/i;

/** `lib/` 里改动或删除既有 `features` / `scenarios` 行的语句，必须写明只碰哪种 `source`。 */
export function manualGuardViolations(sqlStrings: SqlString[]): Violation[] {
  const violations: Violation[] = [];
  for (const { file, text } of sqlStrings) {
    for (const statement of text.split(";")) {
      const match = SPEC_TABLE_WRITE.exec(statement);
      if (!match || file === EDITOR) continue;
      // 纯 INSERT 只是新增行，覆盖不了人写的东西。
      const modifying = !/^INSERT\b/i.test(match[0]) || /ON DUPLICATE KEY UPDATE/i.test(match[0]);
      if (modifying && !SOURCE_GUARD.test(statement)) {
        const table = match[1] ?? match[2] ?? match[3] ?? "features";
        violations.push({ rule: "manualGuard", file, message: `automated write to ${table} has no source guard; a manual row could be overwritten`, excerpt: statement.trim().replace(/\s+/g, " ").slice(0, 120) });
      }
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------------------------------------------------
// 汇总
// ---------------------------------------------------------------------------------------------------------------------

export const RULE_CHANGE_NOTICE = "The repository conventions are evidence only while their rules are the committed ones, and these rule files carry uncommitted changes";

/** Guard files that differ from the last commit. Empty where there is no commit to compare with. */
export function uncommittedRuleChanges(root: string): string[] {
  const files = JSON.parse(read(root, "scripts/rule-files.json")) as string[];
  let changed: string;
  try {
    changed = execFileSync("git", ["diff", "--name-only", "HEAD", "--", ...files], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return [];
  }
  return changed.trim().split("\n").filter(Boolean);
}

/** What to do about uncommitted rule files, in the words every check prints. */
export function ruleChangeAdvice(changed: string[]): string {
  return `${RULE_CHANGE_NOTICE}:\n${changed.map((file) => `  ${file}`).join("\n")}\nA rule change takes effect from a commit, where it is a diff of its own to review. Commit it first, or undo it.`;
}

/**
 * `npm test` is where the conventions bite, and scripts/test-all.mjs is what makes a green run
 * mean something: it refuses uncommitted rule files and it shards the suite behind the
 * whole-suite guard. The two files are not in scripts/rule-files.json, so this rule holds them.
 */
export function testEntryViolations({ testScript, runner, vitestConfig }: { testScript?: string; runner: string; vitestConfig: string }): Violation[] {
  const violations: Violation[] = [];
  if (testScript !== "node scripts/test-all.mjs") violations.push({ rule: "testEntry", file: "package.json", message: "`npm test` must run scripts/test-all.mjs" });
  if (!runner.includes("rule-files.json")) violations.push({ rule: "testEntry", file: "scripts/test-all.mjs", message: "the suite runner must refuse uncommitted changes to the rule files (scripts/rule-files.json)" });
  if (!vitestConfig.includes("scripts/vitest-global-setup.ts")) violations.push({ rule: "testEntry", file: "vitest.config.mts", message: "globalSetup must keep the whole-suite guard (scripts/vitest-global-setup.ts)" });
  return violations;
}

export function run(root: string): Violation[] {
  const tracked = listTrackedFiles(root);
  const contents = (file: string) => read(root, file);
  const packageJson = JSON.parse(contents("package.json")) as { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
  const sqlStrings = stringLiterals(root, tracked.filter((file) => /^(lib|app|scripts)\/.*\.tsx?$/.test(file) && !file.endsWith(".d.ts")));
  const authHandlers = tracked
    .filter((file) => /^app\/(api\/)?auth\/.*\/route\.ts$/.test(file))
    .map((file) => [file, read(root, file)] as [string, string]);
  return [
    ...dependencyViolations(dependencies),
    ...tracked.filter((file) => /^docker-compose[^/]*\.ya?ml$/.test(file)).flatMap((file) => databaseServices(contents(file)).map((service) => ({ rule: "databaseClient" as const, file, message: `local database service ${service}; the database is the hosted MySQL` }))),
    ...tableReferenceViolations(sqlStrings, migrationTables(root)),
    ...authSurfaceViolations({ handlers: authHandlers, dependencies, migrationSql: tracked.filter((file) => /^migrations\/.*\.sql$/.test(file)).map((file) => [file, contents(file)] as [string, string]) }),
    ...credentialViolations(tracked.map((file) => [file, existsSync(join(root, file)) && statSync(join(root, file)).isFile() ? contents(file) : ""] as [string, string])),
    ...envFileViolations({ gitignore: existsSync(join(root, ".gitignore")) ? contents(".gitignore") : "", trackedFiles: tracked }),
    // 服务端自己会跑的代码才算自动分析；运维脚本按次决定动哪些行，由它们各自的测试守着。
    ...manualGuardViolations(sqlStrings.filter(({ file }) => file.startsWith("lib/"))),
    ...testEntryViolations({ testScript: packageJson.scripts?.test, runner: contents("scripts/test-all.mjs"), vitestConfig: contents("vitest.config.mts") }),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const changed = uncommittedRuleChanges(root);
  if (changed.length > 0) {
    console.error(`✗ ${ruleChangeAdvice(changed)}`);
    process.exit(1);
  }
  const violations = run(root);
  for (const violation of violations) {
    const where = violation.file ? `${violation.file}${violation.line ? `:${violation.line}` : ""}: ` : "";
    console.error(`✗ ${where}${violation.message}${violation.excerpt ? `\n    ${violation.excerpt}` : ""}`);
  }
  console.error(violations.length === 0 ? "repo conventions: ok" : `repo conventions: ${violations.length} violation(s)`);
  process.exitCode = violations.length === 0 ? 0 : 1;
}
