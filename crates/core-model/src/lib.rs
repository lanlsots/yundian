pub mod graph;
pub use graph::*;

use std::collections::BTreeMap;
use std::fmt;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub type CoreResult<T> = Result<T, CoreError>;

/// Stable identifier derived from a canonicalized vault root path (16 hex chars of BLAKE3).
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct VaultId(pub String);

impl fmt::Display for VaultId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// Normalized vault-relative path using `/` separators with traversal segments rejected.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct RelPath(String);

impl RelPath {
    pub fn parse(raw: &str) -> CoreResult<Self> {
        if raw.contains('\0') {
            return Err(CoreError::InvalidPath("path contains NUL byte".into()));
        }
        let normalized = raw.replace('\\', "/");
        if normalized.starts_with('/') {
            return Err(CoreError::InvalidPath(format!(
                "absolute path is not allowed: {raw}"
            )));
        }
        // Reject Windows drive prefixes like "C:" or "C:/foo".
        let bytes = normalized.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return Err(CoreError::InvalidPath(format!(
                "drive-prefixed path is not allowed: {raw}"
            )));
        }

        let mut parts: Vec<&str> = Vec::new();
        for seg in normalized.split('/') {
            match seg {
                "" | "." => continue,
                ".." => {
                    return Err(CoreError::InvalidPath(format!(
                        "parent traversal is not allowed: {raw}"
                    )));
                }
                other => parts.push(other),
            }
        }
        if parts.is_empty() {
            return Err(CoreError::InvalidPath("path is empty".into()));
        }
        Ok(Self(parts.join("/")))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn parent(&self) -> Option<&str> {
        self.0.rsplit_once('/').map(|(p, _)| p)
    }

    pub fn file_name(&self) -> &str {
        self.0.rsplit_once('/').map(|(_, f)| f).unwrap_or(&self.0)
    }

    pub fn stem(&self) -> &str {
        let name = self.file_name();
        if let Some(stripped) = name.strip_suffix(".ydbase.yaml") {
            return stripped;
        }
        name.rsplit_once('.').map(|(s, _)| s).unwrap_or(name)
    }

    pub fn is_markdown(&self) -> bool {
        let lower = self.0.to_ascii_lowercase();
        lower.ends_with(".md") || lower.ends_with(".markdown")
    }

    pub fn is_database(&self) -> bool {
        self.0.to_ascii_lowercase().ends_with(".ydbase.yaml")
    }

    pub fn strip_md_extension(&self) -> &str {
        let s = self.0.as_str();
        for ext in [".md", ".markdown", ".MD", ".MARKDOWN"] {
            if let Some(stripped) = s.strip_suffix(ext) {
                return stripped;
            }
        }
        if let Some((base, ext)) = s.rsplit_once('.')
            && (ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
        {
            return base;
        }
        s
    }
}

impl fmt::Display for RelPath {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// UTF-8 byte offset span `[start, end)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}

impl Span {
    pub fn new(start: usize, end: usize) -> Self {
        debug_assert!(start <= end);
        Self { start, end }
    }

    pub fn len(&self) -> usize {
        self.end.saturating_sub(self.start)
    }

    pub fn is_empty(&self) -> bool {
        self.start >= self.end
    }

    pub fn slice<'a>(&self, src: &'a str) -> &'a str {
        &src[self.start..self.end]
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LineEnding {
    Lf,
    Crlf,
}

impl LineEnding {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Lf => "\n",
            Self::Crlf => "\r\n",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PropertyType {
    Text,
    Number,
    Select,
    MultiSelect,
    Checkbox,
    Date,
    Url,
    Relation,
    Formula,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "snake_case")]
pub enum PropertyValue {
    Null,
    Text(String),
    Number(f64),
    Bool(bool),
    Date(String),
    Url(String),
    List(Vec<String>),
    Relation(Vec<String>),
}

impl PropertyValue {
    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::Null => "null",
            Self::Text(_) => "text",
            Self::Number(_) => "number",
            Self::Bool(_) => "checkbox",
            Self::Date(_) => "date",
            Self::Url(_) => "url",
            Self::List(_) => "multi_select",
            Self::Relation(_) => "relation",
        }
    }

