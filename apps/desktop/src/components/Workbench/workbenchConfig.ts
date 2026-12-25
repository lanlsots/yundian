export type WorkbenchWidgetId =
  | 'stats'
  | 'quick-actions'
  | 'writing-calendar'
  | 'bar-chart'
  | 'pie-chart'
  | 'trend-chart'
  | 'link-breakdown'
  | 'health'
  | 'top-tags'
  | 'recent-notes'
  | 'top-hubs'
  | 'databases'
  | 'folders';

export type WidgetSpan = 'half' | 'full';

export interface WorkbenchWidgetConfig {
  id: WorkbenchWidgetId;
  span: WidgetSpan;
}

export interface WorkbenchWidgetMeta {
  id: WorkbenchWidgetId;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  defaultSpan: WidgetSpan;
}

export const WORKBENCH_STORAGE_KEY = 'yundian.workbenchLayout.v2';

export const WORKBENCH_WIDGET_CATALOG: WorkbenchWidgetMeta[] = [
  {
    id: 'stats',
    titleZh: '核心统计数据',
    titleEn: 'Core Metrics',
    descZh: '笔记、字数、双链、密度、孤岛与库规模',
    descEn: 'Notes, chars, links, density, orphans & DBs',
    defaultSpan: 'full',
  },
  {
    id: 'quick-actions',
    titleZh: '功能快捷入口',
    titleEn: 'Quick Launch',
    descZh: '新建、图谱、体检、搜索与重建索引',
    descEn: 'Create, graph, health, search & reindex',
    defaultSpan: 'full',
  },
  {
    id: 'writing-calendar',
    titleZh: '写作日历热力图',
    titleEn: 'Writing Calendar',
    descZh: '按天查看是否写作、字数与连续打卡',
    descEn: 'Daily writing status, char count & streak',
    defaultSpan: 'full',
  },
  {
    id: 'bar-chart',
    titleZh: '写作量柱状图',
    titleEn: 'Writing Bar Chart',
    descZh: '近 14 / 30 天每日篇数与字数对比',
    descEn: 'Daily note & character bars (14d/30d)',
    defaultSpan: 'half',
  },
  {
    id: 'pie-chart',
    titleZh: '内容分布饼图',
    titleEn: 'Distribution Donut',
    descZh: '按目录、标签或字数区间查看占比',
    descEn: 'Share by folder, tag, or length',
    defaultSpan: 'half',
  },
  {
    id: 'trend-chart',
    titleZh: '知识增长趋势图',
    titleEn: 'Growth Trend',
    descZh: '累计笔记篇数与字数增长面积曲线',
    descEn: 'Cumulative notes & chars curve',
    defaultSpan: 'half',
  },
  {
    id: 'link-breakdown',
    titleZh: '关系构成分析',
    titleEn: 'Link Breakdown',
    descZh: '双链、语义关系、嵌入与待建概念比例',
    descEn: 'Edge types & top semantic relations',
    defaultSpan: 'half',
  },
  {
    id: 'health',
    titleZh: '知识体检雷达',
    titleEn: 'Health Radar',
    descZh: '互联健康度、孤岛、无出链与待建概念',
    descEn: 'Connectivity score, orphans & ghost links',
    defaultSpan: 'half',
  },
  {
    id: 'top-tags',
    titleZh: '高频标签分布',
    titleEn: 'Top Tags',
    descZh: '按笔记数量展示核心主题标签',
    descEn: 'Tag frequency distribution bars',
    defaultSpan: 'half',
  },
  {
    id: 'recent-notes',
    titleZh: '最近更新笔记',
    titleEn: 'Recent Notes',
    descZh: '点击直达近期修改的知识节点',
    descEn: 'Jump directly to recently updated notes',
    defaultSpan: 'half',
  },
  {
    id: 'top-hubs',
    titleZh: '核心枢纽笔记',
    titleEn: 'Top Hubs',
    descZh: '基于 PageRank 权重的核心知识支柱',
    descEn: 'Highest PageRank pillar notes',
    defaultSpan: 'half',
  },
  {
    id: 'databases',
    titleZh: '强类型数据库',
    titleEn: 'Databases',
    descZh: '快速打开或新建 `.ydbase.yaml` 数据表',
    descEn: 'Open or create structured databases',
    defaultSpan: 'half',
  },
  {
    id: 'folders',
    titleZh: '目录内容分布',
    titleEn: 'Folders Breakdown',
    descZh: '统计各顶层目录的笔记数量占比',
    descEn: 'Note counts across top-level folders',
    defaultSpan: 'half',
  },
];

export const DEFAULT_WORKBENCH_LAYOUT: WorkbenchWidgetConfig[] = [
  { id: 'stats', span: 'full' },
  { id: 'quick-actions', span: 'full' },
  { id: 'writing-calendar', span: 'full' },
  { id: 'bar-chart', span: 'half' },
  { id: 'pie-chart', span: 'half' },
  { id: 'trend-chart', span: 'half' },
  { id: 'link-breakdown', span: 'half' },
  { id: 'health', span: 'half' },
  { id: 'top-tags', span: 'half' },
  { id: 'recent-notes', span: 'half' },
  { id: 'top-hubs', span: 'half' },
  { id: 'databases', span: 'half' },
  { id: 'folders', span: 'half' },
];

