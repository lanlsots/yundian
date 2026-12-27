import { useEffect, useRef } from 'react';
import type {
  GraphClusterDto,
  GraphEdgeDto,
  GraphNodeDto,
  GraphPathResult,
  GraphWeightMode,
} from '../../lib/types';
import {
  computeClusterHulls,
  type ClusterHull,
  type PositionedNode,
} from './forceLayout';

export interface GraphCanvasProps {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
  clusters: GraphClusterDto[];
  positions: PositionedNode[];
  weightMode: GraphWeightMode;
  showLabels: boolean;
  showHulls: boolean;
  showRelationLabels: boolean;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  centerNodeId?: string | null;
  activePath?: GraphPathResult | null;
  themeKey: 'light' | 'dark';
  compact?: boolean;
  resetNonce?: number;
  focusNodeId?: string | null;
  onSelectNode: (node: GraphNodeDto | null) => void;
  onSelectEdge: (edge: GraphEdgeDto | null) => void;
  onOpenNode: (node: GraphNodeDto) => void;
  onNodeMoved?: (id: string, x: number, y: number, fx: number, fy: number) => void;
}

interface Palette {
  bg: string;
  text: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  edgeDefault: string;
  edgeEmbed: string;
  edgeRelation: string;
  edgeTag: string;
  edgeGhost: string;
  clusters: string[];
}

function readPalette(themeKey: 'light' | 'dark'): Palette {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  const dark = themeKey === 'dark';
  return {
    bg: v('--bg-canvas', dark ? '#111318' : '#fafbfc'),
    text: v('--text-primary', dark ? '#e8ecf2' : '#181c24'),
    textMuted: v('--text-muted', dark ? '#8a94a6' : '#6c7586'),
    accent: v('--accent', dark ? '#7c8cff' : '#4f5fd9'),
    accentSoft: v('--accent-soft', dark ? 'rgba(124,140,255,0.18)' : 'rgba(79,95,217,0.12)'),
    edgeDefault: dark ? 'rgba(182, 196, 224, 0.46)' : 'rgba(68, 82, 108, 0.44)',
    edgeEmbed: dark ? 'rgba(124, 178, 255, 0.78)' : 'rgba(42, 96, 206, 0.74)',
    edgeRelation: dark ? 'rgba(184, 152, 255, 0.84)' : 'rgba(102, 62, 198, 0.76)',
    edgeTag: dark ? 'rgba(120, 196, 172, 0.45)' : 'rgba(40, 132, 104, 0.45)',
    edgeGhost: dark ? 'rgba(242, 186, 98, 0.92)' : 'rgba(168, 92, 14, 0.88)',
    clusters: [
      v('--graph-c0', dark ? '#7c8cff' : '#4f5fd9'),
      v('--graph-c1', dark ? '#45b8a4' : '#1f8f7d'),
      v('--graph-c2', dark ? '#d99a54' : '#bf7424'),
      v('--graph-c3', dark ? '#c47fd9' : '#964eb0'),
      v('--graph-c4', dark ? '#5aa9e6' : '#2d79b8'),
      v('--graph-c5', dark ? '#e07a7a' : '#c05050'),
      v('--graph-c6', dark ? '#8cb85c' : '#5f8b32'),
      v('--graph-c7', dark ? '#b89f6b' : '#8d713e'),
      v('--graph-c8', dark ? '#737c8c' : '#8892a3'),
    ],
  };
}

function hexToRgba(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = Number.parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function distToQuadCurve(
  px: number,
  py: number,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
): number {
  let minD = Infinity;
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    const d = Math.hypot(px - x, py - y);
    if (d < minD) minD = d;
  }
  return minD;
}

