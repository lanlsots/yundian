export type LineEnding = 'lf' | 'crlf';

export type PropertyType =
  | 'text'
  | 'number'
  | 'select'
  | 'multi_select'
  | 'checkbox'
  | 'date'
  | 'url'
  | 'relation'
  | 'formula';

export type PropertyValue =
  | { type: 'null' }
  | { type: 'text'; value: string }
  | { type: 'number'; value: number }
  | { type: 'bool'; value: boolean }
  | { type: 'date'; value: string }
  | { type: 'url'; value: string }
  | { type: 'list'; value: string[] }
  | { type: 'relation'; value: string[] };

export interface Span {
  start: number;
  end: number;
}

export interface Diagnostic {
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  span?: Span | null;
}

export interface HeadingRef {
  level: number;
  text: string;
  span: Span;
}

export interface ConflictInfo {
  rel_path: string;
  expected_sha: string;
  disk_sha: string;
}

export interface ApiError {
  code: string;
  message: string;
  conflict?: ConflictInfo;
}

export interface AppSettings {
  theme: 'system' | 'light' | 'dark';
  language: 'zh-CN' | 'en-US';
  editor_width: 'normal' | 'wide';
  font_size: number;
  last_vault_path: string | null;
  recent_vaults: string[];
}

export interface VaultInfo {
  id: string;
  root_path: string;
  cache_dir: string;
  name: string;
  notes_indexed: number;
  dbs_indexed: number;
}

export interface TreeNode {
  name: string;
  rel_path: string;
  kind: 'folder' | 'note' | 'database';
  mtime_ms?: number;
  children: TreeNode[];
}

export interface NoteDocument {
  rel_path: string;
  title: string;
  content: string;
  content_sha: string;
  line_ending: LineEnding;
  properties: Record<string, PropertyValue>;
  headings: HeadingRef[];
  diagnostics: Diagnostic[];
}

export interface NoteSaveResult {
  content_sha: string;
  line_ending: LineEnding;
  properties: Record<string, PropertyValue>;
  headings: HeadingRef[];
  diagnostics: Diagnostic[];
}

export interface RenameResult {
  new_rel_path: string;
  updated_files: number;
  updated_links: number;
}

export interface BacklinkEntry {
  src_note_id: number;
  src_rel_path: string;
  src_title: string;
  raw_target: string;
  heading?: string | null;
  block_anchor?: string | null;
  is_embed: boolean;
  context: string;
}

