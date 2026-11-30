import { describe, expect, it, vi } from "vitest";
import { copyTextToClipboard } from "../lib/clipboard";

describe("clipboard writes", () => {
  it("reports copied only after the browser accepts the write", async () => {
    const write = vi.fn(async () => undefined);
    await expect(copyTextToClipboard("https://example.test/invite", write)).resolves.toBe("copied");
    expect(write).toHaveBeenCalledWith("https://example.test/invite");
  });

  it("reports failure instead of pretending the link was copied", async () => {
    await expect(copyTextToClipboard("secret-link", vi.fn(async () => { throw new Error("denied"); }))).resolves.toBe("failed");
  });
});
