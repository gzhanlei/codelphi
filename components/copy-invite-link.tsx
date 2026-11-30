"use client";

import { useState } from "react";
import { copyTextToClipboard } from "@/lib/clipboard";
import { pick, type LocaleEntry, type UiLocale } from "@/lib/ui-locale";

const COPY = {
  button: { "zh-CN": "复制邀请链接", en: "Copy invitation link" },
  copied: { "zh-CN": "已复制", en: "Copied" },
  failed: { "zh-CN": "复制失败，请手动复制链接", en: "Copy failed; copy the link manually" },
} as const;

export function CopyInviteLink({ url, label = COPY.button, locale = "zh-CN" }: { url: string; label?: LocaleEntry; locale?: UiLocale }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    const result = await copyTextToClipboard(url, (text) => navigator.clipboard.writeText(text));
    setState(result);
  };
  return (
    <span className="copy-invite-link">
      <button className="secondary-button" type="button" onClick={copy}>{pick(locale, label)}</button>
      {state === "copied" ? <span role="status">{pick(locale, COPY.copied)}</span> : null}
      {state === "failed" ? <span role="alert">{pick(locale, COPY.failed)}</span> : null}
    </span>
  );
}
