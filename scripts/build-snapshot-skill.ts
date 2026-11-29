import { copyFile, mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 两个 skill 共用同一个引擎 bundle（snapshot.ts），但定位不同：
 *  - codelphi-radar：引流用的全库简报（understand any repo）
 *  - codelphi-behavior：CoDelphi 产品的行为对账（增量维护行为账本，需已建立规范层） */

export async function buildSnapshotSkill() {
  const radarOutput = resolve(root, "dist/codelphi-radar");
  await rm(radarOutput, { recursive: true, force: true });
  await mkdir(resolve(radarOutput, "scripts"), { recursive: true });
  await copyFile(resolve(root, "skills/codelphi-radar/SKILL.md"), resolve(radarOutput, "SKILL.md"));
  await bundleEngine(resolve(radarOutput, "scripts/snapshot.cjs"));
  return radarOutput;
}

export async function buildBehaviorSkill() {
  const behaviorOutput = resolve(root, "dist/codelphi-behavior");
  await rm(behaviorOutput, { recursive: true, force: true });
  await mkdir(resolve(behaviorOutput, "scripts"), { recursive: true });
  await copyFile(resolve(root, "skills/codelphi-behavior/SKILL.md"), resolve(behaviorOutput, "SKILL.md"));
  await bundleEngine(resolve(behaviorOutput, "scripts/snapshot.cjs"));
  return behaviorOutput;
}

async function bundleEngine(outfile: resolve extends never ? never : string) {
  await build({
    entryPoints: [resolve(root, "scripts/snapshot.ts")],
    outfile,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    sourcemap: false,
    minify: true,
    legalComments: "inline",
    logLevel: "silent",
  });
}

if (process.argv[1]?.endsWith("build-snapshot-skill.ts")) {
  Promise.all([buildSnapshotSkill(), buildBehaviorSkill()])
    .then((paths) => paths.forEach((path) => console.log(path)))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