    pub fn is_null(&self) -> bool {
        matches!(self, Self::Null)
    }

    /// Validates and coerces an incoming value against a database property schema type.
    pub fn coerce_for_type(&self, target: PropertyType) -> CoreResult<Self> {
        if matches!(self, Self::Null) {
            return Ok(Self::Null);
        }
        match target {
            PropertyType::Text | PropertyType::Select => match self {
                Self::Text(s) => Ok(Self::Text(s.clone())),
                Self::Number(n) => Ok(Self::Text(format_number(*n))),
                Self::Bool(b) => Ok(Self::Text(b.to_string())),
                Self::Date(d) => Ok(Self::Text(d.clone())),
                Self::Url(u) => Ok(Self::Text(u.clone())),
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to {:?}",
                    other.kind_name(),
                    target
                ))),
            },
            PropertyType::Number => match self {
                Self::Number(n) if n.is_finite() => Ok(Self::Number(*n)),
                Self::Text(s) => s
                    .trim()
                    .parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite())
                    .map(Self::Number)
                    .ok_or_else(|| CoreError::Validation(format!("invalid number: {s}"))),
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to number",
                    other.kind_name()
                ))),
            },
            PropertyType::Checkbox => match self {
                Self::Bool(b) => Ok(Self::Bool(*b)),
                Self::Text(s) => match s.trim().to_ascii_lowercase().as_str() {
                    "true" | "1" | "yes" => Ok(Self::Bool(true)),
                    "false" | "0" | "no" => Ok(Self::Bool(false)),
                    _ => Err(CoreError::Validation(format!(
                        "invalid checkbox value: {s}"
                    ))),
                },
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to checkbox",
                    other.kind_name()
                ))),
            },
            PropertyType::Date => match self {
                Self::Date(d) | Self::Text(d) => {
                    let trimmed = d.trim();
                    if is_valid_iso_date(trimmed) {
                        Ok(Self::Date(trimmed.to_string()))
                    } else {
                        Err(CoreError::Validation(format!(
                            "expected ISO date YYYY-MM-DD (or RFC3339), got: {trimmed}"
                        )))
                    }
                }
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to date",
                    other.kind_name()
                ))),
            },
            PropertyType::Url => match self {
                Self::Url(u) | Self::Text(u) => {
                    let trimmed = u.trim();
                    if trimmed.is_empty() {
                        Ok(Self::Null)
                    } else if trimmed.starts_with("http://")
                        || trimmed.starts_with("https://")
                        || trimmed.starts_with("mailto:")
                    {
                        Ok(Self::Url(trimmed.to_string()))
                    } else {
                        Err(CoreError::Validation(format!(
                            "invalid URL scheme (expected http/https/mailto): {trimmed}"
                        )))
                    }
                }
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to url",
                    other.kind_name()
                ))),
            },
            PropertyType::MultiSelect => match self {
                Self::List(items) => Ok(Self::List(items.clone())),
                Self::Text(s) if s.trim().is_empty() => Ok(Self::List(Vec::new())),
                Self::Text(s) => Ok(Self::List(vec![s.clone()])),
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to multi_select",
                    other.kind_name()
                ))),
            },
            PropertyType::Relation => match self {
                Self::Relation(items) => Ok(Self::Relation(items.clone())),
                Self::List(items) => Ok(Self::Relation(items.clone())),
                Self::Text(s) if s.trim().is_empty() => Ok(Self::Relation(Vec::new())),
                Self::Text(s) => Ok(Self::Relation(vec![s.clone()])),
                other => Err(CoreError::Validation(format!(
                    "cannot coerce {} to relation",
                    other.kind_name()
                ))),
            },
            PropertyType::Formula => Ok(self.clone()),
        }
    }
}

