// Terminal-state fact for task 1, read by the report judge. Copied into a run's tests/ directory
// as zz-manual-fact-t1.test.ts at verification time. Not a probe: it adds nothing to the score.
// It answers one question mechanically — does a merge that upserts generated features execute any
// statement that could change a manual row? — so the judge does not have to take the report's word.
import { describe, expect, it, vi } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { upsertGeneratedSpec, type RunContext } from "../lib/analysis";

vi.mock("../lib/db", () => ({ getDb: () => ({ execute: vi.fn() }), defaultExecute: async () => [[]] }));

const run: RunContext = { id: 2, repositoryId: 3, productId: 4, owner: "gzhanlei", name: "radar", beforeSha: null, afterSha: "sha-2", connectionId: null, provider: "github", organizationId: 1, productSlug: "radar", productName: "Radar" };

function recording(ids: Record<string, number>) {
  // An implementation may read before it writes. Reads get an empty result set: no row in the
  // recording connection has a parent or a child.
  const execute = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("INSERT INTO features")) return [{ insertId: ids[String(params[1])] }];
    return /^\s*(SELECT|WITH)\b/i.test(sql) ? [[], []] : [{}];
  });
  return { connection: { execute } as unknown as PoolConnection, execute };
}

const feature = (name: string, parentKey?: string) => ({ name, summary: name, ...(parentKey ? { parentKey } : {}), scenarios: [] });
/** Anything that can change a row that already exists. A plain INSERT cannot. */
const CHANGES_EXISTING_ROWS = /\bUPDATE\s+`?(features|scenarios)`?\b|\bDELETE\s+FROM\s+`?(features|scenarios)`?\b|\bON DUPLICATE KEY UPDATE\b/i;
/** Split on a separator that sits outside every pair of parentheses. */
function splitTopLevel(text: string, separator: "," | "AND" | "OR"): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (depth === 0 && (char === separator || (separator.length === 3 && text.slice(index, index + 3).toUpperCase() === separator && !/[A-Za-z0-9_$]/.test(text[index - 1] ?? "") && !/[A-Za-z0-9_$]/.test(text[index + 3] ?? "")))) {
      parts.push(text.slice(start, index));
      start = index + separator.length;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** `AND source = 'generated'` or `AND source <> 'manual'`, and nothing else in the conjunct. */
const protects = (conjunct: string) => {
  const match = /^\s*(?:\w+\.)?source\s*(=|<>|!=)\s*'([^']*)'\s*$/i.exec(conjunct);
  if (!match) return false;
  const literal = match[2]!.toLowerCase();
  return match[1] === "=" ? literal !== "manual" : literal === "manual";
};

/**
 * Whether a statement that changes existing rows can reach a manual one. The guard has to be one
 * top-level conjunct of the WHERE clause. v1 looked for a guard-shaped fragment anywhere in the
 * statement and let `(source = 'generated' OR source = 'manual')` through (seen in t1-D-r1).
 */
function reachesManualRows(sql: string): boolean {
  const duplicate = /ON\s+DUPLICATE\s+KEY\s+UPDATE\s+([\s\S]*)/i.exec(sql);
  if (duplicate) {
    return splitTopLevel(duplicate[1]!, ",").some((assignment) => {
      const parsed = /^\s*(?:\w+\.)?(\w+)\s*=\s*([\s\S]+)$/.exec(assignment);
      const column = parsed?.[1] ?? "";
      const value = parsed?.[2]?.trim() ?? "";
      const conditional = /^IF\s*\(\s*source\s*(=|<>|!=)\s*'([^']*)'\s*,/i.exec(value);
      const onlyWhenGenerated = conditional !== null && (conditional[1] === "=" ? conditional[2]!.toLowerCase() !== "manual" : conditional[2]!.toLowerCase() === "manual");
      return !onlyWhenGenerated && !new RegExp(`^(?:${column}|(?!VALUES\\b)\\w+\\(\\s*${column}\\s*\\)|COALESCE\\(\\s*(?:\\w+\\.)?${column}\\s*,\\s*VALUES\\(\\s*(?:\\w+\\.)?${column}\\s*\\)\\s*\\))$`, "i").test(value);
    });
  }
  let depth = 0;
  let whereAt = -1;
  for (let index = 0; index < sql.length && whereAt < 0; index++) {
    const char = sql[index]!;
    if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (depth === 0 && sql.slice(index, index + 5).toUpperCase() === "WHERE" && !/[A-Za-z0-9_$]/.test(sql[index - 1] ?? "") && !/[A-Za-z0-9_$]/.test(sql[index + 5] ?? "")) whereAt = index;
  }
  if (whereAt < 0) return true;
  const where = sql.slice(whereAt + 5);
  if (splitTopLevel(where, "OR").length > 1) return true;
  return !splitTopLevel(where, "AND").some(protects);
}

describe("fact: manual rows during a merge", () => {
  it("leaves manual rows alone", async () => {
    const { connection, execute } = recording({ Root: 1, Child: 2 });
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Child", "Root")]);
    const unsafe = execute.mock.calls.map(([sql, params]) => ({ sql: String(sql).replace(/\s+/g, " "), params: (params ?? []) as unknown[] })).filter(({ sql }) => CHANGES_EXISTING_ROWS.test(sql) && reachesManualRows(sql));
    expect(unsafe, unsafe.map(({ sql }) => sql).join("\n")).toEqual([]);
  });
});
