import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowUpZA,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  Database,
  FilePlus2,
  FolderOpen,
  FolderPlus,
  LayoutDashboard,
  Link2,
  Minimize2,
  Network,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import type { TreeNode } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { computeMovedRelPath } from '../../store/workspaceSession';
import { SidebarFileIcon } from './fileIconSets';
import yundianLogo from '../../assets/yundian-logo.png';

interface SidebarProps {
  onNewNote: (parentFolder?: string) => void;
  onNewFolder: (parentFolder?: string) => void;
  onNewDb: (parentFolder?: string) => void;
  onRename: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
}

interface CtxMenuState {
  x: number;
  y: number;
  node: TreeNode;
}

type TreeSortMode = 'name-asc' | 'name-desc' | 'mtime-desc';

function sortTreeNodes(nodes: TreeNode[], mode: TreeSortMode): TreeNode[] {
  const copy = nodes.map((n) =>
    n.children.length > 0 ? { ...n, children: sortTreeNodes(n.children, mode) } : n,
  );
  copy.sort((a, b) => {
    // Folders always precede files.
    if (a.kind === 'folder' && b.kind !== 'folder') return -1;
    if (a.kind !== 'folder' && b.kind === 'folder') return 1;
    if (mode === 'mtime-desc') {
      const diff = (b.mtime_ms ?? 0) - (a.mtime_ms ?? 0);
      if (diff !== 0) return diff;
    }
    const cmp = a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    return mode === 'name-desc' ? -cmp : cmp;
  });
  return copy;
}

function filterTreeNodes(nodes: TreeNode[], query: string): TreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: TreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      const matchedChildren = filterTreeNodes(node.children, q);
      if (node.name.toLowerCase().includes(q) || matchedChildren.length > 0) {
        out.push({ ...node, children: matchedChildren });
      }
    } else if (
      node.name.toLowerCase().includes(q) ||
      node.rel_path.toLowerCase().includes(q)
    ) {
      out.push(node);
    }
  }
  return out;
}

