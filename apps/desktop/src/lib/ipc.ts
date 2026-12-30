import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppSettings,
  BacklinkEntry,
  CellUpdateResult,
  DatabaseSpec,
  DatabaseSummary,
  DatabaseViewResult,
  FileAssocStatusDto,
  GraphEdgeKind,
  GraphHealthReport,
  GraphPathResult,
  GraphPayload,
  GraphScope,
  GraphSuggestionsBundle,
  GraphViewPreset,
  HeadingRef,
  ImportKind,
  ImportPreview,
  ImportResult,
  LoadedPlugins,
  NoteDocument,
  NoteSaveResult,
  PropertyValue,
  RenameResult,
  SearchHit,
  SearchQuery,
  Span,
  StandaloneNoteDocument,
  TagCount,
  TrashEntryDto,
  TreeNode,
  VaultInfo,
  VaultWritingStatsDto,
  WikilinkCandidate,
} from './types';

interface TestBridge {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  listen?(event: string, cb: (payload: unknown) => void): Promise<UnlistenFn>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    __YUNDIAN_TEST_BRIDGE__?: TestBridge;
  }
}

export function hasBackend(): boolean {
  return Boolean(window.__TAURI_INTERNALS__ || window.__YUNDIAN_TEST_BRIDGE__);
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (window.__YUNDIAN_TEST_BRIDGE__) {
    return window.__YUNDIAN_TEST_BRIDGE__.invoke<T>(cmd, args);
  }
  return invoke<T>(cmd, args);
}

export async function onVaultEvent(
  event:
    | 'vault://file-changed'
    | 'vault://error'
    | 'external-file://open'
    | 'external-folder://open'
    | 'external-image://insert'
    | 'drag-drop://state'
    | 'drag-drop://unsupported',
  cb: (payload: unknown) => void,
): Promise<UnlistenFn> {
  if (window.__YUNDIAN_TEST_BRIDGE__?.listen) {
    return window.__YUNDIAN_TEST_BRIDGE__.listen(event, cb);
  }
  if (!window.__TAURI_INTERNALS__) {
    return () => {};
  }
  return listen(event, (e) => cb(e.payload));
}

