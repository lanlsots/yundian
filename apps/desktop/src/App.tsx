import { useEffect, useState } from 'react';
import {
  FileText,
  FolderOpen,
  LayoutDashboard,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Sparkles,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import { t } from './i18n';
import { useAppStore } from './store/useAppStore';
import { Inspector } from './components/Backlinks/Inspector';
import { CommandPalette } from './components/CommandPalette/CommandPalette';
import { DatabaseView } from './components/Database/DatabaseView';
import { YundianEditor } from './components/Editor/YundianEditor';
import { GraphView } from './components/Graph/GraphView';
import { ActionModal, type ModalRequest } from './components/Modals/ActionModal';
import { SettingsModal } from './components/Modals/SettingsModal';
import { Sidebar } from './components/Sidebar/Sidebar';
import { SplashScreen } from './components/Splash/SplashScreen';
import { WorkbenchView } from './components/Workbench/WorkbenchView';
import yundianLogo from './assets/yundian-logo.png';

export function App() {
  const booted = useAppStore((s) => s.booted);
  const boot = useAppStore((s) => s.boot);
  const vault = useAppStore((s) => s.vault);
  const settings = useAppStore((s) => s.settings);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const pickAndOpenVault = useAppStore((s) => s.pickAndOpenVault);
  const openVaultPath = useAppStore((s) => s.openVaultPath);
  const createSampleVault = useAppStore((s) => s.createSampleVault);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const setCommandOpen = useAppStore((s) => s.setCommandOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const openWorkbenchTab = useAppStore((s) => s.openWorkbenchTab);
  const graphHealthAutoOpen = useAppStore((s) => s.graphHealthAutoOpen);
  const graphRefreshNonce = useAppStore((s) => s.graphRefreshNonce);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const activeNote = useAppStore((s) => s.activeNote);
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  const [modal, setModal] = useState<ModalRequest>(null);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'p')) {
        e.preventDefault();
        setCommandOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        openGraphTab();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        openWorkbenchTab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setCommandOpen, setSettingsOpen, openGraphTab, openWorkbenchTab]);

  const lang = settings.language;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

  return (
    <>
      {!splashDone && (
        <SplashScreen ready={booted} language={lang} onFinished={() => setSplashDone(true)} />
      )}
      {!booted ? null : !vault ? (
        <div className="h-full flex flex-col items-center justify-center px-6 bg-[var(--bg-canvas)]">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center shadow-[var(--shadow-md)]">
            <img
              src={yundianLogo}
              alt="Yundian Logo"
              className="mx-auto mb-4 h-14 w-14 select-none drop-shadow-sm"
              draggable={false}
            />
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            {t(lang, 'welcomeTitle')}
          </h1>
          <p className="mt-2.5 text-[13px] text-[var(--text-secondary)] leading-relaxed">
            {t(lang, 'welcomeDesc')}
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => void pickAndOpenVault()}
              className="flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2.5 text-[13px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-hover)] cursor-pointer transition-colors"
            >
              <FolderOpen size={15} />
              <span>{t(lang, 'openVault')}</span>
            </button>
            <button
              type="button"
              onClick={() => void createSampleVault()}
              className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <Sparkles size={14} />
              <span>{t(lang, 'createSample')}</span>
            </button>
          </div>
          {settings.recent_vaults.length > 0 && (
            <div className="mt-6 pt-5 border-t border-[var(--border-subtle)] text-left">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                {t(lang, 'recentVaults')}
              </div>
              <div className="space-y-1">
                {settings.recent_vaults.slice(0, 4).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => void openVaultPath(p)}
                    className="w-full text-left px-2.5 py-1.5 rounded-md text-xs font-mono text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] truncate cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        </div>
      ) : (
        <div className="flex flex-col h-full w-full bg-[var(--bg-canvas)] overflow-hidden">
      {/* Top Bar */}
      <header className="flex items-center justify-between h-10 shrink-0 px-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] gap-2">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <PanelLeft size={15} />
          </button>
          <span className="text-xs text-[var(--text-secondary)] truncate pl-1">
            {activeTab?.kind === 'database' ||
            activeTab?.kind === 'graph' ||
            activeTab?.kind === 'workbench'
              ? activeTab.title
              : activeTab?.rel_path ?? vault.name}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            className="flex items-center gap-2 h-7 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Search size={12} />
            <span className="hidden sm:inline">{t(lang, 'commandTitle')}</span>
            <kbd className="text-[10px] font-mono opacity-75">Ctrl+K</kbd>
          </button>
          <button
            type="button"
            onClick={() => void toggleTheme()}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={t(lang, 'theme')}
          >
            {resolvedTheme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            title={t(lang, 'settings')}
          >
            <Settings size={15} />
          </button>
          <button
            type="button"
            onClick={() => setInspectorOpen(!inspectorOpen)}
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <PanelRight size={15} />
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {sidebarOpen && (
          <Sidebar
            onNewNote={(folder = '') => setModal({ kind: 'new-note', folder })}
            onNewFolder={(folder = '') => setModal({ kind: 'new-folder', folder })}
            onNewDb={(folder = '') => setModal({ kind: 'new-db', folder })}
            onRename={(node) => setModal({ kind: 'rename', node })}
            onDelete={(node) => setModal({ kind: 'delete', node })}
          />
        )}

        <main className="flex flex-col flex-1 min-w-0 min-h-0 bg-[var(--bg-canvas)]">
          {/* Tab Strip */}
          {tabs.length > 0 && (
            <div className="flex items-center h-9 shrink-0 px-1.5 gap-0.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-x-auto">
              {tabs.map((tab) => {
                const active = tab.id === activeTabId;
                return (
                  <div
                    key={tab.id}
                    onClick={() => void setActiveTab(tab.id)}
                    className={`group flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs max-w-[210px] shrink-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)] font-medium shadow-[var(--shadow-sm)] border border-[var(--border-subtle)]'
                        : 'text-[var(--text-secondary)] border border-transparent hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {tab.kind === 'database' ? (
                      <Table2 size={12} className="shrink-0 opacity-80" />
                    ) : tab.kind === 'graph' ? (
                      <Network size={12} className="shrink-0 opacity-80 text-[var(--accent)]" />
                    ) : tab.kind === 'workbench' ? (
                      <LayoutDashboard size={12} className="shrink-0 opacity-85 text-[var(--accent)]" />
                    ) : (
                      <FileText size={12} className="shrink-0 opacity-70" />
                    )}
                    <span className="truncate">{tab.title}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.id);
                      }}
                      className={`${active ? 'opacity-65' : 'opacity-0'} group-hover:opacity-100 rounded p-0.5 hover:bg-[var(--bg-subtle)] cursor-pointer`}
                      aria-label={t(lang, 'closeTab')}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Active Workspace Pane */}
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab?.kind === 'workbench' ? (
              <WorkbenchView
                onNewNote={(folder = '') => setModal({ kind: 'new-note', folder })}
                onNewFolder={(folder = '') => setModal({ kind: 'new-folder', folder })}
                onNewDb={(folder = '') => setModal({ kind: 'new-db', folder })}
              />
            ) : activeTab?.kind === 'graph' ? (
              <GraphView key={graphRefreshNonce} initialHealthOpen={graphHealthAutoOpen} />
            ) : activeTab?.kind === 'database' ? (
              <DatabaseView dbRelPath={activeTab.rel_path} />
            ) : activeTab?.kind === 'note' && activeNote ? (
              <YundianEditor onRequestNewDb={() => setModal({ kind: 'new-db', folder: '' })} />
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                {t(lang, 'emptyVaultHint')}
              </div>
            )}
          </div>

          {/* Status Bar */}
          <footer className="flex items-center justify-between h-6 shrink-0 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[11px] text-[var(--text-muted)] font-mono">
            <div className="flex items-center gap-3">
              <span>{vault.name}</span>
              {activeTab?.kind === 'note' && activeNote && (
                <span>{activeNote.lineEnding.toUpperCase()}</span>
              )}
              {activeTab?.kind === 'note' && activeNote && (
                <span>
                  {lang === 'zh-CN'
                    ? `${activeNote.content.length} 字`
                    : `${activeNote.content.length} chars`}
                </span>
              )}
              {activeTab?.kind === 'database' && (
                <span>{activeTab.rel_path}</span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {activeTab?.kind === 'note' && activeNote && (
                <span
                  className={
                    activeNote.conflict
                      ? 'text-[var(--warning)]'
                      : activeNote.dirty
                        ? 'text-[var(--accent)]'
                        : ''
                  }
                >
                  {activeNote.conflict
                    ? t(lang, 'conflictTitle')
                    : activeNote.saving
                      ? t(lang, 'saving')
                      : activeNote.dirty
                        ? t(lang, 'dirty')
                        : t(lang, 'saved')}
                </span>
              )}
            </div>
          </footer>
        </main>

        {inspectorOpen && activeTab?.kind === 'note' && <Inspector />}
      </div>

      {/* Overlays */}
      <CommandPalette
        onNewNote={() => setModal({ kind: 'new-note', folder: '' })}
        onNewDb={() => setModal({ kind: 'new-db', folder: '' })}
      />
      <SettingsModal />
      <ActionModal request={modal} onClose={() => setModal(null)} />

      {/* Toasts */}
      <div className="fixed bottom-9 right-4 z-50 flex flex-col gap-2">
        {toasts.map((item) => (
          <div
            key={item.id}
            onClick={() => dismissToast(item.id)}
            className={`px-3.5 py-2 rounded-lg text-xs border cursor-pointer shadow-[var(--shadow-md)] ${
              item.kind === 'error'
                ? 'bg-[var(--bg-surface)] border-[var(--danger)]/40 text-[var(--danger)]'
                : item.kind === 'success'
                  ? 'bg-[var(--bg-surface)] border-[var(--success)]/40 text-[var(--success)]'
                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)]'
            }`}
          >
            {item.message}
          </div>
        ))}
      </div>
        </div>
      )}
    </>
  );
}
