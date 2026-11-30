import { describe, expect, it, vi } from "vitest";
import { createPublicDemoCache } from "../lib/public-demo";

describe("public demo detail cache", () => {
  it("coalesces concurrent reads and reuses a fresh value", async () => {
    const cached = createPublicDemoCache({ ttlMs: 15_000 });
    const loader = vi.fn(async () => ({ value: "details" }));

    const [first, second] = await Promise.all([
      cached.read("org-1:product:overview", loader),
      cached.read("org-1:product:overview", loader),
    ]);
    const third = await cached.read("org-1:product:overview", loader);

    expect(first).toEqual({ value: "details" });
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("keeps workspaces and views in separate entries", async () => {
    const cached = createPublicDemoCache({ ttlMs: 15_000 });
    const loader = vi.fn(async (key: string) => key);

    const orgOne = await cached.read("org-1:product:overview", () => loader("org-1"));
    const orgTwo = await cached.read("org-2:product:overview", () => loader("org-2"));
    const changes = await cached.read("org-1:product:changes", () => loader("changes"));

    expect([orgOne, orgTwo, changes]).toEqual(["org-1", "org-2", "changes"]);
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it("serves the stale value immediately on expiry and refreshes in the background (SWR)", async () => {
    let now = 1_000;
    const cached = createPublicDemoCache({ ttlMs: 10, now: () => now });
    let generation = 1;
    const loader = vi.fn(async () => generation++);

    await expect(cached.read("product", loader)).resolves.toBe(1);
    now += 11; // 过期：立即返回旧值，后台刷新
    await expect(cached.read("product", loader)).resolves.toBe(1);
    // 后台刷新是异步的：让出事件循环等它完成
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loader).toHaveBeenCalledTimes(2);
    // 刷新完成后再读：拿到新值
    await expect(cached.read("product", loader)).resolves.toBe(2);
  });

  it("keeps serving the stale value when a background refresh fails", async () => {
    let now = 1_000;
    const cached = createPublicDemoCache({ ttlMs: 10, failureRetryMs: 10, now: () => now });
    let failNext = false;
    const loader = vi.fn(async () => {
      if (failNext) throw new Error("database unavailable");
      return `value-${loader.mock.calls.length}`;
    });

    await expect(cached.read("product", loader)).resolves.toBe("value-1");
    now += 11;
    failNext = true;
    await expect(cached.read("product", loader)).resolves.toBe("value-1"); // 过期返回旧值，后台刷新失败
    await new Promise((resolve) => setTimeout(resolve, 0));
    // 刷新失败 → 旧值在短退避内继续服务，不对故障后端连续重试
    await expect(cached.read("product", loader)).resolves.toBe("value-1");
    await new Promise((resolve) => setTimeout(resolve, 0)); // 等失败的后台刷新收敛
    now += 11;
    failNext = false;
    // SWR 语义：过期后的首次调用返回旧值并触发后台刷新，刷新完成后下一次调用拿到新值
    await expect(cached.read("product", loader)).resolves.toBe("value-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(cached.read("product", loader)).resolves.toBe("value-3");
  });

  it("invalidates one product and serves stale while its replacement loads", async () => {
    const cached = createPublicDemoCache({ ttlMs: 60_000 });
    let value = 1;
    const loader = vi.fn(async () => value++);
    await expect(cached.read("7:radar:overview", loader)).resolves.toBe(1);

    cached.invalidateByProduct(7, "radar");
    await expect(cached.read("7:radar:overview", loader)).resolves.toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(cached.read("7:radar:overview", loader)).resolves.toBe(2);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it("does not let an older refresh overwrite a newer refresh after invalidation", async () => {
    const cached = createPublicDemoCache({ ttlMs: 60_000 });
    const pending: Array<{ resolve: (value: string) => void }> = [];
    const loader = vi.fn(() => new Promise<string>((resolve) => pending.push({ resolve })));
    const first = cached.read("7:radar:overview", loader);
    pending[0].resolve("one");
    await expect(first).resolves.toBe("one");

    cached.invalidateByProduct(7, "radar");
    await expect(cached.read("7:radar:overview", loader)).resolves.toBe("one");
    cached.invalidateByProduct(7, "radar");
    await expect(cached.read("7:radar:overview", loader)).resolves.toBe("one");
    pending[2].resolve("three");
    await new Promise((resolve) => setTimeout(resolve, 0));
    pending[1].resolve("two");
    await new Promise((resolve) => setTimeout(resolve, 0));

    await expect(cached.read("7:radar:overview", loader)).resolves.toBe("three");
  });

  it("retries a failed background refresh after a short backoff instead of a full TTL", async () => {
    let now = 1_000;
    const cached = createPublicDemoCache({ ttlMs: 1_000, failureRetryMs: 10, now: () => now });
    let fail = false;
    const loader = vi.fn(async () => {
      if (fail) throw new Error("database unavailable");
      return `value-${loader.mock.calls.length}`;
    });
    await expect(cached.read("product", loader)).resolves.toBe("value-1");
    now += 1_001;
    fail = true;
    await expect(cached.read("product", loader)).resolves.toBe("value-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    now += 11;
    fail = false;
    await expect(cached.read("product", loader)).resolves.toBe("value-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(cached.read("product", loader)).resolves.toBe("value-3");
  });

  it("does not cache a failed read", async () => {
    const cached = createPublicDemoCache({ ttlMs: 15_000 });
    const loader = vi.fn()
      .mockRejectedValueOnce(new Error("database unavailable"))
      .mockResolvedValueOnce("recovered");

    await expect(cached.read("product", loader)).rejects.toThrow("database unavailable");
    await expect(cached.read("product", loader)).resolves.toBe("recovered");
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
