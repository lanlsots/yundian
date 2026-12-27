import { useState } from 'react';
import {
  Activity,
  BookmarkPlus,
  ChevronDown,
  Download,
  History,
  Layers,
  Network,
  RotateCcw,
  Route,
  Tag,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n';
import type {
  DatabaseSummary,
  GraphEdgeKind,
  GraphLayoutMode,
  GraphScope,
  GraphViewPreset,
  GraphWeightMode,
  TagCount,
  TreeNode,
} from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';

interface GraphToolbarProps {
  layout: GraphLayoutMode;
  onChangeLayout: (mode: GraphLayoutMode) => void;
  weightMode: GraphWeightMode;
  onChangeWeightMode: (mode: GraphWeightMode) => void;
  scope: GraphScope;
  onChangeScope: (next: GraphScope) => void;
  availableRelationKeys: string[];
  showLabels: boolean;
  onToggleLabels: () => void;
  showHulls: boolean;
  onToggleHulls: () => void;
  healthOpen: boolean;
  onToggleHealth: () => void;
  replayOpen: boolean;
  onToggleReplay: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
  onResetView: () => void;
  presets: GraphViewPreset[];
  onApplyPreset: (p: GraphViewPreset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  tree: TreeNode[];
  databases: DatabaseSummary[];
  tags: TagCount[];
}

function collectFolders(nodes: TreeNode[], acc: string[] = []): string[] {
  for (const n of nodes) {
    if (n.kind === 'folder') {
      acc.push(n.rel_path);
      collectFolders(n.children, acc);
    }
  }
  return acc;
}

export function GraphToolbar(props: GraphToolbarProps) {
  const lang = useAppStore((s) => s.settings.language);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  const folders = collectFolders(props.tree);

  const toggleEdgeKind = (kind: GraphEdgeKind) => {
    const has = props.scope.edge_kinds.includes(kind);
    const nextKinds = has
      ? props.scope.edge_kinds.filter((k) => k !== kind)
      : [...props.scope.edge_kinds, kind];
    props.onChangeScope({
      ...props.scope,
      edge_kinds: nextKinds,
      include_ghosts: kind === 'unresolved' ? !has : props.scope.include_ghosts,
      include_tags: kind === 'tag' ? !has : props.scope.include_tags,
    });
  };

  const handleScopeSelect = (val: string) => {
    if (val === 'all') {
      props.onChangeScope({ ...props.scope, folder: null, db_rel_path: null, tags: [] });
    } else if (val.startsWith('folder:')) {
      props.onChangeScope({ ...props.scope, folder: val.slice(7), db_rel_path: null, tags: [] });
    } else if (val.startsWith('db:')) {
      props.onChangeScope({ ...props.scope, folder: null, db_rel_path: val.slice(3), tags: [] });
    } else if (val.startsWith('tag:')) {
      props.onChangeScope({ ...props.scope, folder: null, db_rel_path: null, tags: [val.slice(4)] });
    }
  };

  const scopeValue = props.scope.db_rel_path
    ? `db:${props.scope.db_rel_path}`
    : props.scope.folder
      ? `folder:${props.scope.folder}`
      : props.scope.tags.length > 0
        ? `tag:${props.scope.tags[0]}`
        : 'all';

  const commitPreset = () => {
    const name = presetName.trim();
    if (!name) return;
    props.onSavePreset(name);
    setPresetName('');
    setSavingPreset(false);
  };

  const edgePills: Array<{ kind: GraphEdgeKind; label: string }> = [
    { kind: 'wikilink', label: t(lang, 'graphEdgeWikilink') },
    { kind: 'embed', label: t(lang, 'graphEdgeEmbed') },
    { kind: 'relation', label: t(lang, 'graphEdgeRelation') },
    { kind: 'unresolved', label: t(lang, 'graphEdgeGhost') },
    { kind: 'semantic', label: lang === 'zh-CN' ? '语义相似' : 'Semantic' },
    { kind: 'tag', label: t(lang, 'graphEdgeTag') },
  ];

  return (
    <div className="flex flex-col border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] shrink-0">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-2">
        {/* Layout Switcher */}
        <div className="flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
          {(
            [
              { id: 'cluster_force', icon: Network, label: t(lang, 'graphCluster') },
              { id: 'layered_dag', icon: Layers, label: t(lang, 'graphDag') },
              { id: 'path_explorer', icon: Route, label: t(lang, 'graphPath') },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = props.layout === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => props.onChangeLayout(item.id)}
                className={`flex items-center gap-1 rounded px-2 py-1 text-[11.5px] font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Icon size={12} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Scope Selector */}
        <div className="relative flex items-center">
          <select
            aria-label="Graph Scope"
            value={scopeValue}
            onChange={(e) => handleScopeSelect(e.target.value)}
            className="h-7 appearance-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-2.5 pr-6 text-[11.5px] text-[var(--text-primary)] outline-none cursor-pointer hover:border-[var(--border-strong)]"
          >
            <option value="all">{t(lang, 'graphAllScope')}</option>
            {props.databases.length > 0 && (
              <optgroup label={t(lang, 'databases')}>
                {props.databases.map((db) => (
                  <option key={db.rel_path} value={`db:${db.rel_path}`}>
                    DB: {db.name}
                  </option>
                ))}
              </optgroup>
            )}
            {folders.length > 0 && (
              <optgroup label={t(lang, 'files')}>
                {folders.map((f) => (
                  <option key={f} value={`folder:${f}`}>
                    /{f}
                  </option>
                ))}
              </optgroup>
            )}
            {props.tags.length > 0 && (
              <optgroup label={t(lang, 'tags')}>
                {props.tags.slice(0, 20).map((tg) => (
                  <option key={tg.tag} value={`tag:${tg.tag}`}>
                    #{tg.tag} ({tg.count})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <ChevronDown size={12} className="pointer-events-none absolute right-2 text-[var(--text-muted)]" />
        </div>

        {/* Weight Selector */}
        <div className="relative flex items-center">
          <select
            aria-label="Node Weight"
            value={props.weightMode}
            onChange={(e) => props.onChangeWeightMode(e.target.value as GraphWeightMode)}
            className="h-7 appearance-none rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-2.5 pr-6 text-[11.5px] text-[var(--text-secondary)] outline-none cursor-pointer hover:border-[var(--border-strong)]"
          >
            <option value="pagerank">{t(lang, 'graphWeightPagerank')}</option>
            <option value="in_degree">{t(lang, 'graphWeightInDegree')}</option>
            <option value="betweenness">{t(lang, 'graphWeightBetweenness')}</option>
          </select>
          <ChevronDown size={12} className="pointer-events-none absolute right-2 text-[var(--text-muted)]" />
        </div>

        <div className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

        {/* Edge Kind Pills */}
        <div className="flex items-center gap-1 flex-wrap">
          {edgePills.map((ep) => {
            const on = props.scope.edge_kinds.includes(ep.kind);
            return (
              <button
                key={ep.kind}
                type="button"
                onClick={() => toggleEdgeKind(ep.kind)}
                className={`h-6 px-2 rounded-full text-[11px] border cursor-pointer transition-colors ${
                  on
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                {ep.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 min-w-2" />

        {/* Right Quick Controls */}
        <button
          type="button"
          onClick={() => props.onChangeScope({ ...props.scope, hide_orphans: !props.scope.hide_orphans })}
          className={`h-7 px-2 rounded-md text-[11.5px] border cursor-pointer ${
            props.scope.hide_orphans
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          {t(lang, 'graphHideOrphans')}
        </button>

        <button
          type="button"
          onClick={props.onToggleHulls}
          title="显示或隐藏社区聚类边界"
          className={`h-7 px-2 rounded-md text-[11.5px] border cursor-pointer ${
            props.showHulls
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          聚类圈
        </button>

        <button
          type="button"
          onClick={props.onToggleLabels}
          title="显示或隐藏节点标题"
          className={`h-7 px-2 rounded-md text-[11.5px] border cursor-pointer ${
            props.showLabels
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Tag size={12} />
        </button>

        <button
          type="button"
          onClick={props.onResetView}
          title={t(lang, 'graphResetView')}
          className="h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <RotateCcw size={12} />
        </button>

        <button
          type="button"
          onClick={props.onToggleHealth}
          className={`flex items-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] font-medium border cursor-pointer ${
            props.healthOpen
              ? 'border-[var(--warning)]/50 bg-[var(--warning-soft)] text-[var(--warning)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <Activity size={12} />
          <span>{t(lang, 'graphHealth')}</span>
        </button>

        <button
          type="button"
          data-testid="graph-replay-toggle"
          onClick={props.onToggleReplay}
          title={lang === 'zh-CN' ? '时间演化回放' : 'Evolution replay'}
          className={`flex items-center gap-1 h-7 px-2 rounded-md border text-[11.5px] cursor-pointer ${
            props.replayOpen
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <History size={12} />
          <span>{lang === 'zh-CN' ? '演化' : 'Replay'}</span>
        </button>

        <button
          type="button"
          data-testid="graph-export-svg"
          onClick={props.onExportSvg}
          title={lang === 'zh-CN' ? '导出 SVG 矢量图' : 'Export SVG'}
          className="flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] text-[11px] font-mono cursor-pointer"
        >
          <Download size={11} />
          <span>SVG</span>
        </button>
        <button
          type="button"
          data-testid="graph-export-png"
          onClick={props.onExportPng}
          title={lang === 'zh-CN' ? '导出高清 PNG 图片' : 'Export PNG'}
          className="flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] text-[11px] font-mono cursor-pointer"
        >
          <Download size={11} />
          <span>PNG</span>
        </button>

        {!savingPreset ? (
          <button
            type="button"
            onClick={() => setSavingPreset(true)}
            title={t(lang, 'graphSavePreset')}
            className="flex items-center gap-1 h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] text-[11.5px] cursor-pointer"
          >
            <BookmarkPlus size={12} />
            <span>{t(lang, 'graphSavePreset')}</span>
          </button>
        ) : (
          <div className="flex items-center gap-1">
            <input
              autoFocus
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitPreset();
                if (e.key === 'Escape') setSavingPreset(false);
              }}
              placeholder="预设名称…"
              className="w-28 h-7 rounded border border-[var(--accent-border)] bg-[var(--bg-surface)] px-2 text-[11.5px] outline-none"
            />
            <button
              type="button"
              onClick={commitPreset}
              className="h-7 px-2 rounded bg-[var(--accent)] text-[var(--text-inverse)] text-[11px] cursor-pointer"
            >
              {t(lang, 'save')}
            </button>
          </div>
        )}
      </div>

      {/* Presets & Semantic Relation Key Sub-bar */}
      {(props.presets.length > 0 || props.availableRelationKeys.length > 0 || props.scope.excluded_hubs.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-1.5 text-[11px]">
          {props.presets.map((p) => (
            <span
              key={p.id}
              className="group inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)] hover:border-[var(--accent-border)]"
            >
              <button
                type="button"
                onClick={() => props.onApplyPreset(p)}
                className="hover:text-[var(--accent)] cursor-pointer"
              >
                {p.name}
              </button>
              <button
                type="button"
                onClick={() => props.onDeletePreset(p.id)}
                className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded-full hover:text-[var(--danger)] cursor-pointer"
                aria-label="Delete preset"
                title="删除预设"
              >
                <Trash2 size={10} />
              </button>
            </span>
          ))}
          {props.availableRelationKeys.length > 0 && props.scope.edge_kinds.includes('relation') && (
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[var(--text-muted)]">
                {props.scope.relation_keys.length > 0 ? '已筛选关系：' : '关系筛选（默认全显）：'}
              </span>
              {props.availableRelationKeys.slice(0, 8).map((rk) => {
                const active = props.scope.relation_keys.includes(rk);
                const showingAll = props.scope.relation_keys.length === 0;
                return (
                  <button
                    key={rk}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? props.scope.relation_keys.filter((x) => x !== rk)
                        : [...props.scope.relation_keys, rk];
                      props.onChangeScope({ ...props.scope, relation_keys: next });
                    }}
                    className={`px-1.5 py-0.5 rounded border cursor-pointer transition-colors ${
                      active
                        ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                        : showingAll
                          ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]'
                          : 'border-[var(--border-subtle)] text-[var(--text-muted)] opacity-60 hover:opacity-100'
                    }`}
                  >
                    {rk}
                  </button>
                );
              })}
            </div>
          )}
          {props.scope.excluded_hubs.length > 0 && (
            <button
              type="button"
              onClick={() => props.onChangeScope({ ...props.scope, excluded_hubs: [] })}
              className="px-2 py-0.5 rounded border border-[var(--warning)]/40 bg-[var(--warning-soft)] text-[var(--warning)] cursor-pointer"
            >
              已屏蔽 {props.scope.excluded_hubs.length} 个枢纽（点击恢复）
            </button>
          )}
        </div>
      )}
    </div>
  );
}
