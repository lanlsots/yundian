import { create } from 'zustand';
import { api, hasBackend, onVaultEvent } from '../lib/ipc';
import {
  isApiError,
  type AppSettings,
  type BacklinkEntry,
  type ConflictInfo,
  type DatabaseSummary,
  type Diagnostic,
  type HeadingRef,
  type LineEnding,
  type OpenTab,
  type PropertyValue,
  type TagCount,
  type TreeNode,
  type VaultInfo,
} from '../lib/types';

import {
  buildDailyNotePath,
  defaultDailyNoteContent,
  listTemplateFiles,
  localTodayDateKey,
  readStoredDailyFolder,
  readStoredTemplatesFolder,
  renderTemplateVariables,
  saveStoredDailyFolder,
  saveStoredTemplatesFolder,
} from './templates';
import {
  type EditorMode,
  type NavHistory,
  emptyNavHistory,
  loadWorkspaceSession,
  pruneNavHistory,
  pushNavHistory,
  readStoredAutoUpdateLinks,
  readStoredEditorMode,
  replaceNavHistoryId,
  saveStoredAutoUpdateLinks,
  saveStoredEditorMode,
  saveWorkspaceSession,
  stepNavHistory,
} from './workspaceSession';

export interface ActiveNoteState {
  relPath: string;
  title: string;
  content: string;
  savedSha: string;
  lineEnding: LineEnding;
  properties: Record<string, PropertyValue>;
  headings: HeadingRef[];
  diagnostics: Diagnostic[];
  backlinks: BacklinkEntry[];
  dirty: boolean;
  saving: boolean;
  conflict: ConflictInfo | null;
  standalone?: boolean;
  parentDir?: string;
}

interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

interface AppState {
  booted: boolean;
  openingVault: boolean;
  welcomeSkipped: boolean;
  settings: AppSettings;
  resolvedTheme: 'light' | 'dark';
  vault: VaultInfo | null;
  tree: TreeNode[];
  databases: DatabaseSummary[];
  tags: TagCount[];
  tabs: OpenTab[];
  activeTabId: string | null;
  activeNote: ActiveNoteState | null;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  sidebarWidth: number;
  inspectorWidth: number;
  shortcutsOpen: boolean;
  inspectorTab: 'backlinks' | 'outline' | 'props' | 'graph';
  outlineOpen: boolean;
  outlineSide: 'left' | 'right';
  fileIconSet: 'classic' | 'duotone' | 'paper' | 'neon' | 'mono';
  editorMode: EditorMode;
  zenMode: boolean;
  autoUpdateBacklinksOnMove: boolean;
  dailyNotesFolder: string;
  templatesFolder: string;
  trashModalOpen: boolean;
  importModalOpen: boolean;
  recentNotePaths: string[];
  expandedFolders: Record<string, boolean>;
  secondaryTabId: string | null;
  navHistory: NavHistory;
  graphHealthAutoOpen: boolean;
  graphRefreshNonce: number;
  commandOpen: boolean;
  settingsOpen: boolean;
  commandInitialQuery: string;
  dbRefreshTick: number;
  toasts: ToastItem[];
  scrollTargetLine: { relPath: string; heading: string; nonce: number } | null;

  boot: () => Promise<void>;
  pushToast: (kind: ToastItem['kind'], message: string) => void;
  dismissToast: (id: number) => void;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  toggleTheme: () => Promise<void>;
  openVaultPath: (path: string) => Promise<void>;
  pickAndOpenVault: () => Promise<void>;
  skipWelcome: () => void;
  createSampleVault: (targetDir?: string) => Promise<void>;
  refreshVaultMeta: () => Promise<void>;
  rebuildIndex: () => Promise<void>;

  openNote: (relPath: string, heading?: string, opts?: { skipHistory?: boolean }) => Promise<void>;
  openExternalFile: (absPath: string, opts?: { skipHistory?: boolean }) => Promise<void>;
  pickAndOpenMarkdownFile: () => Promise<void>;
  openDatabase: (relPath: string, name?: string, opts?: { skipHistory?: boolean }) => void;
  openGraphTab: (opts?: { health?: boolean; skipHistory?: boolean }) => void;
  openWorkbenchTab: (opts?: { skipHistory?: boolean }) => void;
  openTarget: (rawTarget: string) => Promise<void>;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (tabId: string) => void;
  closeTabsToRight: (tabId: string) => void;
  setActiveTab: (tabId: string, opts?: { skipHistory?: boolean }) => Promise<void>;
  openInSplitPane: (tabId: string) => void;
  closeSplitPane: () => void;
  navBack: () => Promise<void>;
  navForward: () => Promise<void>;

  createNote: (relPath: string) => Promise<void>;
  createFolder: (relPath: string) => Promise<void>;
  createDatabase: (folder: string, name: string) => Promise<void>;
  renameFile: (oldPath: string, newPath: string, updateBacklinks: boolean) => Promise<void>;
  deleteFile: (relPath: string) => Promise<void>;

  setNoteDraft: (content: string) => void;
  saveActiveNote: (forceOverwrite?: boolean) => Promise<void>;
  reloadActiveNoteFromDisk: () => Promise<void>;
  patchActiveFrontmatter: (key: string, value: PropertyValue | null) => Promise<void>;

