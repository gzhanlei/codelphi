import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["mysql2"],
  // 否则 `next dev` 检测到 agent 时会把一段版本相关的说明写进 AGENTS.md。根指令只留检查管不到的内容；
  // Next.js 的文档本来就在 node_modules/next/dist/docs 里。
  agentRules: false,
  // Docker 化部署（docs/docker-migration-plan.md）：standalone 产物自包含，服务器无源码运行。
  output: process.env.NEXT_OUTPUT_STANDALONE === "1" ? "standalone" : undefined,
};

export default nextConfig;
