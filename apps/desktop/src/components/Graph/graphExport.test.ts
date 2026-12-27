import { describe, expect, it } from 'vitest';
import { buildGraphSvgString } from './graphExport';
import type { GraphEdgeDto, GraphNodeDto } from '../../lib/types';
import type { PositionedNode } from './forceLayout';

describe('graphExport', () => {
  it('builds XSS-safe SVG with semantic dashed edges and hollow ghost rings', () => {
    const nodes: GraphNodeDto[] = [
      {
        id: 'note:1',
        kind: 'note',
        rel_path: 'A.md',
        title: 'Note <script>x</script>',
        tags: [],
        in_degree: 1,
        out_degree: 1,
        embed_count: 0,
        pagerank: 0.5,
        betweenness: 0,
        quality_score: 1,
        cluster_id: 0,
        is_orphan: false,
        is_hub: false,
        excerpt: '',
        mtime_ms: 1000,
      },
      {
        id: 'ghost:1',
        kind: 'ghost',
        rel_path: null,
        title: 'Future Concept',
        tags: [],
        in_degree: 1,
        out_degree: 0,
        embed_count: 0,
        pagerank: 0,
        betweenness: 0,
        quality_score: 1,
        cluster_id: 0,
        is_orphan: false,
        is_hub: false,
        excerpt: '',
        mtime_ms: 0,
      },
    ];
    const edges: GraphEdgeDto[] = [
      {
        id: 'e1',
        source: 'note:1',
        target: 'ghost:1',
        kind: 'semantic',
        label: '42%',
        weight: 1,
        contexts: [],
      },
    ];
    const positions: PositionedNode[] = [
      { id: 'note:1', x: 0, y: 0, radius: 10, clusterId: 0 },
      { id: 'ghost:1', x: 120, y: 40, radius: 6, clusterId: 0 },
    ];
    const svg = buildGraphSvgString(nodes, edges, positions, 'dark');
    expect(svg).toContain('Note &lt;script&gt;x&lt;/script&gt;');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('stroke-dasharray="5 4"');
    expect(svg).toContain('stroke-dasharray="2.5 2"');
  });
});
