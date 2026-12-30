import { useEffect, useState } from 'react';
import { FileText, Folder, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import type { TrashEntryDto } from '../../lib/types';
import { formatBytes } from '../../store/templates';
import { useAppStore } from '../../store/useAppStore';

export function TrashModal() {
  const open = useAppStore((s) => s.trashModalOpen);
  const setOpen = useAppStore((s) => s.setTrashModalOpen);
  const lang = useAppStore((s) => s.settings.language);
  const refreshVaultMeta = useAppStore((s) => s.refreshVaultMeta);
  const bumpDbRefresh = useAppStore((s) => s.bumpDbRefresh);
  const pushToast = useAppStore((s) => s.pushToast);

  const [items, setItems] = useState<TrashEntryDto[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setItems(await api.trashList());
    } catch (e) {
      pushToast('error', String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const handleRestore = async (entry: TrashEntryDto) => {
    try {
      const restored = await api.trashRestore(entry.trash_name);
      await refreshVaultMeta();
      bumpDbRefresh();
      await load();
      pushToast(
        'success',
        lang === 'zh-CN' ? `已恢复至 ${restored}` : `Restored to ${restored}`,
      );
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const handlePurgeOne = async (entry: TrashEntryDto) => {
    try {
      await api.trashPurge(entry.trash_name);
      await load();
      pushToast(
        'info',
        lang === 'zh-CN' ? '已彻底删除' : 'Permanently deleted',
      );
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  const handlePurgeAll = async () => {
    try {
      const count = await api.trashPurge(null);
      await load();
      pushToast(
        'info',
        lang === 'zh-CN' ? `已清空 ${count} 个项目` : `Purged ${count} items`,
      );
    } catch (e) {
      pushToast('error', String(e));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)]"
      onMouseDown={() => setOpen(false)}
    >
      <div
        data-testid="trash-modal"
        className="w-full max-w-xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Trash2 size={15} className="text-[var(--text-muted)]" />
            <h3 className="text-[14px] font-semibold">{t(lang, 'trashTitle')}</h3>
            <span className="text-[11px] font-mono text-[var(--text-muted)]">({items.length})</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void load()}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
              title="Refresh"
            >
              <RefreshCw size={13} />
            </button>
            {items.length > 0 && (
              <button
                type="button"
                data-testid="trash-empty-btn"
                onClick={() => void handlePurgeAll()}
                className="px-2 py-1 rounded text-[11px] border border-[var(--danger)]/40 text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
              >
                {t(lang, 'trashEmptyAll')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto p-3 space-y-1.5">
          {loading ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">…</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {t(lang, 'trashEmpty')}
            </div>
          ) : (
            items.map((entry) => (
              <div
                key={entry.trash_name}
                data-testid="trash-row"
                className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {entry.is_dir ? (
                    <Folder size={15} className="shrink-0 text-[var(--accent)]" />
                  ) : (
                    <FileText size={15} className="shrink-0 text-[var(--text-muted)]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                      {entry.original_rel_path}
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                      {entry.is_dir ? (lang === 'zh-CN' ? '文件夹 · ' : 'Folder · ') : ''}
                      {formatBytes(entry.size_bytes)} ·{' '}
                      {entry.deleted_at_ms > 0
                        ? new Date(entry.deleted_at_ms).toLocaleString()
                        : entry.trash_name}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    data-testid={`trash-restore-${entry.trash_name}`}
                    onClick={() => void handleRestore(entry)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90 cursor-pointer"
                  >
                    <RotateCcw size={11} />
                    <span>{t(lang, 'trashRestore')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePurgeOne(entry)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                    title={t(lang, 'trashDeleteForever')}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
