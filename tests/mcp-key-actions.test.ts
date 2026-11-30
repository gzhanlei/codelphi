import { describe, expect, it, vi } from "vitest";
import { revokeMcpKey } from "../lib/mcp-key-actions";

describe("MCP key revocation", () => {
  it("does not call the API when the user cancels", async () => {
    const fetcher = vi.fn();
    const confirm = vi.fn(() => false);
    await expect(revokeMcpKey(7, "撤销 ChatGPT 后，使用该 key 的客户端会立即失效。确定继续吗？", confirm, fetcher)).resolves.toBe(false);
    expect(confirm).toHaveBeenCalledWith("撤销 ChatGPT 后，使用该 key 的客户端会立即失效。确定继续吗？");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("revokes only after confirmation", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
    await expect(revokeMcpKey(7, "确认撤销", vi.fn(() => true), fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledWith("/api/mcp-keys/7", { method: "POST" });
  });

  it("surfaces a safe API error", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: "撤销失败" }), { status: 500 }));
    await expect(revokeMcpKey(7, "确认撤销", vi.fn(() => true), fetcher)).rejects.toThrow("撤销失败");
  });
});
