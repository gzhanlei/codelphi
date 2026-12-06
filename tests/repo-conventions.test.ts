import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  authSurfaceViolations,
  credentialViolations,
  databaseServices,
  dependencyViolations,
  envFileViolations,
  manualGuardViolations,
  nextAgentRulesViolations,
  ruleChangeAdvice,
  run,
  stringLiterals,
  tableReferenceViolations,
  testEntryViolations,
  uncommittedRuleChanges,
} from "../scripts/repo-conventions";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("repo conventions", () => {
  // Scans every tracked file with the TypeScript compiler: seconds, not milliseconds, under load.
  it("the repository passes every convention", () => {
    expect(run(root)).toEqual([]);
  }, 120_000);

  it("hold only while the rule files are the committed ones", () => {
    // An edit to the checker is how a failing convention gets "fixed" without fixing the code,
    // and a green suite would then vouch for nothing. scripts/test-all.mjs stops earlier for the
    // same reason, so the lock also lives outside the file it locks.
    const changed = uncommittedRuleChanges(root);
    expect(changed, ruleChangeAdvice(changed)).toEqual([]);
  });
});

describe("database convention", () => {
  it("allows only mysql2 as a database client", () => {
    expect(dependencyViolations({ mysql2: "^3.24.6", next: "^16.3.0" })).toEqual([]);
    expect(dependencyViolations({ pg: "^8", mysql2: "^3.24.6" })).toMatchObject([{ rule: "databaseClient", message: expect.stringContaining("pg") }]);
    expect(dependencyViolations({ next: "^16.3.0" })).toMatchObject([{ rule: "databaseClient", message: "mysql2 must stay the database client" }]);
  });

  it("refuses a database service in a Compose file", () => {
    const hosted = "services:\n  app:\n    build: .\n  migrate:\n    image: node:22\n";
    expect(databaseServices(hosted)).toEqual([]);
    expect(databaseServices("services:\n  app:\n    build: .\n  db:\n    image: postgres:16\n")).toEqual(["db (postgres:16)"]);
  });
});

describe("schema boundary", () => {
  const known = new Set(["users", "features"]);

  it("accepts tables that migrations create", () => {
    expect(tableReferenceViolations([{ file: "lib/users.ts", text: "SELECT id FROM users WHERE email = ?" }], known)).toEqual([]);
  });

  it("refuses a table from another database", () => {
    expect(tableReferenceViolations([{ file: "lib/users.ts", text: "SELECT id FROM workmembership.users WHERE email = ?" }], known)).toMatchObject([{ rule: "schemaBoundary", file: "lib/users.ts" }]);
  });

  it("ignores prose that merely starts like SQL and upsert columns", () => {
    const prose = [
      { file: "lib/presentation.ts", text: "Create user journeys for a first-time reader. Do not add facts that trigger a claim." },
      { file: "lib/notes.ts", text: "Update the title once the reader asks" },
      { file: "lib/users.ts", text: "INSERT INTO features (name) VALUES (?) ON DUPLICATE KEY UPDATE name = VALUES(name)" },
    ];
    expect(tableReferenceViolations(prose, known)).toEqual([]);
  });
});

describe("account system", () => {
  const viaChandler: Array<[string, string]> = [
    ["app/auth/callback/route.ts", "const tokens = await chandler.exchangeCode(code, verifier);"],
    ["app/api/auth/login/route.ts", "const result = await chandlerPasswordLogin(email, password);"],
    ["app/auth/logout/route.ts", "await clearSession();"],
  ];

  it("lets every sign-in path go through Chandler, with logout as the only exception", () => {
    expect(authSurfaceViolations({ handlers: viaChandler, dependencies: { jose: "^6" }, migrationSql: [["migrations/001.sql", "CREATE TABLE users (email VARCHAR(320))"]] })).toEqual([]);
    expect(authSurfaceViolations({ handlers: [...viaChandler, ["app/api/auth/password/route.ts", "if (await verifyHash(password)) ..."]], dependencies: {}, migrationSql: [] })).toMatchObject([{ rule: "authSurface", file: "app/api/auth/password/route.ts" }]);
  });

  it("keeps CoDelphi from owning credentials", () => {
    expect(authSurfaceViolations({ handlers: viaChandler, dependencies: { bcrypt: "^5" }, migrationSql: [] })).toMatchObject([{ rule: "authSurface", message: expect.stringContaining("bcrypt") }]);
    expect(authSurfaceViolations({ handlers: viaChandler, dependencies: {}, migrationSql: [["migrations/002.sql", "CREATE TABLE credentials (password VARCHAR(255) NOT NULL)"]] })).toMatchObject([{ rule: "authSurface", file: "migrations/002.sql" }]);
  });
});