export function GraphCanvas(props: GraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const camRef = useRef({ x: 0, y: 0, scale: 1 });
  const hoveredNodeRef = useRef<string | null>(null);
  const hoveredEdgeRef = useRef<string | null>(null);
  const rafRef = useRef<number | null>(null);

  const scheduleDraw = () => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      draw();
    });
  };

  const fitToView = (animateNodeIds?: string[]) => {
    const el = containerRef.current;
    const { positions } = propsRef.current;
    if (!el || positions.length === 0) return;
    const w = Math.max(120, el.clientWidth);
    const h = Math.max(120, el.clientHeight);
    const subset = animateNodeIds
      ? positions.filter((p) => animateNodeIds.includes(p.id))
      : positions;
    const target = subset.length > 0 ? subset : positions;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of target) {
      if (p.x - p.radius < minX) minX = p.x - p.radius;
      if (p.x + p.radius > maxX) maxX = p.x + p.radius;
      if (p.y - p.radius < minY) minY = p.y - p.radius;
      if (p.y + p.radius > maxY) maxY = p.y + p.radius;
    }
    const pad = propsRef.current.compact ? 58 : 88;
    const bw = Math.max(80, maxX - minX + pad * 2);
    const bh = Math.max(80, maxY - minY + pad * 2);
    const nextScale = Math.max(
      0.22,
      Math.min(propsRef.current.compact ? 0.96 : 1.35, Math.min(w / bw, h / bh)),
    );
    // In tall narrow Inspector panels, bias the ego graph slightly upward so it aligns with editor prose.
    const yBias = propsRef.current.compact && h > w * 1.6 ? (h * 0.14) / nextScale : 0;
    camRef.current = {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2 + yBias,
      scale: nextScale,
    };
    scheduleDraw();
  };

  const draw = () => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const {
      nodes,
      edges,
      clusters,
      positions,
      showLabels,
      showHulls,
      showRelationLabels,
      selectedNodeId,
      selectedEdgeId,
      centerNodeId,
      activePath,
      themeKey,
      compact,
      weightMode,
    } = propsRef.current;

    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w <= 0 || h <= 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pal = readPalette(themeKey);
    const cam = camRef.current;
    const posMap = new Map(positions.map((p) => [p.id, p]));
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));

    // Build bidirectional lookup so opposite edges curve cleanly instead of overlapping.
    const pairCount = new Map<string, number>();
    for (const e of edges) {
      const k = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
    }

    const pathNodeSet = new Set(activePath?.node_ids ?? []);
    const pathEdgeKeys = new Set<string>();
    if (activePath) {
      for (const hop of activePath.hops) {
        pathEdgeKeys.add(`${hop.from_id}|${hop.to_id}`);
        pathEdgeKeys.add(`${hop.to_id}|${hop.from_id}`);
      }
    }

    const focusId = hoveredNodeRef.current ?? selectedNodeId;
    const focusNbrs = new Set<string>();
    if (focusId) {
      focusNbrs.add(focusId);
      for (const e of edges) {
        if (e.source === focusId) focusNbrs.add(e.target);
        if (e.target === focusId) focusNbrs.add(e.source);
      }
    }
    const dimMode = Boolean(focusId) || Boolean(activePath && activePath.node_ids.length > 0);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Transform helper: world -> screen
    const toScreenX = (wx: number) => (wx - cam.x) * cam.scale + w / 2;
    const toScreenY = (wy: number) => (wy - cam.y) * cam.scale + h / 2;

    // 1. Cluster translucent hulls
    let hulls: ClusterHull[] = [];
    if (showHulls && clusters.length > 0 && positions.length >= 2) {
      hulls = computeClusterHulls(positions, clusters);
      for (const hull of hulls) {
        const sx = toScreenX(hull.cx);
        const sy = toScreenY(hull.cy);
        const sr = hull.r * cam.scale;
        if (sx + sr < -40 || sx - sr > w + 40 || sy + sr < -40 || sy - sr > h + 40) continue;
        const cHex = pal.clusters[hull.colorSlot % pal.clusters.length];
        ctx.save();
        ctx.globalAlpha = dimMode ? 0.45 : 1;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(cHex, themeKey === 'dark' ? 0.09 : 0.055);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(cHex, themeKey === 'dark' ? 0.42 : 0.32);
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `600 12.5px system-ui, "Segoe UI", "Microsoft YaHei", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = hexToRgba(cHex, themeKey === 'dark' ? 0.92 : 0.88);
        const shortLabel = hull.label.length > 16 ? `${hull.label.slice(0, 16)}…` : hull.label;
        ctx.fillText(shortLabel, sx, Math.max(18, sy - sr + 22));
        ctx.restore();
      }
    }

    // 2. Edges (collect relation pills to render AFTER nodes so pills are never buried under circles!)
    const pendingPills: Array<{
      mx: number;
      my: number;
      label: string;
      stroke: string;
      highlighted: boolean;
      onPath: boolean;
      isSelected: boolean;
    }> = [];
    const pairSeen = new Map<string, number>();
    for (const e of edges) {
      const sp = posMap.get(e.source);
      const tp = posMap.get(e.target);
      if (!sp || !tp) continue;
      const x0 = toScreenX(sp.x);
      const y0 = toScreenY(sp.y);
      const x1 = toScreenX(tp.x);
      const y1 = toScreenY(tp.y);
      if (Math.max(x0, x1) < -60 || Math.min(x0, x1) > w + 60 || Math.max(y0, y1) < -60 || Math.min(y0, y1) > h + 60) {
        continue;
      }

      const pKey = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      const multi = pairCount.get(pKey) ?? 1;
      const idxInPair = pairSeen.get(pKey) ?? 0;
      pairSeen.set(pKey, idxInPair + 1);

      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = -dy / len;
      const ny = dx / len;
      const bend = multi > 1 ? ((idxInPair % 2 === 0 ? 1 : -1) * (20 + Math.floor(idxInPair / 2) * 16)) : 0;
      const cx = (x0 + x1) / 2 + nx * bend;
      const cy = (y0 + y1) / 2 + ny * bend;

      const onPath = pathEdgeKeys.has(`${e.source}|${e.target}`);
      const isSelected = selectedEdgeId === e.id || hoveredEdgeRef.current === e.id;
      const touchesFocus = Boolean(focusId && (e.source === focusId || e.target === focusId));
      const highlighted = onPath || isSelected || touchesFocus;

      let stroke = pal.edgeDefault;
      if (onPath) stroke = pal.accent;
      else if (isSelected) stroke = pal.accent;
      else if (e.kind === 'embed') stroke = pal.edgeEmbed;
      else if (e.kind === 'relation') stroke = pal.edgeRelation;
      else if (e.kind === 'semantic') stroke = themeKey === 'dark' ? '#c084fc' : '#7e22ce';
      else if (e.kind === 'tag') stroke = pal.edgeTag;
      else if (e.kind === 'unresolved') stroke = pal.edgeGhost;

      ctx.save();
      ctx.globalAlpha = dimMode ? (highlighted ? 0.96 : 0.1) : isSelected ? 1 : e.kind === 'semantic' ? 0.72 : 0.95;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = onPath || isSelected ? 2.6 : e.kind === 'embed' ? 2.0 : Math.min(2.4, 1.25 + (e.weight - 1) * 0.35);
      if (e.kind === 'unresolved') {
        ctx.setLineDash([4.5, 4]);
      } else if (e.kind === 'semantic') {
        ctx.setLineDash([2.5, 3.5]);
      } else if (e.kind === 'relation' && !onPath) {
        ctx.setLineDash([6, 3]);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Directional arrowhead placed just outside target node radius.
      if (len > 26 && e.kind !== 'tag') {
        const endR = tp.radius * Math.min(1.35, Math.max(0.75, cam.scale)) + 3.5;
        const tApprox = Math.max(0.15, Math.min(0.95, 1 - endR / len));
        const mt = 1 - tApprox;
        const ax = mt * mt * x0 + 2 * mt * tApprox * cx + tApprox * tApprox * x1;
        const ay = mt * mt * y0 + 2 * mt * tApprox * cy + tApprox * tApprox * y1;
        const tx = 2 * mt * (cx - x0) + 2 * tApprox * (x1 - cx);
        const ty = 2 * mt * (cy - y0) + 2 * tApprox * (y1 - cy);
        const ang = Math.atan2(ty, tx);
        const aLen = highlighted ? 7.5 : 6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - Math.cos(ang - 0.42) * aLen, ay - Math.sin(ang - 0.42) * aLen);
        ctx.lineTo(ax - Math.cos(ang + 0.42) * aLen, ay - Math.sin(ang + 0.42) * aLen);
        ctx.closePath();
        ctx.fillStyle = stroke;
        ctx.fill();
      }

      if (
        e.label &&
        showRelationLabels &&
        (highlighted || (!dimMode && !compact && cam.scale >= 0.72))
      ) {
        const mx = 0.25 * x0 + 0.5 * cx + 0.25 * x1;
        const my = 0.25 * y0 + 0.5 * cy + 0.25 * y1;
        pendingPills.push({ mx, my, label: e.label, stroke, highlighted, onPath, isSelected });
      }
      ctx.restore();
    }

    // 3. Nodes (draw ghosts and active/path nodes last so they sit above muted nodes)
    const drawOrder = [...positions].sort((a, b) => {
      const rank = (p: PositionedNode) => {
        const n = nodeMap.get(p.id);
        if (pathNodeSet.has(p.id)) return 5;
        if (p.id === selectedNodeId || p.id === hoveredNodeRef.current || p.id === centerNodeId) return 4;
        if (n?.kind === 'ghost') return 3;
        if (focusNbrs.has(p.id)) return 2;
        return 1;
      };
      return rank(a) - rank(b);
    });
    for (const p of drawOrder) {
      const node = nodeMap.get(p.id);
      if (!node) continue;
      const sx = toScreenX(p.x);
      const sy = toScreenY(p.y);
      const sr = Math.max(4.5, p.radius * Math.min(1.35, Math.max(0.75, cam.scale)));
      if (sx + sr < -30 || sx - sr > w + 30 || sy + sr < -30 || sy - sr > h + 30) continue;

      const onPath = pathNodeSet.has(node.id);
      const isSelected = selectedNodeId === node.id || hoveredNodeRef.current === node.id;
      const isCenter = centerNodeId === node.id;
      const inFocus = focusNbrs.has(node.id);
      const highlighted = onPath || isSelected || isCenter || inFocus;
      const slot = clusters.find((c) => c.id === node.cluster_id)?.color_slot ?? (node.cluster_id === 0 ? 8 : 0);
      const color = node.kind === 'ghost' ? pal.edgeGhost : node.kind === 'tag' ? '#3f9d83' : pal.clusters[slot % pal.clusters.length];

      ctx.save();
      ctx.globalAlpha = dimMode ? (highlighted ? 1 : 0.16) : 1;

      if (onPath || isSelected || isCenter) {
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 4.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.accentSoft;
        ctx.fill();
      } else if (node.is_hub) {
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 2.8, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(color, 0.55);
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }

      if (node.kind === 'tag') {
        ctx.beginPath();
        ctx.moveTo(sx, sy - sr);
        ctx.lineTo(sx + sr, sy);
        ctx.lineTo(sx, sy + sr);
        ctx.lineTo(sx - sr, sy);
        ctx.closePath();
        ctx.fillStyle = hexToRgba(color, 0.92);
        ctx.fill();
      } else if (node.kind === 'ghost') {
        const gr = Math.max(5.5, sr);
        ctx.beginPath();
        ctx.arc(sx, sy, gr, 0, Math.PI * 2);
        ctx.fillStyle = pal.bg;
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 2.5]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fillStyle = isCenter ? pal.accent : color;
        ctx.fill();
        ctx.strokeStyle = pal.bg;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Screen-space LOD & width-clamped, collision-culled labels
    const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    if (showLabels) {
      const topHubIds = new Set(
        [...nodes]
          .filter((n) => n.kind === 'note')
          .sort((a, b) =>
            weightMode === 'in_degree'
              ? b.in_degree - a.in_degree
              : weightMode === 'betweenness'
                ? b.betweenness - a.betweenness
                : b.pagerank - a.pagerank,
          )
          .slice(0, 12)
          .map((n) => n.id),
      );
      const priority = [...positions].sort((a, b) => {
        const score = (id: string) => {
          if (id === selectedNodeId || id === hoveredNodeRef.current) return 1000;
          if (id === centerNodeId) return 950;
          if (pathNodeSet.has(id)) return 900;
          if (focusNbrs.has(id)) return 800;
          const n = nodeMap.get(id);
          if (!n) return 0;
          if (n.kind === 'ghost') return 600;
          if (n.is_hub) return 500 + n.pagerank * 10;
          return (n.kind === 'note' ? 100 : 40) + n.pagerank * 10;
        };
        return score(b.id) - score(a.id);
      });

      const maxLabelW = compact ? Math.max(58, Math.min(82, w * 0.34)) : 168;
      const truncateToWidth = (text: string, maxW: number): string => {
        if (ctx.measureText(text).width <= maxW) return text;
        let lo = 1;
        let hi = text.length;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxW) lo = mid;
          else hi = mid - 1;
        }
        return `${text.slice(0, lo)}…`;
      };

      for (const p of priority) {
        const node = nodeMap.get(p.id);
        if (!node) continue;
        const isActiveFocus =
          node.id === selectedNodeId ||
          node.id === hoveredNodeRef.current ||
          node.id === centerNodeId ||
          pathNodeSet.has(node.id);
        const focusedNbr = Boolean(focusId && focusNbrs.has(node.id));
        const mandatory =
          isActiveFocus ||
          (!dimMode && node.kind === 'ghost') ||
          (compact && focusNbrs.size <= 16);
        if (!mandatory && !focusedNbr) {
          if (cam.scale < 0.48 && !topHubIds.has(node.id)) continue;
          if (cam.scale < 0.68 && !node.is_hub && !topHubIds.has(node.id)) continue;
        }

        const sx = toScreenX(p.x);
        const sy = toScreenY(p.y);
        const sr = Math.max(4.5, p.radius * Math.min(1.35, Math.max(0.75, cam.scale)));
        if (sx < -40 || sx > w + 40 || sy < -20 || sy > h + 20) continue;

        ctx.font = `${isActiveFocus || node.is_hub ? '600' : '400'} ${compact ? 11 : 11.5}px system-ui, "Segoe UI", "Microsoft YaHei", sans-serif`;
        const label = truncateToWidth(node.title, maxLabelW);
        const tw = ctx.measureText(label).width;
        // Clamp label box strictly inside viewport bounds so narrow panels never clip characters.
        const rawLx = sx - tw / 2;
        const lx = Math.max(6, Math.min(w - tw - 6, rawLx));
        const ly = sy + sr + 5;
        const box = { x1: lx - 3, y1: ly - 1, x2: lx + tw + 3, y2: ly + 15 };
        const collides =
          !mandatory &&
          placed.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));
        if (collides) continue;
        placed.push(box);

        ctx.save();
        ctx.globalAlpha = dimMode ? (isActiveFocus || focusedNbr ? 1 : 0.16) : 0.96;
        ctx.fillStyle = hexToRgba(pal.bg, 0.86);
        ctx.fillRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle =
          node.kind === 'ghost'
            ? pal.edgeGhost
            : node.id === centerNodeId || node.id === selectedNodeId
              ? pal.accent
              : pal.text;
        ctx.fillText(label, lx, ly + 1);
        ctx.restore();
      }
    }

    // 5. Midpoint semantic relation pills rendered on top with collision avoidance/nudging against placed labels
    const pillOrder = pendingPills.sort((a, b) => Number(b.onPath || b.isSelected) - Number(a.onPath || a.isSelected));
    const overlapsAny = (box: { x1: number; y1: number; x2: number; y2: number }) =>
      placed.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));
    for (const pill of pillOrder) {
      ctx.save();
      ctx.font = '500 10px system-ui, "Segoe UI", "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(pill.label).width;
      const pw = tw + 8;
      const ph = 15;
      let drawX = pill.mx;
      let drawY = pill.my;
      let pbox = { x1: drawX - pw / 2, y1: drawY - ph / 2, x2: drawX + pw / 2, y2: drawY + ph / 2 };
      if (overlapsAny(pbox)) {
        const offsets: Array<[number, number]> = [
          [0, -18],
          [0, 18],
          [0, -32],
          [0, 32],
          [28, -16],
          [-28, -16],
        ];
        let foundSpot = false;
        for (const [ox, oy] of offsets) {
          const cand = {
            x1: pill.mx + ox - pw / 2,
            y1: pill.my + oy - ph / 2,
            x2: pill.mx + ox + pw / 2,
            y2: pill.my + oy + ph / 2,
          };
          if (!overlapsAny(cand) && cand.x1 >= 4 && cand.x2 <= w - 4 && cand.y1 >= 4 && cand.y2 <= h - 4) {
            drawX = pill.mx + ox;
            drawY = pill.my + oy;
            pbox = cand;
            foundSpot = true;
            break;
          }
        }
        if (!foundSpot && !pill.onPath && !pill.isSelected) {
          ctx.restore();
          continue;
        }
      }
      placed.push(pbox);
      ctx.globalAlpha = dimMode ? (pill.highlighted ? 0.98 : 0.12) : 0.96;
      drawRoundRect(ctx, pbox.x1, pbox.y1, pw, ph, 4);
      ctx.fillStyle = pal.bg;
      ctx.fill();
      ctx.strokeStyle = hexToRgba(pill.stroke, 0.85);
      ctx.lineWidth = pill.onPath || pill.isSelected ? 1.2 : 0.9;
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = pill.onPath || pill.isSelected ? pal.accent : pal.edgeRelation;
      ctx.fillText(pill.label, drawX, drawY + 0.5);
      ctx.restore();
    }
  };

  // Hit testing in screen coordinates
  const hitTest = (clientX: number, clientY: number): { node: GraphNodeDto | null; edge: GraphEdgeDto | null } => {
    const canvas = canvasRef.current;
    if (!canvas) return { node: null, edge: null };
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const w = rect.width;
    const h = rect.height;
    const cam = camRef.current;
    const { nodes, edges, positions } = propsRef.current;
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const posMap = new Map(positions.map((p) => [p.id, p]));

    for (let i = positions.length - 1; i >= 0; i--) {
      const p = positions[i];
      const sx = (p.x - cam.x) * cam.scale + w / 2;
      const sy = (p.y - cam.y) * cam.scale + h / 2;
      const hitR = Math.max(9, p.radius * Math.min(1.35, Math.max(0.75, cam.scale)) + 4);
      if (Math.hypot(mx - sx, my - sy) <= hitR) {
        return { node: nodeMap.get(p.id) ?? null, edge: null };
      }
    }

    const pairCount = new Map<string, number>();
    for (const e of edges) {
      const k = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      pairCount.set(k, (pairCount.get(k) ?? 0) + 1);
    }
    const pairSeen = new Map<string, number>();
    for (const e of edges) {
      const sp = posMap.get(e.source);
      const tp = posMap.get(e.target);
      if (!sp || !tp) continue;
      const x0 = (sp.x - cam.x) * cam.scale + w / 2;
      const y0 = (sp.y - cam.y) * cam.scale + h / 2;
      const x1 = (tp.x - cam.x) * cam.scale + w / 2;
      const y1 = (tp.y - cam.y) * cam.scale + h / 2;
      const k = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      const multi = pairCount.get(k) ?? 1;
      const idx = pairSeen.get(k) ?? 0;
      pairSeen.set(k, idx + 1);
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.max(1, Math.hypot(dx, dy));
      const bend = multi > 1 ? ((idx % 2 === 0 ? 1 : -1) * (16 + Math.floor(idx / 2) * 14)) : 0;
      const cx = (x0 + x1) / 2 + (-dy / len) * bend;
      const cy = (y0 + y1) / 2 + (dx / len) * bend;
      if (distToQuadCurve(mx, my, x0, y0, cx, cy, x1, y1) < 7) {
        return { node: null, edge: e };
      }
    }
    return { node: null, edge: null };
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => scheduleDraw());
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scheduleDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    props.nodes,
    props.edges,
    props.positions,
    props.showLabels,
    props.showHulls,
    props.showRelationLabels,
    props.selectedNodeId,
    props.selectedEdgeId,
    props.centerNodeId,
    props.activePath,
    props.themeKey,
    props.weightMode,
  ]);

  useEffect(() => {
    fitToView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.resetNonce, props.positions.length === 0]);

  useEffect(() => {
    if (props.focusNodeId) {
      const p = propsRef.current.positions.find((x) => x.id === props.focusNodeId);
      if (p) {
        camRef.current = { x: p.x, y: p.y, scale: Math.max(1.05, camRef.current.scale) };
        scheduleDraw();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focusNodeId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let mode: 'none' | 'pan' | 'drag' = 'none';
    let dragNode: PositionedNode | null = null;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let startCamX = 0;
    let startCamY = 0;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;
      const cam = camRef.current;
      const wx = cam.x + mx / cam.scale;
      const wy = cam.y + my / cam.scale;
      const factor = Math.exp(-e.deltaY * 0.0014);
      const nextScale = Math.max(0.18, Math.min(3.6, cam.scale * factor));
      camRef.current = {
        x: wx - mx / nextScale,
        y: wy - my / nextScale,
        scale: nextScale,
      };
      scheduleDraw();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      moved = false;
      const hit = hitTest(e.clientX, e.clientY);
      if (hit.node) {
        const p = propsRef.current.positions.find((x) => x.id === hit.node!.id) ?? null;
        if (p) {
          mode = 'drag';
          dragNode = p;
          canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
      mode = 'pan';
      startCamX = camRef.current.x;
      startCamY = camRef.current.y;
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (mode === 'drag' && dragNode) {
        if (Math.hypot(dx, dy) > 3) moved = true;
        if (moved) {
          const rect = canvas.getBoundingClientRect();
          const cam = camRef.current;
          const wx = cam.x + (e.clientX - rect.left - rect.width / 2) / cam.scale;
          const wy = cam.y + (e.clientY - rect.top - rect.height / 2) / cam.scale;
          dragNode.x = wx;
          dragNode.y = wy;
          dragNode.fx = wx;
          dragNode.fy = wy;
          propsRef.current.onNodeMoved?.(dragNode.id, wx, wy, wx, wy);
          scheduleDraw();
        }
        return;
      }
      if (mode === 'pan') {
        if (Math.hypot(dx, dy) > 3) moved = true;
        camRef.current = {
          ...camRef.current,
          x: startCamX - dx / camRef.current.scale,
          y: startCamY - dy / camRef.current.scale,
        };
        scheduleDraw();
        return;
      }
      const hit = hitTest(e.clientX, e.clientY);
      const nextNode = hit.node?.id ?? null;
      const nextEdge = hit.edge?.id ?? null;
      canvas.style.cursor = nextNode || nextEdge ? 'pointer' : 'grab';
      if (hoveredNodeRef.current !== nextNode || hoveredEdgeRef.current !== nextEdge) {
        hoveredNodeRef.current = nextNode;
        hoveredEdgeRef.current = nextEdge;
        scheduleDraw();
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (mode === 'none') return;
      const wasMoved = moved;
      mode = 'none';
      dragNode = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (!wasMoved) {
        const hit = hitTest(e.clientX, e.clientY);
        if (hit.node) {
          propsRef.current.onSelectNode(hit.node);
          propsRef.current.onSelectEdge(null);
        } else if (hit.edge) {
          propsRef.current.onSelectEdge(hit.edge);
          propsRef.current.onSelectNode(null);
        } else {
          propsRef.current.onSelectNode(null);
          propsRef.current.onSelectEdge(null);
        }
      }
    };

    const onDoubleClick = (e: MouseEvent) => {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit.node) {
        propsRef.current.onOpenNode(hit.node);
      }
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('dblclick', onDoubleClick);
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden select-none">
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