  setSidebarOpen: (open: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setInspectorWidth: (width: number) => void;
  setShortcutsOpen: (open: boolean) => void;
  setInspectorTab: (tab: AppState['inspectorTab']) => void;
  setOutlineOpen: (open: boolean) => void;
  toggleOutlineOpen: () => void;
  setOutlineSide: (side: 'left' | 'right') => void;
  setFileIconSet: (setId: AppState['fileIconSet']) => void;
  setEditorMode: (mode: EditorMode) => void;
  cycleEditorMode: () => void;
  toggleZenMode: () => void;
  setAutoUpdateBacklinksOnMove: (enabled: boolean) => void;
  setDailyNotesFolder: (folder: string) => void;
  setTemplatesFolder: (folder: string) => void;
  setTrashModalOpen: (open: boolean) => void;
  setImportModalOpen: (open: boolean) => void;
  openDailyNote: (dateKey?: string) => Promise<void>;
  toggleExpandedFolder: (relPath: string) => void;
  setAllExpandedFolders: (map: Record<string, boolean>) => void;
  setCommandOpen: (open: boolean, initialQuery?: string) => void;
  setSettingsOpen: (open: boolean) => void;
  bumpDbRefresh: () => void;
}

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  language: 'zh-CN',
  editor_width: 'normal',
  font_size: 15,
  last_vault_path: null,
  recent_vaults: [],
};

let toastSeq = 1;
let unlistenWatcher: (() => void) | null = null;
let unlistenExternal: (() => void) | null = null;
let unlistenExternalFolder: (() => void) | null = null;
let unlistenDropUnsupported: (() => void) | null = null;
let autoSaveTimer: number | null = null;
let preZenLayout: { sidebarOpen: boolean; inspectorOpen: boolean } | null = null;

