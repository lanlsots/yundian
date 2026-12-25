import { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, FolderOpen, RefreshCw, Trash2, X } from 'lucide-react';
import { t } from '../../i18n';
import { api, hasBackend } from '../../lib/ipc';
import type { FileAssocStatusDto } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { FILE_ICON_SETS, IconSetPreview } from '../Sidebar/fileIconSets';

export function SettingsModal() {
  const open = useAppStore((s) => s.settingsOpen);
  const setOpen = useAppStore((s) => s.setSettingsOpen);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const vault = useAppStore((s) => s.vault);
  const rebuildIndex = useAppStore((s) => s.rebuildIndex);
  const pickAndOpenVault = useAppStore((s) => s.pickAndOpenVault);
  const outlineSide = useAppStore((s) => s.outlineSide);
  const setOutlineSide = useAppStore((s) => s.setOutlineSide);
  const fileIconSet = useAppStore((s) => s.fileIconSet);
  const setFileIconSet = useAppStore((s) => s.setFileIconSet);
  const autoUpdateBacklinks = useAppStore((s) => s.autoUpdateBacklinksOnMove);
  const setAutoUpdateBacklinks = useAppStore((s) => s.setAutoUpdateBacklinksOnMove);
  const dailyNotesFolder = useAppStore((s) => s.dailyNotesFolder);
  const setDailyNotesFolder = useAppStore((s) => s.setDailyNotesFolder);
  const templatesFolder = useAppStore((s) => s.templatesFolder);
  const setTemplatesFolder = useAppStore((s) => s.setTemplatesFolder);
  const setTrashModalOpen = useAppStore((s) => s.setTrashModalOpen);
  const pushToast = useAppStore((s) => s.pushToast);

  const [assocStatus, setAssocStatus] = useState<FileAssocStatusDto | null>(null);
  const [assocBusy, setAssocBusy] = useState(false);

  useEffect(() => {
    if (!open || !hasBackend()) return;
    api
      .fileAssocStatus()
      .then(setAssocStatus)
      .catch(() => setAssocStatus(null));
  }, [open]);

  if (!open) return null;
  const lang = settings.language;

  const handleRegisterAssoc = async () => {
    setAssocBusy(true);
    try {
      const next = await api.fileAssocRegister(true);
      setAssocStatus(next);
      pushToast(
        'success',
        lang === 'zh-CN'
          ? '已注册 .md 关联并打开系统默认应用设置'
          : 'Registered .md association and opened Default Apps settings',
      );
    } catch (e) {
      pushToast('error', String(e));
    } finally {
      setAssocBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-overlay)]"
      onMouseDown={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl max-h-[86vh] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-lg)' }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
          <h3 className="text-[14px] font-semibold">{t(lang, 'settings')}</h3>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 space-y-4 text-[13px] overflow-y-auto flex-1">
          <Row label={t(lang, 'theme')}>
            <select
              value={settings.theme}
              onChange={(e) =>
                void updateSettings({ theme: e.target.value as 'system' | 'light' | 'dark' })
              }
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
            >
              <option value="system">{t(lang, 'themeSystem')}</option>
              <option value="light">{t(lang, 'themeLight')}</option>
              <option value="dark">{t(lang, 'themeDark')}</option>
            </select>
          </Row>

          <Row label={t(lang, 'language')}>
            <select
              value={settings.language}
              onChange={(e) =>
                void updateSettings({ language: e.target.value as 'zh-CN' | 'en-US' })
              }
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
            >
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </select>
          </Row>

          <Row label={t(lang, 'editorWidth')}>
            <select
              value={settings.editor_width}
              onChange={(e) =>
                void updateSettings({ editor_width: e.target.value as 'normal' | 'wide' })
              }
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
            >
              <option value="normal">{t(lang, 'widthNormal')}</option>
              <option value="wide">{t(lang, 'widthWide')}</option>
            </select>
          </Row>

          <Row label={t(lang, 'outlinePosition')}>
            <select
              data-testid="settings-outline-side"
              value={outlineSide}
              onChange={(e) => setOutlineSide(e.target.value as 'left' | 'right')}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs outline-none"
            >
              <option value="right">{t(lang, 'outlineRight')}</option>
              <option value="left">{t(lang, 'outlineLeft')}</option>
            </select>
          </Row>

          <div className="space-y-2">
            <div className="text-[var(--text-secondary)]">{t(lang, 'fileIconSet')}</div>
            <div className="grid grid-cols-5 gap-1.5" data-testid="settings-icon-sets">
              {FILE_ICON_SETS.map((item) => {
                const active = fileIconSet === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`icon-set-${item.id}`}
                    aria-pressed={active}
                    onClick={() => setFileIconSet(item.id)}
                    title={lang === 'zh-CN' ? item.descZh : item.descEn}
                    className={`yd-iconset-card${active ? ' active' : ''}`}
                  >
                    <IconSetPreview setId={item.id} />
                    <span className="text-[11px] font-medium truncate">
                      {lang === 'zh-CN' ? item.nameZh : item.nameEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <Row label={t(lang, 'fontSize')}>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={12}
                max={22}
                value={settings.font_size}
                onChange={(e) => void updateSettings({ font_size: Number(e.target.value) })}
                className="w-28 accent-[var(--accent)]"
              />
              <span className="font-mono text-xs text-[var(--text-muted)] w-9">
                {settings.font_size}px
              </span>
            </div>
          </Row>

          <Row label={t(lang, 'autoUpdateBacklinksOnMove')}>
            <input
              type="checkbox"
              data-testid="settings-auto-update-links"
              checked={autoUpdateBacklinks}
              onChange={(e) => setAutoUpdateBacklinks(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent)] cursor-pointer"
            />
          </Row>

          <Row label={t(lang, 'dailyNotesFolder')}>
            <input
              data-testid="settings-daily-folder"
              value={dailyNotesFolder}
              onChange={(e) => setDailyNotesFolder(e.target.value)}
              className="w-36 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs font-mono outline-none focus:border-[var(--accent-border)]"
            />
          </Row>

          <Row label={t(lang, 'templatesFolder')}>
            <input
              data-testid="settings-templates-folder"
              value={templatesFolder}
              onChange={(e) => setTemplatesFolder(e.target.value)}
              className="w-36 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-xs font-mono outline-none focus:border-[var(--accent-border)]"
            />
          </Row>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                {assocStatus?.is_default_md ? (
                  <CheckCircle2 size={14} className="text-[var(--success)] shrink-0" />
                ) : (
                  <FileCheck2 size={14} className="text-[var(--text-muted)] shrink-0" />
                )}
                <span className="text-[var(--text-secondary)]">{t(lang, 'fileAssocLabel')}</span>
                {assocStatus?.is_default_md ? (
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--success-soft)] text-[var(--success)]">
                    {t(lang, 'fileAssocDefault')}
                  </span>
                ) : assocStatus?.registered ? (
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)]">
                    {t(lang, 'fileAssocRegistered')}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                data-testid="settings-register-md-btn"
                disabled={assocBusy || assocStatus?.supported === false}
                onClick={() => void handleRegisterAssoc()}
                className="px-2.5 py-1 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] text-xs font-medium hover:opacity-90 disabled:opacity-45 cursor-pointer shrink-0"
              >
                {t(lang, 'fileAssocBtn')}
              </button>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              {t(lang, 'fileAssocHint')}
            </div>
          </div>

          {vault && (
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">{t(lang, 'vaultPath')}</div>
                <div className="text-xs font-mono truncate text-[var(--text-secondary)]">
                  {vault.root_path}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">{t(lang, 'cacheDir')}</div>
                <div className="text-xs font-mono truncate text-[var(--text-secondary)]">
                  {vault.cache_dir}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void pickAndOpenVault()}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <FolderOpen size={13} />
                  <span>{t(lang, 'openVault')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void api.revealInExplorer(null)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span>{t(lang, 'revealInExplorer')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void rebuildIndex()}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <RefreshCw size={13} />
                  <span>{t(lang, 'rebuildIndex')}</span>
                </button>
                <button
                  type="button"
                  data-testid="settings-open-trash-btn"
                  onClick={() => {
                    setOpen(false);
                    setTrashModalOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] text-xs hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Trash2 size={13} />
                  <span>{t(lang, 'trashTitle')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-[var(--text-secondary)]">{label}</span>
      {children}
    </div>
  );
}