const VALID_IDS = new Set<WorkbenchWidgetId>(WORKBENCH_WIDGET_CATALOG.map((w) => w.id));

/** Validate and deduplicate persisted layout so corrupted storage never crashes the Workbench. */
export function sanitizeWorkbenchLayout(raw: unknown): WorkbenchWidgetConfig[] {
  if (!Array.isArray(raw)) {
    return DEFAULT_WORKBENCH_LAYOUT.map((w) => ({ ...w }));
  }
  const seen = new Set<WorkbenchWidgetId>();
  const out: WorkbenchWidgetConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = (item as { id?: unknown }).id as WorkbenchWidgetId;
    const span = (item as { span?: unknown }).span;
    if (!VALID_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    const meta = WORKBENCH_WIDGET_CATALOG.find((w) => w.id === id)!;
    out.push({
      id,
      span: span === 'half' || span === 'full' ? span : meta.defaultSpan,
    });
  }
  return out;
}

export function loadWorkbenchLayout(): WorkbenchWidgetConfig[] {
  if (typeof window === 'undefined') {
    return DEFAULT_WORKBENCH_LAYOUT.map((w) => ({ ...w }));
  }
  try {
    const raw = window.localStorage.getItem(WORKBENCH_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKBENCH_LAYOUT.map((w) => ({ ...w }));
    return sanitizeWorkbenchLayout(JSON.parse(raw));
  } catch {
    return DEFAULT_WORKBENCH_LAYOUT.map((w) => ({ ...w }));
  }
}

export function saveWorkbenchLayout(layout: WorkbenchWidgetConfig[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKBENCH_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Ignore restricted WebView storage errors.
  }
}

export function moveWorkbenchWidget(
  layout: WorkbenchWidgetConfig[],
  activeId: WorkbenchWidgetId,
  overId: WorkbenchWidgetId,
): WorkbenchWidgetConfig[] {
  const from = layout.findIndex((w) => w.id === activeId);
  const to = layout.findIndex((w) => w.id === overId);
  if (from === -1 || to === -1 || from === to) return layout;
  const next = layout.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function toggleWorkbenchWidgetSpan(
  layout: WorkbenchWidgetConfig[],
  id: WorkbenchWidgetId,
): WorkbenchWidgetConfig[] {
  return layout.map((w) =>
    w.id === id ? { ...w, span: w.span === 'full' ? 'half' : 'full' } : w,
  );
}

export function removeWorkbenchWidget(
  layout: WorkbenchWidgetConfig[],
  id: WorkbenchWidgetId,
): WorkbenchWidgetConfig[] {
  return layout.filter((w) => w.id !== id);
}

export function addWorkbenchWidget(
  layout: WorkbenchWidgetConfig[],
  id: WorkbenchWidgetId,
): WorkbenchWidgetConfig[] {
  if (layout.some((w) => w.id === id)) return layout;
  const meta = WORKBENCH_WIDGET_CATALOG.find((w) => w.id === id);
  if (!meta) return layout;
  return [...layout, { id, span: meta.defaultSpan }];
}

export function computeFolderStats(
  tree: Array<{ name: string; rel_path: string; kind: 'folder' | 'note' | 'database'; children: Array<unknown> }>,
): Array<{ name: string; relPath: string; count: number }> {
  const countNotes = (node: { kind: string; children?: Array<unknown> }): number => {
    if (node.kind === 'note') return 1;
    if (node.kind !== 'folder' || !Array.isArray(node.children)) return 0;
    return node.children.reduce(
      (sum: number, child) => sum + countNotes(child as { kind: string; children?: Array<unknown> }),
      0,
    );
  };

  let rootNotes = 0;
  const folders: Array<{ name: string; relPath: string; count: number }> = [];
  for (const node of tree) {
    if (node.kind === 'folder') {
      folders.push({ name: node.name, relPath: node.rel_path, count: countNotes(node) });
    } else if (node.kind === 'note') {
      rootNotes++;
    }
  }
  folders.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (rootNotes > 0) {
    folders.push({ name: '根目录', relPath: '', count: rootNotes });
  }
  return folders;
}

export function computeHealthScore(
  totalNotes: number,
  orphanCount: number,
  deadEndCount: number,
  ghostCount: number,
): number {
  if (totalNotes <= 0) return 100;
  const orphanRatio = Math.min(1, orphanCount / totalNotes);
  const deadEndRatio = Math.min(1, deadEndCount / totalNotes);
  const ghostPenalty = Math.min(0.25, ghostCount / (totalNotes * 2 + 1));
  const raw = (1 - orphanRatio * 0.45 - deadEndRatio * 0.3 - ghostPenalty) * 100;
  return Math.max(0, Math.min(100, Math.round(raw)));
}
