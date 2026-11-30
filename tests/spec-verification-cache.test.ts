import { describe, expect, it, vi } from "vitest";
import { verifySpecEntity } from "../lib/spec-verification";

const { connection, execute, invalidateProductPageCacheById } = vi.hoisted(() => ({
  connection: {
    execute: vi.fn(async () => [{ affectedRows: 1 }]),
    beginTransaction: vi.fn(async () => undefined),
    commit: vi.fn(async () => undefined),
    rollback: vi.fn(async () => undefined),
    release: vi.fn(),
  },
  execute: vi.fn(async () => [[{ specVersionId: 44, sha: "abc1234def" }]]),
  invalidateProductPageCacheById: vi.fn(),
}));

vi.mock("../lib/db", () => ({
  getDb: () => ({ execute, getConnection: async () => connection }),
  defaultExecute: execute,
}));
vi.mock("../lib/public-demo", () => ({ invalidateProductPageCacheById }));

describe("spec verification page-cache invalidation", () => {
  it("invalidates the product only after the verification transaction commits", async () => {
    await verifySpecEntity({ productId: 3, entityType: "scenario", entityId: 88, verifiedBy: "pm@example.com" });
    expect(connection.commit).toHaveBeenCalledOnce();
    expect(invalidateProductPageCacheById).toHaveBeenCalledWith(3);
    expect(connection.rollback).not.toHaveBeenCalled();
  });
});