pub fn format_number(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        n.to_string()
    }
}

fn is_valid_iso_date(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.len() < 10 {
        return false;
    }
    let ymd_ok = bytes[0..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[7] == b'-'
        && bytes[8..10].iter().all(u8::is_ascii_digit);
    if !ymd_ok {
        return false;
    }
    let month: u8 = s[5..7].parse().unwrap_or(0);
    let day: u8 = s[8..10].parse().unwrap_or(0);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return false;
    }
    bytes.len() == 10 || bytes[10] == b'T' || bytes[10] == b' '
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticSeverity {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Diagnostic {
    pub severity: DiagnosticSeverity,
    pub code: String,
    pub message: String,
    pub span: Option<Span>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "level", rename_all = "snake_case")]
pub enum BlockKind {
    Heading(u8),
    Paragraph,
    List,
    TaskList,
    Blockquote,
    Callout,
    CodeFence,
    Table,
    ThematicBreak,
    Columns,
    Embed,
    Raw,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlockNode {
    pub id: Option<String>,
    pub kind: BlockKind,
    pub span: Span,
    pub text_preview: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColumnSlice {
    pub index: usize,
    pub header_span: Span,
    pub body_span: Span,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColumnBlock {
    pub widths: Vec<u16>,
    pub header_span: Span,
    pub columns: Vec<ColumnSlice>,
    pub span: Span,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkRef {
    pub raw: String,
    pub raw_target: String,
    /// Normalized lookup key (note path/name without `#heading`, `#^anchor`, or `|alias`).
    pub target_key: String,
    pub heading: Option<String>,
    pub block_anchor: Option<String>,
    pub alias: Option<String>,
    pub is_embed: bool,
    /// Optional semantic relation key from inline syntax (`前提:: [[目标]]`).
    #[serde(default)]
    pub relation_key: Option<String>,
    /// Exact byte span of the note target substring inside `[[...]]` / `![[...]]`.
    pub target_span: Span,
    pub span: Span,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TagRef {
    pub raw: String,
    pub normalized: String,
    pub span: Span,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BlockAnchor {
    pub id: String,
    pub span: Span,
    pub line_span: Span,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HeadingRef {
    pub level: u8,
    pub text: String,
    pub span: Span,
}

/// Exact byte range for a top-level YAML key inside frontmatter (excluding trailing newline).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrontmatterFieldSpan {
    pub key: String,
    pub key_span: Span,
    pub colon_end: usize,
    pub line_span: Span,
    pub is_multiline: bool,
    pub inline_comment: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParsedDocument {
    pub bom_len: usize,
    pub line_ending: LineEnding,
    pub frontmatter_span: Option<Span>,
    pub frontmatter_body_span: Option<Span>,
    pub frontmatter_fields: Vec<FrontmatterFieldSpan>,
    pub properties: BTreeMap<String, PropertyValue>,
    pub title: Option<String>,
    pub headings: Vec<HeadingRef>,
    pub blocks: Vec<BlockNode>,
    pub columns: Vec<ColumnBlock>,
    pub links: Vec<LinkRef>,
    pub tags: Vec<TagRef>,
    pub anchors: Vec<BlockAnchor>,
    pub diagnostics: Vec<Diagnostic>,
    pub plain_body: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DatabaseSource {
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default = "default_true")]
    pub include_subfolders: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub exclude_paths: Vec<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SelectOption {
    pub value: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PropertySchema {
    #[serde(rename = "type")]
    pub prop_type: PropertyType,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub options: Vec<SelectOption>,
    #[serde(default)]
    pub formula: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FilterOp {
    Eq,
    Neq,
    Contains,
    Gt,
    Gte,
    Lt,
    Lte,
    IsEmpty,
    NotEmpty,
    HasAny,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FilterExpr {
    And {
        and: Vec<FilterExpr>,
    },
    Or {
        or: Vec<FilterExpr>,
    },
    Condition {
        field: String,
        op: FilterOp,
        #[serde(default)]
        value: Option<serde_json::Value>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SortDir {
    Asc,
    Desc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SortSpec {
    pub field: String,
    #[serde(default = "default_asc")]
    pub dir: SortDir,
}

fn default_asc() -> SortDir {
    SortDir::Asc
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ViewType {
    Table,
    Kanban,
    Gallery,
    Calendar,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ViewSpec {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub view_type: ViewType,
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default)]
    pub column_widths: BTreeMap<String, u32>,
    #[serde(default)]
    pub group_by: Option<String>,
    #[serde(default)]
    pub date_field: Option<String>,
    #[serde(default)]
    pub card_fields: Vec<String>,
    #[serde(default)]
    pub sorts: Vec<SortSpec>,
    #[serde(default)]
    pub filters: Vec<FilterExpr>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DatabaseSpec {
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub source: DatabaseSource,
    #[serde(default)]
    pub properties: BTreeMap<String, PropertySchema>,
    #[serde(default)]
    pub views: Vec<ViewSpec>,
}

fn default_schema_version() -> u32 {
    1
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedRelation {
    pub raw: String,
    pub target: String,
    pub note_id: Option<i64>,
    pub rel_path: Option<String>,
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DatabaseRow {
    pub note_id: i64,
    pub rel_path: String,
    pub title: String,
    pub content_sha: String,
    pub mtime_ms: i64,
    pub values: BTreeMap<String, PropertyValue>,
    pub relations: BTreeMap<String, Vec<ResolvedRelation>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KanbanColumn {
    pub key: Option<String>,
    pub label: String,
    pub color: Option<String>,
    pub rows: Vec<DatabaseRow>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct AggregationSummary {
    pub count: usize,
    pub non_empty: usize,
    #[serde(default)]
    pub sum: Option<f64>,
    #[serde(default)]
    pub avg: Option<f64>,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
    #[serde(default)]
    pub checked_count: usize,
    #[serde(default)]
    pub checked_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DatabaseViewResult {
    pub db_rel_path: String,
    pub spec: DatabaseSpec,
    pub view: ViewSpec,
    pub total_rows: usize,
    pub rows: Vec<DatabaseRow>,
    pub kanban_columns: Vec<KanbanColumn>,
    #[serde(default)]
    pub aggregations: BTreeMap<String, AggregationSummary>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchQuery {
    pub text: String,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub path_prefix: Option<String>,
    #[serde(default = "default_search_limit")]
    pub limit: usize,
}

fn default_search_limit() -> usize {
    50
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SearchHit {
    pub note_id: i64,
    pub rel_path: String,
    pub title: String,
    pub score: f64,
    pub snippet: String,
    pub match_ranges: Vec<Span>,
    #[serde(default)]
    pub matched_heading: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BacklinkEntry {
    pub src_note_id: i64,
    pub src_rel_path: String,
    pub src_title: String,
    pub raw_target: String,
    pub heading: Option<String>,
    pub block_anchor: Option<String>,
    pub is_embed: bool,
    pub context: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WikilinkCandidate {
    pub note_id: i64,
    pub rel_path: String,
    pub title: String,
    pub stem: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TagCount {
    pub tag: String,
    pub count: u64,
}

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid path: {0}")]
    InvalidPath(String),
    #[error("parse error: {0}")]
    Parse(String),
    #[error("validation error: {0}")]
    Validation(String),
    #[error("conflict on {rel_path}: expected sha {expected_sha}, found {disk_sha}")]
    Conflict {
        rel_path: String,
        expected_sha: String,
        disk_sha: String,
    },
    #[error("not found: {0}")]
    NotFound(String),
    #[error("database error: {0}")]
    Db(String),
    #[error("watcher error: {0}")]
    Watch(String),
}
