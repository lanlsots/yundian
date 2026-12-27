import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Columns2,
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
  Upload,
  X,
} from 'lucide-react';
import { t } from './i18n';
import { hasBackend, onVaultEvent } from './lib/ipc';
import type { OpenTab } from './lib/types';
import { useAppStore } from './store/useAppStore';
import { Inspector } from './components/Backlinks/Inspector';
import { CommandPalette } from './components/CommandPalette/CommandPalette';
import { YundianEditor } from './components/Editor/YundianEditor';
import { DatabaseView } from './components/Database/DatabaseView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ActionModal, type ModalRequest } from './components/Modals/ActionModal';
import { ImportModal } from './components/Modals/ImportModal';
import { SettingsModal } from './components/Modals/SettingsModal';
import { ShortcutsModal } from './components/Modals/ShortcutsModal';
import { TrashModal } from './components/Modals/TrashModal';
import { Sidebar } from './components/Sidebar/Sidebar';
import yundianLogo from './assets/yundian-logo.png';

const GraphView = lazy(() =>
  import('./components/Graph/GraphView').then((m) => ({ default: m.GraphView })),
);
const WorkbenchView = lazy(() =>
  import('./components/Workbench/WorkbenchView').then((m) => ({ default: m.WorkbenchView })),
);
const SecondaryPane = lazy(() =>
  import('./components/Split/SecondaryPane').then((m) => ({ default: m.SecondaryPane })),
);

