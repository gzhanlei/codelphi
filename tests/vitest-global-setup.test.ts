import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isWholeSuiteRun } from "../scripts/vitest-global-setup";

const root = fileURLToPath(new URL("..", import.meta.url));
const vitest = fileURLToPath(new URL("../node_modules/vitest/vitest.mjs", import.meta.url));

/** A real vitest run, without the marker that marks the runs of `npm test`. */
function vitestRun(args: string[]) {
  const env = { ...process.env };
  delete env.TEST_ALL_RUNNER;
  return spawnSync(process.execPath, [vitest, "run", ...args], { cwd: root, encoding: "utf8", timeout: 30_000, env });
}

describe("whole-suite guard", () => {
  it("stops a run that names no test file", () => {
    const result = vitestRun([]);
    expect(result.error, "the run was not stopped and went on to execute test files").toBeUndefined();
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("`npm test`");
    expect(result.stdout).not.toMatch(/Test Files/);
  });

  it("runs the files it is given", () => {
    const result = vitestRun(["tests/ui-locale.test.ts"]);
    expect(result.status, result.stderr).toBe(0);
  });

  it("lets a run through when files are named, a shard is selected, or the shard runner asked", () => {
    expect(isWholeSuiteRun({ filters: ["tests/a.test.ts"], shard: false, fromShardRunner: false })).toBe(false);
    expect(isWholeSuiteRun({ filters: [], shard: true, fromShardRunner: false })).toBe(false);
    expect(isWholeSuiteRun({ filters: undefined, shard: false, fromShardRunner: true })).toBe(false);
  });

  it("stops a run that names nothing, and one whose filters cannot be read", () => {
    expect(isWholeSuiteRun({ filters: [], shard: false, fromShardRunner: false })).toBe(true);
    expect(isWholeSuiteRun({ filters: undefined, shard: false, fromShardRunner: false })).toBe(true);
  });
});
