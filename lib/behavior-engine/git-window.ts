import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseUnifiedDiff } from "../client-publish/window.js";

const exec = promisify(execFile);

/** `git diff --unified=0`。补丁文本只在本机内存里用（算变更窗口），不上传。 */
export async function unifiedDiff(repositoryRoot: string, from: string, to: string): Promise<string> {
  return (await exec("git", ["-C", repositoryRoot, "-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "-M", "--unified=0", from, to, "--"], { maxBuffer: 256 * 1024 * 1024 })).stdout;
}

/** 两个提交之间变动过的路径。改名取新路径：证据只能指向本次提交上存在的文件。 */
export async function changedPaths(repositoryRoot: string, from: string, to: string): Promise<Set<string>> {
  return new Set(parseUnifiedDiff(await unifiedDiff(repositoryRoot, from, to)).map((file) => file.path));
}
