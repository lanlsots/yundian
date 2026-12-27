import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Code2,
  Copy,
  Database,
  Download,
  FilePlus2,
  FileText,
  FolderOpen,
  Keyboard,
  LayoutDashboard,
  Maximize2,
  Moon,
  Network,
  Printer,
  RefreshCw,
  Search,
  Settings,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { t } from '../../i18n';
import { buildNoteExportHtml, sanitizeFileStem } from '../../lib/exportNote';
import { api, hasBackend } from '../../lib/ipc';
import type { SearchHit } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';

interface CommandPaletteProps {
  onNewNote: () => void;
  onNewDb: () => void;
}

/** Safely highlight search terms without slicing UTF-16 surrogates or injecting HTML. */
function HighlightedSnippet({ text, query }: { text: string; query: string }) {
  const parts = useMemo(() => {
    const terms = query
      .split(/\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith('tag:') && !s.startsWith('path:'));
    if (terms.length === 0 || !text) return [{ text, hit: false }];
    const escaped = terms
      .sort((a, b) => b.length - a.length)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(${escaped.join('|')})`, 'gi');
    const chunks = text.split(re);
    const termSet = new Set(terms.map((s) => s.toLowerCase()));
    return chunks
      .filter((c) => c.length > 0)
      .map((c) => ({ text: c, hit: termSet.has(c.toLowerCase()) }));
  }, [text, query]);

  return (
    <>
      {parts.map((p, i) =>
        p.hit ? (
          <mark
            key={i}
            className="bg-[var(--warning-soft)] text-[var(--text-primary)] rounded-sm px-0.5 font-medium"
          >
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

export function CommandPalette({ onNewNote, onNewDb }: CommandPaletteProps) {
  const open = useAppStore((s) => s.commandOpen);
  const initialQuery = useAppStore((s) => s.commandInitialQuery);
  const setOpen = useAppStore((s) => s.setCommandOpen);
  const lang = useAppStore((s) => s.settings.language);
  const recentNotePaths = useAppStore((s) => s.recentNotePaths);
  const openNote = useAppStore((s) => s.openNote);
  const pickAndOpenVault = useAppStore((s) => s.pickAndOpenVault);
  const pickAndOpenMarkdownFile = useAppStore((s) => s.pickAndOpenMarkdownFile);
  const openDailyNote = useAppStore((s) => s.openDailyNote);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const rebuildIndex = useAppStore((s) => s.rebuildIndex);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const setTrashModalOpen = useAppStore((s) => s.setTrashModalOpen);
  const setImportModalOpen = useAppStore((s) => s.setImportModalOpen);
  const pushToast = useAppStore((s) => s.pushToast);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const openWorkbenchTab = useAppStore((s) => s.openWorkbenchTab);
  const cycleEditorMode = useAppStore((s) => s.cycleEditorMode);
  const toggleZenMode = useAppStore((s) => s.toggleZenMode);
  const navBack = useAppStore((s) => s.navBack);
  const navForward = useAppStore((s) => s.navForward);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setSelectedIdx(0);
    }
  }, [open, initialQuery]);

  const isCommandMode = query.startsWith('>');
  const trimmedQuery = query.trim();

  useEffect(() => {
    if (!open || isCommandMode || !trimmedQuery) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchNotes({ text: query, limit: 25 });
        if (!cancelled) {
          setHits(res);
          setSelectedIdx(0);
        }
      } catch {
        if (!cancelled) setHits([]);
      }
    }, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, isCommandMode, trimmedQuery]);

  const allCommands = useMemo(
    () => [
      { id: 'open-md', label: `${t(lang, 'openMarkdownFile')} (Ctrl+O)`, keywords: 'open markdown file md 打开 文件 独立', icon: FileText, run: () => void pickAndOpenMarkdownFile() },
      { id: 'open-vault', label: t(lang, 'openVault'), keywords: 'open vault folder 打开 知识库 文件夹', icon: FolderOpen, run: () => void pickAndOpenVault() },
      { id: 'daily', label: `${lang === 'zh-CN' ? '命令：打开今日日记' : 'Command: Open Daily Note'} (Ctrl+Shift+D)`, keywords: 'daily journal diary 日记 今日', icon: CalendarDays, run: () => void openDailyNote() },
      { id: 'workbench', label: t(lang, 'cmdOpenWorkbench'), keywords: 'workbench home 工作台', icon: LayoutDashboard, run: () => openWorkbenchTab() },
      { id: 'graph', label: t(lang, 'cmdOpenGraph'), keywords: 'graph network 图谱', icon: Network, run: () => openGraphTab() },
      { id: 'graph-health', label: t(lang, 'cmdGraphHealth'), keywords: 'health orphan ghost 体检 孤岛', icon: Activity, run: () => openGraphTab({ health: true }) },
      { id: 'new-note', label: t(lang, 'cmdNewNote'), keywords: 'new note create 新建 笔记', icon: FilePlus2, run: onNewNote },
      { id: 'new-db', label: t(lang, 'cmdNewDb'), keywords: 'new database table kanban 数据库', icon: Database, run: onNewDb },
      { id: 'mode', label: `${lang === 'zh-CN' ? '命令：切换编辑模式（实时 / 源码 / 阅读）' : 'Command: Cycle Editor Mode'} (Ctrl+Shift+M)`, keywords: 'mode source reading live 模式 源码 阅读 实时', icon: Code2, run: () => cycleEditorMode() },
      { id: 'zen', label: `${lang === 'zh-CN' ? '命令：切换专注写作模式' : 'Command: Toggle Focus Mode'} (Ctrl+\\)`, keywords: 'zen focus 专注', icon: Maximize2, run: () => toggleZenMode() },
      { id: 'trash', label: lang === 'zh-CN' ? '命令：打开回收站' : 'Command: Open Trash', keywords: 'trash delete restore 回收站 恢复', icon: Trash2, run: () => setTrashModalOpen(true) },
      { id: 'import', label: t(lang, 'cmdImport'), keywords: 'import obsidian notion csv migrate 导入 迁移', icon: Upload, run: () => setImportModalOpen(true) },
      { id: 'export-html', label: t(lang, 'exportHtml'), keywords: 'export html save 导出', icon: Download, run: () => {
        const note = useAppStore.getState().activeNote;
        if (!note) return;
        const html = buildNoteExportHtml(note.title, note.content);
        const fn = `${sanitizeFileStem(note.title)}.html`;
        if (hasBackend()) {
          void api.dialogSaveHtml(fn, html).then((dest) => {
            if (dest) pushToast('success', `${t(lang, 'exportedHtml')}: ${dest}`);
          }).catch((e) => pushToast('error', String(e)));
        }
      } },
      { id: 'export-pdf', label: t(lang, 'exportPrintPdf'), keywords: 'print pdf export 打印 导出', icon: Printer, run: () => window.print() },
      { id: 'copy-md', label: t(lang, 'copyMarkdown'), keywords: 'copy markdown 复制', icon: Copy, run: () => {
        const note = useAppStore.getState().activeNote;
        if (!note) return;
        void navigator.clipboard.writeText(note.content)
          .then(() => pushToast('success', t(lang, 'copiedMarkdown')))
          .catch(() => {});
      } },
      { id: 'shortcuts', label: `${t(lang, 'shortcutsTitle')} (Ctrl+/)`, keywords: 'shortcuts hotkeys keys 快捷键 帮助', icon: Keyboard, run: () => setShortcutsOpen(true) },
      { id: 'back', label: `${t(lang, 'navBack')} (Alt+←)`, keywords: 'back history 后退', icon: ArrowLeft, run: () => void navBack() },
      { id: 'forward', label: `${t(lang, 'navForward')} (Alt+→)`, keywords: 'forward history 前进', icon: ArrowRight, run: () => void navForward() },
      { id: 'theme', label: t(lang, 'cmdToggleTheme'), keywords: 'theme dark light 主题 深色 浅色', icon: Moon, run: () => void toggleTheme() },
      { id: 'rebuild', label: t(lang, 'cmdRebuildIndex'), keywords: 'rebuild index 索引', icon: RefreshCw, run: () => void rebuildIndex() },
      { id: 'settings', label: t(lang, 'cmdOpenSettings'), keywords: 'settings config 设置', icon: Settings, run: () => setSettingsOpen(true) },
    ],
    [
      lang,
      pickAndOpenVault,
      pickAndOpenMarkdownFile,
      openDailyNote,
      openWorkbenchTab,
      openGraphTab,
      onNewNote,
      onNewDb,
      cycleEditorMode,
      toggleZenMode,
      setTrashModalOpen,
      setImportModalOpen,
      setShortcutsOpen,
      pushToast,
      navBack,
      navForward,
      toggleTheme,
      rebuildIndex,
      setSettingsOpen,
    ],
  );

  const filteredCommands = useMemo(() => {
    const q = isCommandMode ? query.slice(1).trim().toLowerCase() : '';
    if (!q) return allCommands;
    return allCommands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.keywords.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q),
    );
  }, [allCommands, isCommandMode, query]);

  if (!open) return null;

  const showZeroState = !trimmedQuery;
  const showCommands = isCommandMode || showZeroState;
  const recentItems = showZeroState ? recentNotePaths.slice(0, 4) : [];

  type FlatAction = { key: string; run: () => void };
  const flatActions: FlatAction[] = showCommands
    ? [
        ...recentItems.map((rp) => ({
          key: `recent:${rp}`,
          run: () => {
            setOpen(false);
            void openNote(rp);
          },
        })),
        ...filteredCommands.map((cmd) => ({
          key: `cmd:${cmd.id}`,
          run: () => {
            setOpen(false);
            cmd.run();
          },
        })),
      ]
    : hits.map((h) => ({
        key: `hit:${h.rel_path}`,
        run: () => {
          setOpen(false);
          void openNote(h.rel_path, h.matched_heading ?? undefined);
        },
      }));

  const totalCount = flatActions.length;

  const runSelected = async (idx: number) => {
    const act = flatActions[idx];
    if (act) {
      act.run();
      return;
    }
    if (!showCommands && trimmedQuery) {
      try {
        const fresh = await api.searchNotes({ text: query, limit: 20 });
        if (fresh[0]) {
          setOpen(false);
          void openNote(fresh[0].rel_path);
        }
      } catch {
        // Ignore transient search errors.
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-[var(--bg-overlay)]"
      onMouseDown={() => setOpen(false)}
    >
      <div
        data-testid="command-palette"
        className="w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search size={15} className="text-[var(--text-muted)] shrink-0" />
          <input
            autoFocus
            data-testid="command-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder={t(lang, 'searchPlaceholder')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(Math.max(0, totalCount - 1), i + 1));
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                void runSelected(selectedIdx);
              }
            }}
            className="flex-1 bg-transparent text-[13.5px] text-[var(--text-primary)] outline-none"
          />
          <kbd className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] font-mono">
            ESC
          </kbd>
        </div>

        {/* Quick qualifier pills */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[11px]">
          <button
            type="button"
            onClick={() => setQuery((q) => (q.includes('tag:') ? q : `tag:${q}`))}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <Tag size={10} />
            <span>tag:</span>
          </button>
          <button
            type="button"
            onClick={() => setQuery((q) => (q.includes('path:') ? q : `path:${q}`))}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <FolderOpen size={10} />
            <span>path:</span>
          </button>
          <button
            type="button"
            onClick={() => setQuery('>')}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
          >
            <BookOpen size={10} />
            <span>&gt; {lang === 'zh-CN' ? '命令' : 'Commands'}</span>
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {showCommands ? (
            <>
              {recentItems.length > 0 && (
                <div className="mb-1">
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {t(lang, 'recentNotes')}
                  </div>
                  {recentItems.map((rp, i) => {
                    const name = rp.split('/').pop()?.replace(/\.(md|markdown)$/i, '') ?? rp;
                    return (
                      <button
                        key={rp}
                        type="button"
                        onClick={() => void runSelected(i)}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-md text-left text-[12.5px] cursor-pointer ${
                          i === selectedIdx
                            ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0 truncate">
                          <FileText size={13} className="shrink-0 opacity-75" />
                          <span className="truncate">{name}</span>
                        </span>
                        <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0 truncate max-w-[180px]">
                          {rp}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredCommands.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  {t(lang, 'noResults')}
                </div>
              ) : (
                filteredCommands.map((cmd, idx) => {
                  const flatIdx = recentItems.length + idx;
                  const Icon = cmd.icon;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      data-testid={`cmd-item-${cmd.id}`}
                      onClick={() => void runSelected(flatIdx)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left text-[13px] cursor-pointer ${
                        flatIdx === selectedIdx
                          ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                          : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <Icon size={14} className="shrink-0 opacity-80" />
                      <span className="truncate">{cmd.label}</span>
                    </button>
                  );
                })
              )}
            </>
          ) : hits.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t(lang, 'noResults')}
            </div>
          ) : (
            hits.map((h, i) => (
              <button
                key={h.rel_path}
                type="button"
                data-testid="search-hit-item"
                onClick={() => void runSelected(i)}
                className={`w-full flex flex-col gap-0.5 px-3 py-2 rounded-md text-left cursor-pointer ${
                  i === selectedIdx ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)] truncate">
                    <FileText size={13} className="text-[var(--text-muted)] shrink-0" />
                    <span className="truncate">
                      <HighlightedSnippet text={h.title} query={query} />
                    </span>
                    {h.matched_heading && (
                      <span className="shrink-0 rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] font-normal text-[var(--accent)] truncate max-w-[160px]">
                        # {h.matched_heading}
                      </span>
                    )}
                  </span>
                  <span className="text-[10.5px] text-[var(--text-muted)] font-mono shrink-0">
                    {h.rel_path}
                  </span>
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] line-clamp-1 pl-5">
                  <HighlightedSnippet text={h.snippet} query={query} />
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
