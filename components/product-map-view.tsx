"use client";

import { useMemo, useState } from "react";
import { featureHref } from "@/lib/spec-editor-ui";
import type { ProductMap, ProductMapEdge, ProductMapNode } from "@/lib/product-map";
import { projectProductMap } from "@/lib/product-map-projection";
import { pick, type LocaleEntry, type UiLocale } from "@/lib/ui-locale";

const MAP_VIEW = {
  aria: { "zh-CN": "产品行为地图", en: "Product behavior map" },
  empty: { "zh-CN": "尚无功能数据。先生成一次分析，或在产品规格页手动添加功能；地图会随规格自动更新。", en: "No features yet. Run an analysis or add a feature in the product spec; the map updates with the spec." },
  search: { "zh-CN": "搜索功能", en: "Search features" },
  searchPlaceholder: { "zh-CN": "搜索名称或摘要（含孤立功能）", en: "Search names or summaries (including isolated features)" },
  clearSearch: { "zh-CN": "清除搜索", en: "Clear search" },
  showAll: { "zh-CN": "显示全部功能（{count}）", en: "Show all features ({count})" },
  connectedOnly: { "zh-CN": "只看有连接的功能", en: "Show connected features only" },
  showing: { "zh-CN": "显示 {shown} / {total} 个功能", en: "Showing {shown} of {total} features" },
  zeroEdgeFallback: { "zh-CN": "没有共享证据连接，因此显示全部功能。", en: "There are no shared-evidence connections, so all features are shown." },
  disclaimer: {
    "zh-CN": "连接来自共享证据文件，不表示依赖、调用关系或方向。默认仅显示有连接的功能；搜索会查找包括孤立功能在内的全部功能。",
    en: "Connections come from shared evidence files, not dependencies, calls, or direction. Connected features are shown by default; search covers every feature, including isolated ones.",
  },
  stats: {
    "zh-CN": "{topLevel} 个顶层功能（含 {children} 个子功能）· {scenarios} 场景 · {edges} 条共享证据连接",
    en: "{topLevel} top-level features ({children} child features) · {scenarios} scenarios · {edges} shared-evidence connections",
  },
  strongEdges: { "zh-CN": "默认显示前 {count} 条强连接", en: "The first {count} strongest connections are shown by default" },
  truncated: { "zh-CN": "超出上限的 {count} 条未绘入画布", en: "{count} connections above the limit are not drawn" },
  showAllEdges: { "zh-CN": "显示全部连线（+{count}）", en: "Show all connections (+{count})" },
  strongEdgesOnly: { "zh-CN": "只看强连接", en: "Show strong connections only" },
  noMatches: { "zh-CN": "没有匹配搜索条件的功能。", en: "No features match this search." },
  noEdges: {
    "zh-CN": "暂无功能间共享证据连接。功能节点仍完整列出；没有连接不表示功能彼此独立。",
    en: "No shared-evidence connections were found between features. Every feature remains listed; no connection does not mean features are independent.",
  },
  featureList: { "zh-CN": "功能清单（{shown} / {total}）", en: "Feature list ({shown} of {total})" },
  connectionList: { "zh-CN": "连接依据（{count} 条）", en: "Connection evidence ({count})" },
  scenarios: { "zh-CN": "{count} 场景", en: "{count} scenarios" },
  children: { "zh-CN": "{count} 个子功能", en: "{count} child features" },
  sharedFiles: { "zh-CN": "共享证据文件（前 {count} 个）", en: "Shared evidence files (first {count})" },
  sharedReferences: { "zh-CN": "共享引用 {count} 处", en: "{count} shared references" },
} satisfies Record<string, LocaleEntry>;

function format(locale: UiLocale, entry: LocaleEntry, values: Record<string, number>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), pick(locale, entry));
}

function NodeTooltip({ node, locale }: { node: ProductMapNode; locale: UiLocale }) {
  const scenarios = format(locale, MAP_VIEW.scenarios, { count: node.scenarioCount });
  const children = node.kind === "feature" && node.childCount > 0 ? ` · ${format(locale, MAP_VIEW.children, { count: node.childCount })}` : "";
  const tooltip = `${node.name} (${scenarios}${children})${node.summary ? `\n${node.summary}` : ""}`;
  return <title dangerouslySetInnerHTML={{ __html: tooltip }} />;
}

function MapNodeShape({ node, locale }: { node: ProductMapNode; locale: UiLocale }) {
  const scenarios = format(locale, MAP_VIEW.scenarios, { count: node.scenarioCount });
  const meta = node.kind === "feature" && node.childCount > 0 ? `${scenarios} · ${format(locale, MAP_VIEW.children, { count: node.childCount })}` : scenarios;
  return (
    <g className={`map-node ${node.kind}`}>
      <rect x={node.x} y={node.y} width={node.w} height={node.h} rx={8} />
      <NodeTooltip node={node} locale={locale} />
      <text className="map-title" x={node.x + 12} y={node.y + (node.kind === "feature" ? 26 : 21)}>{node.label}</text>
      <text className="map-meta" x={node.x + 12} y={node.y + (node.kind === "feature" ? 47 : 39)}>{meta}</text>
    </g>
  );
}

function MapEdgePath({ edge, nodes, locale }: { edge: ProductMapEdge; nodes: ProductMapNode[]; locale: UiLocale }) {
  const source = nodes.find((node) => node.id === edge.sourceId);
  const target = nodes.find((node) => node.id === edge.targetId);
  if (!source || !target) return null;
  const x1 = source.x + source.w / 2;
  const y1 = source.y + source.h / 2;
  const x2 = target.x + target.w / 2;
  const y2 = target.y + target.h / 2;
  const bend = Math.max(Math.abs(x2 - x1) / 2, 40);
  const shared = format(locale, MAP_VIEW.sharedFiles, { count: edge.sharedFiles.length });
  const tooltip = `${edge.sourceName} ⇄ ${edge.targetName} · ${shared}: ${edge.sharedFiles.map((file) => file.path).join(", ")}`;
  return (
    <path className={edge.visible ? "map-edge" : "map-edge extra"} d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}>
      <title dangerouslySetInnerHTML={{ __html: tooltip }} />
    </path>
  );
}

