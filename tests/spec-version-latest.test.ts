import { describe, expect, it, vi } from "vitest";
import { loadLatestSpecVersion } from "../lib/spec-versions";

describe("loadLatestSpecVersion", () => {
  it("loads the latest spec id and sha for answer and evidence versioning", async () => {
    const execute = vi.fn(async () => [[{ specVersionId: 71, sha: "7fa4230abc" }]]);
    await expect(loadLatestSpecVersion(3, execute as never)).resolves.toEqual({ specVersionId: 71, sha: "7fa4230abc" });
    expect(execute).toHaveBeenCalledWith(expect.stringContaining("ORDER BY v.id DESC LIMIT 1"), [3]);
  });

  it("returns null when the product has no spec version", async () => {
    const execute = vi.fn(async () => [[]]);
    await expect(loadLatestSpecVersion(3, execute as never)).resolves.toBeNull();
  });
});
