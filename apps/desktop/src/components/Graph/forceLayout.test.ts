import { describe, expect, it } from 'vitest';
import type { GraphClusterDto, GraphEdgeDto, GraphNodeDto } from '../../lib/types';
import {
  computeClusterForceLayout,
  computeClusterHulls,
  computeLayeredDagLayout,
  computeNodeRadius,
  computeRadialEgoLayout,
} from './forceLayout';

function mkNode(id: string, cluster_id: number, pagerank = 1, in_degree = 1): GraphNodeDto {
  return {
    id,
    kind: 'note',
    rel_path: `${id}.md`,
    title: id,
    tags: [],
    folder: null,
    in_degree,
    out_degree: 1,
    embed_count: 0,
    pagerank,
    betweenness: 0.1,
    quality_score: 1,
    cluster_id,
    is_orphan: false,
    is_hub: pagerank >= 1.8,
    maturity: null,
    excerpt: '',
    mtime_ms: 0,
  };
}

function mkEdge(source: string, target: string): GraphEdgeDto {
  return {
    id: `${source}-${target}`,
    source,
    target,
    kind: 'wikilink',
    label: null,
    weight: 1,
    contexts: [],
  };
}

describe('graph forceLayout helpers', () => {
  it('produces finite settled positions and hulls for clustered force layout', () => {
    const nodes = [mkNode('A', 1, 2.0), mkNode('B', 1, 1.0), mkNode('C', 2, 1.5), mkNode('D', 2, 0.8)];
    const edges = [mkEdge('A', 'B'), mkEdge('C', 'D'), mkEdge('A', 'C')];
    const clusters: GraphClusterDto[] = [
      { id: 1, label: 'A', node_count: 2, top_hub_id: 'A', color_slot: 0 },
      { id: 2, label: 'C', node_count: 2, top_hub_id: 'C', color_slot: 1 },
    ];
    const pos = computeClusterForceLayout(nodes, edges, clusters, 'pagerank');
    expect(pos).toHaveLength(4);
    for (const p of pos) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
    const hulls = computeClusterHulls(pos, clusters);
    expect(hulls).toHaveLength(2);
    expect(computeNodeRadius(nodes[0], 'pagerank')).toBeGreaterThan(computeNodeRadius(nodes[3], 'pagerank'));
  });

  it('centers ego ring strictly by hop distance', () => {
    const nodes = [mkNode('center', 1), mkNode('h1', 1), mkNode('h2', 1)];
    const edges = [mkEdge('center', 'h1'), mkEdge('h1', 'h2')];
    const pos = computeRadialEgoLayout(nodes, edges, 'center', 'pagerank');
    const c = pos.find((p) => p.id === 'center')!;
    const h1 = pos.find((p) => p.id === 'h1')!;
    const h2 = pos.find((p) => p.id === 'h2')!;
    expect(c.x).toBe(0);
    expect(c.y).toBe(0);
    expect(Math.hypot(h1.x, h1.y)).toBeCloseTo(128, 1);
    expect(Math.hypot(h2.x, h2.y)).toBeCloseTo(230, 1);
  });

  it('handles cycles safely in layered DAG layout without infinite loops', () => {
    const nodes = [mkNode('X', 1, 1.5), mkNode('Y', 1, 1.0), mkNode('Z', 1, 0.8)];
    const edges = [mkEdge('X', 'Y'), mkEdge('Y', 'Z'), mkEdge('Z', 'X')];
    const pos = computeLayeredDagLayout(nodes, edges, 'pagerank');
    expect(pos).toHaveLength(3);
    for (const p of pos) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
  });
});
