import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { t } from '../../i18n';
import { api, hasBackend } from '../../lib/ipc';
import {
  DEFAULT_GRAPH_SCOPE,
  isApiError,
  type EvolutionAction,
  type GraphEdgeDto,
  type GraphHealthReport,
  type GraphLayoutMode,
  type GraphNodeDto,
  type GraphPathResult,
  type GraphPayload,
  type GraphScope,
  type GraphSuggestionsBundle,
  type GraphViewPreset,
  type GraphWeightMode,
  type Span,
} from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import {
  computeClusterForceLayout,
  computeLayeredDagLayout,
  type PositionedNode,
} from './forceLayout';
import { GraphCanvas } from './GraphCanvas';
import { buildGraphSvgString, renderSvgToPngBlob } from './graphExport';
import { GraphInspectorDrawer } from './GraphInspectorDrawer';
import { GraphToolbar } from './GraphToolbar';

interface GraphViewProps {
  initialHealthOpen?: boolean;
}

export function GraphView({ initialHealthOpen = false }: GraphViewProps) {
  const lang = useAppStore((s) => s.settings.language);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const tree = useAppStore((s) => s.tree);
  const databases = useAppStore((s) => s.databases);
  const tags = useAppStore((s) => s.tags);
  const dbRefreshTick = useAppStore((s) => s.dbRefreshTick);
  const openNote = useAppStore((s) => s.openNote);
  const createNote = useAppStore((s) => s.createNote);
  const pushToast = useAppStore((s) => s.pushToast);

  const [layout, setLayout] = useState<GraphLayoutMode>('cluster_force');
  const [weightMode, setWeightMode] = useState<GraphWeightMode>('pagerank');
  const [scope, setScope] = useState<GraphScope>(DEFAULT_GRAPH_SCOPE);
  const [showLabels, setShowLabels] = useState(true);
  const [showHulls, setShowHulls] = useState(true);
  const [healthOpen, setHealthOpen] = useState(initialHealthOpen);
  const [payload, setPayload] = useState<GraphPayload | null>(null);
  const [positions, setPositions] = useState<PositionedNode[]>([]);
  const [presets, setPresets] = useState<GraphViewPreset[]>([]);
  const [health, setHealth] = useState<GraphHealthReport | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNodeDto | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<GraphEdgeDto | null>(null);
  const [suggestions, setSuggestions] = useState<GraphSuggestionsBundle | null>(null);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [resetNonce, setResetNonce] = useState(0);

  // Path explorer state
  const [pathFrom, setPathFrom] = useState('');
  const [pathTo, setPathTo] = useState('');
  const [pathDirected, setPathDirected] = useState(false);
  const [paths, setPaths] = useState<GraphPathResult[]>([]);
  const [activePathIdx, setActivePathIdx] = useState(0);

  // Evolution replay state (chronological playback by node mtime_ms)
  const [replayOpen, setReplayOpen] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replayIdx, setReplayIdx] = useState<number>(0);

  // Preserve pinned/dragged node positions across hot refreshes so canvas never jumps.
  const posCacheRef = useRef<Map<string, { x: number; y: number; fx?: number | null; fy?: number | null }>>(
    new Map(),
  );
  const layoutKeyRef = useRef('');

  const loadGraph = useCallback(async () => {
    try {
      const res = await api.graphQuery(scope);
      setPayload(res);
      setSelectedNode((prev) => (prev ? res.nodes.find((n) => n.id === prev.id) ?? null : null));
      setSelectedEdge((prev) => (prev ? res.edges.find((e) => e.id === prev.id) ?? null : null));
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  }, [scope, pushToast]);

  const loadPresets = useCallback(async () => {
    try {
      const list = await api.graphListPresets();
      setPresets(list ?? []);
    } catch {
      setPresets([]);
    }
  }, []);

  const loadHealth = useCallback(async () => {
    try {
      const report = await api.graphHealth();
      setHealth(report);
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  }, [pushToast]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, dbRefreshTick]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  useEffect(() => {
    if (healthOpen) {
      void loadHealth();
    }
  }, [healthOpen, dbRefreshTick, loadHealth]);

  // Recompute positions when payload, layout, or weight mode changes.
  useEffect(() => {
    if (!payload) return;
    const layoutModeKey = `${layout}:${weightMode}`;
    const reuse = layout === 'cluster_force' && layoutKeyRef.current === layoutModeKey ? posCacheRef.current : undefined;
    layoutKeyRef.current = layoutModeKey;

    let nextPos: PositionedNode[];
    if (layout === 'layered_dag') {
      nextPos = computeLayeredDagLayout(payload.nodes, payload.edges, weightMode);
    } else {
      nextPos = computeClusterForceLayout(payload.nodes, payload.edges, payload.clusters, weightMode, reuse);
    }
    const nextCache = new Map<string, { x: number; y: number; fx?: number | null; fy?: number | null }>();
    for (const p of nextPos) {
      nextCache.set(p.id, { x: p.x, y: p.y, fx: p.fx ?? null, fy: p.fy ?? null });
    }
    posCacheRef.current = nextCache;
    setPositions(nextPos);
    if (!reuse) {
      setResetNonce((n) => n + 1);
    }
  }, [payload, layout, weightMode]);

  // Fetch suggestions whenever a real note node is selected.
  useEffect(() => {
    if (!selectedNode || selectedNode.kind !== 'note' || !selectedNode.rel_path) {
      setSuggestions(null);
      return;
    }
    let cancelled = false;
    setLoadingSuggestions(true);
    api
      .graphSuggestions(selectedNode.rel_path, 8)
      .then((res) => {
        if (!cancelled) setSuggestions(res);
      })
      .catch(() => {
        if (!cancelled) setSuggestions(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingSuggestions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedNode, dbRefreshTick]);

  const allNoteNodes = useMemo(
    () => (payload?.nodes ?? []).filter((n) => n.kind === 'note').sort((a, b) => a.title.localeCompare(b.title)),
    [payload],
  );

  const runPathSearch = async () => {
    if (!pathFrom || !pathTo) return;
    try {
      const res = await api.graphFindPaths(pathFrom, pathTo, pathDirected, 6);
      setPaths(res ?? []);
      setActivePathIdx(0);
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  };

  const replayDates = useMemo(() => {
    const uniq = new Set<string>();
    for (const n of payload?.nodes ?? []) {
      if (n.kind === 'note' && n.mtime_ms > 0) {
        const d = new Date(n.mtime_ms);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        uniq.add(key);
      }
    }
    return Array.from(uniq).sort();
  }, [payload]);

  useEffect(() => {
    if (replayDates.length > 0 && replayIdx >= replayDates.length) {
      setReplayIdx(replayDates.length - 1);
    }
  }, [replayDates.length, replayIdx]);

  useEffect(() => {
    if (!replayOpen || !replayPlaying || replayDates.length <= 1) return;
    const timer = window.setInterval(() => {
      setReplayIdx((cur) => {
        if (cur >= replayDates.length - 1) {
          setReplayPlaying(false);
          return cur;
        }
        return cur + 1;
      });
    }, 650);
    return () => window.clearInterval(timer);
  }, [replayOpen, replayPlaying, replayDates.length]);

  const { visibleNodes, visibleEdges } = useMemo(() => {
    const allN = payload?.nodes ?? [];
    const allE = payload?.edges ?? [];
    if (!replayOpen || replayDates.length === 0) {
      return { visibleNodes: allN, visibleEdges: allE };
    }
    const cutoff = replayDates[Math.min(replayIdx, replayDates.length - 1)];
    const keepIds = new Set<string>();
    const keptNotes = allN.filter((n) => {
      if (n.kind !== 'note') return false;
      if (n.mtime_ms <= 0) return true;
      const d = new Date(n.mtime_ms);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return key <= cutoff;
    });
    for (const n of keptNotes) keepIds.add(n.id);
    const keptEdges = allE.filter((e) => keepIds.has(e.source) && keepIds.has(e.target));
    return { visibleNodes: keptNotes, visibleEdges: keptEdges };
  }, [payload, replayOpen, replayDates, replayIdx]);

  const handleInsertLink = async (
    srcRelPath: string,
    targetRelPath: string,
    bodySpan?: Span | null,
    expectedMatched?: string | null,
  ) => {
    const beforeScore = health?.health_score;
    try {
      await api.graphInsertWikilink(srcRelPath, targetRelPath, bodySpan ?? null, expectedMatched ?? null, null);
      await loadGraph();
      if (selectedNode?.rel_path) {
        const sug = await api.graphSuggestions(selectedNode.rel_path, 8);
        setSuggestions(sug);
      }
      if (healthOpen) {
        const nextHealth = await api.graphHealth();
        setHealth(nextHealth);
        if (beforeScore !== undefined && nextHealth.health_score !== undefined) {
          const delta = nextHealth.health_score - beforeScore;
          pushToast(
            'success',
            `已无损插入双链 · 健康分 ${beforeScore} → ${nextHealth.health_score}（${delta >= 0 ? `+${delta}` : delta}）`,
          );
          return;
        }
      }
      pushToast('success', '已无损插入双链并更新图谱');
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  };

  const handleApplyEvolutionAction = async (action: EvolutionAction) => {
    const beforeScore = health?.health_score;
    if (action.action_kind === 'link_semantic' && action.src_rel_path && action.target_rel_path) {
      await handleInsertLink(action.src_rel_path, action.target_rel_path, null, null);
      return;
    }
    if (action.action_kind === 'create_ghost') {
      await createNote(action.target_title);
      await loadGraph();
      const nextHealth = await api.graphHealth();
      setHealth(nextHealth);
      if (beforeScore !== undefined && nextHealth.health_score !== undefined) {
        const delta = nextHealth.health_score - beforeScore;
        pushToast(
          'success',
          `已创建「${action.target_title}」· 健康分 ${beforeScore} → ${nextHealth.health_score}（${delta >= 0 ? `+${delta}` : delta}）`,
        );
      }
      return;
    }
    if (action.src_rel_path) {
      await openNote(action.src_rel_path);
    }
  };

  const handleExportSvg = async () => {
    if (!payload) return;
    const svg = buildGraphSvgString(visibleNodes, visibleEdges, positions, resolvedTheme);
    try {
      if (hasBackend()) {
        const b64 = btoa(unescape(encodeURIComponent(svg)));
        const dest = await api.dialogSaveFile('yundian-graph.svg', b64, 'svg');
        if (dest) pushToast('success', `已导出 SVG: ${dest}`);
      } else {
        const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'yundian-graph.svg';
        a.click();
        URL.revokeObjectURL(url);
        pushToast('success', '已导出 SVG 矢量图');
      }
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const handleExportPng = async () => {
    if (!payload) return;
    try {
      const svg = buildGraphSvgString(visibleNodes, visibleEdges, positions, resolvedTheme);
      const blob = await renderSvgToPngBlob(svg, 2);
      if (hasBackend()) {
        const buf = new Uint8Array(await blob.arrayBuffer());
        let binary = '';
        for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
        const dest = await api.dialogSaveFile('yundian-graph.png', btoa(binary), 'png');
        if (dest) pushToast('success', `已导出 PNG: ${dest}`);
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'yundian-graph.png';
        a.click();
        URL.revokeObjectURL(url);
        pushToast('success', '已导出 PNG 图片');
      }
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const handleCreateGhost = async (title: string) => {
    const clean = title.trim();
    if (!clean) return;
    await createNote(clean);
    await loadGraph();
    if (healthOpen) await loadHealth();
  };

  const handleSavePreset = async (name: string) => {
    try {
      const list = await api.graphSavePreset({
        id: '',
        name,
        layout,
        weight_mode: weightMode,
        scope,
        show_labels: showLabels,
      });
      setPresets(list ?? []);
      pushToast('success', `已保存视图「${name}」到 .yundian/graph-views.yaml`);
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  };

  const handleDeletePreset = async (id: string) => {
    try {
      const list = await api.graphDeletePreset(id);
      setPresets(list ?? []);
    } catch (e) {
      pushToast('error', isApiError(e) ? e.message : String(e));
    }
  };

  const applyPreset = (p: GraphViewPreset) => {
    setLayout(p.layout);
    setWeightMode(p.weight_mode);
    setScope(p.scope);
    setShowLabels(p.show_labels);
  };

  const activePath = layout === 'path_explorer' ? paths[activePathIdx] ?? null : null;

  return (
    <div className="flex flex-col h-full w-full min-h-0 overflow-hidden bg-[var(--bg-canvas)]">
      <GraphToolbar
        layout={layout}
        onChangeLayout={(m) => {
          setLayout(m);
          if (m === 'path_explorer') setHealthOpen(false);
        }}
        weightMode={weightMode}
        onChangeWeightMode={setWeightMode}
        scope={scope}
        onChangeScope={setScope}
        availableRelationKeys={payload?.stats?.available_relation_keys ?? []}
        showLabels={showLabels}
        onToggleLabels={() => setShowLabels((v) => !v)}
        showHulls={showHulls}
        onToggleHulls={() => setShowHulls((v) => !v)}
        healthOpen={healthOpen}
        onToggleHealth={() => {
          setHealthOpen((v) => !v);
          if (!healthOpen && layout === 'path_explorer') setLayout('cluster_force');
        }}
        replayOpen={replayOpen}
        onToggleReplay={() => {
          setReplayOpen((prev) => {
            const next = !prev;
            if (next && replayDates.length > 0) setReplayIdx(replayDates.length - 1);
            setReplayPlaying(false);
            return next;
          });
        }}
        onExportSvg={() => void handleExportSvg()}
        onExportPng={() => void handleExportPng()}
        onResetView={() => {
          posCacheRef.current.clear();
          layoutKeyRef.current = '';
          setResetNonce((n) => n + 1);
        }}
        presets={presets}
        onApplyPreset={applyPreset}
        onSavePreset={(name) => void handleSavePreset(name)}
        onDeletePreset={(id) => void handleDeletePreset(id)}
        tree={tree}
        databases={databases}
        tags={tags}
      />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="relative flex-1 min-w-0 min-h-0">
          {payload && payload.nodes.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
              {t(lang, 'graphNoData')}
            </div>
          ) : (
            <GraphCanvas
              nodes={visibleNodes}
              edges={visibleEdges}
              clusters={payload?.clusters ?? []}
              positions={positions}
              weightMode={weightMode}
              showLabels={showLabels}
              showHulls={showHulls && layout === 'cluster_force'}
              showRelationLabels
              selectedNodeId={selectedNode?.id ?? null}
              selectedEdgeId={selectedEdge?.id ?? null}
              activePath={activePath}
              themeKey={resolvedTheme}
              resetNonce={resetNonce}
              onSelectNode={setSelectedNode}
              onSelectEdge={setSelectedEdge}
              onOpenNode={(n) => {
                if (n.kind === 'ghost') {
                  void handleCreateGhost(n.title);
                } else if (n.rel_path) {
                  void openNote(n.rel_path);
                }
              }}
              onNodeMoved={(id, x, y, fx, fy) => {
                posCacheRef.current.set(id, { x, y, fx, fy });
              }}
            />
          )}

          {/* Subtle Graph Telemetry Pill */}
          {payload && (
            <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 px-3 py-1 text-[11px] font-mono text-[var(--text-muted)] backdrop-blur-sm">
              <span>{visibleNodes.filter((n) => n.kind === 'note').length} 笔记</span>
              <span>{visibleEdges.length} 连边</span>
              <span>{payload.clusters.filter((c) => c.id !== 0).length} 簇</span>
              {payload.stats.orphan_count > 0 && (
                <span>{payload.stats.orphan_count} 孤岛</span>
              )}
              {payload.stats.ghost_count > 0 && (
                <span className="text-[var(--warning)]">{payload.stats.ghost_count} 缺口</span>
              )}
              <span>{payload.stats.compute_ms}ms</span>
            </div>
          )}

          {/* Chronological Evolution Replay Scrubber */}
          {replayOpen && replayDates.length > 0 && (
            <div
              data-testid="graph-replay-bar"
              className="absolute bottom-3 right-3 flex items-center gap-2.5 rounded-full border border-[var(--accent-border)] bg-[var(--bg-surface)]/95 px-3 py-1.5 text-xs shadow-[var(--shadow-md)] backdrop-blur-sm"
            >
              <button
                type="button"
                data-testid="graph-replay-play"
                onClick={() => {
                  if (replayIdx >= replayDates.length - 1) setReplayIdx(0);
                  setReplayPlaying((p) => !p);
                }}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--text-inverse)] cursor-pointer shrink-0"
                aria-label={replayPlaying ? 'Pause' : 'Play'}
              >
                {replayPlaying ? <Pause size={11} /> : <Play size={11} />}
              </button>
              <input
                type="range"
                min={0}
                max={Math.max(0, replayDates.length - 1)}
                value={Math.min(replayIdx, replayDates.length - 1)}
                onChange={(e) => {
                  setReplayPlaying(false);
                  setReplayIdx(Number(e.target.value));
                }}
                className="w-36 accent-[var(--accent)] cursor-pointer"
              />
              <span className="font-mono text-[11px] text-[var(--text-primary)] whitespace-nowrap">
                {replayDates[Math.min(replayIdx, replayDates.length - 1)]}
              </span>
            </div>
          )}
        </div>

        <GraphInspectorDrawer
          layout={layout}
          healthOpen={healthOpen}
          onCloseHealth={() => setHealthOpen(false)}
          onClosePath={() => setLayout('cluster_force')}
          allNoteNodes={allNoteNodes}
          selectedNode={selectedNode}
          selectedEdge={selectedEdge}
          suggestions={suggestions}
          loadingSuggestions={loadingSuggestions}
          health={health}
          pathFrom={pathFrom}
          pathTo={pathTo}
          pathDirected={pathDirected}
          paths={paths}
          activePathIdx={activePathIdx}
          onChangePathFrom={setPathFrom}
          onChangePathTo={setPathTo}
          onTogglePathDirected={() => setPathDirected((d) => !d)}
          onSelectPathIdx={setActivePathIdx}
          onRunPathSearch={() => void runPathSearch()}
          onOpenNote={(rel) => void openNote(rel)}
          onCreateGhostNote={(title) => void handleCreateGhost(title)}
          onOpenLocalCenter={(rel) => {
            setPathFrom(rel);
            setLayout('path_explorer');
            setHealthOpen(false);
          }}
          onExcludeHub={(rel) => {
            setScope((s) => ({
              ...s,
              excluded_hubs: s.excluded_hubs.includes(rel)
                ? s.excluded_hubs
                : [...s.excluded_hubs, rel],
            }));
            setSelectedNode(null);
          }}
          onInsertLink={(src, dst, sp, matched) => void handleInsertLink(src, dst, sp, matched)}
          onApplyEvolutionAction={(act) => void handleApplyEvolutionAction(act)}
        />
      </div>
    </div>
  );
}
