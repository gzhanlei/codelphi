"use client";

import { useState } from "react";

import { pick, type UiLocale } from "@/lib/ui-locale";
import { copyTextToClipboard } from "@/lib/clipboard";

/** 可复制文本块（/mcp 公开页用）：标题行 + 复制按钮 + pre/code，复用 mcp-guide 样式。 */
export function CopyBlock({ label, text, locale = "zh-CN" }: { label: string; text: string; locale?: UiLocale }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    const result = await copyTextToClipboard(text, (value) => navigator.clipboard.writeText(value));
    setState(result);
  };
  return (
    <div className="mcp-guide-config">
      <div className="mcp-guide-config-head">
        <span>{label}</span>
        <button className="secondary-button" type="button" onClick={copy}>{state === "copied" ? pick(locale, { "zh-CN": "已复制", en: "Copied" }) : pick(locale, { "zh-CN": "复制", en: "Copy" })}</button>
        {state === "failed" ? <span role="alert">{pick(locale, { "zh-CN": "复制失败", en: "Copy failed" })}</span> : null}
      </div>
      <pre className="mcp-guide-code"><code>{text}</code></pre>
    </div>
  );
}
