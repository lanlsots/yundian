import { useEffect, useMemo, useState } from 'react';
import { Maximize2 } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import type { GraphEdgeDto, GraphNodeDto, GraphPayload } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { computeClusterForceLayout, computeRadialEgoLayout } from './forceLayout';
import { GraphCanvas } from './GraphCanvas';

export function LocalGraphPanel() {
  const lang = useAppStore((s) => s.settings.language);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const note = useAppStore((s) => s.activeNote);
  const dbRefreshTick = useAppStore((s) => s.dbRefreshTick);
  const openNote = useAppStore((s) => s.openNote);
  const createNote = useAppStore((s) => s.createNote);
  const openGraphTab = useAppStore((s) => s.openGraphTab);

  const [hops, setHops] = useState<1 | 2>(1);
  const [mode, setMode] = useState<'radial' | 'force'>('radial');
  const [payload, setPayload] = useState<GraphPayload | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeDto | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<GraphEdgeDto | null>(null);
  const [resetNonce, setResetNonce] = useState(0);

  useEffect(() => {
    if (!note) {
      setPayload(null);
      return;
    }
    let cancelled = false;
    api
      .graphLocal(note.relPath, hops, 'all', ['wikilink', 'embed', 'relation', 'unresolved'])
      .then((res) => {
        if (!cancelled) {
          setPayload(res);
          setSelectedEdge(null);
          setSelectedNode(null);
          setResetNonce((n) => n + 1);
        }
      })
      .catch(() => {
        if (!cancelled) setPayload(null);
      });
    return () => {
      cancelled = true;
    };
  }, [note?.relPath, hops, dbRefreshTick]);

  const centerId = useMemo(
    () => payload?.nodes.find((n) => n.rel_path === note?.relPath)?.id ?? null,
    [payload, note?.relPath],
  );

  const positions = useMemo(() => {
    if (!payload) return [];
    if (mode === 'radial' && centerId) {
      return computeRadialEgoLayout(payload.nodes, payload.edges, centerId, 'pagerank');
    }
    return computeClusterForceLayout(payload.nodes, payload.edges, payload.clusters, 'pagerank');
  }, [payload, mode, centerId]);

  if (!note) return null;

  return (
    <div className="flex flex-col h-full min-h-0 -m-3">
      <div className="flex items-center justify-between gap-1 px-2.5 py-1.5 border-b border-[var(--border-subtle)] text-[11px]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setHops(hops === 1 ? 2 : 1)}
            className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
          >
            {hops} 跳
          </button>
          <button
            type="button"
            onClick={() => setMode(mode === 'radial' ? 'force' : 'radial')}
            className="px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
          >
            {mode === 'radial' ? t(lang, 'graphRadial') : t(lang, 'graphForce')}
          </button>
        </div>
        <button
          type="button"
          onClick={() => openGraphTab()}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
          title={t(lang, 'expandFullGraph')}
        >
          <Maximize2 size={11} />
          <span>全屏</span>
        </button>
      </div>

      <div className="flex-1 min-h-[260px]">
        {payload && payload.nodes.length > 0 ? (
          <GraphCanvas
            nodes={payload.nodes}
            edges={payload.edges}
            clusters={payload.clusters}
            positions={positions}
            weightMode="pagerank"
            showLabels
            showHulls={false}
            showRelationLabels={hops === 1}
            selectedNodeId={selectedNode?.id ?? null}
            selectedEdgeId={selectedEdge?.id ?? null}
            centerNodeId={centerId}
            themeKey={resolvedTheme}
            compact
            resetNonce={resetNonce}
            onSelectNode={setSelectedNode}
            onSelectEdge={setSelectedEdge}
            onOpenNode={(n) => {
              if (n.kind === 'ghost') void createNote(n.title);
              else if (n.rel_path) void openNote(n.rel_path);
            }}
          />
        ) : (
          <div className="h-full flex items-center justify-center text-[11px] text-[var(--text-muted)] px-3 text-center">
            {t(lang, 'noBacklinks')}
          </div>
        )}
      </div>

      {!selectedNode && !selectedEdge && (
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5 text-[10px] text-[var(--text-muted)]">
          <span>● 笔记 · ◌ 缺口 · ╌ 语义</span>
          <span>双击跳转</span>
        </div>
      )}

      {(selectedNode || selectedEdge) && (
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-[11px] max-h-32 overflow-y-auto">
          {selectedEdge ? (
            <div className="space-y-1">
              <div className="font-medium text-[var(--accent)]">
                {selectedEdge.label || selectedEdge.kind}
              </div>
              {selectedEdge.contexts[0] && (
                <div className="text-[var(--text-muted)] line-clamp-3">
                  {selectedEdge.contexts[0].context}
                </div>
              )}
            </div>
          ) : selectedNode ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-primary)] truncate">{selectedNode.title}</span>
                {selectedNode.rel_path ? (
                  <button
                    type="button"
                    onClick={() => void openNote(selectedNode.rel_path!)}
                    className="text-[var(--accent)] shrink-0 cursor-pointer"
                  >
                    打开
                  </button>
                ) : selectedNode.kind === 'ghost' ? (
                  <button
                    type="button"
                    onClick={() => void createNote(selectedNode.title)}
                    className="text-[var(--warning)] shrink-0 cursor-pointer"
                  >
                    创建
                  </button>
                ) : null}
              </div>
              {selectedNode.excerpt && (
                <div className="text-[var(--text-muted)] line-clamp-2">{selectedNode.excerpt}</div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