/** SVG is a visual projection only; parallel HTML lists keep every shown fact keyboard/screen-reader accessible. */
export function ProductMapView({ map, locale = "zh-CN", initialQuery = "", initialShowAll = false }: { map: ProductMap; locale?: UiLocale; initialQuery?: string; initialShowAll?: boolean }) {
  const [query, setQuery] = useState(initialQuery);
  const [showAll, setShowAll] = useState(initialShowAll);
  const [showAllEdges, setShowAllEdges] = useState(false);
  const projection = useMemo(() => projectProductMap(map, { query, showAll }), [map, query, showAll]);
  const { stats } = map;
  if (stats.featureCount === 0) {
    return <section className="product-map"><div className="empty-state">{pick(locale, MAP_VIEW.empty)}</div></section>;
  }

  const extraCount = projection.edges.filter((edge) => !edge.visible).length;
  const visibleEdgeCount = projection.edges.length - extraCount;
  const statText = format(locale, MAP_VIEW.stats, { topLevel: stats.topLevelCount, children: stats.childCount, scenarios: stats.scenarioCount, edges: stats.edgeCount });
  const disclosures = [
    stats.edgeCount > visibleEdgeCount && extraCount > 0 ? format(locale, MAP_VIEW.strongEdges, { count: visibleEdgeCount }) : "",
    stats.truncatedEdgeCount > 0 ? format(locale, MAP_VIEW.truncated, { count: stats.truncatedEdgeCount }) : "",
  ].filter(Boolean).join(locale === "en" ? "; " : "；");

  return (
    <section className="product-map">
      <div className="map-controls">
        <label>
          <span className="sr-only">{pick(locale, MAP_VIEW.search)}</span>
          <input type="search" value={query} placeholder={pick(locale, MAP_VIEW.searchPlaceholder)} aria-label={pick(locale, MAP_VIEW.search)} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {query ? <button className="text-button" type="button" onClick={() => setQuery("")}>{pick(locale, MAP_VIEW.clearSearch)}</button> : null}
        {!projection.zeroEdgeFallback ? (
          <button className="text-button" type="button" aria-pressed={showAll} onClick={() => setShowAll((value) => !value)}>
            {showAll ? pick(locale, MAP_VIEW.connectedOnly) : format(locale, MAP_VIEW.showAll, { count: projection.totalNodeCount })}
          </button>
        ) : null}
      </div>
      <div className="map-note" role="status">
        <strong>{format(locale, MAP_VIEW.showing, { shown: projection.shownNodeCount, total: projection.totalNodeCount })}</strong>
        {projection.zeroEdgeFallback ? ` · ${pick(locale, MAP_VIEW.zeroEdgeFallback)}` : ""}
        {` · ${statText}`}{disclosures ? ` · ${disclosures}` : ""}. {pick(locale, MAP_VIEW.disclaimer)}
      </div>
      {projection.searchActive && projection.nodes.length === 0 ? <div className="empty-state">{pick(locale, MAP_VIEW.noMatches)}</div> : null}
      <div className={showAllEdges ? "map-body map--all-edges" : "map-body"}>
        <div className="map-canvas">
          <svg role="img" aria-label={pick(locale, MAP_VIEW.aria)} viewBox={`0 0 ${map.width} ${map.height}`}>
            {projection.edges.map((edge) => <MapEdgePath edge={edge} nodes={projection.nodes} locale={locale} key={edge.id} />)}
            {projection.nodes.map((node) => <a href={featureHref(node.id)} key={node.id}><MapNodeShape node={node} locale={locale} /></a>)}
          </svg>
        </div>
        {extraCount > 0 ? (
          <button className="text-button map-edges-toggle" type="button" aria-pressed={showAllEdges} onClick={() => setShowAllEdges((value) => !value)}>
            {showAllEdges ? pick(locale, MAP_VIEW.strongEdgesOnly) : format(locale, MAP_VIEW.showAllEdges, { count: extraCount })}
          </button>
        ) : null}
      </div>
      <details className="map-features">
        <summary>{format(locale, MAP_VIEW.featureList, { shown: projection.shownNodeCount, total: projection.totalNodeCount })}</summary>
        <ul className="map-feature-list">
          {projection.nodes.map((node) => (
            <li key={node.id}>
              <a href={featureHref(node.id)}>{node.name}</a>
              <span> · {format(locale, MAP_VIEW.scenarios, { count: node.scenarioCount })}</span>
              {node.summary ? <p>{node.summary}</p> : null}
            </li>
          ))}
        </ul>
      </details>
      {stats.edgeCount === 0 ? <div className="empty-state">{pick(locale, MAP_VIEW.noEdges)}</div> : null}
      {projection.edges.length > 0 ? (
        <details className="map-connections">
          <summary>{format(locale, MAP_VIEW.connectionList, { count: projection.edges.length })}</summary>
          <ul>
            {projection.edges.map((edge) => (
              <li key={edge.id}>
                <strong>{edge.sourceName} ⇄ {edge.targetName}</strong>
                <span>{format(locale, MAP_VIEW.sharedFiles, { count: edge.sharedFiles.length })}: {edge.sharedFiles.map((file) => file.path).join(", ")} ({format(locale, MAP_VIEW.sharedReferences, { count: edge.weight })})</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