export const api = {
  vaultOpen: (path: string) => call<VaultInfo>('vault_open', { path }),
  vaultCreateSample: (targetDir: string) => call<VaultInfo>('vault_create_sample', { targetDir }),
  vaultListTree: () => call<TreeNode[]>('vault_list_tree'),
  vaultRebuildIndex: () => call<VaultInfo>('vault_rebuild_index'),
  vaultWritingStats: () => call<VaultWritingStatsDto>('vault_writing_stats'),

  noteRead: (relPath: string) => call<NoteDocument>('note_read', { relPath }),
  noteCreate: (relPath: string, content?: string) => call<NoteDocument>('note_create', { relPath, content }),
  folderCreate: (relPath: string) => call<string>('folder_create', { relPath }),
  folderRename: (oldRelPath: string, newRelPath: string, updateBacklinks: boolean) =>
    call<RenameResult>('folder_rename', { oldRelPath, newRelPath, updateBacklinks }),
  folderDelete: (relPath: string) => call<string>('folder_delete', { relPath }),
  noteSave: (relPath: string, content: string, expectedSha?: string | null) =>
    call<NoteSaveResult>('note_save', { relPath, content, expectedSha: expectedSha ?? null }),
  notePatchFrontmatter: (
    relPath: string,
    key: string,
    value: PropertyValue | null,
    expectedSha?: string | null,
  ) =>
    call<NoteSaveResult>('note_patch_frontmatter', {
      relPath,
      key,
      value,
      expectedSha: expectedSha ?? null,
    }),
  notePatchColumns: (
    relPath: string,
    blockSpan: Span,
    widths: number[],
    expectedSha?: string | null,
  ) =>
    call<NoteDocument>('note_patch_columns', {
      relPath,
      blockSpan,
      widths,
      expectedSha: expectedSha ?? null,
    }),
  noteRename: (oldRelPath: string, newRelPath: string, updateBacklinks: boolean) =>
    call<RenameResult>('note_rename', { oldRelPath, newRelPath, updateBacklinks }),
  noteDelete: (relPath: string) => call<string>('note_delete', { relPath }),
  trashList: () => call<TrashEntryDto[]>('trash_list'),
  trashRestore: (trashName: string) => call<string>('trash_restore', { trashName }),
  trashPurge: (trashName?: string | null) =>
    call<number>('trash_purge', { trashName: trashName ?? null }),

  assetSaveClipboard: (base64Data: string, ext: string) =>
    call<string>('asset_save_clipboard', { base64Data, ext }),
  assetReadDataUrl: (
    target: string,
    notePath?: string | null,
    isStandalone = false,
  ) =>
    call<string | null>('asset_read_data_url', {
      target,
      notePath: notePath ?? null,
      isStandalone,
    }),

  searchNotes: (query: SearchQuery) => call<SearchHit[]>('search_notes', { query }),
  noteBacklinks: (relPath: string) => call<BacklinkEntry[]>('note_backlinks', { relPath }),
  noteOutline: (relPath: string) => call<HeadingRef[]>('note_outline', { relPath }),
  wikilinkSuggest: (query: string, limit = 15) =>
    call<WikilinkCandidate[]>('wikilink_suggest', { query, limit }),
  tagList: () => call<TagCount[]>('tag_list'),

  graphQuery: (scope: GraphScope) => call<GraphPayload>('graph_query', { scope }),
  graphLocal: (
    relPath: string,
    hops = 1,
    direction: 'all' | 'in' | 'out' = 'all',
    edgeKinds: GraphEdgeKind[] = [],
  ) => call<GraphPayload>('graph_local', { relPath, hops, direction, edgeKinds }),
  graphFindPaths: (fromRel: string, toRel: string, directed = false, maxDepth = 6) =>
    call<GraphPathResult[]>('graph_find_paths', { fromRel, toRel, directed, maxDepth }),
  graphSuggestions: (relPath: string, limit = 12) =>
    call<GraphSuggestionsBundle>('graph_suggestions', { relPath, limit }),
  graphHealth: () => call<GraphHealthReport>('graph_health'),
  graphInsertWikilink: (
    srcRelPath: string,
    targetRelPath: string,
    bodySpan?: Span | null,
    expectedMatched?: string | null,
    expectedSha?: string | null,
  ) =>
    call<NoteDocument>('graph_insert_wikilink', {
      srcRelPath,
      targetRelPath,
      bodySpan: bodySpan ?? null,
      expectedMatched: expectedMatched ?? null,
      expectedSha: expectedSha ?? null,
    }),
  graphListPresets: () => call<GraphViewPreset[]>('graph_list_presets'),
  graphSavePreset: (preset: GraphViewPreset) =>
    call<GraphViewPreset[]>('graph_save_preset', { preset }),
  graphDeletePreset: (presetId: string) =>
    call<GraphViewPreset[]>('graph_delete_preset', { presetId }),

  dbList: () => call<DatabaseSummary[]>('db_list'),
  dbCreate: (folder: string, name: string) => call<string>('db_create', { folder, name }),
  dbReadView: (dbRelPath: string, viewId?: string | null) =>
    call<DatabaseViewResult>('db_read_view', { dbRelPath, viewId: viewId ?? null }),
  dbUpdateSpec: (dbRelPath: string, spec: DatabaseSpec) =>
    call<void>('db_update_spec', { dbRelPath, spec }),
  dbUpdateCell: (
    dbRelPath: string,
    rowRelPath: string,
    field: string,
    value: PropertyValue,
    expectedSha?: string | null,
  ) =>
    call<CellUpdateResult>('db_update_cell', {
      dbRelPath,
      rowRelPath,
      field,
      value,
      expectedSha: expectedSha ?? null,
    }),
  dbCreateRow: (
    dbRelPath: string,
    title: string,
    initial?: Record<string, PropertyValue>,
  ) => call<NoteDocument>('db_create_row', { dbRelPath, title, initial: initial ?? null }),

  getSettings: () => call<AppSettings>('app_get_settings'),
  setSettings: (settings: AppSettings) => call<AppSettings>('app_set_settings', { settings }),
  dialogPickFolder: () => call<string | null>('dialog_pick_folder'),
  dialogPickMarkdownFile: () => call<string | null>('dialog_pick_markdown_file'),
  dialogSaveHtml: (defaultName: string, html: string) =>
    call<string | null>('dialog_save_html', { defaultName, html }),
  dialogSaveFile: (defaultName: string, base64Data: string, ext: 'svg' | 'png' | 'html' | 'md') =>
    call<string | null>('dialog_save_file', { defaultName, base64Data, ext }),
  takePendingExternalFiles: () => call<string[]>('take_pending_external_files'),
  standaloneRead: (absPath: string) =>
    call<StandaloneNoteDocument>('standalone_read', { absPath }),
  standaloneSave: (absPath: string, content: string, expectedSha?: string | null) =>
    call<NoteSaveResult>('standalone_save', {
      absPath,
      content,
      expectedSha: expectedSha ?? null,
    }),
  fileAssocStatus: () => call<FileAssocStatusDto>('file_assoc_status'),
  fileAssocRegister: (openSettings = true) =>
    call<FileAssocStatusDto>('file_assoc_register', { openSettings }),
  importPreview: (sourcePath: string, kind: ImportKind) =>
    call<ImportPreview>('import_preview', { sourcePath, kind }),
  importExecute: (sourcePath: string, kind: ImportKind, targetName?: string | null) =>
    call<ImportResult>('import_execute', {
      sourcePath,
      kind,
      targetName: targetName ?? null,
    }),
  pluginsList: () => call<LoadedPlugins>('plugins_list'),
  dialogPickImportFile: () => call<string | null>('dialog_pick_import_file'),
  revealInExplorer: (relPath?: string | null) =>
    call<void>('shell_reveal_in_explorer', { relPath: relPath ?? null }),
  openUrl: (url: string) => call<void>('shell_open_url', { url }),
};
