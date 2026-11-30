import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const retiredRoutes = [
  "app/share/notes/[token]/route.ts",
  "app/share/changelog/[org]/[product]/route.ts",
  "app/api/products/[slug]/releases/[id]/release-notes/route.ts",
  "app/api/products/[slug]/releases/[id]/release-notes/markdown/route.ts",
  "app/api/products/[slug]/release-notes/[noteId]/route.ts",
  "app/api/products/[slug]/release-notes/[noteId]/enhance/route.ts",
];

describe("release-note public surface retirement", () => {
  it.each(retiredRoutes)("%s stays removed so the URL returns 404", (route) => {
    expect(existsSync(join(root, route))).toBe(false);
  });
});
