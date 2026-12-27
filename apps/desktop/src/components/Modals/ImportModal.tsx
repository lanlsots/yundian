import { useEffect, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, FolderInput, FolderOpen, Upload, X } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/ipc';
import { isApiError, type ImportKind, type ImportPreview } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';

export function ImportModal() {
  const open = useAppStore((s) => s.importModalOpen);
  const setOpen = useAppStore((s) => s.setImportModalOpen);
  const lang = useAppStore((s) => s.settings.language);
  const vault = useAppStore((s) => s.vault);
  const refreshVaultMeta = useAppStore((s) => s.refreshVaultMeta);
  const bumpDbRefresh = useAppStore((s) => s.bumpDbRefresh);
  const pushToast = useAppStore((s) => s.pushToast);

  const [kind, setKind] = useState<ImportKind>('obsidian_vault');
  const [sourcePath, setSourcePath] = useState('');
  const [targetName, setTargetName] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  const isCsv = kind === 'notion_csv';

  const handleBrowse = async () => {
    setError(null);
    try {
      const picked = isCsv ? await api.dialogPickImportFile() : await api.dialogPickFolder();
      if (picked) {
        setSourcePath(picked);
        setPreview(null);
      }
    } catch (e) {
      setError(isApiError(e) ? e.message : String(e));
    }
  };

  const handlePreview = async () => {
    if (!sourcePath.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.importPreview(sourcePath.trim(), kind);
      setPreview(res);
    } catch (e) {
      setPreview(null);
      setError(isApiError(e) ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleExecute = async () => {
    if (!sourcePath.trim() || !vault) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.importExecute(
        sourcePath.trim(),
        kind,
        targetName.trim() ? targetName.trim() : null,
      );
      await refreshVaultMeta();
      bumpDbRefresh();
      pushToast(
        'success',
        lang === 'zh-CN'
          ? `导入完成：${res.notes_imported} 篇笔记，${res.attachments_imported} 个附件，${res.databases_created} 个数据库 → ${res.target_folder}`
          : `Imported ${res.notes_imported} notes, ${res.attachments_imported} attachments, ${res.databases_created} databases → ${res.target_folder}`,
      );
      setPreview(null);
      setSourcePath('');
      setTargetName('');
      setOpen(false);
    } catch (e) {
      setError(isApiError(e) ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const kinds: Array<{ id: ImportKind; label: string; desc: string; icon: typeof FolderInput }> = [
    {
      id: 'obsidian_vault',
      label: lang === 'zh-CN' ? 'Obsidian 知识库' : 'Obsidian Vault',
      desc: lang === 'zh-CN' ? '自动跳过 .obsidian / .trash' : 'Skips .obsidian & .trash',
      icon: FolderInput,
    },
    {
      id: 'notion_folder',
      label: lang === 'zh-CN' ? 'Notion 导出目录' : 'Notion Folder',
      desc: lang === 'zh-CN' ? '自动剥离 32 位 ID 后缀' : 'Strips 32-hex ID suffixes',
      icon: FolderOpen,
    },
    {
      id: 'notion_csv',
      label: lang === 'zh-CN' ? 'Notion CSV 数据库' : 'Notion CSV',
      desc: lang === 'zh-CN' ? '转为 .ydbase + 行笔记' : 'Converts to .ydbase + rows',
      icon: FileSpreadsheet,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)]"
      onMouseDown={() => setOpen(false)}
    >
      <div
        data-testid="import-modal"
        className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-2">
            <Upload size={15} className="text-[var(--accent)]" />
            <h3 className="text-[14px] font-semibold">{t(lang, 'importTitle')}</h3>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
          <div className="grid grid-cols-3 gap-2">
            {kinds.map((item) => {
              const Icon = item.icon;
              const active = kind === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`import-kind-${item.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    setKind(item.id);
                    setPreview(null);
                    setError(null);
                  }}
                  className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                    active
                      ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <Icon size={14} />
                  <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                  <span className="text-[10.5px] text-[var(--text-muted)]">{item.desc}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <label className="text-[var(--text-secondary)] font-medium">
              {isCsv
                ? lang === 'zh-CN'
                  ? 'CSV 文件路径'
                  : 'CSV File Path'
                : lang === 'zh-CN'
                  ? '源文件夹路径'
                  : 'Source Folder Path'}
            </label>
            <div className="flex items-center gap-2">
              <input
                data-testid="import-source-input"
                value={sourcePath}
                onChange={(e) => {
                  setSourcePath(e.target.value);
                  setPreview(null);
                }}
                placeholder={
                  isCsv
                    ? lang === 'zh-CN'
                      ? '选择或输入 .csv 文件路径…'
                      : 'Pick or paste a .csv path…'
                    : lang === 'zh-CN'
                      ? '选择或输入源目录路径…'
                      : 'Pick or paste a folder path…'
                }
                className="flex-1 min-w-0 h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--accent-border)]"
              />
              <button
                type="button"
                data-testid="import-browse-btn"
                onClick={() => void handleBrowse()}
                className="h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
              >
                {lang === 'zh-CN' ? '浏览…' : 'Browse…'}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[var(--text-secondary)] font-medium">
              {lang === 'zh-CN' ? '目标子目录名（可选，位于 Imported/ 下）' : 'Target subfolder (optional, inside Imported/)'}
            </label>
            <input
              data-testid="import-target-input"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
              placeholder={lang === 'zh-CN' ? '留空则沿用源名称' : 'Leave blank to use source name'}
              className="w-full h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 font-mono text-[11.5px] outline-none focus:border-[var(--accent-border)]"
            />
          </div>

          <div className="text-[11px] text-[var(--text-muted)]">
            {lang === 'zh-CN'
              ? '安全保证：源目录仅做只读扫描，绝不修改或删除原文件；所有内容均安全复制至当前 Vault 的 Imported/ 子目录。'
              : 'Read-only guarantee: source files are never modified. Everything is copied safely into Imported/ inside the current Vault.'}
          </div>

          {error && (
            <div className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-[var(--danger)]">
              {error}
            </div>
          )}

          {preview && (
            <div
              data-testid="import-preview-card"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 space-y-2.5"
            >
              <div className="font-medium text-[var(--text-primary)]">
                {lang === 'zh-CN' ? `预览：${preview.source_name}` : `Preview: ${preview.source_name}`}
              </div>
              <div className="grid grid-cols-4 gap-2">
                <StatBox label={lang === 'zh-CN' ? '笔记' : 'Notes'} value={preview.notes_count} />
                <StatBox label={lang === 'zh-CN' ? '附件' : 'Assets'} value={preview.attachments_count} />
                <StatBox label={lang === 'zh-CN' ? '数据库' : 'Databases'} value={preview.databases_count} />
                <StatBox label={lang === 'zh-CN' ? '已跳过' : 'Skipped'} value={preview.skipped_count} />
              </div>
              {preview.warnings.length > 0 && (
                <div className="space-y-1 rounded-md bg-[var(--warning-soft)] border border-[var(--warning)]/25 p-2 text-[11px] text-[var(--warning)]">
                  {preview.warnings.slice(0, 6).map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle size={12} className="shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                  {preview.warnings.length > 6 && (
                    <div>… +{preview.warnings.length - 6}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
          <button
            type="button"
            data-testid="import-preview-btn"
            disabled={busy || !sourcePath.trim()}
            onClick={() => void handlePreview()}
            className="h-8 px-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
          >
            {lang === 'zh-CN' ? '只读预览' : 'Preview'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-8 px-3 rounded-md border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {t(lang, 'cancel')}
            </button>
            <button
              type="button"
              data-testid="import-execute-btn"
              disabled={busy || !preview || !vault}
              onClick={() => void handleExecute()}
              className="h-8 px-3.5 rounded-md bg-[var(--accent)] text-[var(--text-inverse)] text-xs font-medium hover:bg-[var(--accent-hover)] disabled:opacity-45 cursor-pointer"
            >
              {busy
                ? lang === 'zh-CN'
                  ? '处理中…'
                  : 'Importing…'
                : lang === 'zh-CN'
                  ? '确认导入'
                  : 'Import'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function StatBox({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-center">
      <div className="text-[15px] font-semibold font-mono text-[var(--text-primary)]">{value}</div>
      <div className="text-[10.5px] text-[var(--text-muted)]">{label}</div>
    </div>
  );
}
