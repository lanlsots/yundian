import { useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Activity,
  Database,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  GripVertical,
  Hash,
  LayoutDashboard,
  Link2,
  Maximize2,
  Minimize2,
  Network,
  PencilLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import { type Lang, t } from '../../i18n';
import { api, hasBackend } from '../../lib/ipc';
import type { GraphHealthReport, GraphPayload, GraphScope, NoteWritingStatDto, VaultWritingStatsDto } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import {
  DistributionPieWidget,
  GrowthTrendWidget,
  RelationBreakdownWidget,
  WritingBarChartWidget,
  WritingCalendarWidget,
} from './WorkbenchCharts';
import { formatCompactNumber } from './writingAnalytics';
import {
  DEFAULT_WORKBENCH_LAYOUT,
  WORKBENCH_WIDGET_CATALOG,
  type WorkbenchWidgetConfig,
  type WorkbenchWidgetId,
  addWorkbenchWidget,
  computeFolderStats,
  computeHealthScore,
  loadWorkbenchLayout,
  moveWorkbenchWidget,
  removeWorkbenchWidget,
  saveWorkbenchLayout,
  toggleWorkbenchWidgetSpan,
} from './workbenchConfig';

interface WorkbenchViewProps {
  onNewNote: (folder?: string) => void;
  onNewFolder: (folder?: string) => void;
  onNewDb: (folder?: string) => void;
}

const DEFAULT_SCOPE: GraphScope = {
  folder: null,
  include_subfolders: true,
  tags: [],
  db_rel_path: null,
  exclude_paths: [],
  excluded_hubs: [],
  min_degree: 0,
  hide_orphans: false,
  include_ghosts: true,
  include_tags: false,
  edge_kinds: ['wikilink', 'embed', 'relation', 'unresolved'],
  relation_keys: [],
};

function formatRelativeTime(mtimeMs: number, lang: Lang): string {
  if (!mtimeMs || mtimeMs <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
  if (diffSec < 60) return lang === 'zh-CN' ? '刚刚' : 'just now';
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    return lang === 'zh-CN' ? `${m} 分钟前` : `${m}m ago`;
  }
  if (diffSec < 86400) {
    const h = Math.floor(diffSec / 3600);
    return lang === 'zh-CN' ? `${h} 小时前` : `${h}h ago`;
  }
  const d = Math.floor(diffSec / 86400);
  if (d < 30) return lang === 'zh-CN' ? `${d} 天前` : `${d}d ago`;
  return new Date(mtimeMs).toISOString().slice(0, 10);
}

interface SortableCardProps {
  config: WorkbenchWidgetConfig;
  title: string;
  editMode: boolean;
  lang: Lang;
  onToggleSpan: (id: WorkbenchWidgetId) => void;
  onRemove: (id: WorkbenchWidgetId) => void;
  children: React.ReactNode;
}

function SortableWidgetCard({
  config,
  title,
  editMode,
  lang,
  onToggleSpan,
  onRemove,
  children,
}: SortableCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: config.id,
  });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 30 : undefined,
  };

  return (
    <section
      ref={setNodeRef}
      style={style}
      data-testid={`wb-widget-${config.id}`}
      data-widget-span={config.span}
      className={`yd-wb-card${config.span === 'full' ? ' is-full' : ''}${editMode ? ' is-editing' : ''}${isDragging ? ' is-dragging' : ''}`}
    >
      <div className="yd-wb-card-hdr">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            data-testid={`wb-drag-${config.id}`}
            aria-label={lang === 'zh-CN' ? `拖动 ${title}` : `Drag ${title}`}
            title={lang === 'zh-CN' ? '拖动调整位置' : 'Drag to reorder'}
            className="yd-wb-handle"
            {...attributes}
            {...listeners}
          >
            <GripVertical size={13} />
          </button>
          <span className="yd-wb-card-title">{title}</span>
        </div>

        <div className={`yd-wb-card-actions${editMode ? ' is-visible' : ''}`}>
          <button
            type="button"
            data-testid={`wb-span-${config.id}`}
            title={
              config.span === 'full'
                ? lang === 'zh-CN'
                  ? '切换为半宽'
                  : 'Set half width'
                : lang === 'zh-CN'
                  ? '切换为全宽'
                  : 'Set full width'
            }
            onClick={() => onToggleSpan(config.id)}
            className="yd-wb-icon-btn"
          >
            {config.span === 'full' ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          <button
            type="button"
            data-testid={`wb-remove-${config.id}`}
            title={lang === 'zh-CN' ? '隐藏组件' : 'Hide widget'}
            onClick={() => onRemove(config.id)}
            className="yd-wb-icon-btn hover-danger"
          >
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="yd-wb-card-body">{children}</div>
    </section>
  );
}

