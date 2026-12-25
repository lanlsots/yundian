import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import type {
  GraphClusterDto,
  GraphEdgeDto,
  GraphNodeDto,
  GraphWeightMode,
} from '../../lib/types';

export interface PositionedNode extends SimulationNodeDatum {
  id: string;
  x: number;
  y: number;
  fx?: number | null;
  fy?: number | null;
  radius: number;
  clusterId: number;
  ring?: number;
  layer?: number;
}

export interface ClusterHull {
  id: number;
  label: string;
  cx: number;
  cy: number;
  r: number;
  colorSlot: number;
  count: number;
}

export function nodeWeightValue(node: GraphNodeDto, mode: GraphWeightMode): number {
  if (node.kind !== 'note') return 0.1;
  if (mode === 'in_degree') return node.in_degree;
  if (mode === 'betweenness') return node.betweenness * 20;
  return node.pagerank;
}

export function computeNodeRadius(node: GraphNodeDto, mode: GraphWeightMode): number {
  if (node.kind === 'ghost') return 7;
  if (node.kind === 'tag') return 6;
  const val = Math.max(0, nodeWeightValue(node, mode));
  const scaled =
    mode === 'in_degree'
      ? 6.5 + Math.sqrt(val) * 3.1
      : mode === 'betweenness'
        ? 6.5 + Math.sqrt(val) * 4.2
        : 6 + Math.sqrt(val) * 4.6;
  return Math.max(6, Math.min(20, Math.round(scaled * 10) / 10));
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/**
 * Deterministic cluster-seeded d3-force layout:
 * - Preserves existing pinned coordinates across live refreshes.
 * - Seeds each community in its own radial sector so the graph opens calm instead of exploding.
 */
export function computeClusterForceLayout(
  nodes: GraphNodeDto[],
  edges: GraphEdgeDto[],
  clusters: GraphClusterDto[],
  weightMode: GraphWeightMode,
  existing?: Map<string, { x: number; y: number; fx?: number | null; fy?: number | null }>,
): PositionedNode[] {
  if (nodes.length === 0) return [];

  const nonSingletonClusters = clusters.filter((c) => c.id !== 0);
  const clusterCenter = new Map<number, { cx: number; cy: number }>();
  // Arrange clusters horizontally first (0, π) so 2-cluster vaults fill widescreen canvases cleanly.
  const ringR = Math.max(255, Math.sqrt(nodes.length) * 78);

  nonSingletonClusters.forEach((c, idx) => {
    const angle =
      nonSingletonClusters.length === 2
        ? idx === 0
          ? Math.PI
          : 0
        : (idx / Math.max(1, nonSingletonClusters.length)) * Math.PI * 2 - Math.PI / 2;
    const dist = nonSingletonClusters.length === 1 ? 0 : ringR;
    clusterCenter.set(c.id, {
      cx: Math.cos(angle) * dist,
      cy: Math.sin(angle) * dist,
    });
  });
  // Place isolated / orphan nodes in a calm bottom strip outside the main hulls.
  clusterCenter.set(0, { cx: 0, cy: Math.max(240, ringR * 0.92) });

  const grouped = new Map<number, GraphNodeDto[]>();
  for (const n of nodes) {
    const arr = grouped.get(n.cluster_id) ?? [];
    arr.push(n);
    grouped.set(n.cluster_id, arr);
  }

  const posNodes: PositionedNode[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  let reusedCount = 0;

  for (const [cid, group] of grouped.entries()) {
    const sorted = [...group].sort((a, b) => b.pagerank - a.pagerank || a.id.localeCompare(b.id));
    const center = clusterCenter.get(cid) ?? { cx: 0, cy: 0 };
    sorted.forEach((n, idx) => {
      const prev = existing?.get(n.id);
      if (prev && Number.isFinite(prev.x) && Number.isFinite(prev.y)) {
        reusedCount++;
        posNodes.push({
          id: n.id,
          x: prev.x,
          y: prev.y,
          fx: prev.fx ?? null,
          fy: prev.fy ?? null,
          radius: computeNodeRadius(n, weightMode),
          clusterId: n.cluster_id,
        });
      } else {
        const r = cid === 0 ? Math.min(260, 26 + idx * 14) : 44 + Math.sqrt(idx) * 62;
        const theta = idx * golden + hashSeed(n.id) * 0.4;
        posNodes.push({
          id: n.id,
          x: center.cx + Math.cos(theta) * r,
          y: center.cy + Math.sin(theta) * r,
          radius: computeNodeRadius(n, weightMode),
          clusterId: n.cluster_id,
        });
      }
    });
  }

  const nodeById = new Set(posNodes.map((n) => n.id));
  const simLinks: Array<SimulationLinkDatum<PositionedNode> & { weight: number }> = edges
    .filter((e) => nodeById.has(e.source) && nodeById.has(e.target) && e.source !== e.target)
    .map((e) => ({ source: e.source, target: e.target, weight: e.weight }));

  const sim = forceSimulation<PositionedNode>(posNodes)
    .force(
      'link',
      forceLink<PositionedNode, (typeof simLinks)[number]>(simLinks)
        .id((d) => d.id)
        .distance((l) => {
          const s = l.source as PositionedNode;
          const t = l.target as PositionedNode;
          return s.clusterId === t.clusterId ? 132 : 240;
        })
        .strength((l) => {
          const s = l.source as PositionedNode;
          const t = l.target as PositionedNode;
          return s.clusterId === t.clusterId ? 0.28 : 0.06;
        }),
    )
    .force('charge', forceManyBody<PositionedNode>().strength(-420).distanceMax(680))
    .force('collide', forceCollide<PositionedNode>().radius((d) => d.radius + 48).iterations(3))
    .force('cluster', (alpha: number) => {
      for (const n of posNodes) {
        if (n.fx != null && n.fy != null) continue;
        const c = clusterCenter.get(n.clusterId) ?? { cx: 0, cy: 0 };
        const pull = n.clusterId === 0 ? 0.07 : 0.09;
        n.vx = (n.vx ?? 0) + (c.cx - n.x) * pull * alpha;
        n.vy = (n.vy ?? 0) + (c.cy - n.y) * pull * alpha;
      }
    })
    .stop();

  const ticks = reusedCount > nodes.length * 0.6 ? 65 : 220;
  for (let i = 0; i < ticks; i++) {
    sim.tick();
  }
  return posNodes;
}

/**
 * Concentric ego-network layout centered on `centerId`.
 * Zero jitter, immediate clarity for 1–2 hop local reading.
 */
export function computeRadialEgoLayout(
  nodes: GraphNodeDto[],
  edges: GraphEdgeDto[],
  centerId: string,
  weightMode: GraphWeightMode,
): PositionedNode[] {
  if (nodes.length === 0) return [];
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    (adj.get(e.source) ?? adj.set(e.source, []).get(e.source)!).push(e.target);
    (adj.get(e.target) ?? adj.set(e.target, []).get(e.target)!).push(e.source);
  }

  const dist = new Map<string, number>();
  const parent = new Map<string, string>();
  dist.set(centerId, 0);
  const queue: string[] = [centerId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const d = dist.get(cur)!;
    for (const nxt of adj.get(cur) ?? []) {
      if (!dist.has(nxt)) {
        dist.set(nxt, d + 1);
        parent.set(nxt, cur);
        queue.push(nxt);
      }
    }
  }

  const rings = new Map<number, GraphNodeDto[]>();
  for (const n of nodes) {
    const r = dist.get(n.id) ?? 2;
    const arr = rings.get(r) ?? [];
    arr.push(n);
    rings.set(r, arr);
  }

  const out: PositionedNode[] = [];
  const angles = new Map<string, number>();

  const ring0 = rings.get(0) ?? [];
  for (const n of ring0) {
    angles.set(n.id, 0);
    out.push({
      id: n.id,
      x: 0,
      y: 0,
      radius: Math.max(11, computeNodeRadius(n, weightMode)),
      clusterId: n.cluster_id,
      ring: 0,
    });
  }

  const sortedRings = [...rings.keys()].filter((r) => r > 0).sort((a, b) => a - b);
  for (const ring of sortedRings) {
    const group = rings.get(ring) ?? [];
    const baseR = ring === 1 ? 128 : 128 + (ring - 1) * 102;
    group.sort((a, b) => {
      const pa = parent.get(a.id) ?? '';
      const pb = parent.get(b.id) ?? '';
      const aa = angles.get(pa) ?? 0;
      const ab = angles.get(pb) ?? 0;
      return aa - ab || a.id.localeCompare(b.id);
    });
    group.forEach((n, idx) => {
      const pId = parent.get(n.id);
      const pAngle = pId ? angles.get(pId) : undefined;
      const uniform = (idx / Math.max(1, group.length)) * Math.PI * 2 - Math.PI / 2;
      const theta =
        ring >= 2 && pAngle !== undefined
          ? pAngle + (idx - group.length / 2) * (Math.PI * 2 / Math.max(10, group.length * 1.4))
          : uniform;
      angles.set(n.id, theta);
      out.push({
        id: n.id,
        x: Math.cos(theta) * baseR,
        y: Math.sin(theta) * baseR,
        radius: computeNodeRadius(n, weightMode),
        clusterId: n.cluster_id,
        ring,
      });
    });
  }
  return out;
}

/**
 * Cycle-safe layered DAG layout oriented left-to-right or top-to-bottom (`topDown`).
 * Ideal for prerequisites, MOC hierarchies, and `.ydbase.yaml` `relation` chains.
 */
export function computeLayeredDagLayout(
  nodes: GraphNodeDto[],
  edges: GraphEdgeDto[],
  weightMode: GraphWeightMode,
): PositionedNode[] {
  if (nodes.length === 0) return [];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n.id, []);
    indeg.set(n.id, 0);
  }
  const seenEdge = new Set<string>();
  for (const e of edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target) || e.source === e.target) continue;
    const key = `${e.source}->${e.target}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    adj.get(e.source)!.push(e.target);
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1);
  }

  const activeNodes = nodes.filter((n) => (adj.get(n.id)?.length ?? 0) > 0 || predsSetHas(edges, n.id));
  const orphanNodes = nodes.filter((n) => !activeNodes.includes(n));
  const orderedActive = activeNodes.length > 0 ? activeNodes : nodes;
  const activeIds = new Set(orderedActive.map((n) => n.id));

  // Kahn topological ordering with cycle-breaking fallback (pick highest-pagerank remaining node).
  const remaining = new Set(activeIds);
  const topo: string[] = [];
  while (remaining.size > 0) {
    const zeros = [...remaining]
      .filter((id) => (indeg.get(id) ?? 0) === 0)
      .sort((a, b) => (nodeMap.get(b)!.pagerank - nodeMap.get(a)!.pagerank) || a.localeCompare(b));
    let pick: string;
    if (zeros.length > 0) {
      pick = zeros[0];
    } else {
      pick = [...remaining].sort(
        (a, b) =>
          (nodeMap.get(b)!.out_degree - nodeMap.get(a)!.out_degree) ||
          (nodeMap.get(b)!.pagerank - nodeMap.get(a)!.pagerank) ||
          a.localeCompare(b),
      )[0];
    }
    remaining.delete(pick);
    topo.push(pick);
    for (const nxt of adj.get(pick) ?? []) {
      if (remaining.has(nxt)) {
        indeg.set(nxt, Math.max(0, (indeg.get(nxt) ?? 0) - 1));
      }
    }
  }

  const orderPos = new Map(topo.map((id, i) => [id, i]));
  const layer = new Map<string, number>();
  for (const id of topo) {
    layer.set(id, 0);
  }
  // Only advance layer along forward topological edges so cycles never diverge.
  for (const u of topo) {
    const lu = layer.get(u) ?? 0;
    const pu = orderPos.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      const pv = orderPos.get(v) ?? 0;
      if (pv > pu) {
        const nextL = Math.min(18, lu + 1);
        if (nextL > (layer.get(v) ?? 0)) {
          layer.set(v, nextL);
        }
      }
    }
  }

  const buckets = new Map<number, GraphNodeDto[]>();
  for (const n of orderedActive) {
    const lv = layer.get(n.id) ?? 0;
    const arr = buckets.get(lv) ?? [];
    arr.push(n);
    buckets.set(lv, arr);
  }

  // One-pass barycenter sort to cut edge crossings inside each layer.
  const preds = new Map<string, string[]>();
  for (const e of edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target) || e.source === e.target) continue;
    (preds.get(e.target) ?? preds.set(e.target, []).get(e.target)!).push(e.source);
  }
  const slotX = new Map<string, number>();
  const sortedLayers = [...buckets.keys()].sort((a, b) => a - b);
  for (const lv of sortedLayers) {
    const arr = buckets.get(lv)!;
    arr.sort((a, b) => {
      const pa = preds.get(a.id) ?? [];
      const pb = preds.get(b.id) ?? [];
      const avgA = pa.length ? pa.reduce((s, id) => s + (slotX.get(id) ?? 0), 0) / pa.length : 0;
      const avgB = pb.length ? pb.reduce((s, id) => s + (slotX.get(id) ?? 0), 0) / pb.length : 0;
      return avgA - avgB || nodeMap.get(b.id)!.pagerank - nodeMap.get(a.id)!.pagerank || a.id.localeCompare(b.id);
    });
    arr.forEach((n, idx) => slotX.set(n.id, idx));
  }

  const layerGap = 148;
  const colGap = 176;
  const totalH = (sortedLayers.length - 1) * layerGap;
  const out: PositionedNode[] = [];
  for (const lv of sortedLayers) {
    const arr = buckets.get(lv)!;
    const rowW = (arr.length - 1) * colGap;
    const y = lv * layerGap - totalH / 2;
    arr.forEach((n, idx) => {
      out.push({
        id: n.id,
        x: idx * colGap - rowW / 2,
        y,
        radius: computeNodeRadius(n, weightMode),
        clusterId: n.cluster_id,
        layer: lv,
      });
    });
  }
  // Place disconnected orphans in a detached bottom strip instead of the upstream root rank.
  if (orphanNodes.length > 0 && activeNodes.length > 0) {
    const rowW = (orphanNodes.length - 1) * colGap;
    const orphanY = totalH / 2 + layerGap * 1.15;
    orphanNodes.forEach((n, idx) => {
      out.push({
        id: n.id,
        x: idx * colGap - rowW / 2,
        y: orphanY,
        radius: computeNodeRadius(n, weightMode),
        clusterId: n.cluster_id,
        layer: sortedLayers.length,
      });
    });
  }
  return out;
}

function predsSetHas(edges: GraphEdgeDto[], id: string): boolean {
  return edges.some((e) => e.source !== e.target && e.target === id);
}

export function computeClusterHulls(
  positioned: PositionedNode[],
  clusters: GraphClusterDto[],
): ClusterHull[] {
  const byCluster = new Map<number, PositionedNode[]>();
  for (const p of positioned) {
    if (p.clusterId === 0) continue;
    const arr = byCluster.get(p.clusterId) ?? [];
    arr.push(p);
    byCluster.set(p.clusterId, arr);
  }
  const hulls: ClusterHull[] = [];
  for (const c of clusters) {
    if (c.id === 0) continue;
    const mems = byCluster.get(c.id);
    if (!mems || mems.length < 2) continue;
    const cx = mems.reduce((s, m) => s + m.x, 0) / mems.length;
    const cy = mems.reduce((s, m) => s + m.y, 0) / mems.length;
    let maxR = 46;
    for (const m of mems) {
      const d = Math.hypot(m.x - cx, m.y - cy) + m.radius + 26;
      if (d > maxR) maxR = d;
    }
    hulls.push({
      id: c.id,
      label: c.label,
      cx,
      cy,
      r: maxR,
      colorSlot: c.color_slot,
      count: mems.length,
    });
  }
  return hulls;
}