function resolveTheme(pref: AppSettings['theme']): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyThemeToDom(theme: 'light' | 'dark', fontSize: number, pref?: AppSettings['theme']) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`);
  if (pref) {
    try {
      window.localStorage.setItem('yundian.themePref', pref);
    } catch {
      // Ignore storage errors.
    }
  }
}

function errMsg(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

function readStoredOutlineOpen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem('yundian.editorOutlineVisible') !== 'false';
  } catch {
    return true;
  }
}

function readStoredOutlineSide(): 'left' | 'right' {
  if (typeof window === 'undefined') return 'right';
  try {
    return window.localStorage.getItem('yundian.editorOutlineSide') === 'left' ? 'left' : 'right';
  } catch {
    return 'right';
  }
}

function readStoredIconSet(): AppState['fileIconSet'] {
  if (typeof window === 'undefined') return 'classic';
  try {
    const raw = window.localStorage.getItem('yundian.fileIconSet');
    if (raw === 'classic' || raw === 'duotone' || raw === 'paper' || raw === 'neon' || raw === 'mono') {
      return raw;
    }
    return 'classic';
  } catch {
    return 'classic';
  }
}

function readStoredPanelWidth(key: string, fallback: number, min: number, max: number): number {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = Number(window.localStorage.getItem(key));
    if (!Number.isFinite(raw) || raw <= 0) return fallback;
    return Math.min(max, Math.max(min, Math.round(raw)));
  } catch {
    return fallback;
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  booted: false,
  openingVault: false,
  welcomeSkipped: false,
  settings: DEFAULT_SETTINGS,
  resolvedTheme: resolveTheme('system'),
  vault: null,
  tree: [],
  databases: [],
  tags: [],
  tabs: [],
  activeTabId: null,
  activeNote: null,
  sidebarOpen: true,
  inspectorOpen: true,
  sidebarWidth: readStoredPanelWidth('yundian.sidebarWidth', 264, 190, 420),
  inspectorWidth: readStoredPanelWidth('yundian.inspectorWidth', 288, 240, 480),
  shortcutsOpen: false,
  inspectorTab: 'backlinks',
  outlineOpen: readStoredOutlineOpen(),
  outlineSide: readStoredOutlineSide(),
  fileIconSet: readStoredIconSet(),
  editorMode: readStoredEditorMode(),
  zenMode: false,
  autoUpdateBacklinksOnMove: readStoredAutoUpdateLinks(),
  dailyNotesFolder: readStoredDailyFolder(),
  templatesFolder: readStoredTemplatesFolder(),
  trashModalOpen: false,
  importModalOpen: false,
  recentNotePaths: [],
  expandedFolders: { Projects: true },
  secondaryTabId: null,
  navHistory: emptyNavHistory(),
  graphHealthAutoOpen: false,
  graphRefreshNonce: 0,
  commandOpen: false,
  settingsOpen: false,
  commandInitialQuery: '',
  dbRefreshTick: 0,
  toasts: [],
  scrollTargetLine: null,

  boot: async () => {
    const initialTheme = resolveTheme(DEFAULT_SETTINGS.theme);
    applyThemeToDom(initialTheme, DEFAULT_SETTINGS.font_size);

    if (!hasBackend()) {
      set({ booted: true, openingVault: false, resolvedTheme: initialTheme });
      return;
    }

    try {
      // Read settings + pending double-clicked external files in parallel right at startup.
      const [settings, rawPending] = await Promise.all([
        api.getSettings(),
        api.takePendingExternalFiles().catch(() => [] as string[]),
      ]);
      const pendingFiles = Array.isArray(rawPending) ? rawPending : [];
      const rt = resolveTheme(settings.theme);
      applyThemeToDom(rt, settings.font_size, settings.theme);
      set({
        settings,
        resolvedTheme: rt,
        booted: true,
        openingVault: Boolean(settings.last_vault_path && pendingFiles.length === 0),
      });

      // Attach listeners without blocking initial UI paint.
      void (async () => {
        if (unlistenWatcher) unlistenWatcher();
        unlistenWatcher = await onVaultEvent('vault://file-changed', async (payload) => {
          await get().refreshVaultMeta();
          get().bumpDbRefresh();
          const ev = payload as { kind?: string; rel_path?: string | null } | null;
          const active = get().activeNote;
          if (active && !active.standalone && ev && (ev.kind === 'rescan' || ev.rel_path === active.relPath)) {
            if (!active.dirty) {
              await get().reloadActiveNoteFromDisk();
            } else {
              try {
                const disk = await api.noteRead(active.relPath);
                if (disk.content_sha !== active.savedSha) {
                  set((s) =>
                    s.activeNote && s.activeNote.relPath === active.relPath
                      ? {
                          activeNote: {
                            ...s.activeNote,
                            conflict: {
                              rel_path: active.relPath,
                              expected_sha: active.savedSha,
                              disk_sha: disk.content_sha,
                            },
                          },
                        }
                      : {},
                  );
                }
              } catch {
                // File might have been deleted externally.
              }
            }
          }
        });
      })();

      void (async () => {
        if (unlistenExternal) unlistenExternal();
        unlistenExternal = await onVaultEvent('external-file://open', (payload) => {
          if (typeof payload === 'string' && payload.trim()) {
            void get().openExternalFile(payload);
          }
        });
        if (unlistenExternalFolder) unlistenExternalFolder();
        unlistenExternalFolder = await onVaultEvent('external-folder://open', (payload) => {
          if (typeof payload === 'string' && payload.trim()) {
            void get()
              .openVaultPath(payload)
              .catch((e) => get().pushToast('error', errMsg(e)));
          }
        });
        if (unlistenDropUnsupported) unlistenDropUnsupported();
        unlistenDropUnsupported = await onVaultEvent('drag-drop://unsupported', () => {
          get().pushToast(
            'info',
            get().settings.language === 'zh-CN'
              ? '仅支持拖入 .md / .markdown、图片或知识库文件夹'
              : 'Only .md / .markdown files, images, or folders are supported',
          );
        });
      })();

      // If launched via double-clicking a standalone .md file, prioritize opening it immediately!
      if (pendingFiles.length > 0) {
        for (const filePath of pendingFiles) {
          await get().openExternalFile(filePath);
        }
        set({ openingVault: false });
        if (settings.last_vault_path) {
          void api
            .vaultOpen(settings.last_vault_path)
            .then(async (info) => {
              set({ vault: info });
              await get().refreshVaultMeta();
            })
            .catch(() => {});
        }
        return;
      }

      if (settings.last_vault_path) {
        try {
          await get().openVaultPath(settings.last_vault_path);
        } catch {
          // Last vault may have been moved; fall back to welcome view.
        } finally {
          set({ openingVault: false });
        }
      }
    } catch (e) {
      get().pushToast('error', errMsg(e));
      set({ booted: true, openingVault: false });
    }
  },

  pushToast: (kind, message) => {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, message }] }));
    window.setTimeout(() => get().dismissToast(id), kind === 'error' ? 5000 : 2800);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  updateSettings: async (patch) => {
    const next: AppSettings = { ...get().settings, ...patch };
    const rt = resolveTheme(next.theme);
    applyThemeToDom(rt, next.font_size, next.theme);
    set({ settings: next, resolvedTheme: rt });
    if (hasBackend()) {
      try {
        const saved = await api.setSettings(next);
        if (saved?.theme) {
          set({ settings: saved, resolvedTheme: resolveTheme(saved.theme) });
        }
      } catch (e) {
        get().pushToast('error', errMsg(e));
      }
    }
  },

  toggleTheme: async () => {
    const nextTheme = get().resolvedTheme === 'dark' ? 'light' : 'dark';
    await get().updateSettings({ theme: nextTheme });
  },

  openVaultPath: async (path) => {
    const info = await api.vaultOpen(path);
    preZenLayout = null;
    set({
      vault: info,
      tabs: [],
      activeTabId: null,
      secondaryTabId: null,
      activeNote: null,
      zenMode: false,
      navHistory: emptyNavHistory(),
      settings: {
        ...get().settings,
        last_vault_path: info.root_path,
      },
    });
    await get().refreshVaultMeta();

    const flatNotes = flattenNotes(get().tree);
    const notePaths = new Set(flatNotes.map((n) => n.rel_path));
    const dbPaths = new Set(get().databases.map((d) => d.rel_path));
    const saved = loadWorkspaceSession(info.id);

    if (saved) {
      const expandedMap: Record<string, boolean> = {};
      for (const f of saved.expandedFolders) expandedMap[f] = true;
      const validTabs = saved.tabs.filter((tab) => {
        if (tab.kind === 'graph' || tab.kind === 'workbench') return true;
        if (tab.kind === 'note') return notePaths.has(tab.rel_path);
        if (tab.kind === 'database') return dbPaths.has(tab.rel_path);
        return false;
      });

      if (validTabs.length > 0) {
        const validIds = new Set(validTabs.map((tab) => tab.id));
        const restoredActive =
          saved.activeTabId && validIds.has(saved.activeTabId)
            ? saved.activeTabId
            : validTabs[0].id;
        const restoredSecondary =
          saved.secondaryTabId &&
          validIds.has(saved.secondaryTabId) &&
          saved.secondaryTabId !== restoredActive
            ? saved.secondaryTabId
            : null;
        set({
          tabs: validTabs,
          activeTabId: restoredActive,
          secondaryTabId: restoredSecondary,
          expandedFolders: expandedMap,
          sidebarOpen: saved.sidebarOpen,
          inspectorOpen: saved.inspectorOpen,
          navHistory: pushNavHistory(emptyNavHistory(), restoredActive),
        });
        const targetTab = validTabs.find((tab) => tab.id === restoredActive);
        if (targetTab?.kind === 'note') {
          await get().openNote(targetTab.rel_path, undefined, { skipHistory: true });
        }
        persistSession(get);
        return;
      }

      set({
        expandedFolders: expandedMap,
        sidebarOpen: saved.sidebarOpen,
        inspectorOpen: saved.inspectorOpen,
      });
    }

    // Fallback: auto-open welcome note or first note found.
    const welcome = flatNotes.find((n) => n.name === '欢迎.md') ?? flatNotes[0];
    if (welcome) {
      await get().openNote(welcome.rel_path, undefined, { skipHistory: true });
      set({ navHistory: pushNavHistory(emptyNavHistory(), `note:${welcome.rel_path}`) });
    }
    persistSession(get);
  },

  pickAndOpenVault: async () => {
    try {
      const folder = await api.dialogPickFolder();
      if (folder) {
        await get().openVaultPath(folder);
      }
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  skipWelcome: () => set({ welcomeSkipped: true }),

  createSampleVault: async (targetDir) => {
    try {
      const dir = targetDir ?? (await api.dialogPickFolder());
      if (!dir) return;
      const info = await api.vaultCreateSample(dir);
      set({
        vault: info,
        tabs: [],
        activeTabId: null,
        activeNote: null,
      });
      await get().refreshVaultMeta();
      await get().openNote('欢迎.md').catch(() => {});
      get().pushToast('success', '示例 Vault 已创建并打开');
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  refreshVaultMeta: async () => {
    if (!hasBackend() || !get().vault) return;
    try {
      const [tree, databases, tags] = await Promise.all([
        api.vaultListTree(),
        api.dbList(),
        api.tagList(),
      ]);
      set({ tree, databases, tags });
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  rebuildIndex: async () => {
    try {
      const info = await api.vaultRebuildIndex();
      set({ vault: info });
      await get().refreshVaultMeta();
      get().bumpDbRefresh();
      get().pushToast('success', `索引已重建（${info.notes_indexed} 篇笔记，${info.dbs_indexed} 个数据库）`);
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  openNote: async (relPath, heading, opts) => {
    if (get().activeNote?.dirty && get().activeNote?.relPath !== relPath) {
      await get().saveActiveNote();
    }
    try {
      const [doc, backlinks] = await Promise.all([
        api.noteRead(relPath),
        api.noteBacklinks(relPath),
      ]);
      const tabId = `note:${doc.rel_path}`;
      const existing = get().tabs.find((t) => t.id === tabId);
      const nextTabs = existing
        ? get().tabs.map((t) => (t.id === tabId ? { ...t, title: doc.title } : t))
        : [...get().tabs, { id: tabId, kind: 'note' as const, rel_path: doc.rel_path, title: doc.title }];

      set((s) => ({
        tabs: nextTabs,
        activeTabId: tabId,
        secondaryTabId: s.secondaryTabId === tabId ? null : s.secondaryTabId,
        recentNotePaths: [doc.rel_path, ...s.recentNotePaths.filter((p) => p !== doc.rel_path)].slice(0, 12),
        navHistory: opts?.skipHistory ? s.navHistory : pushNavHistory(s.navHistory, tabId),
        activeNote: {
          relPath: doc.rel_path,
          title: doc.title,
          content: doc.content,
          savedSha: doc.content_sha,
          lineEnding: doc.line_ending,
          properties: doc.properties,
          headings: doc.headings,
          diagnostics: doc.diagnostics,
          backlinks,
          dirty: false,
          saving: false,
          conflict: null,
          standalone: false,
        },
        scrollTargetLine: heading
          ? { relPath: doc.rel_path, heading, nonce: Date.now() }
          : null,
      }));
      persistSession(get);
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  openExternalFile: async (absPath, opts) => {
    if (get().activeNote?.dirty && get().activeNote?.relPath !== absPath) {
      await get().saveActiveNote();
    }
    try {
      const doc = await api.standaloneRead(absPath);
      if (doc.vault_rel_path && get().vault) {
        await get().openNote(doc.vault_rel_path, undefined, opts);
        return;
      }
      const tabId = `standalone:${doc.abs_path}`;
      const existing = get().tabs.find((t) => t.id === tabId);
      const nextTabs = existing
        ? get().tabs.map((t) => (t.id === tabId ? { ...t, title: doc.title } : t))
        : [
            ...get().tabs,
            { id: tabId, kind: 'standalone' as const, rel_path: doc.abs_path, title: doc.title },
          ];
      set((s) => ({
        tabs: nextTabs,
        activeTabId: tabId,
        secondaryTabId: s.secondaryTabId === tabId ? null : s.secondaryTabId,
        navHistory: opts?.skipHistory ? s.navHistory : pushNavHistory(s.navHistory, tabId),
        activeNote: {
          relPath: doc.abs_path,
          title: doc.title,
          content: doc.content,
          savedSha: doc.content_sha,
          lineEnding: doc.line_ending,
          properties: doc.properties,
          headings: doc.headings,
          diagnostics: doc.diagnostics,
          backlinks: [],
          dirty: false,
          saving: false,
          conflict: null,
          standalone: true,
          parentDir: doc.parent_dir,
        },
        scrollTargetLine: null,
      }));
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  pickAndOpenMarkdownFile: async () => {
    try {
      const picked = await api.dialogPickMarkdownFile();
      if (picked) {
        await get().openExternalFile(picked);
      }
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  openDatabase: (relPath, name, opts) => {
    const tabId = `db:${relPath}`;
    const existing = get().tabs.find((t) => t.id === tabId);
    const dbMeta = get().databases.find((d) => d.rel_path === relPath);
    const title = name ?? dbMeta?.name ?? relPath.split('/').pop()?.replace('.ydbase.yaml', '') ?? relPath;
    set((s) => ({
      tabs: existing ? s.tabs : [...s.tabs, { id: tabId, kind: 'database', rel_path: relPath, title }],
      activeTabId: tabId,
      secondaryTabId: s.secondaryTabId === tabId ? null : s.secondaryTabId,
      navHistory: opts?.skipHistory ? s.navHistory : pushNavHistory(s.navHistory, tabId),
    }));
    persistSession(get);
  },

  openGraphTab: (opts) => {
    const tabId = 'graph:global';
    const existing = get().tabs.find((t) => t.id === tabId);
    const title = get().settings.language === 'zh-CN' ? '知识图谱' : 'Knowledge Graph';
    set((s) => ({
      tabs: existing
        ? s.tabs.map((t) => (t.id === tabId ? { ...t, title } : t))
        : [...s.tabs, { id: tabId, kind: 'graph', rel_path: '__graph__', title }],
      activeTabId: tabId,
      secondaryTabId: s.secondaryTabId === tabId ? null : s.secondaryTabId,
      navHistory: opts?.skipHistory ? s.navHistory : pushNavHistory(s.navHistory, tabId),
      graphHealthAutoOpen: Boolean(opts?.health),
      graphRefreshNonce: s.graphRefreshNonce + 1,
    }));
    persistSession(get);
  },

  openWorkbenchTab: (opts) => {
    const tabId = 'workbench:home';
    const existing = get().tabs.find((t) => t.id === tabId);
    const title = get().settings.language === 'zh-CN' ? '工作台' : 'Workbench';
    set((s) => ({
      tabs: existing
        ? s.tabs.map((t) => (t.id === tabId ? { ...t, title } : t))
        : [{ id: tabId, kind: 'workbench' as const, rel_path: '__workbench__', title }, ...s.tabs],
      activeTabId: tabId,
      secondaryTabId: s.secondaryTabId === tabId ? null : s.secondaryTabId,
      navHistory: opts?.skipHistory ? s.navHistory : pushNavHistory(s.navHistory, tabId),
    }));
    persistSession(get);
  },

  openTarget: async (rawTarget) => {
    const cleaned = rawTarget.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').split('|')[0];
    const [pathPart, heading] = cleaned.split('#');
    const target = pathPart.trim();
    if (!target) return;
    if (target.toLowerCase().endsWith('.ydbase.yaml')) {
      get().openDatabase(target);
      return;
    }
    try {
      const candidates = await api.wikilinkSuggest(target, 10);
      const lower = target.toLowerCase().replace(/\.md$/, '');
      const exact =
        candidates.find((c) => c.rel_path.toLowerCase().replace(/\.md$/, '') === lower) ??
        candidates.find((c) => c.stem.toLowerCase() === lower) ??
        candidates.find((c) => c.title.toLowerCase() === lower) ??
        candidates[0];
      if (exact) {
        await get().openNote(exact.rel_path, heading && !heading.startsWith('^') ? heading : undefined);
      } else {
        await get().createNote(target.endsWith('.md') ? target : `${target}.md`);
      }
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  closeTab: (tabId) => {
    const { tabs, activeTabId, secondaryTabId, navHistory } = get();
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    if (activeTabId === tabId && get().activeNote?.dirty && !get().activeNote?.conflict) {
      void get().saveActiveNote();
    }
    const nextTabs = tabs.filter((t) => t.id !== tabId);
    const validIds = new Set(nextTabs.map((t) => t.id));
    const nextSecondary = secondaryTabId === tabId ? null : secondaryTabId;
    const nextHistory = pruneNavHistory(navHistory, validIds);

    if (activeTabId !== tabId) {
      set({ tabs: nextTabs, secondaryTabId: nextSecondary, navHistory: nextHistory });
      persistSession(get);
      return;
    }
    const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? null;
    set({
      tabs: nextTabs,
      activeTabId: fallback?.id ?? null,
      secondaryTabId: nextSecondary === fallback?.id ? null : nextSecondary,
      navHistory: nextHistory,
      activeNote:
        fallback?.kind === 'note' || fallback?.kind === 'standalone' ? get().activeNote : null,
    });
    if (fallback?.kind === 'note') {
      void get().openNote(fallback.rel_path, undefined, { skipHistory: true });
    } else if (fallback?.kind === 'standalone') {
      void get().openExternalFile(fallback.rel_path, { skipHistory: true });
    }
    persistSession(get);
  },

  closeOtherTabs: (tabId) => {
    const target = get().tabs.find((t) => t.id === tabId);
    if (!target) return;
    if (get().activeTabId !== tabId && get().activeNote?.dirty && !get().activeNote?.conflict) {
      void get().saveActiveNote();
    }
    set((s) => ({
      tabs: [target],
      activeTabId: target.id,
      secondaryTabId: null,
      navHistory: pruneNavHistory(s.navHistory, new Set([target.id])),
    }));
    if (target.kind === 'note' && get().activeNote?.relPath !== target.rel_path) {
      void get().openNote(target.rel_path, undefined, { skipHistory: true });
    }
    persistSession(get);
  },

  closeTabsToRight: (tabId) => {
    const { tabs, activeTabId, secondaryTabId, navHistory } = get();
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const nextTabs = tabs.slice(0, idx + 1);
    const validIds = new Set(nextTabs.map((t) => t.id));
    const nextActive = activeTabId && validIds.has(activeTabId) ? activeTabId : tabId;
    const nextSecondary =
      secondaryTabId && validIds.has(secondaryTabId) && secondaryTabId !== nextActive
        ? secondaryTabId
        : null;
    set({
      tabs: nextTabs,
      activeTabId: nextActive,
      secondaryTabId: nextSecondary,
      navHistory: pruneNavHistory(navHistory, validIds),
    });
    if (nextActive !== activeTabId) {
      const target = nextTabs.find((t) => t.id === nextActive);
      if (target?.kind === 'note') {
        void get().openNote(target.rel_path, undefined, { skipHistory: true });
      }
    }
    persistSession(get);
  },

  setActiveTab: async (tabId, opts) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.kind === 'database' || tab.kind === 'graph' || tab.kind === 'workbench') {
      if (get().activeNote?.dirty) await get().saveActiveNote();
      set((s) => ({
        activeTabId: tabId,
        secondaryTabId: s.secondaryTabId === tabId ? null : s.secondaryTabId,
        navHistory: opts?.skipHistory ? s.navHistory : pushNavHistory(s.navHistory, tabId),
      }));
      persistSession(get);
    } else if (tab.kind === 'standalone') {
      await get().openExternalFile(tab.rel_path, opts);
    } else {
      await get().openNote(tab.rel_path, undefined, opts);
    }
  },

  openInSplitPane: (tabId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || tab.id === get().activeTabId) return;
    set({ secondaryTabId: tab.id });
    persistSession(get);
  },

  closeSplitPane: () => {
    set({ secondaryTabId: null });
    persistSession(get);
  },

  navBack: async () => {
    const { next, tabId } = stepNavHistory(get().navHistory, -1);
    if (!tabId) return;
    set({ navHistory: next });
    await get().setActiveTab(tabId, { skipHistory: true });
  },

  navForward: async () => {
    const { next, tabId } = stepNavHistory(get().navHistory, 1);
    if (!tabId) return;
    set({ navHistory: next });
    await get().setActiveTab(tabId, { skipHistory: true });
  },

  createNote: async (relPath) => {
    try {
      const doc = await api.noteCreate(relPath);
      await get().refreshVaultMeta();
      await get().openNote(doc.rel_path);
      get().bumpDbRefresh();
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  createFolder: async (relPath) => {
    try {
      await api.folderCreate(relPath);
      await get().refreshVaultMeta();
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  createDatabase: async (folder, name) => {
    try {
      const rel = await api.dbCreate(folder, name);
      await get().refreshVaultMeta();
      get().openDatabase(rel, name);
      get().bumpDbRefresh();
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  renameFile: async (oldPath, newPath, updateBacklinks) => {
    try {
      const res = await api.noteRename(oldPath, newPath, updateBacklinks);
      await get().refreshVaultMeta();
      get().bumpDbRefresh();

      const newTitle = res.new_rel_path.split('/').pop()?.replace(/\.(md|ydbase\.yaml)$/i, '') ?? res.new_rel_path;
      const oldNoteId = `note:${oldPath}`;
      const newNoteId = `note:${res.new_rel_path}`;
      const oldDbId = `db:${oldPath}`;
      const newDbId = `db:${res.new_rel_path}`;
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.rel_path === oldPath
            ? {
                ...t,
                id: `${t.kind}:${res.new_rel_path}`,
                rel_path: res.new_rel_path,
                title: newTitle,
              }
            : t,
        ),
        activeTabId:
          s.activeTabId === oldNoteId
            ? newNoteId
            : s.activeTabId === oldDbId
              ? newDbId
              : s.activeTabId,
        secondaryTabId:
          s.secondaryTabId === oldNoteId
            ? newNoteId
            : s.secondaryTabId === oldDbId
              ? newDbId
              : s.secondaryTabId,
        navHistory: replaceNavHistoryId(
          replaceNavHistoryId(s.navHistory, oldNoteId, newNoteId),
          oldDbId,
          newDbId,
        ),
      }));
      if (get().activeNote?.relPath === oldPath) {
        await get().openNote(res.new_rel_path, undefined, { skipHistory: true });
      } else if (get().activeNote && res.updated_files > 0) {
        await get().reloadActiveNoteFromDisk();
      }
      persistSession(get);
      get().pushToast(
        'success',
        res.updated_links > 0
          ? `已重命名并更新 ${res.updated_files} 篇笔记中的 ${res.updated_links} 处双链`
          : '已重命名',
      );
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  deleteFile: async (relPath) => {
    try {
      await api.noteDelete(relPath);
      get().closeTab(`note:${relPath}`);
      get().closeTab(`db:${relPath}`);
      await get().refreshVaultMeta();
      get().bumpDbRefresh();
      get().pushToast('info', '已移入 .yundian-trash');
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  setNoteDraft: (content) => {
    set((s) => {
      if (!s.activeNote || s.activeNote.content === content) return {};
      return {
        activeNote: { ...s.activeNote, content, dirty: true },
      };
    });
    if (autoSaveTimer) window.clearTimeout(autoSaveTimer);
    autoSaveTimer = window.setTimeout(() => {
      const note = get().activeNote;
      if (note && note.dirty && !note.conflict) {
        void get().saveActiveNote();
      }
    }, 600);
  },

  saveActiveNote: async (forceOverwrite = false) => {
    if (autoSaveTimer) {
      window.clearTimeout(autoSaveTimer);
      autoSaveTimer = null;
    }
    const note = get().activeNote;
    if (!note || note.saving) return;
    if (!note.dirty && !forceOverwrite) return;

    set((s) =>
      s.activeNote?.relPath === note.relPath
        ? { activeNote: { ...s.activeNote, saving: true } }
        : {},
    );

    try {
      const res = note.standalone
        ? await api.standaloneSave(
            note.relPath,
            note.content,
            forceOverwrite ? null : note.savedSha,
          )
        : await api.noteSave(
            note.relPath,
            note.content,
            forceOverwrite ? null : note.savedSha,
          );
      const backlinks = note.standalone ? [] : await api.noteBacklinks(note.relPath);
      set((s) => {
        if (!s.activeNote || s.activeNote.relPath !== note.relPath) return {};
        const stillSame = s.activeNote.content === note.content;
        return {
          activeNote: {
            ...s.activeNote,
            savedSha: res.content_sha,
            lineEnding: res.line_ending,
            properties: res.properties,
            headings: res.headings,
            diagnostics: res.diagnostics,
            backlinks,
            dirty: !stillSame,
            saving: false,
            conflict: null,
          },
        };
      });
      if (!note.standalone) {
        await get().refreshVaultMeta();
        get().bumpDbRefresh();
      }
    } catch (e) {
      if (isApiError(e) && e.code === 'conflict' && e.conflict) {
        set((s) =>
          s.activeNote?.relPath === note.relPath
            ? { activeNote: { ...s.activeNote, saving: false, conflict: e.conflict ?? null } }
            : {},
        );
        return;
      }
      set((s) =>
        s.activeNote?.relPath === note.relPath
          ? { activeNote: { ...s.activeNote, saving: false } }
          : {},
      );
      get().pushToast('error', errMsg(e));
    }
  },

  reloadActiveNoteFromDisk: async () => {
    const note = get().activeNote;
    if (!note) return;
    try {
      if (note.standalone) {
        const doc = await api.standaloneRead(note.relPath);
        set({
          activeNote: {
            relPath: doc.abs_path,
            title: doc.title,
            content: doc.content,
            savedSha: doc.content_sha,
            lineEnding: doc.line_ending,
            properties: doc.properties,
            headings: doc.headings,
            diagnostics: doc.diagnostics,
            backlinks: [],
            dirty: false,
            saving: false,
            conflict: null,
            standalone: true,
            parentDir: doc.parent_dir,
          },
        });
        return;
      }
      const [doc, backlinks] = await Promise.all([
        api.noteRead(note.relPath),
        api.noteBacklinks(note.relPath),
      ]);
      set({
        activeNote: {
          relPath: doc.rel_path,
          title: doc.title,
          content: doc.content,
          savedSha: doc.content_sha,
          lineEnding: doc.line_ending,
          properties: doc.properties,
          headings: doc.headings,
          diagnostics: doc.diagnostics,
          backlinks,
          dirty: false,
          saving: false,
          conflict: null,
        },
      });
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  patchActiveFrontmatter: async (key, value) => {
    const note = get().activeNote;
    if (!note || note.standalone) return;
    if (note.dirty) {
      await get().saveActiveNote();
    }
    const fresh = get().activeNote;
    if (!fresh) return;
    try {
      await api.notePatchFrontmatter(fresh.relPath, key, value, fresh.savedSha);
      await get().reloadActiveNoteFromDisk();
      get().bumpDbRefresh();
      await get().refreshVaultMeta();
    } catch (e) {
      if (isApiError(e) && e.conflict) {
        set((s) =>
          s.activeNote ? { activeNote: { ...s.activeNote, conflict: e.conflict ?? null } } : {},
        );
      } else {
        get().pushToast('error', errMsg(e));
      }
    }
  },

  setSidebarOpen: (open) => {
    set({ sidebarOpen: open });
    persistSession(get);
  },
  setInspectorOpen: (open) => {
    set({ inspectorOpen: open });
    persistSession(get);
  },
  setSidebarWidth: (width) => {
    const clamped = Math.min(420, Math.max(190, Math.round(width)));
    try {
      window.localStorage.setItem('yundian.sidebarWidth', String(clamped));
    } catch {
      // Ignore storage errors.
    }
    set({ sidebarWidth: clamped });
  },
  setInspectorWidth: (width) => {
    const clamped = Math.min(480, Math.max(240, Math.round(width)));
    try {
      window.localStorage.setItem('yundian.inspectorWidth', String(clamped));
    } catch {
      // Ignore storage errors.
    }
    set({ inspectorWidth: clamped });
  },
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setInspectorTab: (tab) => set({ inspectorTab: tab }),
  setOutlineOpen: (open) => {
    try {
      window.localStorage.setItem('yundian.editorOutlineVisible', String(open));
    } catch {
      // Ignore storage errors in restricted WebViews.
    }
    set({ outlineOpen: open });
  },
  toggleOutlineOpen: () => {
    const next = !get().outlineOpen;
    try {
      window.localStorage.setItem('yundian.editorOutlineVisible', String(next));
    } catch {
      // Ignore storage errors in restricted WebViews.
    }
    set({ outlineOpen: next });
  },
  setOutlineSide: (side) => {
    try {
      window.localStorage.setItem('yundian.editorOutlineSide', side);
    } catch {
      // Ignore storage errors in restricted WebViews.
    }
    set({ outlineSide: side });
  },
  setFileIconSet: (setId) => {
    try {
      window.localStorage.setItem('yundian.fileIconSet', setId);
    } catch {
      // Ignore storage errors in restricted WebViews.
    }
    set({ fileIconSet: setId });
  },
  setEditorMode: (mode) => {
    saveStoredEditorMode(mode);
    set({ editorMode: mode });
  },
  cycleEditorMode: () => {
    const order: EditorMode[] = ['live', 'source', 'reading'];
    const next = order[(order.indexOf(get().editorMode) + 1) % order.length];
    saveStoredEditorMode(next);
    set({ editorMode: next });
  },
  toggleZenMode: () => {
    if (!get().zenMode) {
      preZenLayout = {
        sidebarOpen: get().sidebarOpen,
        inspectorOpen: get().inspectorOpen,
      };
      set({ zenMode: true, sidebarOpen: false, inspectorOpen: false });
    } else {
      const restore = preZenLayout ?? { sidebarOpen: true, inspectorOpen: true };
      preZenLayout = null;
      set({ zenMode: false, sidebarOpen: restore.sidebarOpen, inspectorOpen: restore.inspectorOpen });
    }
    persistSession(get);
  },
  setAutoUpdateBacklinksOnMove: (enabled) => {
    saveStoredAutoUpdateLinks(enabled);
    set({ autoUpdateBacklinksOnMove: enabled });
  },
  setDailyNotesFolder: (folder) => {
    const norm = saveStoredDailyFolder(folder);
    set({ dailyNotesFolder: norm });
  },
  setTemplatesFolder: (folder) => {
    const norm = saveStoredTemplatesFolder(folder);
    set({ templatesFolder: norm });
  },
  setTrashModalOpen: (open) => set({ trashModalOpen: open }),
  setImportModalOpen: (open) => set({ importModalOpen: open }),
  openDailyNote: async (dateKey) => {
    const key = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : localTodayDateKey();
    const relPath = buildDailyNotePath(get().dailyNotesFolder, key);
    const exists = flattenNotes(get().tree).some(
      (n) => n.rel_path.toLowerCase() === relPath.toLowerCase(),
    );
    if (exists) {
      await get().openNote(relPath);
      return;
    }
    let initial = defaultDailyNoteContent(key);
    const templates = listTemplateFiles(get().tree, get().templatesFolder);
    const dailyTpl = templates.find((tpl) => tpl.name.toLowerCase() === 'daily' || tpl.name === '日记');
    if (dailyTpl) {
      try {
        const doc = await api.noteRead(dailyTpl.rel_path);
        initial = renderTemplateVariables(doc.content, { date: key, title: key });
      } catch {
        // Fallback to default daily template.
      }
    }
    try {
      const doc = await api.noteCreate(relPath, initial);
      await get().refreshVaultMeta();
      await get().openNote(doc.rel_path);
      get().bumpDbRefresh();
      get().pushToast(
        'success',
        get().settings.language === 'zh-CN' ? `已创建日记 ${key}` : `Created daily note ${key}`,
      );
    } catch (e) {
      // If file already existed on disk outside stale tree, just open it.
      await get().openNote(relPath);
      if (!get().activeNote || get().activeNote?.relPath !== relPath) {
        get().pushToast('error', errMsg(e));
      }
    }
  },
  toggleExpandedFolder: (relPath) => {
    set((s) => ({
      expandedFolders: { ...s.expandedFolders, [relPath]: !s.expandedFolders[relPath] },
    }));
    persistSession(get);
  },
  setAllExpandedFolders: (map) => {
    set({ expandedFolders: map });
    persistSession(get);
  },
  setCommandOpen: (open, initialQuery = '') =>
    set({ commandOpen: open, commandInitialQuery: initialQuery }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  bumpDbRefresh: () => set((s) => ({ dbRefreshTick: s.dbRefreshTick + 1 })),
}));

function persistSession(get: () => AppState) {
  const s = get();
  if (!s.vault) return;
  saveWorkspaceSession(s.vault.id, {
    tabs: s.tabs,
    activeTabId: s.activeTabId,
    secondaryTabId: s.secondaryTabId,
    expandedFolders: Object.entries(s.expandedFolders)
      .filter(([, v]) => v)
      .map(([k]) => k),
    sidebarOpen: s.zenMode && preZenLayout ? preZenLayout.sidebarOpen : s.sidebarOpen,
    inspectorOpen: s.zenMode && preZenLayout ? preZenLayout.inspectorOpen : s.inspectorOpen,
  });
}

function flattenNotes(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (n.kind === 'note') out.push(n);
    if (n.children.length > 0) out.push(...flattenNotes(n.children));
  }
  return out;
}
