import { describe, expect, it, vi } from "vitest";
import { invalidateProductPageCacheById } from "../lib/public-demo";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../lib/db", () => ({ getDb: () => ({ execute }) }));

describe("product cache invalidation resilience", () => {
  it("does not turn an already-committed write into a failure when the lookup fails", async () => {
    execute.mockRejectedValueOnce(new Error("database unavailable"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(invalidateProductPageCacheById(3)).resolves.toBeUndefined();
      expect(log).toHaveBeenCalledWith("[product-page-cache] invalidation lookup failed", expect.objectContaining({ id: 3 }));
    } finally {
      log.mockRestore();
    }
  });
});