export function App() {
  const booted = useAppStore((s) => s.booted);
  const openingVault = useAppStore((s) => s.openingVault);
  const welcomeSkipped = useAppStore((s) => s.welcomeSkipped);
  const skipWelcome = useAppStore((s) => s.skipWelcome);
  const boot = useAppStore((s) => s.boot);
  const vault = useAppStore((s) => s.vault);
  const settings = useAppStore((s) => s.settings);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const pickAndOpenVault = useAppStore((s) => s.pickAndOpenVault);
  const pickAndOpenMarkdownFile = useAppStore((s) => s.pickAndOpenMarkdownFile);
  const openVaultPath = useAppStore((s) => s.openVaultPath);
  const createSampleVault = useAppStore((s) => s.createSampleVault);
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const inspectorOpen = useAppStore((s) => s.inspectorOpen);
  const setSidebarOpen = useAppStore((s) => s.setSidebarOpen);
  const setInspectorOpen = useAppStore((s) => s.setInspectorOpen);
  const setCommandOpen = useAppStore((s) => s.setCommandOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const setInspectorWidth = useAppStore((s) => s.setInspectorWidth);
  const openGraphTab = useAppStore((s) => s.openGraphTab);
  const openWorkbenchTab = useAppStore((s) => s.openWorkbenchTab);
  const graphHealthAutoOpen = useAppStore((s) => s.graphHealthAutoOpen);
  const graphRefreshNonce = useAppStore((s) => s.graphRefreshNonce);
  const tabs = useAppStore((s) => s.tabs);
  const activeTabId = useAppStore((s) => s.activeTabId);
  const secondaryTabId = useAppStore((s) => s.secondaryTabId);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const closeOtherTabs = useAppStore((s) => s.closeOtherTabs);
  const closeTabsToRight = useAppStore((s) => s.closeTabsToRight);
  const openInSplitPane = useAppStore((s) => s.openInSplitPane);
  const navHistory = useAppStore((s) => s.navHistory);
  const navBack = useAppStore((s) => s.navBack);
  const navForward = useAppStore((s) => s.navForward);
  const cycleEditorMode = useAppStore((s) => s.cycleEditorMode);
  const toggleZenMode = useAppStore((s) => s.toggleZenMode);
  const openDailyNote = useAppStore((s) => s.openDailyNote);
  const activeNote = useAppStore((s) => s.activeNote);
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  const [modal, setModal] = useState<ModalRequest>(null);
  const handleRequestNewDb = useCallback(() => setModal({ kind: 'new-db', folder: '' }), []);
  const [tabCtxMenu, setTabCtxMenu] = useState<{ x: number; y: number; tab: OpenTab } | null>(null);
  const [dragOverWindow, setDragOverWindow] = useState(false);
  const [resizingSide, setResizingSide] = useState<'sidebar' | 'inspector' | null>(null);

  const startPanelResize = (
    side: 'sidebar' | 'inspector',
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth =
      side === 'sidebar'
        ? useAppStore.getState().sidebarWidth
        : useAppStore.getState().inspectorWidth;
    setResizingSide(side);
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (side === 'sidebar') {
        setSidebarWidth(startWidth + dx);
      } else {
        setInspectorWidth(startWidth - dx);
      }
    };
    const onUp = () => {
      setResizingSide(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    void boot();
  }, [boot]);

  // Show visual drop overlay for external OS file/folder drops and prevent WebView navigation.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onVaultEvent('drag-drop://state', (payload) => {
      if (!disposed) setDragOverWindow(Boolean(payload));
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (!window.__TAURI_INTERNALS__) setDragOverWindow(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (window.__TAURI_INTERNALS__) return;
      if (
        e.clientX <= 0 ||
        e.clientY <= 0 ||
        e.clientX >= window.innerWidth ||
        e.clientY >= window.innerHeight
      ) {
        setDragOverWindow(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (!window.__TAURI_INTERNALS__) setDragOverWindow(false);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // Flush unsaved edits cleanly before closing the Tauri desktop window.
  useEffect(() => {
    if (!hasBackend()) return;
    let disposed = false;
    let allowForceClose = false;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const winMod = await import('@tauri-apps/api/window');
        const appWindow = winMod.getCurrentWindow();
        const fn = await appWindow.onCloseRequested(async (event) => {
          if (allowForceClose) return;
          const note = useAppStore.getState().activeNote;
          if (!note?.dirty) return;
          if (note.conflict) {
            const ok = window.confirm(
              useAppStore.getState().settings.language === 'zh-CN'
                ? '当前笔记存在外部修改冲突，仍要关闭窗口吗？'
                : 'Active note has a conflict. Close window anyway?',
            );
            if (!ok) event.preventDefault();
            return;
          }
          event.preventDefault();
          try {
            await Promise.race([
              useAppStore.getState().saveActiveNote(),
              new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
            ]);
          } catch {
            // Never trap the user inside the window if flush fails.
          }
          allowForceClose = true;
          try {
            await appWindow.destroy();
          } catch {
            await appWindow.close().catch(() => {});
          }
        });
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      } catch {
        // Running inside browser/Playwright mock without native window plugin.
      }
    })();
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!tabCtxMenu) return;
    const close = () => setTabCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTabCtxMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [tabCtxMenu]);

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
      if ((e.ctrlKey || e.metaKey) && e.key === '/') {
        e.preventDefault();
        setShortcutsOpen(!useAppStore.getState().shortcutsOpen);
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        openGraphTab();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        openWorkbenchTab();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        void openDailyNote();
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void pickAndOpenMarkdownFile();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        cycleEditorMode();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        toggleZenMode();
      }
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        void navBack();
      }
      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        void navForward();
      }
    };
    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        void navBack();
      } else if (e.button === 4) {
        e.preventDefault();
        void navForward();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [
    setCommandOpen,
    setSettingsOpen,
    setShortcutsOpen,
    openGraphTab,
    openWorkbenchTab,
    openDailyNote,
    pickAndOpenMarkdownFile,
    cycleEditorMode,
    toggleZenMode,
    navBack,
    navForward,
  ]);

  const lang = settings.language;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const hasStandaloneTab = tabs.some((tab) => tab.kind === 'standalone');
  const secondaryTab =
    secondaryTabId && secondaryTabId !== activeTabId
      ? tabs.find((tab) => tab.id === secondaryTabId) ?? null
      : null;
  const canGoBack = navHistory.index > 0;
  const canGoForward = navHistory.index >= 0 && navHistory.index < navHistory.stack.length - 1;

  return (
    <>
      {!booted || (openingVault && !vault && !hasStandaloneTab) ? (
        <div className="h-full w-full bg-[var(--bg-canvas)]" />
      ) : !vault && !hasStandaloneTab && !welcomeSkipped ? (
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
              data-testid="welcome-open-md-btn"
              onClick={() => void pickAndOpenMarkdownFile()}
              className="flex items-center justify-center gap-2 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2.5 text-[13px] font-medium text-[var(--accent)] hover:opacity-90 cursor-pointer transition-colors"
            >
              <FileText size={14} />
              <span>{t(lang, 'openMarkdownFile')}</span>
            </button>
            <button
              type="button"
              onClick={() => void createSampleVault()}
              className="flex items-center justify-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <Sparkles size={14} />
              <span>{t(lang, 'createSample')}</span>
            </button>
            <button
              type="button"
              data-testid="welcome-skip-btn"
              onClick={() => skipWelcome()}
              className="mt-1 py-1.5 text-xs text-[var(--text-secondary)] underline decoration-[var(--border-strong)] underline-offset-4 hover:text-[var(--text-primary)] hover:decoration-[var(--accent)] cursor-pointer transition-colors"
            >
              {t(lang, 'welcomeSkip')}
            </button>
          </div>
          <p className="mt-3 text-[11px] text-[var(--text-muted)] leading-relaxed">
            {t(lang, 'welcomeDropHint')}
          </p>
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
        <div className="flex items-center gap-0.5 min-w-0">
          {vault && (
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <PanelLeft size={15} />
            </button>
          )}
          {(vault || tabs.length > 0) && (
            <>
              <button
                type="button"
                data-testid="nav-back"
                disabled={!canGoBack}
                onClick={() => void navBack()}
                title={`${t(lang, 'navBack')} (Alt+←)`}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                data-testid="nav-forward"
                disabled={!canGoForward}
                onClick={() => void navForward()}
                title={`${t(lang, 'navForward')} (Alt+→)`}
                className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                <ArrowRight size={14} />
              </button>
            </>
          )}
          <span className="text-xs text-[var(--text-secondary)] truncate pl-1">
            {activeTab?.kind === 'database' ||
            activeTab?.kind === 'graph' ||
            activeTab?.kind === 'workbench'
              ? activeTab.title
              : activeTab?.rel_path ?? vault?.name ?? t(lang, 'blankWorkspaceBadge')}
          </span>
          {activeTab?.kind === 'standalone' && activeNote?.parentDir && (
            <button
              type="button"
              data-testid="open-parent-vault-btn"
              onClick={() => void openVaultPath(activeNote.parentDir!)}
              className="ml-2 inline-flex items-center gap-1 h-6 px-2 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[10.5px] font-medium text-[var(--accent)] hover:opacity-90 cursor-pointer shrink-0"
            >
              <FolderOpen size={11} />
              <span className="hidden md:inline">{t(lang, 'openParentAsVault')}</span>
            </button>
          )}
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
          {vault && (
            <button
              type="button"
              onClick={() => setInspectorOpen(!inspectorOpen)}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <PanelRight size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {sidebarOpen && vault && (
          <>
            <Sidebar
              onNewNote={(folder = '') => setModal({ kind: 'new-note', folder })}
              onNewFolder={(folder = '') => setModal({ kind: 'new-folder', folder })}
              onNewDb={(folder = '') => setModal({ kind: 'new-db', folder })}
              onRename={(node) => setModal({ kind: 'rename', node })}
              onDelete={(node) => setModal({ kind: 'delete', node })}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t(lang, 'resizePanelHint')}
              title={t(lang, 'resizePanelHint')}
              data-testid="sidebar-resize-handle"
              onPointerDown={(e) => startPanelResize('sidebar', e)}
              onDoubleClick={() => setSidebarWidth(264)}
              className={`yd-resize-handle${resizingSide === 'sidebar' ? ' is-dragging' : ''}`}
            />
          </>
        )}

        <main className="flex flex-col flex-1 min-w-0 min-h-0 bg-[var(--bg-canvas)]">
          {/* Tab Strip */}
          {tabs.length > 0 && (
            <div className="flex items-center h-9 shrink-0 px-1.5 gap-0.5 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] overflow-x-auto">
              {tabs.map((tab) => {
                const active = tab.id === activeTabId;
                const isActiveNote =
                  active && (tab.kind === 'note' || tab.kind === 'standalone') && activeNote;
                const showConflict = Boolean(isActiveNote && activeNote.conflict);
                const showDirty = Boolean(isActiveNote && activeNote.dirty && !showConflict);
                return (
                  <div
                    key={tab.id}
                    data-testid={`tab-item-${tab.id}`}
                    onClick={() => void setActiveTab(tab.id)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        closeTab(tab.id);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setTabCtxMenu({
                        x: Math.min(e.clientX, window.innerWidth - 190),
                        y: Math.min(e.clientY, window.innerHeight - 170),
                        tab,
                      });
                    }}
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
                    {showConflict ? (
                      <span
                        data-testid="tab-conflict-dot"
                        className="yd-tab-dot is-conflict shrink-0"
                        title={t(lang, 'conflictTitle')}
                      />
                    ) : showDirty ? (
                      <span
                        data-testid="tab-dirty-dot"
                        className="yd-tab-dot is-dirty shrink-0"
                        title={t(lang, 'dirty')}
                      />
                    ) : null}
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

          {/* Active Workspace Pane (+ optional side-by-side split pane) */}
          <div className="flex flex-1 min-h-0 overflow-hidden">
            <div className="flex-1 min-w-0 min-h-0 overflow-hidden">
              <ErrorBoundary
                resetKey={activeTab?.id ?? 'none'}
                title={lang === 'zh-CN' ? '当前视图渲染出错' : 'View rendering error'}
                fallbackActionLabel={lang === 'zh-CN' ? '切回源码模式' : 'Switch to Source'}
                onFallbackAction={() => useAppStore.getState().setEditorMode('source')}
              >
              <Suspense fallback={null}>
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
                ) : (activeTab?.kind === 'note' || activeTab?.kind === 'standalone') && activeNote ? (
                  <YundianEditor onRequestNewDb={handleRequestNewDb} />
                ) : !vault ? (
                  <div className="h-full flex items-center justify-center p-6">
                    <div
                      data-testid="blank-dropzone"
                      className="w-full max-w-xl rounded-2xl border-2 border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-8 py-12 text-center transition-colors hover:border-[var(--accent-border)]"
                    >
                      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
                        <Upload size={22} />
                      </div>
                      <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
                        {t(lang, 'dropZoneTitle')}
                      </h2>
                      <p className="mt-2 text-[12.5px] text-[var(--text-secondary)] leading-relaxed text-balance">
                        {t(lang, 'dropZoneDesc')}
                      </p>
                      <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => void pickAndOpenMarkdownFile()}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent)] px-3.5 py-2 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-hover)] cursor-pointer"
                        >
                          <FileText size={13} />
                          <span>{t(lang, 'openMarkdownFile')} (Ctrl+O)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void pickAndOpenVault()}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <FolderOpen size={13} />
                          <span>{t(lang, 'openVault')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void createSampleVault()}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <Sparkles size={13} />
                          <span>{t(lang, 'createSample')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-[var(--text-muted)]">
                    {t(lang, 'emptyVaultHint')}
                  </div>
                )}
              </Suspense>
              </ErrorBoundary>
            </div>
            {secondaryTab && (
              <Suspense fallback={null}>
                <SecondaryPane tab={secondaryTab} />
              </Suspense>
            )}
          </div>

          {/* Status Bar */}
          <footer className="flex items-center justify-between h-6 shrink-0 px-3 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] text-[11px] text-[var(--text-muted)] font-mono">
            <div className="flex items-center gap-3">
              <span>
                {vault?.name ??
                  (activeTab?.kind === 'standalone'
                    ? t(lang, 'standaloneBadge')
                    : t(lang, 'blankWorkspaceBadge'))}
              </span>
              {(activeTab?.kind === 'note' || activeTab?.kind === 'standalone') && activeNote && (
                <span>{activeNote.lineEnding.toUpperCase()}</span>
              )}
              {(activeTab?.kind === 'note' || activeTab?.kind === 'standalone') && activeNote && (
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
              {(activeTab?.kind === 'note' || activeTab?.kind === 'standalone') && activeNote && (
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

        {inspectorOpen && activeTab?.kind === 'note' && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={t(lang, 'resizePanelHint')}
              title={t(lang, 'resizePanelHint')}
              data-testid="inspector-resize-handle"
              onPointerDown={(e) => startPanelResize('inspector', e)}
              onDoubleClick={() => setInspectorWidth(288)}
              className={`yd-resize-handle${resizingSide === 'inspector' ? ' is-dragging' : ''}`}
            />
            <Inspector />
          </>
        )}
      </div>

      {/* Overlays */}
      <CommandPalette
        onNewNote={() => setModal({ kind: 'new-note', folder: '' })}
        onNewDb={() => setModal({ kind: 'new-db', folder: '' })}
      />
      <SettingsModal />
      <ShortcutsModal />
      <TrashModal />
      <ImportModal />
      <ActionModal request={modal} onClose={() => setModal(null)} />

      {/* Tab Right-click Context Menu */}
      {tabCtxMenu && (
        <div
          role="menu"
          data-testid="tab-context-menu"
          style={{ left: tabCtxMenu.x, top: tabCtxMenu.y }}
          onMouseDown={(e) => e.stopPropagation()}
          className="yd-ctx-menu"
        >
          {tabCtxMenu.tab.id !== activeTabId && (
            <button
              type="button"
              role="menuitem"
              className="yd-ctx-item"
              onClick={() => {
                openInSplitPane(tabCtxMenu.tab.id);
                setTabCtxMenu(null);
              }}
            >
              <Columns2 size={13} className="shrink-0 opacity-80" />
              <span>{t(lang, 'openInSplit')}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="yd-ctx-item"
            onClick={() => {
              closeTab(tabCtxMenu.tab.id);
              setTabCtxMenu(null);
            }}
          >
            <X size={13} className="shrink-0 opacity-80" />
            <span>{t(lang, 'closeTab')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="yd-ctx-item"
            onClick={() => {
              closeOtherTabs(tabCtxMenu.tab.id);
              setTabCtxMenu(null);
            }}
          >
            <span>{t(lang, 'closeOthers')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="yd-ctx-item"
            onClick={() => {
              closeTabsToRight(tabCtxMenu.tab.id);
              setTabCtxMenu(null);
            }}
          >
            <span>{t(lang, 'closeRight')}</span>
          </button>
        </div>
      )}

        </div>
      )}

      {/* Toasts (shared across Welcome, blank workspace, and Vault) */}
      <div className="fixed bottom-10 right-4 z-50 flex flex-col gap-2">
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

      {/* Full-window drag-and-drop overlay (works over Welcome, blank workspace, and Vault) */}
      {dragOverWindow && (
        <div
          data-testid="drag-drop-overlay"
          className="fixed inset-0 z-[90] pointer-events-none flex items-center justify-center bg-[var(--bg-overlay)] backdrop-blur-[2px] p-6"
        >
          <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--bg-surface)] px-10 py-8 shadow-[var(--shadow-lg)]">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Upload size={24} />
            </div>
            <div className="text-[14px] font-semibold text-[var(--text-primary)]">
              {t(lang, 'dropOverlayLabel')}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
