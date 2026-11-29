import { execFile } from "node:child_process";
import { rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

await exec("npm", ["run", "radar:skill"], { cwd: root });
for (const name of ["codelphi-radar", "codelphi-behavior"]) {
  const archive = resolve(root, `dist/${name}.zip`);
  await rm(archive, { force: true });
  await exec("zip", ["-qr", `${name}.zip`, name], { cwd: resolve(root, "dist") });
  console.log(archive);
}
