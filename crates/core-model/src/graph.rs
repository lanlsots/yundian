use serde::{Deserialize, Serialize};

use crate::Span;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GraphEdgeKind {
    Wikilink,
    Embed,
    Relation,
    Tag,
    Unresolved,
    Semantic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GraphNodeKind {
    Note,
    Ghost,
    Tag,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GraphWeightMode {
    #[default]
    Pagerank,
    InDegree,
    Betweenness,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GraphLayoutMode {
    #[default]
    ClusterForce,
    RadialEgo,
    LayeredDag,
    PathExplorer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct GraphScope {
    pub folder: Option<String>,
    pub include_subfolders: bool,
    pub tags: Vec<String>,
    pub db_rel_path: Option<String>,
    pub exclude_paths: Vec<String>,
    pub excluded_hubs: Vec<String>,
    pub min_degree: usize,
    pub hide_orphans: bool,
    pub include_ghosts: bool,
    pub include_tags: bool,
    pub edge_kinds: Vec<GraphEdgeKind>,
    pub relation_keys: Vec<String>,
}

impl Default for GraphScope {
    fn default() -> Self {
        Self {
            folder: None,
            include_subfolders: true,
            tags: Vec::new(),
            db_rel_path: None,
            exclude_paths: Vec::new(),
            excluded_hubs: Vec::new(),
            min_degree: 0,
            hide_orphans: false,
            include_ghosts: true,
            include_tags: false,
            edge_kinds: vec![
                GraphEdgeKind::Wikilink,
                GraphEdgeKind::Embed,
                GraphEdgeKind::Relation,
                GraphEdgeKind::Unresolved,
            ],
            relation_keys: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EdgeContextRef {
    pub src_rel_path: String,
    pub src_title: String,
    pub raw_target: String,
    pub heading: Option<String>,
    pub block_anchor: Option<String>,
    pub byte_start: usize,
    pub context: String,
    pub kind: GraphEdgeKind,
    pub relation_key: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphNodeDto {
    pub id: String,
    pub kind: GraphNodeKind,
    pub rel_path: Option<String>,
    pub title: String,
    pub tags: Vec<String>,
    pub folder: Option<String>,
    pub in_degree: usize,
    pub out_degree: usize,
    pub embed_count: usize,
    pub pagerank: f64,
    pub betweenness: f64,
    pub quality_score: f64,
    pub cluster_id: usize,
    pub is_orphan: bool,
    pub is_hub: bool,
    pub maturity: Option<String>,
    pub excerpt: String,
    pub mtime_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphEdgeDto {
    pub id: String,
    pub source: String,
    pub target: String,
    pub kind: GraphEdgeKind,
    pub label: Option<String>,
    pub weight: usize,
    pub contexts: Vec<EdgeContextRef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphClusterDto {
    pub id: usize,
    pub label: String,
    pub node_count: usize,
    pub top_hub_id: String,
    pub color_slot: u8,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphStatsDto {
    pub note_count: usize,
    pub ghost_count: usize,
    pub tag_count: usize,
    pub edge_count: usize,
    pub orphan_count: usize,
    pub component_count: usize,
    pub cluster_count: usize,
    pub available_relation_keys: Vec<String>,
    pub compute_ms: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphPayload {
    pub nodes: Vec<GraphNodeDto>,
    pub edges: Vec<GraphEdgeDto>,
    pub clusters: Vec<GraphClusterDto>,
    pub stats: GraphStatsDto,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GraphPathHop {
    pub from_id: String,
    pub from_title: String,
    pub from_rel_path: Option<String>,
    pub to_id: String,
    pub to_title: String,
    pub to_rel_path: Option<String>,
    pub reversed: bool,
    pub kind: GraphEdgeKind,
    pub label: Option<String>,
    pub contexts: Vec<EdgeContextRef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphPathResult {
    pub node_ids: Vec<String>,
    pub node_titles: Vec<String>,
    pub hops: Vec<GraphPathHop>,
    pub score: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GraphSuggestionKind {
    CoCitation,
    SharedTags,
    SharedRelations,
    Semantic,
    Hybrid,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphSuggestion {
    pub rel_path: String,
    pub title: String,
    pub stem: String,
    pub score: f64,
    pub kind: GraphSuggestionKind,
    pub reason: String,
    pub shared_neighbors: Vec<String>,
    pub shared_tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnlinkedMention {
    pub src_rel_path: String,
    pub src_title: String,
    pub target_rel_path: String,
    pub target_title: String,
    pub target_stem: String,
    pub matched_text: String,
    pub span: Span,
    pub context: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphSuggestionsBundle {
    pub similar: Vec<GraphSuggestion>,
    pub unlinked_mentions: Vec<UnlinkedMention>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthOrphanItem {
    pub rel_path: String,
    pub title: String,
    pub body_chars: usize,
    pub tags: Vec<String>,
    pub excerpt: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthDeadEndItem {
    pub rel_path: String,
    pub title: String,
    pub in_degree: usize,
    pub out_degree: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthGhostItem {
    pub target_key: String,
    pub display_name: String,
    pub mention_count: usize,
    pub sources: Vec<EdgeContextRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HealthAmbiguousItem {
    pub key: String,
    pub rel_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EvolutionAction {
    /// `"link_semantic"`, `"create_ghost"`, or `"open_dead_end"`
    pub action_kind: String,
    pub priority: u8,
    pub estimated_gain: u8,
    pub src_rel_path: Option<String>,
    pub target_rel_path: Option<String>,
    pub target_title: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphHealthReport {
    pub orphans: Vec<HealthOrphanItem>,
    pub dead_ends: Vec<HealthDeadEndItem>,
    pub ghosts: Vec<HealthGhostItem>,
    pub ambiguous: Vec<HealthAmbiguousItem>,
    pub total_notes: usize,
    pub total_links: usize,
    pub density: f64,
    #[serde(default)]
    pub health_score: u8,
    #[serde(default)]
    pub connectivity_score: u8,
    #[serde(default)]
    pub cohesion_score: u8,
    #[serde(default)]
    pub ghost_score: u8,
    #[serde(default)]
    pub metadata_score: u8,
    #[serde(default)]
    pub recommended_actions: Vec<EvolutionAction>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphViewPreset {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub layout: GraphLayoutMode,
    #[serde(default)]
    pub weight_mode: GraphWeightMode,
    #[serde(default)]
    pub scope: GraphScope,
    #[serde(default = "default_show_labels")]
    pub show_labels: bool,
}

fn default_show_labels() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GraphViewsFile {
    #[serde(default = "default_graph_schema")]
    pub schema_version: u32,
    #[serde(default)]
    pub presets: Vec<GraphViewPreset>,
}

fn default_graph_schema() -> u32 {
    1
}

impl Default for GraphViewsFile {
    fn default() -> Self {
        Self {
            schema_version: 1,
            presets: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NoteWritingStatDto {
    pub rel_path: String,
    pub title: String,
    pub folder: String,
    pub mtime_ms: i64,
    pub created_date: Option<String>,
    pub char_count: usize,
    pub word_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeyCountDto {
    pub key: String,
    pub count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct EdgeKindCountsDto {
    pub wikilink: usize,
    pub embed: usize,
    pub relation: usize,
    pub unresolved: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct VaultWritingStatsDto {
    pub notes: Vec<NoteWritingStatDto>,
    pub total_chars: usize,
    pub total_words: usize,
    pub edge_counts: EdgeKindCountsDto,
    pub top_relation_keys: Vec<KeyCountDto>,
}
