import type { OpenTab } from '../lib/types';

export type EditorMode = 'live' | 'source' | 'reading';

export interface WorkspaceSession {
  tabs: OpenTab[];
  activeTabId: string | null;
  secondaryTabId: string | null;
  expandedFolders: string[];
  sidebarOpen: boolean;
  inspectorOpen: boolean;
}

export interface NavHistory {
  stack: string[];
  index: number;
}

export const EDITOR_MODE_KEY = 'yundian.editorMode';
export const AUTO_UPDATE_LINKS_KEY = 'yundian.autoUpdateBacklinksOnMove';
const SESSION_KEY_PREFIX = 'yundian.workspaceSession.v1.';
const MAX_NAV_HISTORY = 50;

const VALID_TAB_KINDS = new Set<OpenTab['kind']>(['note', 'database', 'graph', 'workbench']);

export function sessionStorageKey(vaultId: string): string {
  return `${SESSION_KEY_PREFIX}${vaultId}`;
}

export function sanitizeWorkspaceSession(raw: unknown): WorkspaceSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const tabs: OpenTab[] = [];

  if (Array.isArray(obj.tabs)) {
    for (const item of obj.tabs) {
      if (!item || typeof item !== 'object') continue;
      const t = item as Partial<OpenTab>;
      if (
        typeof t.id !== 'string' ||
        !t.id ||
        seen.has(t.id) ||
        !t.kind ||
        !VALID_TAB_KINDS.has(t.kind) ||
        typeof t.rel_path !== 'string' ||
        typeof t.title !== 'string'
      ) {
        continue;
      }
      seen.add(t.id);
      tabs.push({ id: t.id, kind: t.kind, rel_path: t.rel_path, title: t.title });
    }
  }

  const activeTabId =
    typeof obj.activeTabId === 'string' && seen.has(obj.activeTabId)
      ? obj.activeTabId
      : (tabs[0]?.id ?? null);

  const secondaryTabId =
    typeof obj.secondaryTabId === 'string' &&
    seen.has(obj.secondaryTabId) &&
    obj.secondaryTabId !== activeTabId
      ? obj.secondaryTabId
      : null;

  const expandedFolders = Array.isArray(obj.expandedFolders)
    ? Array.from(new Set(obj.expandedFolders.filter((x): x is string => typeof x === 'string' && x.length > 0)))
    : ['Projects'];

  return {
    tabs,
    activeTabId,
    secondaryTabId,
    expandedFolders,
    sidebarOpen: typeof obj.sidebarOpen === 'boolean' ? obj.sidebarOpen : true,
    inspectorOpen: typeof obj.inspectorOpen === 'boolean' ? obj.inspectorOpen : true,
  };
}