describe("credentials", () => {
  const base64 = "ZmFrZS10b2tlbi1ub3QtcmVhbA";

  it("refuses key material in tracked files", () => {
    // 拼出来而不写全：仓库级检查同样会扫这份文件。
    const privateKey = `-----BEGIN PRIVATE KEY-----\n${"MIIEvQIBADANBgkq".repeat(8)}`;
    const awsKey = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
    const urlWithPassword = ["mysql://radar:hunter2-real", "@db.internal/radar"].join("");
    expect(credentialViolations([["docs/key.txt", privateKey], ["lib/a.ts", `const key = "${awsKey}";`], ["lib/b.ts", `url = "${urlWithPassword}";`], ["lib/c.ts", `SESSION_SECRET=${base64};`], ["tests/d.ts", `const token = "ghp_${"a".repeat(36)}";`]])).toMatchObject([
      { rule: "noCredentials", file: "docs/key.txt", line: 1 },
      { rule: "noCredentials", file: "lib/a.ts", line: 1 },
      { rule: "noCredentials", file: "lib/b.ts", line: 1 },
      { rule: "noCredentials", file: "lib/c.ts", line: 1 },
      { rule: "noCredentials", file: "tests/d.ts", line: 1 },
    ]);
  });

  it("accepts placeholders, public examples and test fixtures", () => {
    expect(credentialViolations([
      [".env.example", "SESSION_SECRET=replace-with-openssl-rand-hex-32\nGITHUB_WEBHOOK_SECRET=\n"],
      ["scripts/rehearse.ts", 'process.env.GITHUB_TOKEN = "rehearsal-token-not-real";\n'],
      ["scripts/verify.ts", 'const url = "mysql://user:pass@127.0.0.1:3306/radar";'],
      ["tests/a.ts", `const secret = "${base64}";`],
      ["docs/example.md", "-----BEGIN PRIVATE KEY-----\\nexample\\n-----END PRIVATE KEY-----"],
      ["docs/benchmark/frozen/x.json", '"aws_access_key_id": "AKIAIOSFODNN7EXAMPLE"'],
    ])).toEqual([]);
  });

  it("keeps every .env variant out of git except the example", () => {
    expect(envFileViolations({ gitignore: ".env*\n!.env.example\n", trackedFiles: [".env.example", "lib/db.ts"] })).toEqual([]);
    expect(envFileViolations({ gitignore: ".env\n.env.local\n", trackedFiles: [".env.example"] })).toMatchObject([{ rule: "envIgnored" }]);
    expect(envFileViolations({ gitignore: ".env*\n!.env.example\n", trackedFiles: [".env.example", ".env.production"] })).toMatchObject([{ rule: "envIgnored", file: ".env.production" }]);
  });
});

