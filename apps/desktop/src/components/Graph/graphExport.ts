import { escapeHtml } from '../../lib/exportNote';
import type { GraphEdgeDto, GraphNodeDto } from '../../lib/types';
import type { PositionedNode } from './forceLayout';

const CLUSTER_LIGHT = ['#4f6ef7', '#1f8f7d', '#bf7424', '#964eb0', '#2d79b8', '#c05050', '#5f8b32', '#8d713e'];
const CLUSTER_DARK = ['#7c97ff', '#45b8a4', '#d99a54', '#c47fd9', '#5aa9e6', '#e07a7a', '#8cb85c', '#b89f6b'];

/** Generates a self-contained, XSS-safe vector SVG snapshot of the current knowledge graph. */
export function buildGraphSvgString(
  nodes: GraphNodeDto[],
  edges: GraphEdgeDto[],
  positions: PositionedNode[],
  theme: 'light' | 'dark',
): string {
  const posMap = new Map(positions.map((p) => [p.id, p]));
  const pts = nodes
    .map((n) => ({ node: n, pos: posMap.get(n.id) }))
    .filter((x): x is { node: GraphNodeDto; pos: PositionedNode } => Boolean(x.pos));

  if (pts.length === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"></svg>';
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { pos } of pts) {
    if (pos.x < minX) minX = pos.x;
    if (pos.y < minY) minY = pos.y;
    if (pos.x > maxX) maxX = pos.x;
    if (pos.y > maxY) maxY = pos.y;
  }
  const pad = 90;
  const vx = minX - pad;
  const vy = minY - pad;
  const vw = Math.max(400, maxX - minX + pad * 2);
  const vh = Math.max(300, maxY - minY + pad * 2);
  const bg = theme === 'dark' ? '#131316' : '#fcfcfd';
  const textCol = theme === 'dark' ? '#ececf1' : '#18181c';
  const palette = theme === 'dark' ? CLUSTER_DARK : CLUSTER_LIGHT;

  const edgeLines = edges
    .map((e) => {
      const a = posMap.get(e.source);
      const b = posMap.get(e.target);
      if (!a || !b) return '';
      const stroke =
        e.kind === 'relation'
          ? theme === 'dark' ? '#7c97ff' : '#4f6ef7'
          : e.kind === 'semantic'
            ? theme === 'dark' ? '#c084fc' : '#7e22ce'
            : e.kind === 'embed'
              ? theme === 'dark' ? '#45b8a4' : '#1f8f7d'
              : theme === 'dark' ? '#4a4a5b' : '#b8b8c6';
      const dash =
        e.kind === 'unresolved' || e.kind === 'semantic' ? ' stroke-dasharray="5 4"' : '';
      const opacity = e.kind === 'semantic' ? '0.68' : e.kind === 'unresolved' ? '0.5' : '0.7';
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${stroke}" stroke-width="${e.kind === 'relation' ? 1.8 : 1.2}" stroke-opacity="${opacity}"${dash} />`;
    })
    .filter(Boolean)
    .join('\n  ');

  const nodeEls = pts
    .map(({ node, pos }) => {
      const r =
        node.kind === 'ghost'
          ? 5.5
          : node.kind === 'tag'
            ? 5
            : Math.min(18, 6 + Math.sqrt(node.in_degree + node.out_degree + 1) * 2.2);
      const color =
        node.kind === 'ghost'
          ? theme === 'dark' ? '#9a9aab' : '#767684'
          : palette[node.cluster_id % palette.length];
      const circle =
        node.kind === 'ghost'
          ? `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${bg}" stroke="${color}" stroke-width="1.5" stroke-dasharray="2.5 2" />`
          : `<circle cx="${pos.x.toFixed(1)}" cy="${pos.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" stroke="${bg}" stroke-width="1.5" />`;
      const label = `<text x="${pos.x.toFixed(1)}" y="${(pos.y + r + 13).toFixed(1)}" text-anchor="middle" font-size="11" font-family="Inter, Segoe UI, Microsoft YaHei UI, sans-serif" fill="${textCol}">${escapeHtml(node.title)}</text>`;
      return `${circle}\n  ${label}`;
    })
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" width="${Math.round(vw)}" height="${Math.round(vh)}">
  <rect x="${vx.toFixed(1)}" y="${vy.toFixed(1)}" width="${vw.toFixed(1)}" height="${vh.toFixed(1)}" fill="${bg}" />
  ${edgeLines}
  ${nodeEls}
</svg>
`;
}

/** Rasterizes an SVG string into a PNG Blob using an offscreen HTML canvas. */
export function renderSvgToPngBlob(svg: string, scale = 2): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      try {
        const w = Math.min(4096, Math.max(800, Math.round(img.width * scale)));
        const h = Math.min(4096, Math.max(500, Math.round(img.height * scale)));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2D context unavailable');
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob((out) => {
          URL.revokeObjectURL(url);
          if (out) resolve(out);
          else reject(new Error('PNG encode failed'));
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('SVG rasterize failed'));
    };
    img.src = url;
  });
}