export function loadWorkspaceSession(vaultId: string): WorkspaceSession | null {
  if (typeof window === 'undefined' || !vaultId) return null;
  try {
    const raw = window.localStorage.getItem(sessionStorageKey(vaultId));
    if (!raw) return null;
    return sanitizeWorkspaceSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveWorkspaceSession(vaultId: string, session: WorkspaceSession): void {
  if (typeof window === 'undefined' || !vaultId) return;
  try {
    // Do not persist ephemeral standalone tabs outside the OS-approved allowlist.
    const tabs = session.tabs.filter((t) => t.kind !== 'standalone');
    const validIds = new Set(tabs.map((t) => t.id));
    const filtered: WorkspaceSession = {
      ...session,
      tabs,
      activeTabId: session.activeTabId && validIds.has(session.activeTabId) ? session.activeTabId : (tabs[0]?.id ?? null),
      secondaryTabId:
        session.secondaryTabId && validIds.has(session.secondaryTabId)
          ? session.secondaryTabId
          : null,
    };
    window.localStorage.setItem(sessionStorageKey(vaultId), JSON.stringify(filtered));
  } catch {
    // Ignore restricted WebView storage errors.
  }
}

export function emptyNavHistory(): NavHistory {
  return { stack: [], index: -1 };
}

export function pushNavHistory(history: NavHistory, tabId: string): NavHistory {
  if (!tabId) return history;
  if (history.index >= 0 && history.stack[history.index] === tabId) {
    return history;
  }
  const base = history.index >= 0 ? history.stack.slice(0, history.index + 1) : [];
  base.push(tabId);
  if (base.length > MAX_NAV_HISTORY) {
    base.splice(0, base.length - MAX_NAV_HISTORY);
  }
  return { stack: base, index: base.length - 1 };
}

export function stepNavHistory(
  history: NavHistory,
  delta: -1 | 1,
): { next: NavHistory; tabId: string | null } {
  if (history.stack.length === 0 || history.index < 0) {
    return { next: history, tabId: null };
  }
  const nextIdx = history.index + delta;
  if (nextIdx < 0 || nextIdx >= history.stack.length) {
    return { next: history, tabId: null };
  }
  return {
    next: { stack: history.stack, index: nextIdx },
    tabId: history.stack[nextIdx] ?? null,
  };
}

export function replaceNavHistoryId(history: NavHistory, oldId: string, newId: string): NavHistory {
  if (oldId === newId || history.stack.length === 0) return history;
  return {
    stack: history.stack.map((id) => (id === oldId ? newId : id)),
    index: history.index,
  };
}

export function pruneNavHistory(history: NavHistory, validIds: Set<string>): NavHistory {
  if (history.stack.length === 0) return history;
  const nextStack: string[] = [];
  let nextIndex = -1;
  for (let i = 0; i < history.stack.length; i++) {
    const id = history.stack[i];
    if (!validIds.has(id)) continue;
    // Collapse adjacent duplicates caused by removing an intervening entry.
    if (nextStack[nextStack.length - 1] === id) {
      if (i <= history.index) nextIndex = nextStack.length - 1;
      continue;
    }
    nextStack.push(id);
    if (i <= history.index) nextIndex = nextStack.length - 1;
  }
  if (nextStack.length === 0) return emptyNavHistory();
  if (nextIndex < 0) nextIndex = 0;
  return { stack: nextStack, index: nextIndex };
}

export function readStoredEditorMode(): EditorMode {
  if (typeof window === 'undefined') return 'live';
  try {
    const raw = window.localStorage.getItem(EDITOR_MODE_KEY);
    if (raw === 'live' || raw === 'source' || raw === 'reading') return raw;
    return 'live';
  } catch {
    return 'live';
  }
}

export function saveStoredEditorMode(mode: EditorMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(EDITOR_MODE_KEY, mode);
  } catch {
    // Ignore storage errors.
  }
}

export function readStoredAutoUpdateLinks(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(AUTO_UPDATE_LINKS_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function saveStoredAutoUpdateLinks(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_UPDATE_LINKS_KEY, String(enabled));
  } catch {
    // Ignore storage errors.
  }
}

export function computeMovedRelPath(oldRelPath: string, targetFolder: string): string | null {
  const normOld = oldRelPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const normFolder = targetFolder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const lastSlash = normOld.lastIndexOf('/');
  const fileName = lastSlash >= 0 ? normOld.slice(lastSlash + 1) : normOld;
  const currentParent = lastSlash >= 0 ? normOld.slice(0, lastSlash) : '';
  if (!fileName || currentParent === normFolder) return null;
  // Reject moving a folder into itself or a descendant.
  if (normFolder === normOld || normFolder.startsWith(`${normOld}/`)) return null;
  return normFolder ? `${normFolder}/${fileName}` : fileName;
}

export function remapPathForFolderRename(
  relPath: string,
  oldFolder: string,
  newFolder: string,
): string | null {
  const pSegs = relPath.split('/');
  const oSegs = oldFolder.split('/');
  if (pSegs.length < oSegs.length) return null;
  const matches = oSegs.every((seg, i) => seg.toLowerCase() === pSegs[i].toLowerCase());
  if (!matches) return null;
  if (pSegs.length === oSegs.length) return newFolder;
  return `${newFolder}/${pSegs.slice(oSegs.length).join('/')}`;
}

export function isPathUnderFolder(relPath: string, folder: string): boolean {
  const pSegs = relPath.split('/');
  const fSegs = folder.split('/');
  if (pSegs.length < fSegs.length) return false;
  return fSegs.every((seg, i) => seg.toLowerCase() === pSegs[i].toLowerCase());
}

export function remapStateForFolderRename(
  state: {
    tabs: OpenTab[];
    activeTabId: string | null;
    secondaryTabId: string | null;
    navHistory: NavHistory;
    expandedFolders: Record<string, boolean>;
    recentNotePaths: string[];
  },
  oldFolder: string,
  newFolder: string,
) {
  let activeTabId = state.activeTabId;
  let secondaryTabId = state.secondaryTabId;
  let navHistory = state.navHistory;

  const tabs = state.tabs.map((tab) => {
    if (tab.kind !== 'note' && tab.kind !== 'database') return tab;
    const nextRel = remapPathForFolderRename(tab.rel_path, oldFolder, newFolder);
    if (!nextRel) return tab;
    const prefix = tab.kind === 'database' ? 'db' : tab.kind;
    const nextId = `${prefix}:${nextRel}`;
    if (activeTabId === tab.id) activeTabId = nextId;
    if (secondaryTabId === tab.id) secondaryTabId = nextId;
    navHistory = replaceNavHistoryId(navHistory, tab.id, nextId);
    return { ...tab, id: nextId, rel_path: nextRel };
  });

  const expandedFolders: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(state.expandedFolders)) {
    const mapped = remapPathForFolderRename(k, oldFolder, newFolder);
    expandedFolders[mapped ?? k] = v;
  }

  const recentNotePaths = state.recentNotePaths.map(
    (p) => remapPathForFolderRename(p, oldFolder, newFolder) ?? p,
  );

  return { tabs, activeTabId, secondaryTabId, navHistory, expandedFolders, recentNotePaths };
}

