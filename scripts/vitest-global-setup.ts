// Whole-suite runs go through `npm test` (scripts/test-all.mjs). A few test files collide on
// vi.mock factories when they share one module graph; that script runs the files in shards and
// re-runs a failing file on its own, which is how a collision is told apart from a real failure.
// A bare `vitest run` does neither: every file lands in one graph and about sixty of them come
// back red for nothing, a minute and a half later. This hook ends such a run before it starts.
//
// A run counts as whole-suite when it names no test file and selects no shard. Naming files is
// enough to let it through, and so is coming from scripts/test-all.mjs (TEST_ALL_RUNNER=1).
import type { TestProject, Vitest } from "vitest/node";

type Selection = { filters: string[] | undefined; shard: boolean; fromShardRunner: boolean };

/** Whether this invocation would execute every test file in one process. */
export function isWholeSuiteRun({ filters, shard, fromShardRunner }: Selection): boolean {
  if (fromShardRunner || shard) return false;
  // Filters that cannot be read count as none: being stopped costs seconds, a falsely red run costs minutes.
  return !filters || filters.length === 0;
}

export default function stopWholeSuiteRuns(project: TestProject | Vitest): void {
  const instance = "vitest" in project ? project.vitest : project;
  const shard = ("globalConfig" in project ? project.globalConfig.shard : undefined) ?? project.config.shard;
  // `filenamePattern` holds the command line's positional file filters, as vitest parsed them.
  const filters = (instance as unknown as { filenamePattern?: string[] }).filenamePattern;
  if (!isWholeSuiteRun({ filters, shard: Boolean(shard), fromShardRunner: Boolean(process.env.TEST_ALL_RUNNER) })) return;
  throw new Error(
    [
      "This run names no test file, so it would execute the whole suite in one process.",
      "Files that collide on vi.mock factories in a shared module graph would fail here although nothing is wrong (about sixty of them).",
      "Run the whole suite with `npm test`: it shards the files and re-runs a failing file on its own.",
      "To run a few files: `npx vitest run tests/some.test.ts tests/other.test.ts`.",
    ].join("\n"),
  );
}
