import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  authSurfaceViolations,
  credentialViolations,
  databaseServices,
  dependencyViolations,
  envFileViolations,
  manualGuardViolations,
  ruleChangeAdvice,
  run,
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

  it("requires a source guard on automated writes to features and scenarios", () => {
    expect(manualGuardViolations(inLib("UPDATE features SET parent_id = ? WHERE id = ? AND active = 1"))).toMatchObject([{ rule: "manualGuard", file: "lib/analysis.ts" }]);
    expect(manualGuardViolations(inLib("DELETE FROM scenarios WHERE id = ?"))).toMatchObject([{ rule: "manualGuard", file: "lib/analysis.ts" }]);
    expect(manualGuardViolations(inLib("INSERT INTO features (name) VALUES (?) ON DUPLICATE KEY UPDATE summary = VALUES(summary)"))).toMatchObject([{ rule: "manualGuard" }]);
  });

  it("does not mistake a guard aimed at manual rows for protection", () => {
    const aimedAtManual = [
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND source = 'manual'",
      "UPDATE features SET parent_id = NULL WHERE product_id = ? AND source <> 'generated'",
    ];
    for (const statement of aimedAtManual) {
      expect(manualGuardViolations(inLib(statement)), statement).toMatchObject([{ rule: "manualGuard" }]);
    }
    expect(manualGuardViolations(inLib("UPDATE features SET parent_id = NULL WHERE product_id = ? AND source <> 'manual'"))).toEqual([]);
  });

  it("accepts guarded writes, plain inserts and the human editor", () => {
    expect(manualGuardViolations([
      ...inLib("UPDATE features SET parent_id = ? WHERE id = ? AND active = 1 AND source = 'generated'"),
      ...inLib("UPDATE scenarios s JOIN features f ON f.id = s.feature_id SET s.active = 0 WHERE f.product_id = ? AND s.source = 'generated'"),
      ...inLib("INSERT INTO features (name) VALUES (?) ON DUPLICATE KEY UPDATE summary = IF(source = 'generated', VALUES(summary), summary)"),
      ...inLib("INSERT INTO features (name) VALUES (?)"),
      ...inLib("UPDATE scenarios SET context = ? WHERE id = ?", "lib/spec-editor-service.ts"),
    ])).toEqual([]);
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
