import type { ProductMap } from "./product-map";

export interface ProductMapProjectionOptions {
  query?: string;
  showAll?: boolean;
}

export interface ProductMapProjection {
  nodes: ProductMap["nodes"];
  edges: ProductMap["edges"];
  shownNodeCount: number;
  totalNodeCount: number;
  searchActive: boolean;
  zeroEdgeFallback: boolean;
}

/**
 * Display-only projection of the deterministic product map. It never changes
 * coordinates, node order, edge ranking, visibility flags, or the source map.
 */
export function projectProductMap(map: ProductMap, options: ProductMapProjectionOptions = {}): ProductMapProjection {
  const query = options.query?.trim().toLowerCase() ?? "";
  const searchActive = query.length > 0;
  const zeroEdgeFallback = map.edges.length === 0;
  const connectedIds = new Set(map.edges.flatMap((edge) => [edge.sourceId, edge.targetId]));
  const includeDisconnected = Boolean(options.showAll) || searchActive || zeroEdgeFallback;
  const nodes = map.nodes.filter((node) => {
    if (!includeDisconnected && !connectedIds.has(node.id)) return false;
    if (!searchActive) return true;
    return `${node.name}\n${node.label}\n${node.summary}`.toLowerCase().includes(query);
  });
  const visibleIds = new Set(nodes.map((node) => node.id));
  const edges = map.edges.filter((edge) => visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId));

  return {
    nodes,
    edges,
    shownNodeCount: nodes.length,
    totalNodeCount: map.nodes.length,
    searchActive,
    zeroEdgeFallback,
  };
}