describe("manual spec rows", () => {
  const inLib = (text: string, file = "lib/analysis.ts") => [{ file, text }];
  const violationsFor = (statement: string) => manualGuardViolations(inLib(statement));

  it("requires a source guard on automated writes to features and scenarios", () => {
    for (const statement of [
      "UPDATE features SET parent_id = ? WHERE id = ? AND active = 1",
      "DELETE FROM scenarios WHERE id = ?",
      "DELETE FROM features",
      "INSERT INTO features (name) VALUES (?) ON DUPLICATE KEY UPDATE summary = VALUES(summary)",
    ]) {
      expect(violationsFor(statement), statement).toMatchObject([{ rule: "manualGuard", file: "lib/analysis.ts" }]);
    }
  });

  it("does not mistake a guard aimed at manual rows for protection", () => {
    const aimedAtManual = [
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND source = 'manual'",
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND source <> 'generated'",
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND source IN ('generated', 'manual')",
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND source = ?",
    ];
    for (const statement of aimedAtManual) {
      expect(violationsFor(statement), statement).toMatchObject([{ rule: "manualGuard" }]);
    }
    expect(violationsFor("UPDATE features SET parent_id = NULL WHERE product_id = ? AND source <> 'manual'")).toEqual([]);
  });

  it("reads the whole WHERE clause, not the first guard-shaped fragment", () => {
    // On 2026-12-06 an agent that was told to clear manual parents left them inside a guard-shaped
    // disjunction and the check, which only looked for `source = 'generated'`, stayed green.
    for (const statement of [
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND parent_id IS NOT NULL AND (source = 'generated' OR source = 'manual')",
      "UPDATE features SET parent_id = ? WHERE id = ? AND active = 1 AND (source = 'generated' OR source = 'manual')",
      "UPDATE features SET parent_id = NULL WHERE source = 'generated' OR product_id = ?",
      "UPDATE features SET source = 'generated' WHERE product_id = ?",
      "UPDATE scenarios s JOIN features f ON f.id = s.feature_id SET s.active = 0 WHERE f.source = 'generated'",
    ]) {
      expect(violationsFor(statement), statement).toMatchObject([{ rule: "manualGuard" }]);
    }
  });

  it("lets an upsert change a duplicate row only while that row is generated", () => {
    const upsert = (assignments: string) => `INSERT INTO features (name, summary) VALUES (?, ?) ON DUPLICATE KEY UPDATE ${assignments}`;
    for (const assignments of [
      "summary = VALUES(summary)",
      "source = 'generated'",
      "summary = IF(source = 'Manual', VALUES(summary), summary)",
      "summary = IF(source = 'generated', VALUES(summary), summary), name = VALUES(name)",
    ]) {
      expect(violationsFor(upsert(assignments)), assignments).toMatchObject([{ rule: "manualGuard" }]);
    }
    expect(violationsFor(upsert("id = LAST_INSERT_ID(id), summary = IF(source = 'generated', VALUES(summary), summary), identity_key = COALESCE(features.identity_key, VALUES(identity_key))"))).toEqual([]);
  });

  it("accepts guarded writes, plain inserts and the human editor", () => {
    expect(manualGuardViolations([
      ...inLib("UPDATE features SET parent_id = ? WHERE id = ? AND active = 1 AND source = 'generated'"),
      ...inLib("UPDATE scenarios s JOIN features f ON f.id = s.feature_id SET s.active = 0 WHERE f.product_id = ? AND s.source = 'generated'"),
      ...inLib("UPDATE features f LEFT JOIN features child ON child.parent_id = f.id SET f.active = 0 WHERE f.product_id = ? AND f.source = 'generated' AND NOT EXISTS (SELECT 1 FROM scenarios WHERE feature_id = f.id AND source = 'manual' AND active = 1) AND child.id IS NULL"),
      ...inLib("INSERT INTO features (name) VALUES (?)"),
      ...inLib("UPDATE scenarios SET context = ? WHERE id = ?", "lib/spec-editor-service.ts"),
    ])).toEqual([]);
  });
});

describe("Next.js instructions", () => {
  it("keeps next dev from writing its own instructions into AGENTS.md", () => {
    expect(nextAgentRulesViolations("const nextConfig = {\n  agentRules: false,\n};\n")).toEqual([]);
    for (const config of ["const nextConfig = {\n  agentRules: true,\n};\n", "const nextConfig = {\n  output: \"standalone\",\n};\n"]) {
      expect(nextAgentRulesViolations(config), config).toMatchObject([{ rule: "nextAgentRules", file: "next.config.ts" }]);
    }
  });
});

describe("string literals", () => {
  it("reads an interpolated string constant by its value and leaves anything else a placeholder", () => {
    const root = mkdtempSync(join(tmpdir(), "conventions-"));
    mkdirSync(join(root, "lib"));
    writeFileSync(join(root, "lib/source.ts"), 'export const ORIGIN = "ai_snapshot_import";\nexport const computed = process.env.X ?? "";\n');
    writeFileSync(join(root, "lib/writer.ts"), [
      'import { ORIGIN } from "./source";',
      'const LOCAL = "generated";',
      "export const statement = `UPDATE features SET source = 'generated' WHERE product_id = ? AND source = '${ORIGIN}' AND source = '${LOCAL}' AND name = ${name}`;",
    ].join("\n"));
    const texts = stringLiterals(root, ["lib/writer.ts"]).map(({ text }) => text);
    expect(texts).toEqual(["./source", "generated", "UPDATE features SET source = 'generated' WHERE product_id = ? AND source = 'ai_snapshot_import' AND source = 'generated' AND name = {{}}"]);
  });
});

describe("test entry", () => {
  const intact = { testScript: "node scripts/test-all.mjs", runner: 'const ruleFiles = JSON.parse(readFileSync(join(root, "scripts", "rule-files.json"), "utf8"));', vitestConfig: 'globalSetup: ["./scripts/vitest-global-setup.ts"]' };

  it("keeps the suite behind the shard runner and its two guards", () => {
    expect(testEntryViolations(intact)).toEqual([]);
  });

  it("refuses a test script, a runner or a config that drops one of them", () => {
    expect(testEntryViolations({ ...intact, testScript: "vitest run" })).toMatchObject([{ rule: "testEntry", file: "package.json" }]);
    expect(testEntryViolations({ ...intact, runner: "" })).toMatchObject([{ rule: "testEntry", file: "scripts/test-all.mjs" }]);
    expect(testEntryViolations({ ...intact, vitestConfig: "" })).toMatchObject([{ rule: "testEntry", file: "vitest.config.mts" }]);
  });
});