export function removeStateUnderFolder(
  state: {
    tabs: OpenTab[];
    activeTabId: string | null;
    secondaryTabId: string | null;
    navHistory: NavHistory;
    expandedFolders: Record<string, boolean>;
    recentNotePaths: string[];
  },
  folder: string,
) {
  const removedIdx = state.tabs.findIndex(
    (tab) =>
      (tab.kind === 'note' || tab.kind === 'database') &&
      isPathUnderFolder(tab.rel_path, folder),
  );
  const removedIds = new Set(
    state.tabs
      .filter(
        (tab) =>
          (tab.kind === 'note' || tab.kind === 'database') &&
          isPathUnderFolder(tab.rel_path, folder),
      )
      .map((tab) => tab.id),
  );
  const tabs = state.tabs.filter((tab) => !removedIds.has(tab.id));
  const validIds = new Set(tabs.map((tab) => tab.id));

  let activeTabId = state.activeTabId;
  if (activeTabId && removedIds.has(activeTabId)) {
    const fallback =
      tabs[Math.min(Math.max(removedIdx, 0), Math.max(tabs.length - 1, 0))] ?? null;
    activeTabId = fallback?.id ?? null;
  }
  const secondaryTabId =
    state.secondaryTabId &&
    validIds.has(state.secondaryTabId) &&
    state.secondaryTabId !== activeTabId
      ? state.secondaryTabId
      : null;

  const navHistory = pruneNavHistory(state.navHistory, validIds);
  const expandedFolders: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(state.expandedFolders)) {
    if (!isPathUnderFolder(k, folder)) expandedFolders[k] = v;
  }
  const recentNotePaths = state.recentNotePaths.filter((p) => !isPathUnderFolder(p, folder));

  return {
    tabs,
    activeTabId,
    secondaryTabId,
    navHistory,
    expandedFolders,
    recentNotePaths,
    removedIds,
  };
}