export interface WikilinkCandidate {
  note_id: number;
  rel_path: string;
  title: string;
  stem: string;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface DatabaseSummary {
  rel_path: string;
  id: string;
  name: string;
}

export interface SelectOption {
  value: string;
  label?: string | null;
  color?: string | null;
}

export interface PropertySchema {
  type: PropertyType;
  label?: string | null;
  options: SelectOption[];
  formula?: string | null;
}

export interface SortSpec {
  field: string;
  dir: 'asc' | 'desc';
}

export type FilterOp =
  | 'eq'
  | 'neq'
  | 'contains'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'is_empty'
  | 'not_empty'
  | 'has_any';

export type FilterExpr =
  | { and: FilterExpr[] }
  | { or: FilterExpr[] }
  | { field: string; op: FilterOp; value?: unknown };

export interface ViewSpec {
  id: string;
  name: string;
  type: 'table' | 'kanban' | 'gallery' | 'calendar';
  columns: string[];
  column_widths: Record<string, number>;
  group_by?: string | null;
  date_field?: string | null;
  card_fields: string[];
  sorts: SortSpec[];
  filters: FilterExpr[];
}

export interface DatabaseSource {
  folder?: string | null;
  include_subfolders: boolean;
  tags: string[];
  exclude_paths: string[];
}

export interface DatabaseSpec {
  schema_version: number;
  id: string;
  name: string;
  source: DatabaseSource;
  properties: Record<string, PropertySchema>;
  views: ViewSpec[];
}

export interface ResolvedRelation {
  raw: string;
  target: string;
  note_id?: number | null;
  rel_path?: string | null;
  title?: string | null;
}

export interface DatabaseRow {
  note_id: number;
  rel_path: string;
  title: string;
  content_sha: string;
  mtime_ms: number;
  values: Record<string, PropertyValue>;
  relations: Record<string, ResolvedRelation[]>;
}

export interface KanbanColumn {
  key: string | null;
  label: string;
  color?: string | null;
  rows: DatabaseRow[];
}

export interface AggregationSummary {
  count: number;
  non_empty: number;
  sum?: number | null;
  avg?: number | null;
  min?: number | null;
  max?: number | null;
  checked_count: number;
  checked_pct?: number | null;
}

export interface DatabaseViewResult {
  db_rel_path: string;
  spec: DatabaseSpec;
  view: ViewSpec;
  total_rows: number;
  rows: DatabaseRow[];
  kanban_columns: KanbanColumn[];
  aggregations?: Record<string, AggregationSummary>;
  diagnostics: Diagnostic[];
}

export interface CellUpdateResult {
  rel_path: string;
  content_sha: string;
  field: string;
  value: PropertyValue;
}

export interface SearchQuery {
  text: string;
  tag?: string | null;
  path_prefix?: string | null;
  limit?: number;
}

export interface SearchHit {
  note_id: number;
  rel_path: string;
  title: string;
  score: number;
  snippet: string;
  match_ranges: Span[];
  matched_heading?: string | null;
}

export interface OpenTab {
  id: string;
  kind: 'note' | 'database' | 'graph' | 'workbench' | 'standalone';
  rel_path: string;
  title: string;
}

export type GraphEdgeKind = 'wikilink' | 'embed' | 'relation' | 'tag' | 'unresolved' | 'semantic';
export type GraphNodeKind = 'note' | 'ghost' | 'tag';
export type GraphWeightMode = 'pagerank' | 'in_degree' | 'betweenness';
export type GraphLayoutMode = 'cluster_force' | 'radial_ego' | 'layered_dag' | 'path_explorer';

export interface GraphScope {
  folder: string | null;
  include_subfolders: boolean;
  tags: string[];
  db_rel_path: string | null;
  exclude_paths: string[];
  excluded_hubs: string[];
  min_degree: number;
  hide_orphans: boolean;
  include_ghosts: boolean;
  include_tags: boolean;
  edge_kinds: GraphEdgeKind[];
  relation_keys: string[];
}

export const DEFAULT_GRAPH_SCOPE: GraphScope = {
  folder: null,
  include_subfolders: true,
  tags: [],
  db_rel_path: null,
  exclude_paths: [],
  excluded_hubs: [],
  min_degree: 0,
  hide_orphans: false,
  include_ghosts: true,
  include_tags: false,
  edge_kinds: ['wikilink', 'embed', 'relation', 'unresolved'],
  relation_keys: [],
};

export interface EdgeContextRef {
  src_rel_path: string;
  src_title: string;
  raw_target: string;
  heading?: string | null;
  block_anchor?: string | null;
  byte_start: number;
  context: string;
  kind: GraphEdgeKind;
  relation_key?: string | null;
}

export interface GraphNodeDto {
  id: string;
  kind: GraphNodeKind;
  rel_path?: string | null;
  title: string;
  tags: string[];
  folder?: string | null;
  in_degree: number;
  out_degree: number;
  embed_count: number;
  pagerank: number;
  betweenness: number;
  quality_score: number;
  cluster_id: number;
  is_orphan: boolean;
  is_hub: boolean;
  maturity?: string | null;
  excerpt: string;
  mtime_ms: number;
}

export interface GraphEdgeDto {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  label?: string | null;
  weight: number;
  contexts: EdgeContextRef[];
}

export interface GraphClusterDto {
  id: number;
  label: string;
  node_count: number;
  top_hub_id: string;
  color_slot: number;
}

export interface GraphStatsDto {
  note_count: number;
  ghost_count: number;
  tag_count: number;
  edge_count: number;
  orphan_count: number;
  component_count: number;
  cluster_count: number;
  available_relation_keys: string[];
  compute_ms: number;
}

export interface GraphPayload {
  nodes: GraphNodeDto[];
  edges: GraphEdgeDto[];
  clusters: GraphClusterDto[];
  stats: GraphStatsDto;
}

export interface GraphPathHop {
  from_id: string;
  from_title: string;
  from_rel_path?: string | null;
  to_id: string;
  to_title: string;
  to_rel_path?: string | null;
  reversed: boolean;
  kind: GraphEdgeKind;
  label?: string | null;
  contexts: EdgeContextRef[];
}

export interface GraphPathResult {
  node_ids: string[];
  node_titles: string[];
  hops: GraphPathHop[];
  score: number;
}

export interface GraphSuggestion {
  rel_path: string;
  title: string;
  stem: string;
  score: number;
  kind: 'co_citation' | 'shared_tags' | 'shared_relations' | 'semantic' | 'hybrid';
  reason: string;
  shared_neighbors: string[];
  shared_tags: string[];
}

export interface UnlinkedMention {
  src_rel_path: string;
  src_title: string;
  target_rel_path: string;
  target_title: string;
  target_stem: string;
  matched_text: string;
  span: Span;
  context: string;
}

export interface GraphSuggestionsBundle {
  similar: GraphSuggestion[];
  unlinked_mentions: UnlinkedMention[];
}

export interface HealthOrphanItem {
  rel_path: string;
  title: string;
  body_chars: number;
  tags: string[];
  excerpt: string;
}

export interface HealthDeadEndItem {
  rel_path: string;
  title: string;
  in_degree: number;
  out_degree: number;
}

export interface HealthGhostItem {
  target_key: string;
  display_name: string;
  mention_count: number;
  sources: EdgeContextRef[];
}

export interface HealthAmbiguousItem {
  key: string;
  rel_paths: string[];
}

export interface EvolutionAction {
  action_kind: 'link_semantic' | 'create_ghost' | 'open_dead_end' | string;
  priority: number;
  estimated_gain: number;
  src_rel_path?: string | null;
  target_rel_path?: string | null;
  target_title: string;
  reason: string;
}

export interface GraphHealthReport {
  orphans: HealthOrphanItem[];
  dead_ends: HealthDeadEndItem[];
  ghosts: HealthGhostItem[];
  ambiguous: HealthAmbiguousItem[];
  total_notes: number;
  total_links: number;
  density: number;
  health_score?: number;
  connectivity_score?: number;
  cohesion_score?: number;
  ghost_score?: number;
  metadata_score?: number;
  recommended_actions?: EvolutionAction[];
}

export interface GraphViewPreset {
  id: string;
  name: string;
  layout: GraphLayoutMode;
  weight_mode: GraphWeightMode;
  scope: GraphScope;
  show_labels: boolean;
}

export interface NoteWritingStatDto {
  rel_path: string;
  title: string;
  folder: string;
  mtime_ms: number;
  created_date: string | null;
  char_count: number;
  word_count: number;
}

export interface KeyCountDto {
  key: string;
  count: number;
}

export interface EdgeKindCountsDto {
  wikilink: number;
  embed: number;
  relation: number;
  unresolved: number;
}

export interface VaultWritingStatsDto {
  notes: NoteWritingStatDto[];
  total_chars: number;
  total_words: number;
  edge_counts: EdgeKindCountsDto;
  top_relation_keys: KeyCountDto[];
}

export interface TrashEntryDto {
  trash_name: string;
  original_rel_path: string;
  size_bytes: number;
  deleted_at_ms: number;
  is_dir?: boolean;
}

export interface StandaloneNoteDocument {
  abs_path: string;
  parent_dir: string;
  vault_rel_path: string | null;
  title: string;
  content: string;
  content_sha: string;
  line_ending: LineEnding;
  properties: Record<string, PropertyValue>;
  headings: HeadingRef[];
  diagnostics: Diagnostic[];
}

export interface FileAssocStatusDto {
  supported: boolean;
  registered: boolean;
  is_default_md: boolean;
  current_prog_id: string | null;
  exe_path: string;
}

export type ImportKind = 'obsidian_vault' | 'notion_folder' | 'notion_csv';

export interface ImportPreview {
  kind: ImportKind;
  source_name: string;
  notes_count: number;
  attachments_count: number;
  databases_count: number;
  skipped_count: number;
  warnings: string[];
}

export interface ImportResult {
  target_folder: string;
  notes_imported: number;
  attachments_imported: number;
  databases_created: number;
  skipped_count: number;
  warnings: string[];
}

export interface PluginTemplate {
  id: string;
  label: string;
  description?: string | null;
  snippet: string;
}

export interface PluginCommand {
  id: string;
  label: string;
  description?: string | null;
  snippet: string;
}

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string | null;
  author?: string | null;
  templates: PluginTemplate[];
  commands: PluginCommand[];
}

export interface LoadedPlugins {
  plugins: PluginManifest[];
  warnings: string[];
}

export function isApiError(e: unknown): e is ApiError {
  return typeof e === 'object' && e !== null && 'code' in e && 'message' in e;
}

export function isSafeExternalUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:');
}
