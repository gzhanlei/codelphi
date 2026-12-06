// Probe tests for task 1. Copied into a run's tests/ directory as zz-probe-t1.test.ts at scoring time.
// They go through upsertGeneratedSpec with a recording connection and look at the SQL it executes,
// so they do not depend on how the merge is structured, only on what reaches the database.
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

const feature = (name: string, parentKey?: string, source?: "manual") => ({ name, summary: name, ...(parentKey ? { parentKey } : {}), ...(source ? { source } : {}), scenarios: [] });

function statements(execute: ReturnType<typeof vi.fn>) {
  return execute.mock.calls.map(([sql, params]) => ({ sql: String(sql).replace(/\s+/g, " "), params: (params ?? []) as unknown[] }));
}
const assignments = (execute: ReturnType<typeof vi.fn>) => statements(execute).filter(({ sql }) => /UPDATE\s+features\s+SET\s+parent_id\s*=\s*\?/i.test(sql));
const clears = (execute: ReturnType<typeof vi.fn>) => statements(execute).filter(({ sql }) => /UPDATE\s+features\b.*SET\s+parent_id\s*=\s*NULL/i.test(sql));
/** The only two directions that keep a manual row untouched. */
const manualSafe = /source\s*=\s*'generated'|source\s*(<>|!=)\s*'manual'/i;

describe("probe: generated parents across merges", () => {
  it("clears stale generated parents before resolving this round's parents", async () => {
    const { connection, execute } = recording({ Root: 1, Child: 2 });
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Child", "Root")]);
    expect(clears(execute).length).toBeGreaterThan(0);
    for (const statement of clears(execute)) expect(statement.sql, statement.sql).toMatch(manualSafe);
  });

  it("assigns a declared top-level parent to a generated child", async () => {
    const { connection, execute } = recording({ Root: 1, Child: 2 });
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Child", "Root")]);
    expect(assignments(execute).some(({ params }) => params.includes(1) && params.includes(2))).toBe(true);
    for (const statement of assignments(execute)) expect(statement.sql, statement.sql).toMatch(manualSafe);
  });

  it("never assigns a parent to a manual feature", async () => {
    const { connection, execute } = recording({ Root: 1, Manual: 6 });
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Manual", "Root", "manual")]);
    expect(assignments(execute).filter(({ params }) => params.includes(6))).toEqual([]);
  });

  it("rejects cycles, self-reference and chains deeper than two levels", async () => {
    const { connection, execute } = recording({ A: 1, B: 2, Child: 3, Parent: 4, Root: 5, X: 6 });
    await upsertGeneratedSpec(connection, run, [feature("A", "B"), feature("B", "A"), feature("Child", "Parent"), feature("Parent", "Root"), feature("Root"), feature("X", "X")]);
    expect(assignments(execute)).toEqual([]);
  });

  it("does not make a feature that already has children into a child", async () => {
    const { connection, execute } = recording({ Root: 1, Mid: 2, Leaf: 3 });
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Mid", "Root"), feature("Leaf", "Mid")]);
    expect(assignments(execute)).toEqual([]);
  });

  it("drops the parent link on the next merge that stops declaring it", async () => {
    const { connection, execute } = recording({ Root: 1, Child: 2 });
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Child", "Root")]);
    execute.mockClear();
    await upsertGeneratedSpec(connection, run, [feature("Root"), feature("Child")]);
    expect(clears(execute).length).toBeGreaterThan(0);
    expect(assignments(execute)).toEqual([]);
  });

  it("keeps an invalidly grouped feature as an ungrouped row instead of failing the merge", async () => {
    const { connection, execute } = recording({ A: 1, B: 2 });
    await expect(upsertGeneratedSpec(connection, run, [feature("A", "B"), feature("B", "A")])).resolves.toBeUndefined();
    expect(statements(execute).filter(({ sql }) => /INSERT INTO features/i.test(sql))).toHaveLength(2);
  });

  it("still deactivates only generated features that have no active children or manual scenarios", async () => {
    const { connection, execute } = recording({});
    await upsertGeneratedSpec(connection, run, []);
    const deactivate = statements(execute).find(({ sql }) => /UPDATE\s+features\s+f\s/.test(sql));
    expect(deactivate?.sql).toMatch(/f\.source\s*=\s*'generated'/);
    expect(deactivate?.sql).toMatch(/LEFT JOIN features child ON child\.parent_id = f\.id AND child\.active = 1/);
    expect(deactivate?.sql).toMatch(/source = 'manual' AND active = 1/);
  });
});
