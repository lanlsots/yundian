import { useEffect, useState } from 'react';
import { Activity, Database, FilePlus2, FileText, LayoutDashboard, Moon, Network, RefreshCw, Search, Settings } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import type { SearchHit } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';

interface CommandPaletteProps {
  onNewNote: () => void;
  onNewDb: () => void;
}

export function CommandPalette({ onNewNote, onNewDb }: CommandPaletteProps) {
  const open = useAppStore((s) => s.commandOpen);
  const initialQuery = useAppStore((s) => s.commandInitialQuery);
  const setOpen = useAppStore((s) => s.setCommandOpen);
  const lang = useAppStore((s) => s.settings.language);
  const openNote = useAppStore((s) => s.openNote);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const rebuildIndex = useAppStore((s) => s.rebuildIndex);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const openWorkbenchTab = useAppStore((s) => s.openWorkbenchTab);

  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery(initialQuery);
      setSelectedIdx(0);
    }
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    if (!query.trim()) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchNotes({ text: query, limit: 20 });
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
  }, [open, query]);

  if (!open) return null;

  const commands = [
    { id: 'workbench', label: t(lang, 'cmdOpenWorkbench'), icon: LayoutDashboard, run: () => openWorkbenchTab() },
    { id: 'graph', label: t(lang, 'cmdOpenGraph'), icon: Network, run: () => openGraphTab() },
    { id: 'graph-health', label: t(lang, 'cmdGraphHealth'), icon: Activity, run: () => openGraphTab({ health: true }) },
    { id: 'new-note', label: t(lang, 'cmdNewNote'), icon: FilePlus2, run: onNewNote },
    { id: 'new-db', label: t(lang, 'cmdNewDb'), icon: Database, run: onNewDb },
    { id: 'theme', label: t(lang, 'cmdToggleTheme'), icon: Moon, run: () => void toggleTheme() },
    { id: 'rebuild', label: t(lang, 'cmdRebuildIndex'), icon: RefreshCw, run: () => void rebuildIndex() },
    { id: 'settings', label: t(lang, 'cmdOpenSettings'), icon: Settings, run: () => setSettingsOpen(true) },
  ];

  const showCommands = !query.trim() || query.startsWith('>');
  const totalCount = query.trim() && !query.startsWith('>') ? hits.length : commands.length;

  const runSelected = async (idx: number) => {
    if (showCommands) {
      const cmd = commands[idx];
      if (cmd) {
        setOpen(false);
        cmd.run();
      }
    } else {
      let target: SearchHit | undefined = hits[idx];
      if (!target && query.trim()) {
        try {
          const fresh = await api.searchNotes({ text: query, limit: 20 });
          target = fresh[0];
        } catch {
          target = undefined;
        }
      }
      if (target) {
        setOpen(false);
        void openNote(target.rel_path);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] bg-[var(--bg-overlay)]"
      onMouseDown={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search size={15} className="text-[var(--text-muted)] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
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

        <div className="max-h-80 overflow-y-auto p-1.5">
          {showCommands ? (
            commands.map((cmd, i) => {
              const Icon = cmd.icon;
              return (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={() => runSelected(i)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-left text-[13px] cursor-pointer ${
                    i === selectedIdx
                      ? 'bg-[var(--bg-active)] text-[var(--accent)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Icon size={14} className="shrink-0 opacity-80" />
                  <span>{cmd.label}</span>
                </button>
              );
            })
          ) : hits.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              {t(lang, 'noResults')}
            </div>
          ) : (
            hits.map((h, i) => (
              <button
                key={h.rel_path}
                type="button"
                onClick={() => runSelected(i)}
                className={`w-full flex flex-col gap-0.5 px-3 py-2 rounded-md text-left cursor-pointer ${
                  i === selectedIdx
                    ? 'bg-[var(--bg-active)]'
                    : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)] truncate">
                    <FileText size={13} className="text-[var(--text-muted)] shrink-0" />
                    <span className="truncate">{h.title}</span>
                  </span>
                  <span className="text-[10.5px] text-[var(--text-muted)] font-mono shrink-0">
                    {h.rel_path}
                  </span>
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)] line-clamp-1 pl-5">
                  {h.snippet}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
