import type {
  AppSettings,
  BacklinkEntry,
  ConflictInfo,
  DatabaseSummary,
  Diagnostic,
  HeadingRef,
  LineEnding,
  OpenTab,
  PropertyValue,
  TagCount,
  TreeNode,
  VaultInfo,
} from '../lib/types';
import type { EditorMode, NavHistory } from './workspaceSession';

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

export interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

export interface AppState {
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
  renameFolder: (oldPath: string, newPath: string, updateBacklinks: boolean) => Promise<void>;
  deleteFolder: (relPath: string) => Promise<void>;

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
