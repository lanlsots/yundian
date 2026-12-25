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
}

interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

interface AppState {
  booted: boolean;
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
  inspectorTab: 'backlinks' | 'outline' | 'props' | 'graph';
  outlineSide: 'left' | 'right';
  fileIconSet: 'classic' | 'duotone' | 'paper' | 'neon' | 'mono';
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
  createSampleVault: (targetDir?: string) => Promise<void>;
  refreshVaultMeta: () => Promise<void>;
  rebuildIndex: () => Promise<void>;

  openNote: (relPath: string, heading?: string) => Promise<void>;
  openDatabase: (relPath: string, name?: string) => void;
  openGraphTab: (opts?: { health?: boolean }) => void;
  openWorkbenchTab: () => void;
  openTarget: (rawTarget: string) => Promise<void>;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => Promise<void>;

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
  setInspectorTab: (tab: AppState['inspectorTab']) => void;
  setOutlineSide: (side: 'left' | 'right') => void;
  setFileIconSet: (setId: AppState['fileIconSet']) => void;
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
let autoSaveTimer: number | null = null;

function resolveTheme(pref: AppSettings['theme']): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyThemeToDom(theme: 'light' | 'dark', fontSize: number) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`);
}

function errMsg(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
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

export const useAppStore = create<AppState>((set, get) => ({
  booted: false,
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
  inspectorTab: 'backlinks',
  outlineSide: readStoredOutlineSide(),
  fileIconSet: readStoredIconSet(),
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
      set({ booted: true, resolvedTheme: initialTheme });
      return;
    }

    try {
      const settings = await api.getSettings();
      const rt = resolveTheme(settings.theme);
      applyThemeToDom(rt, settings.font_size);
      set({ settings, resolvedTheme: rt });

      if (unlistenWatcher) {
        unlistenWatcher();
      }
      unlistenWatcher = await onVaultEvent('vault://file-changed', async (payload) => {
        await get().refreshVaultMeta();
        get().bumpDbRefresh();
        const ev = payload as { kind?: string; rel_path?: string | null } | null;
        const active = get().activeNote;
        if (active && ev && (ev.kind === 'rescan' || ev.rel_path === active.relPath)) {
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

      if (settings.last_vault_path) {
        try {
          await get().openVaultPath(settings.last_vault_path);
        } catch {
          // Last vault may have been moved; fall back to welcome view.
        }
      }
    } catch (e) {
      get().pushToast('error', errMsg(e));
    } finally {
      set({ booted: true });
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
    applyThemeToDom(rt, next.font_size);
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
    set({
      vault: info,
      tabs: [],
      activeTabId: null,
      activeNote: null,
      settings: {
        ...get().settings,
        last_vault_path: info.root_path,
      },
    });
    await get().refreshVaultMeta();
    // Auto-open welcome note or first note found.
    const flatNotes = flattenNotes(get().tree);
    const welcome = flatNotes.find((n) => n.name === '欢迎.md') ?? flatNotes[0];
    if (welcome) {
      await get().openNote(welcome.rel_path);
    }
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

  openNote: async (relPath, heading) => {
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

      set({
        tabs: nextTabs,
        activeTabId: tabId,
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
        scrollTargetLine: heading
          ? { relPath: doc.rel_path, heading, nonce: Date.now() }
          : null,
      });
    } catch (e) {
      get().pushToast('error', errMsg(e));
    }
  },

  openDatabase: (relPath, name) => {
    const tabId = `db:${relPath}`;
    const existing = get().tabs.find((t) => t.id === tabId);
    const dbMeta = get().databases.find((d) => d.rel_path === relPath);
    const title = name ?? dbMeta?.name ?? relPath.split('/').pop()?.replace('.ydbase.yaml', '') ?? relPath;
    set({
      tabs: existing ? get().tabs : [...get().tabs, { id: tabId, kind: 'database', rel_path: relPath, title }],
      activeTabId: tabId,
    });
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
      graphHealthAutoOpen: Boolean(opts?.health),
      graphRefreshNonce: s.graphRefreshNonce + 1,
    }));
  },

  openWorkbenchTab: () => {
    const tabId = 'workbench:home';
    const existing = get().tabs.find((t) => t.id === tabId);
    const title = get().settings.language === 'zh-CN' ? '工作台' : 'Workbench';
    set((s) => ({
      tabs: existing
        ? s.tabs.map((t) => (t.id === tabId ? { ...t, title } : t))
        : [{ id: tabId, kind: 'workbench' as const, rel_path: '__workbench__', title }, ...s.tabs],
      activeTabId: tabId,
    }));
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
    const { tabs, activeTabId } = get();
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const nextTabs = tabs.filter((t) => t.id !== tabId);
    if (activeTabId !== tabId) {
      set({ tabs: nextTabs });
      return;
    }
    const fallback = nextTabs[Math.min(idx, nextTabs.length - 1)] ?? null;
    set({ tabs: nextTabs, activeTabId: fallback?.id ?? null, activeNote: fallback?.kind === 'note' ? get().activeNote : null });
    if (fallback?.kind === 'note') {
      void get().openNote(fallback.rel_path);
    }
  },

  setActiveTab: async (tabId) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.kind === 'database' || tab.kind === 'graph' || tab.kind === 'workbench') {
      if (get().activeNote?.dirty) await get().saveActiveNote();
      set({ activeTabId: tabId });
    } else {
      await get().openNote(tab.rel_path);
    }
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
          s.activeTabId === `note:${oldPath}`
            ? `note:${res.new_rel_path}`
            : s.activeTabId === `db:${oldPath}`
              ? `db:${res.new_rel_path}`
              : s.activeTabId,
      }));
      if (get().activeNote?.relPath === oldPath) {
        await get().openNote(res.new_rel_path);
      } else if (get().activeNote && res.updated_files > 0) {
        await get().reloadActiveNoteFromDisk();
      }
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
      const res = await api.noteSave(
        note.relPath,
        note.content,
        forceOverwrite ? null : note.savedSha,
      );
      const backlinks = await api.noteBacklinks(note.relPath);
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
      await get().refreshVaultMeta();
      get().bumpDbRefresh();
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
    if (!note) return;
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

  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  setInspectorTab: (tab) => set({ inspectorTab: tab }),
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
  setCommandOpen: (open, initialQuery = '') =>
    set({ commandOpen: open, commandInitialQuery: initialQuery }),
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  bumpDbRefresh: () => set((s) => ({ dbRefreshTick: s.dbRefreshTick + 1 })),
}));

function flattenNotes(nodes: TreeNode[]): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) {
    if (n.kind === 'note') out.push(n);
    if (n.children.length > 0) out.push(...flattenNotes(n.children));
  }
  return out;
}