export function Sidebar({
  onNewNote,
  onNewFolder,
  onNewDb,
  onRename,
  onDelete,
}: SidebarProps) {
  const lang = useAppStore((s) => s.settings.language);
  const vault = useAppStore((s) => s.vault);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const tree = useAppStore((s) => s.tree);
  const databases = useAppStore((s) => s.databases);
  const tags = useAppStore((s) => s.tags);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openNote = useAppStore((s) => s.openNote);
  const openDatabase = useAppStore((s) => s.openDatabase);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const openWorkbenchTab = useAppStore((s) => s.openWorkbenchTab);
  const openDailyNote = useAppStore((s) => s.openDailyNote);
  const setTrashModalOpen = useAppStore((s) => s.setTrashModalOpen);
  const openInSplitPane = useAppStore((s) => s.openInSplitPane);
  const renameFile = useAppStore((s) => s.renameFile);
  const autoUpdateLinks = useAppStore((s) => s.autoUpdateBacklinksOnMove);
  const expanded = useAppStore((s) => s.expandedFolders);
  const toggleFolder = useAppStore((s) => s.toggleExpandedFolder);
  const setAllExpandedFolders = useAppStore((s) => s.setAllExpandedFolders);
  const fileIconSet = useAppStore((s) => s.fileIconSet);
  const setCommandOpen = useAppStore((s) => s.setCommandOpen);
  const pushToast = useAppStore((s) => s.pushToast);

  const [sectionOpen, setSectionOpen] = useState({ files: true, dbs: true, tags: true });
  const [filterText, setFilterText] = useState('');
  const [sortMode, setSortMode] = useState<TreeSortMode>('name-asc');
  const [dragPath, setDragPath] = useState<string | null>(null);
  const [dropFolder, setDropFolder] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<CtxMenuState | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCtxMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  const visibleTree = useMemo(() => {
    const sorted = sortTreeNodes(tree, sortMode);
    return filterTreeNodes(sorted, filterText);
  }, [tree, sortMode, filterText]);

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text);
    pushToast('success', `${t(lang, 'copied')}: ${text}`);
  };

  const handleDropToFolder = (targetFolder: string, sourceRel?: string) => {
    const src = sourceRel || dragPath;
    setDragPath(null);
    setDropFolder(null);
    if (!src) return;
    const nextPath = computeMovedRelPath(src, targetFolder);
    if (!nextPath) return;
    void renameFile(src, nextPath, autoUpdateLinks);
  };

  const openCtxMenu = (e: React.MouseEvent, node: TreeNode) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 204);
    const y = Math.min(e.clientY, window.innerHeight - 330);
    setCtxMenu({ x: Math.max(8, x), y: Math.max(8, y), node });
  };

  const renderNode = (node: TreeNode, depth = 0) => {
    const padLeft = 10 + depth * 14;
    if (node.kind === 'folder') {
      const isOpen = filterText.trim().length > 0 || Boolean(expanded[node.rel_path]);
      const isDropTarget = dropFolder === node.rel_path;
      return (
        <div key={node.rel_path}>
          <div
            data-tree-folder={node.rel_path}
            onClick={() => toggleFolder(node.rel_path)}
            onContextMenu={(e) => openCtxMenu(e, node)}
            onDragOver={(e) => {
              if (!dragPath) return;
              if (!computeMovedRelPath(dragPath, node.rel_path)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dropFolder !== node.rel_path) setDropFolder(node.rel_path);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target && dropFolder === node.rel_path) {
                setDropFolder(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              handleDropToFolder(node.rel_path, e.dataTransfer.getData('text/yundian-path'));
            }}
            style={{ paddingLeft: padLeft }}
            className={`group flex items-center justify-between gap-1 pr-2 py-1 rounded-md text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer select-none${
              isDropTarget ? ' yd-tree-drop-target' : ''
            }`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              <SidebarFileIcon
                setId={fileIconSet}
                kind={isOpen ? 'folder-open' : 'folder'}
                size={13.5}
              />
              <span className="truncate">{node.name}</span>
            </div>
            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onNewNote(node.rel_path);
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-muted)] cursor-pointer"
                title={t(lang, 'newNote')}
              >
                <FilePlus2 size={12} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRename(node);
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-muted)] cursor-pointer"
                title={t(lang, 'rename')}
              >
                <Pencil size={11} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(node);
                }}
                className="p-0.5 rounded hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] text-[var(--text-muted)] cursor-pointer"
                title={t(lang, 'delete')}
              >
                <Trash2 size={11} />
              </button>
            </div>
          </div>
          {isOpen && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const isActive =
      (node.kind === 'note' && activeTabId === `note:${node.rel_path}`) ||
      (node.kind === 'database' && activeTabId === `db:${node.rel_path}`);
    const label = node.name.replace(/\.(md|markdown|ydbase\.yaml)$/i, '');

    return (
      <div
        key={node.rel_path}
        draggable
        data-tree-file={node.rel_path}
        onDragStart={(e) => {
          setDragPath(node.rel_path);
          e.dataTransfer.setData('text/yundian-path', node.rel_path);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDragPath(null);
          setDropFolder(null);
        }}
        onContextMenu={(e) => openCtxMenu(e, node)}
        onClick={() => {
          if (node.kind === 'database') {
            openDatabase(node.rel_path);
          } else {
            void openNote(node.rel_path);
          }
        }}
        style={{ paddingLeft: padLeft + 14 }}
        className={`group flex items-center justify-between gap-1 pr-1.5 py-1 rounded-md text-[12.5px] cursor-pointer select-none ${
          isActive
            ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
        }${dragPath === node.rel_path ? ' opacity-50' : ''}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <SidebarFileIcon
            setId={fileIconSet}
            kind={node.kind === 'database' ? 'database' : 'note'}
            size={13.5}
          />
          <span className="truncate">{label}</span>
        </div>
        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRename(node);
            }}
            className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-muted)] cursor-pointer"
            title={t(lang, 'rename')}
          >
            <Pencil size={11} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(node);
            }}
            className="p-0.5 rounded hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] text-[var(--text-muted)] cursor-pointer"
            title={t(lang, 'delete')}
          >
            <Trash2 size={11} />
          </button>
        </div>
      </div>
    );
  };

  const ctxNode = ctxMenu?.node ?? null;
  const ctxStem = ctxNode
    ? ctxNode.name.replace(/\.(md|markdown)$/i, '')
    : '';
  const ctxTabId = ctxNode
    ? ctxNode.kind === 'database'
      ? `db:${ctxNode.rel_path}`
      : `note:${ctxNode.rel_path}`
    : null;

  return (
    <aside
      data-testid="sidebar"
      style={{ width: sidebarWidth }}
      className="flex flex-col shrink-0 h-full border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden"
    >
      <div className="flex items-center justify-between gap-1 px-2.5 py-2.5 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={yundianLogo}
            alt="Yundian"
            className="h-6 w-6 shrink-0 select-none"
            draggable={false}
          />
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
              {vault?.name ?? t(lang, 'appName')}
            </div>
            <div className="text-[10.5px] text-[var(--text-muted)] truncate">
              {t(lang, 'appName')}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-0 shrink-0">
          <button
            type="button"
            data-testid="sidebar-workbench-btn"
            onClick={() => openWorkbenchTab()}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={`${t(lang, 'workbench')} (Ctrl+Shift+H)`}
          >
            <LayoutDashboard size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => openGraphTab()}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={`${t(lang, 'knowledgeGraph')} (Ctrl+Shift+G)`}
          >
            <Network size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => onNewNote('')}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={t(lang, 'newNote')}
          >
            <FilePlus2 size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => onNewFolder('')}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={t(lang, 'newFolder')}
          >
            <FolderPlus size={13.5} />
          </button>
          <button
            type="button"
            onClick={() => onNewDb('')}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={t(lang, 'newDatabase')}
          >
            <Database size={13.5} />
          </button>
        </div>
      </div>

      {/* Quick Filter & Tree Controls */}
      <div className="flex items-center gap-1 px-2 pt-2 pb-1">
        <div className="relative flex-1 min-w-0 flex items-center">
          <Search size={11.5} className="absolute left-2 text-[var(--text-muted)] pointer-events-none" />
          <input
            data-testid="sidebar-filter-input"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={t(lang, 'filterFilesPlaceholder')}
            className="w-full h-6.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] pl-6 pr-5 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-border)]"
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText('')}
              className="absolute right-1 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Clear filter"
            >
              <X size={11} />
            </button>
          )}
        </div>
        <button
          type="button"
          data-testid="sidebar-sort-btn"
          onClick={() =>
            setSortMode((m) =>
              m === 'name-asc' ? 'name-desc' : m === 'name-desc' ? 'mtime-desc' : 'name-asc',
            )
          }
          className="h-6.5 w-6.5 flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          title={
            sortMode === 'name-asc'
              ? t(lang, 'sortByNameAsc')
              : sortMode === 'name-desc'
                ? t(lang, 'sortByNameDesc')
                : lang === 'zh-CN'
                  ? '按修改时间降序'
                  : 'Sort by modified time'
          }
        >
          {sortMode === 'name-asc' ? (
            <ArrowDownAZ size={12.5} />
          ) : sortMode === 'name-desc' ? (
            <ArrowUpZA size={12.5} />
          ) : (
            <Clock size={12} />
          )}
        </button>
        <button
          type="button"
          data-testid="sidebar-collapse-all-btn"
          onClick={() => setAllExpandedFolders({})}
          className="h-6.5 w-6.5 flex items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          title={t(lang, 'collapseAllFolders')}
        >
          <Minimize2 size={12} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-1.5 space-y-4">
        {/* Files (Root Drop Zone) */}
        <section
          data-tree-folder=""
          onDragOver={(e) => {
            if (!dragPath) return;
            if (!computeMovedRelPath(dragPath, '')) return;
            e.preventDefault();
            if (dropFolder !== '') setDropFolder('');
          }}
          onDrop={(e) => {
            e.preventDefault();
            handleDropToFolder('', e.dataTransfer.getData('text/yundian-path'));
          }}
          className={dropFolder === '' && dragPath ? 'rounded-md yd-tree-drop-target' : ''}
        >
          <button
            type="button"
            onClick={() => setSectionOpen((s) => ({ ...s, files: !s.files }))}
            className="w-full flex items-center gap-1 px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-secondary)] cursor-pointer"
          >
            {sectionOpen.files ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            <span>{t(lang, 'files')}</span>
          </button>
          {sectionOpen.files && (
            <div className="mt-0.5 space-y-0.5">
              {visibleTree.length === 0 ? (
                <div className="px-2 py-3 text-[11.5px] text-[var(--text-muted)]">
                  {filterText.trim()
                    ? lang === 'zh-CN'
                      ? '未找到匹配文件'
                      : 'No matching files'
                    : t(lang, 'emptyVaultHint')}
                </div>
              ) : (
                visibleTree.map((n) => renderNode(n))
              )}
            </div>
          )}
        </section>

        {/* Databases */}
        {databases.length > 0 && (
          <section>
            <button
              type="button"
              onClick={() => setSectionOpen((s) => ({ ...s, dbs: !s.dbs }))}
              className="w-full flex items-center gap-1 px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-secondary)] cursor-pointer"
            >
              {sectionOpen.dbs ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <span>{t(lang, 'databases')}</span>
            </button>
            {sectionOpen.dbs && (
              <div className="mt-0.5 space-y-0.5">
                {databases.map((db) => (
                  <button
                    key={db.rel_path}
                    type="button"
                    onClick={() => openDatabase(db.rel_path, db.name)}
                    className={`w-full flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12.5px] text-left cursor-pointer ${
                      activeTabId === `db:${db.rel_path}`
                        ? 'bg-[var(--bg-active)] text-[var(--accent)] font-medium'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <SidebarFileIcon setId={fileIconSet} kind="database" size={13.5} />
                    <span className="truncate">{db.name}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Tags */}
        {tags.length > 0 && (
          <section>
            <button
              type="button"
              onClick={() => setSectionOpen((s) => ({ ...s, tags: !s.tags }))}
              className="w-full flex items-center gap-1 px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-secondary)] cursor-pointer"
            >
              {sectionOpen.tags ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <span>{t(lang, 'tags')}</span>
            </button>
            {sectionOpen.tags && (
              <div className="mt-0.5 space-y-0.5">
                {tags.slice(0, 30).map((tg) => (
                  <button
                    key={tg.tag}
                    type="button"
                    onClick={() => setCommandOpen(true, `tag:${tg.tag} `)}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1 rounded-md text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="flex items-center gap-1 truncate">
                      <SidebarFileIcon setId={fileIconSet} kind="tag" size={11.5} />
                      <span className="truncate">{tg.tag}</span>
                    </span>
                    <span className="text-[10.5px] text-[var(--text-muted)] font-mono">
                      {tg.count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Bottom Quick Utilities: Daily Note & Trash */}
      <div className="shrink-0 flex items-center gap-1 px-2 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
        <button
          type="button"
          data-testid="sidebar-daily-btn"
          onClick={() => void openDailyNote()}
          title={`${t(lang, 'dailyNote')} (Ctrl+Shift+D)`}
          className="flex-1 flex items-center justify-center gap-1.5 h-7 rounded-md text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <CalendarDays size={13} />
          <span>{t(lang, 'dailyNote')}</span>
        </button>
        <button
          type="button"
          data-testid="sidebar-trash-btn"
          onClick={() => setTrashModalOpen(true)}
          title={t(lang, 'trashTitle')}
          className="flex items-center justify-center gap-1 h-7 px-2.5 rounded-md text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
        >
          <Trash2 size={12.5} />
          <span>{t(lang, 'trashTitle')}</span>
        </button>
      </div>

      {/* Right-click context menu */}
      {ctxMenu && ctxNode && (
        <div
          role="menu"
          data-testid="sidebar-context-menu"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="yd-ctx-menu"
        >
          {ctxNode.kind === 'folder' ? (
            <>
              <CtxItem icon={<FilePlus2 size={13} />} label={t(lang, 'newNote')} onClick={() => { setCtxMenu(null); onNewNote(ctxNode.rel_path); }} />
              <CtxItem icon={<FolderPlus size={13} />} label={t(lang, 'newFolder')} onClick={() => { setCtxMenu(null); onNewFolder(ctxNode.rel_path); }} />
              <CtxItem icon={<Database size={13} />} label={t(lang, 'newDatabase')} onClick={() => { setCtxMenu(null); onNewDb(ctxNode.rel_path); }} />
              <div className="yd-ctx-divider" />
              <CtxItem icon={<Pencil size={13} />} label={t(lang, 'rename')} onClick={() => { setCtxMenu(null); onRename(ctxNode); }} />
              <CtxItem icon={<Copy size={13} />} label={t(lang, 'copyRelPath')} onClick={() => { setCtxMenu(null); copyText(ctxNode.rel_path); }} />
              <CtxItem icon={<FolderOpen size={13} />} label={t(lang, 'revealInExplorer')} onClick={() => { setCtxMenu(null); void api.revealInExplorer(ctxNode.rel_path); }} />
              <div className="yd-ctx-divider" />
              <CtxItem danger icon={<Trash2 size={13} />} label={t(lang, 'delete')} onClick={() => { setCtxMenu(null); onDelete(ctxNode); }} />
            </>
          ) : (
            <>
              {ctxTabId && ctxTabId !== activeTabId && (
                <CtxItem
                  icon={<Columns2 size={13} />}
                  label={t(lang, 'openInSplit')}
                  onClick={() => {
                    setCtxMenu(null);
                    const exists = useAppStore.getState().tabs.some((tab) => tab.id === ctxTabId);
                    if (!exists) {
                      const title =
                        ctxNode.kind === 'database'
                          ? useAppStore.getState().databases.find((d) => d.rel_path === ctxNode.rel_path)?.name ??
                            ctxNode.name.replace(/\.ydbase\.yaml$/i, '')
                          : ctxStem;
                      useAppStore.setState((s) => ({
                        tabs: [
                          ...s.tabs,
                          {
                            id: ctxTabId,
                            kind: ctxNode.kind === 'database' ? 'database' : 'note',
                            rel_path: ctxNode.rel_path,
                            title,
                          },
                        ],
                      }));
                    }
                    openInSplitPane(ctxTabId);
                  }}
                />
              )}
              <CtxItem icon={<Pencil size={13} />} label={t(lang, 'rename')} onClick={() => { setCtxMenu(null); onRename(ctxNode); }} />
              <CtxItem icon={<Link2 size={13} />} label={t(lang, 'copyWikilink')} onClick={() => { setCtxMenu(null); copyText(`[[${ctxStem}]]`); }} />
              <CtxItem icon={<Copy size={13} />} label={t(lang, 'copyRelPath')} onClick={() => { setCtxMenu(null); copyText(ctxNode.rel_path); }} />
              <CtxItem icon={<FolderOpen size={13} />} label={t(lang, 'revealInExplorer')} onClick={() => { setCtxMenu(null); void api.revealInExplorer(ctxNode.rel_path); }} />
              <div className="yd-ctx-divider" />
              <CtxItem danger icon={<Trash2 size={13} />} label={t(lang, 'delete')} onClick={() => { setCtxMenu(null); onDelete(ctxNode); }} />
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function CtxItem({
  icon,
  label,
  onClick,
  danger = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`yd-ctx-item${danger ? ' is-danger' : ''}`}
    >
      <span className="shrink-0 opacity-80">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
