import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  FilePlus2,
  FolderPlus,
  LayoutDashboard,
  Network,
  Pencil,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n';
import type { TreeNode } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { SidebarFileIcon } from './fileIconSets';
import yundianLogo from '../../assets/yundian-logo.png';

interface SidebarProps {
  onNewNote: (parentFolder?: string) => void;
  onNewFolder: (parentFolder?: string) => void;
  onNewDb: (parentFolder?: string) => void;
  onRename: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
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
  const tree = useAppStore((s) => s.tree);
  const databases = useAppStore((s) => s.databases);
  const tags = useAppStore((s) => s.tags);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const openNote = useAppStore((s) => s.openNote);
  const openDatabase = useAppStore((s) => s.openDatabase);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const openWorkbenchTab = useAppStore((s) => s.openWorkbenchTab);
  const fileIconSet = useAppStore((s) => s.fileIconSet);
  const setCommandOpen = useAppStore((s) => s.setCommandOpen);

  const [expanded, setExpanded] = useState<Record<string, boolean>>({ Projects: true });
  const [sectionOpen, setSectionOpen] = useState({ files: true, dbs: true, tags: true });

  const toggleFolder = (rel: string) =>
    setExpanded((prev) => ({ ...prev, [rel]: !prev[rel] }));

  const renderNode = (node: TreeNode, depth = 0) => {
    const padLeft = 10 + depth * 14;
    if (node.kind === 'folder') {
      const isOpen = Boolean(expanded[node.rel_path]);
      return (
        <div key={node.rel_path}>
          <div
            onClick={() => toggleFolder(node.rel_path)}
            style={{ paddingLeft: padLeft }}
            className="group flex items-center justify-between gap-1 pr-2 py-1 rounded-md text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer select-none"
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
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNewNote(node.rel_path);
              }}
              className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-muted)] cursor-pointer"
              title={t(lang, 'newNote')}
            >
              <FilePlus2 size={12} />
            </button>
          </div>
          {isOpen && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const isActive =
      node.kind === 'note' && activeTabId === `note:${node.rel_path}`;
    const label = node.name.replace(/\.(md|markdown|ydbase\.yaml)$/i, '');

    return (
      <div
        key={node.rel_path}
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
        }`}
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

  return (
    <aside className="flex flex-col w-[264px] shrink-0 h-full border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-hidden">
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

      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-4">
        {/* Files */}
        <section>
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
              {tree.length === 0 ? (
                <div className="px-2 py-3 text-[11.5px] text-[var(--text-muted)]">
                  {t(lang, 'emptyVaultHint')}
                </div>
              ) : (
                tree.map((n) => renderNode(n))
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
    </aside>
  );
}
