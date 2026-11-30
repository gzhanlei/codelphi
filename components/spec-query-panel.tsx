"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { pick, type UiLocale } from "@/lib/ui-locale";
import { SPEC_QUERY } from "@/lib/ui-strings/product";
import { SpecSearch } from "./spec-search";
import { SpecAsk } from "./spec-ask";
import { SpecImpactQuery } from "./impact-query";

const TABS = [
  { key: "search", label: SPEC_QUERY.search },
  { key: "ask", label: SPEC_QUERY.ask },
  { key: "impact", label: SPEC_QUERY.impact },
] as const;

type TabKey = (typeof TABS)[number]["key"];

export function nextSpecQueryTabIndex(key: string, index: number): number | null {
  if (key === "ArrowRight") return (index + 1) % TABS.length;
  if (key === "ArrowLeft") return (index - 1 + TABS.length) % TABS.length;
  if (key === "Home") return 0;
  if (key === "End") return TABS.length - 1;
  return null;
}

/**
 * One workspace for the three existing spec queries. Inactive panels stay
 * mounted so their inputs, results and rate-limit state survive tab switches.
 */
export function SpecQueryPanel({ slug, productBase, locale = "zh-CN" }: { slug: string; productBase: string; locale?: UiLocale }) {
  const [active, setActive] = useState<TabKey>("search");
  const id = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = nextSpecQueryTabIndex(event.key, index);
    if (next === null) return;
    event.preventDefault();
    setActive(TABS[next].key);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className="spec-query-panel">
      <div className="spec-query-tabs" role="tablist" aria-label={pick(locale, SPEC_QUERY.aria)}>
        {TABS.map((tab, index) => (
          <button
            aria-controls={`${id}-${tab.key}-panel`}
            aria-selected={active === tab.key}
            id={`${id}-${tab.key}-tab`}
            key={tab.key}
            onClick={() => setActive(tab.key)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
            ref={(element) => { tabRefs.current[index] = element; }}
            role="tab"
            tabIndex={active === tab.key ? 0 : -1}
            type="button"
          >{pick(locale, tab.label)}</button>
        ))}
      </div>
      <div aria-labelledby={`${id}-search-tab`} hidden={active !== "search"} id={`${id}-search-panel`} role="tabpanel">
        <SpecSearch slug={slug} productBase={productBase} />
      </div>
      <div aria-labelledby={`${id}-ask-tab`} hidden={active !== "ask"} id={`${id}-ask-panel`} role="tabpanel">
        <SpecAsk slug={slug} productBase={productBase} locale={locale} />
      </div>
      <div aria-labelledby={`${id}-impact-tab`} hidden={active !== "impact"} id={`${id}-impact-panel`} role="tabpanel">
        <SpecImpactQuery slug={slug} productBase={productBase} />
      </div>
    </div>
  );
}