export function WorkbenchView({ onNewNote, onNewFolder, onNewDb }: WorkbenchViewProps) {
  const lang = useAppStore((s) => s.settings.language);
  const vault = useAppStore((s) => s.vault);
  const tree = useAppStore((s) => s.tree);
  const databases = useAppStore((s) => s.databases);
  const tags = useAppStore((s) => s.tags);
  const openNote = useAppStore((s) => s.openNote);
  const openDatabase = useAppStore((s) => s.openDatabase);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const setCommandOpen = useAppStore((s) => s.setCommandOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const rebuildIndex = useAppStore((s) => s.rebuildIndex);

  const [layout, setLayout] = useState<WorkbenchWidgetConfig[]>(loadWorkbenchLayout);
  const [editMode, setEditMode] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [graphData, setGraphData] = useState<GraphPayload | null>(null);
  const [health, setHealth] = useState<GraphHealthReport | null>(null);
  const [writingStats, setWritingStats] = useState<VaultWritingStatsDto | null>(null);
  const [loading, setLoading] = useState(false);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const updateLayout = (next: WorkbenchWidgetConfig[]) => {
    setLayout(next);
    saveWorkbenchLayout(next);
  };

  const fetchLiveStats = async () => {
    if (!hasBackend() || !vault) return;
    setLoading(true);
    try {
      const [g, h, ws] = await Promise.all([
        api.graphQuery(DEFAULT_SCOPE).catch(() => null),
        api.graphHealth().catch(() => null),
        api.vaultWritingStats().catch(() => null),
      ]);
      if (g) setGraphData(g);
      if (h) setHealth(h);
      if (ws) setWritingStats(ws);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchLiveStats();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault?.id, vault?.notes_indexed]);

  const folderStats = useMemo(() => computeFolderStats(tree), [tree]);
  const noteNodes = useMemo(
    () => (graphData?.nodes ?? []).filter((n) => n.kind === 'note' && n.rel_path),
    [graphData],
  );
  const recentNotes = useMemo(
    () =>
      noteNodes
        .slice()
        .sort((a, b) => b.mtime_ms - a.mtime_ms)
        .slice(0, 6),
    [noteNodes],
  );
  const topHubs = useMemo(
    () =>
      noteNodes
        .slice()
        .sort((a, b) => b.pagerank - a.pagerank || b.in_degree - a.in_degree)
        .slice(0, 6),
    [noteNodes],
  );

  const totalNotes = health?.total_notes ?? vault?.notes_indexed ?? noteNodes.length;
  const totalLinks = health?.total_links ?? graphData?.stats?.edge_count ?? 0;
  const orphanCount = health?.orphans?.length ?? graphData?.stats?.orphan_count ?? 0;
  const deadEndCount = health?.dead_ends?.length ?? 0;
  const ghostCount = health?.ghosts?.length ?? graphData?.stats?.ghost_count ?? 0;
  const ambiguousCount = health?.ambiguous?.length ?? 0;
  const densityPct = health ? (health.density * 100).toFixed(1) : '0.0';
  const healthScore = computeHealthScore(totalNotes, orphanCount, deadEndCount, ghostCount);

  const noteStats: NoteWritingStatDto[] = useMemo(() => {
    if (writingStats?.notes) return writingStats.notes;
    return noteNodes.map((n) => ({
      rel_path: n.rel_path ?? '',
      title: n.title,
      folder: n.folder ?? '',
      mtime_ms: n.mtime_ms,
      created_date: null,
      char_count: 0,
      word_count: 0,
    }));
  }, [writingStats, noteNodes]);

  const totalChars = writingStats?.total_chars ?? 0;
  const edgeCounts = writingStats?.edge_counts ?? {
    wikilink: totalLinks,
    embed: 0,
    relation: 0,
    unresolved: ghostCount,
  };
  const topRelationKeys = writingStats?.top_relation_keys ?? [];

  const hiddenWidgets = WORKBENCH_WIDGET_CATALOG.filter(
    (meta) => !layout.some((w) => w.id === meta.id),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    updateLayout(
      moveWorkbenchWidget(
        layout,
        active.id as WorkbenchWidgetId,
        over.id as WorkbenchWidgetId,
      ),
    );
  };

  const renderWidgetBody = (id: WorkbenchWidgetId) => {
    switch (id) {
      case 'stats':
        return (
          <div className="yd-wb-kpi-grid">
            <KpiTile
              icon={<FileText size={15} className="text-[var(--accent)]" />}
              label={lang === 'zh-CN' ? '笔记总数' : 'Notes'}
              value={String(totalNotes)}
              sub={
                totalChars > 0
                  ? `${formatCompactNumber(totalChars)} ${lang === 'zh-CN' ? '字' : 'chars'} · ${folderStats.length} ${lang === 'zh-CN' ? '目录' : 'dirs'}`
                  : `${folderStats.length} ${lang === 'zh-CN' ? '个目录' : 'folders'}`
              }
              onClick={() => setCommandOpen(true, '')}
            />
            <KpiTile
              icon={<Link2 size={15} className="text-[var(--success)]" />}
              label={lang === 'zh-CN' ? '双链关联' : 'Links'}
              value={String(totalLinks)}
              sub={`${lang === 'zh-CN' ? '密度' : 'Density'} ${densityPct}%`}
              onClick={() => openGraphTab()}
            />
            <KpiTile
              icon={<Activity size={15} className={orphanCount > 0 ? 'text-[var(--warning)]' : 'text-[var(--success)]'} />}
              label={lang === 'zh-CN' ? '孤岛笔记' : 'Orphans'}
              value={String(orphanCount)}
              sub={
                orphanCount === 0
                  ? lang === 'zh-CN'
                    ? '全部已连接'
                    : 'All linked'
                  : lang === 'zh-CN'
                    ? '点击去体检'
                    : 'Open radar'
              }
              onClick={() => openGraphTab({ health: true })}
            />
            <KpiTile
              icon={<Table2 size={15} className="text-[var(--info)]" />}
              label={lang === 'zh-CN' ? '数据库' : 'Databases'}
              value={String(databases.length)}
              sub={`${tags.length} ${lang === 'zh-CN' ? '个标签' : 'tags'}`}
              onClick={() => {
                if (databases[0]) openDatabase(databases[0].rel_path, databases[0].name);
                else onNewDb('');
              }}
            />
          </div>
        );

      case 'quick-actions':
        return (
          <div className="yd-wb-actions-grid">
            <ActionTile icon={<FilePlus2 size={16} />} label={t(lang, 'newNote')} onClick={() => onNewNote('')} />
            <ActionTile icon={<FolderPlus size={16} />} label={t(lang, 'newFolder')} onClick={() => onNewFolder('')} />
            <ActionTile icon={<Database size={16} />} label={t(lang, 'newDatabase')} onClick={() => onNewDb('')} />
            <ActionTile icon={<Network size={16} />} label={t(lang, 'knowledgeGraph')} accent onClick={() => openGraphTab()} />
            <ActionTile icon={<Activity size={16} />} label={t(lang, 'graphHealth')} onClick={() => openGraphTab({ health: true })} />
            <ActionTile icon={<Search size={16} />} label={lang === 'zh-CN' ? '全局搜索' : 'Search'} onClick={() => setCommandOpen(true, '')} />
            <ActionTile icon={<Settings size={16} />} label={t(lang, 'settings')} onClick={() => setSettingsOpen(true)} />
            <ActionTile icon={<RefreshCw size={16} />} label={t(lang, 'rebuildIndex')} onClick={() => void rebuildIndex()} />
          </div>
        );

      case 'writing-calendar':
        return (
          <WritingCalendarWidget
            notes={noteStats}
            lang={lang}
            onOpenNote={(relPath) => void openNote(relPath)}
          />
        );

      case 'bar-chart':
        return <WritingBarChartWidget notes={noteStats} lang={lang} />;

      case 'pie-chart':
        return (
          <DistributionPieWidget
            notes={noteStats}
            tags={tags}
            lang={lang}
            onSearchTag={(tg) => setCommandOpen(true, `tag:${tg} `)}
          />
        );

      case 'trend-chart':
        return <GrowthTrendWidget notes={noteStats} lang={lang} />;

      case 'link-breakdown':
        return (
          <RelationBreakdownWidget
            edgeCounts={edgeCounts}
            topRelationKeys={topRelationKeys}
            lang={lang}
          />
        );

      case 'health':
        return (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                  {healthScore}
                  <span className="text-xs font-normal text-[var(--text-muted)] ml-1">/ 100</span>
                </div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  {lang === 'zh-CN' ? '知识网络互联健康度' : 'Knowledge connectivity score'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => openGraphTab({ health: true })}
                className="yd-wb-pill-btn"
              >
                <Sparkles size={12} />
                <span>{lang === 'zh-CN' ? '体检雷达' : 'Open Radar'}</span>
              </button>
            </div>
            <div className="h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${healthScore}%`,
                  background:
                    healthScore >= 80
                      ? 'var(--success)'
                      : healthScore >= 55
                        ? 'var(--warning)'
                        : 'var(--danger)',
                }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <HealthRow label={lang === 'zh-CN' ? '孤岛笔记' : 'Orphans'} value={orphanCount} warn={orphanCount > 0} />
              <HealthRow label={lang === 'zh-CN' ? '无出链笔记' : 'Dead ends'} value={deadEndCount} warn={deadEndCount > 0} />
              <HealthRow label={lang === 'zh-CN' ? '待建概念' : 'Ghosts'} value={ghostCount} />
              <HealthRow label={lang === 'zh-CN' ? '重名冲突' : 'Ambiguous'} value={ambiguousCount} warn={ambiguousCount > 0} />
            </div>
          </div>
        );

      case 'top-tags': {
        const top = tags.slice(0, 8);
        const max = Math.max(1, ...top.map((tg) => tg.count));
        return top.length === 0 ? (
          <EmptyState text={lang === 'zh-CN' ? '暂无标签数据' : 'No tags yet'} />
        ) : (
          <div className="space-y-2">
            {top.map((tg) => (
              <button
                key={tg.tag}
                type="button"
                onClick={() => setCommandOpen(true, `tag:${tg.tag} `)}
                className="yd-wb-bar-row"
              >
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="flex items-center gap-1 min-w-0 truncate text-[var(--text-primary)]">
                    <Hash size={11} className="text-[var(--text-muted)] shrink-0" />
                    <span className="truncate">{tg.tag}</span>
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0 pl-2">
                    {tg.count}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--accent)]/80"
                    style={{ width: `${Math.max(6, (tg.count / max) * 100)}%` }}
                  />
                </div>
              </button>
            ))}
          </div>
        );
      }

      case 'recent-notes':
        return recentNotes.length === 0 ? (
          <EmptyState text={lang === 'zh-CN' ? '打开或创建笔记后显示' : 'No recent notes yet'} />
        ) : (
          <div className="space-y-1">
            {recentNotes.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => n.rel_path && void openNote(n.rel_path)}
                className="yd-wb-list-row"
              >
                <span className="flex items-center gap-2 min-w-0 truncate">
                  <FileText size={13} className="text-[var(--text-muted)] shrink-0" />
                  <span className="truncate text-[var(--text-primary)]">{n.title}</span>
                </span>
                <span className="text-[11px] text-[var(--text-muted)] shrink-0 font-mono">
                  {formatRelativeTime(n.mtime_ms, lang)}
                </span>
              </button>
            ))}
          </div>
        );

      case 'top-hubs':
        return topHubs.length === 0 ? (
          <EmptyState text={lang === 'zh-CN' ? '建立双链后生成核心枢纽' : 'Create wikilinks to see hubs'} />
        ) : (
          <div className="space-y-1">
            {topHubs.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => n.rel_path && void openNote(n.rel_path)}
                className="yd-wb-list-row"
              >
                <span className="flex items-center gap-2 min-w-0 truncate">
                  <Network size={13} className="text-[var(--accent)] shrink-0" />
                  <span className="truncate text-[var(--text-primary)]">{n.title}</span>
                </span>
                <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] shrink-0">
                  {n.in_degree + n.out_degree} {lang === 'zh-CN' ? '链' : 'links'}
                </span>
              </button>
            ))}
          </div>
        );

      case 'databases':
        return (
          <div className="space-y-1.5">
            {databases.length === 0 ? (
              <EmptyState text={lang === 'zh-CN' ? '还没有数据库' : 'No databases yet'} />
            ) : (
              databases.slice(0, 6).map((db) => (
                <button
                  key={db.rel_path}
                  type="button"
                  onClick={() => openDatabase(db.rel_path, db.name)}
                  className="yd-wb-list-row"
                >
                  <span className="flex items-center gap-2 min-w-0 truncate">
                    <Table2 size={13} className="text-[var(--info)] shrink-0" />
                    <span className="truncate text-[var(--text-primary)]">{db.name}</span>
                  </span>
                  <span className="text-[10.5px] text-[var(--text-muted)] font-mono truncate max-w-[120px]">
                    {db.rel_path}
                  </span>
                </button>
              ))
            )}
            <button
              type="button"
              onClick={() => onNewDb('')}
              className="yd-wb-add-inline"
            >
              <Plus size={12} />
              <span>{t(lang, 'newDatabase')}</span>
            </button>
          </div>
        );

      case 'folders': {
        const top = folderStats.slice(0, 8);
        const max = Math.max(1, ...top.map((f) => f.count));
        return top.length === 0 ? (
          <EmptyState text={lang === 'zh-CN' ? '暂无目录' : 'No folders yet'} />
        ) : (
          <div className="space-y-2">
            {top.map((f) => (
              <div key={f.relPath || '__root__'} className="yd-wb-bar-row cursor-default">
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="flex items-center gap-1.5 min-w-0 truncate text-[var(--text-primary)]">
                    <Folder size={12} className="text-[var(--text-muted)] shrink-0" />
                    <span className="truncate">{f.name}</span>
                  </span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0 pl-2">
                    {f.count}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--success)]/75"
                    style={{ width: `${Math.max(6, (f.count / max) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        );
      }
    }
  };

  return (
    <div className="yd-wb-root" data-testid="workbench-view">
      <div className="yd-wb-inner">
        {/* Header */}
        <header className="yd-wb-header">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <LayoutDashboard size={18} className="text-[var(--accent)] shrink-0" />
              <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)] truncate">
                {vault?.name ?? t(lang, 'appName')} · {t(lang, 'workbench')}
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {editMode
                ? lang === 'zh-CN'
                  ? '拖动组件左上角手柄自由排序，点击右上角图标切换半宽/全宽或隐藏。'
                  : 'Drag handles to reorder, toggle half/full width, or hide widgets.'
                : lang === 'zh-CN'
                  ? '实时知识库概览与功能入口，点击右侧「布置组件」自定义你的工作台。'
                  : 'Live vault statistics and quick launchers. Customize layout anytime.'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            <button
              type="button"
              onClick={() => void fetchLiveStats()}
              className="yd-wb-tool-btn"
              title={lang === 'zh-CN' ? '刷新统计' : 'Refresh stats'}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>

            <div className="relative">
              <button
                type="button"
                data-testid="wb-add-widget-btn"
                onClick={() => setAddMenuOpen((v) => !v)}
                className="yd-wb-tool-btn"
              >
                <Plus size={13} />
                <span>{lang === 'zh-CN' ? '添加组件' : 'Add'}</span>
              </button>
              {addMenuOpen && (
                <div className="yd-wb-add-menu" role="menu">
                  {hiddenWidgets.length === 0 ? (
                    <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                      {lang === 'zh-CN' ? '所有组件均已在工作台中' : 'All widgets are visible'}
                    </div>
                  ) : (
                    hiddenWidgets.map((meta) => (
                      <button
                        key={meta.id}
                        type="button"
                        onClick={() => {
                          updateLayout(addWorkbenchWidget(layout, meta.id));
                          setAddMenuOpen(false);
                        }}
                        className="yd-tb-menu-item"
                      >
                        <div className="min-w-0 text-left">
                          <div className="text-xs font-medium text-[var(--text-primary)]">
                            {lang === 'zh-CN' ? meta.titleZh : meta.titleEn}
                          </div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {lang === 'zh-CN' ? meta.descZh : meta.descEn}
                          </div>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {editMode && (
              <button
                type="button"
                data-testid="wb-reset-layout"
                onClick={() => updateLayout(DEFAULT_WORKBENCH_LAYOUT.map((w) => ({ ...w })))}
                className="yd-wb-tool-btn"
              >
                <RotateCcw size={13} />
                <span>{lang === 'zh-CN' ? '恢复默认' : 'Reset'}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="wb-edit-toggle"
              onClick={() => {
                setEditMode((v) => !v);
                setAddMenuOpen(false);
              }}
              className={`yd-wb-tool-btn${editMode ? ' is-primary' : ''}`}
            >
              <PencilLine size={13} />
              <span>
                {editMode
                  ? lang === 'zh-CN'
                    ? '完成布置'
                    : 'Done'
                  : lang === 'zh-CN'
                    ? '布置组件'
                    : 'Customize'}
              </span>
            </button>
          </div>
        </header>

        {/* Draggable Grid */}
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={layout.map((w) => w.id)} strategy={rectSortingStrategy}>
            {layout.length === 0 ? (
              <div className="yd-wb-empty-canvas">
                <p className="text-sm text-[var(--text-secondary)]">
                  {lang === 'zh-CN' ? '工作台当前为空' : 'Your workbench is empty'}
                </p>
                <button
                  type="button"
                  onClick={() => updateLayout(DEFAULT_WORKBENCH_LAYOUT.map((w) => ({ ...w })))}
                  className="mt-3 yd-wb-pill-btn"
                >
                  <RotateCcw size={12} />
                  <span>{lang === 'zh-CN' ? '恢复默认组件' : 'Restore defaults'}</span>
                </button>
              </div>
            ) : (
              <div className="yd-wb-grid">
                {layout.map((cfg) => {
                  const meta = WORKBENCH_WIDGET_CATALOG.find((m) => m.id === cfg.id);
                  if (!meta) return null;
                  return (
                    <SortableWidgetCard
                      key={cfg.id}
                      config={cfg}
                      title={lang === 'zh-CN' ? meta.titleZh : meta.titleEn}
                      editMode={editMode}
                      lang={lang}
                      onToggleSpan={(id) => updateLayout(toggleWorkbenchWidgetSpan(layout, id))}
                      onRemove={(id) => updateLayout(removeWorkbenchWidget(layout, id))}
                    >
                      {renderWidgetBody(cfg.id)}
                    </SortableWidgetCard>
                  );
                })}
              </div>
            )}
          </SortableContext>
        </DndContext>
      </div>
    </div>
  );
}

function KpiTile({
  icon,
  label,
  value,
  sub,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className="yd-wb-kpi-tile">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] font-medium text-[var(--text-muted)]">{label}</span>
        {icon}
      </div>
      <div className="mt-1.5 text-2xl font-bold tracking-tight text-[var(--text-primary)] leading-none">
        {value}
      </div>
      <div className="mt-1.5 text-[11px] text-[var(--text-secondary)] truncate">{sub}</div>
    </button>
  );
}

function ActionTile({
  icon,
  label,
  accent,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  accent?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`yd-wb-action-tile${accent ? ' is-accent' : ''}`}
    >
      <span className="shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function HealthRow({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <span
        className={`font-mono font-semibold ${
          warn ? 'text-[var(--warning)]' : 'text-[var(--text-primary)]'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function EmptyState({ text }: { text: string }) {
  return <div className="py-5 text-center text-xs text-[var(--text-muted)]">{text}</div>;
}
