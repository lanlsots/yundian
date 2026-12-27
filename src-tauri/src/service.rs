use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use core_graph::{
    GraphSnapshot, build_graph_from_snapshot, build_local_graph_from_snapshot,
    compute_health_report_from_snapshot, find_paths_from_snapshot, suggest_for_note_from_snapshot,
};
use core_index::IndexStore;
use core_model::{
    BacklinkEntry, CoreError, DatabaseSpec, DatabaseViewResult, Diagnostic, GraphEdgeKind,
    GraphHealthReport, GraphPathResult, GraphPayload, GraphScope, GraphSuggestionsBundle,
    GraphViewPreset, GraphViewsFile, HeadingRef, LineEnding, PropertySchema, PropertyType,
    PropertyValue, RelPath, SearchHit, SearchQuery, SelectOption, SortDir, SortSpec, Span,
    TagCount, VaultWritingStatsDto, ViewSpec, ViewType, WikilinkCandidate,
};
use core_parser::{normalize_link_target, parse_markdown};
use core_query::{
    execute_database_view, parse_database_spec, validate_cell_value, validate_database_spec,
};
use core_search::{SearchEngine, SqliteFts5Search};
use core_vault::{
    CallbackWatcher, ImportKind, ImportPreview, ImportResult, VaultEvent, VaultManager,
    VaultWatcher, blake3_hex, execute_import, patch_rename_wikilink, preview_import,
};
use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConflictInfo {
    pub rel_path: String,
    pub expected_sha: String,
    pub disk_sha: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrashEntryDto {
    pub trash_name: String,
    pub original_rel_path: String,
    pub size_bytes: u64,
    pub deleted_at_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StandaloneNoteDocument {
    pub abs_path: String,
    pub parent_dir: String,
    pub vault_rel_path: Option<String>,
    pub title: String,
    pub content: String,
    pub content_sha: String,
    pub line_ending: LineEnding,
    pub properties: BTreeMap<String, PropertyValue>,
    pub headings: Vec<HeadingRef>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileAssocStatusDto {
    pub supported: bool,
    pub registered: bool,
    pub is_default_md: bool,
    pub current_prog_id: Option<String>,
    pub exe_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict: Option<ConflictInfo>,
}

impl ApiError {
    pub fn from_core(err: CoreError) -> Self {
        match err {
            CoreError::Conflict {
                rel_path,
                expected_sha,
                disk_sha,
            } => Self {
                code: "conflict".into(),
                message: format!("文件 {rel_path} 已被外部修改"),
                conflict: Some(ConflictInfo {
                    rel_path,
                    expected_sha,
                    disk_sha,
                }),
            },
            CoreError::NotFound(m) => Self {
                code: "not_found".into(),
                message: m,
                conflict: None,
            },
            CoreError::InvalidPath(m) => Self {
                code: "invalid_path".into(),
                message: m,
                conflict: None,
            },
            CoreError::Validation(m) => Self {
                code: "validation".into(),
                message: m,
                conflict: None,
            },
            CoreError::Parse(m) => Self {
                code: "parse".into(),
                message: m,
                conflict: None,
            },
            CoreError::Db(m) => Self {
                code: "db".into(),
                message: m,
                conflict: None,
            },
            CoreError::Watch(m) => Self {
                code: "watch".into(),
                message: m,
                conflict: None,
            },
            CoreError::Io(e) => Self {
                code: "io".into(),
                message: e.to_string(),
                conflict: None,
            },
        }
    }

    pub fn simple(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            conflict: None,
        }
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_lang")]
    pub language: String,
    #[serde(default = "default_width")]
    pub editor_width: String,
    #[serde(default = "default_font_size")]
    pub font_size: u8,
    #[serde(default)]
    pub last_vault_path: Option<String>,
    #[serde(default)]
    pub recent_vaults: Vec<String>,
}

fn default_theme() -> String {
    "system".into()
}
fn default_lang() -> String {
    "zh-CN".into()
}
fn default_width() -> String {
    "normal".into()
}
fn default_font_size() -> u8 {
    15
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            language: default_lang(),
            editor_width: default_width(),
            font_size: default_font_size(),
            last_vault_path: None,
            recent_vaults: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultInfo {
    pub id: String,
    pub root_path: String,
    pub cache_dir: String,
    pub name: String,
    pub notes_indexed: usize,
    pub dbs_indexed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeNode {
    pub name: String,
    pub rel_path: String,
    /// `"folder"`, `"note"`, or `"database"`
    pub kind: String,
    #[serde(default)]
    pub mtime_ms: i64,
    #[serde(default)]
    pub children: Vec<TreeNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteDocument {
    pub rel_path: String,
    pub title: String,
    pub content: String,
    pub content_sha: String,
    pub line_ending: LineEnding,
    pub properties: BTreeMap<String, PropertyValue>,
    pub headings: Vec<HeadingRef>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenameResult {
    pub new_rel_path: String,
    pub updated_files: usize,
    pub updated_links: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatabaseSummary {
    pub rel_path: String,
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CellUpdateResult {
    pub rel_path: String,
    pub content_sha: String,
    pub field: String,
    pub value: PropertyValue,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteSaveResult {
    pub content_sha: String,
    pub line_ending: LineEnding,
    pub properties: BTreeMap<String, PropertyValue>,
    pub headings: Vec<HeadingRef>,
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct DroppedPathsResult {
    pub opened_files: Vec<String>,
    pub image_rel_paths: Vec<String>,
    pub vault_dir: Option<String>,
    pub ignored_count: usize,
}

struct OpenVault {
    manager: VaultManager,
    store: IndexStore,
    graph_snapshot: Option<GraphSnapshot>,
}

impl OpenVault {
    fn ensure_graph_snapshot(&mut self) -> ApiResult<&GraphSnapshot> {
        let cur_gen = self.store.generation();
        let needs_reload = self
            .graph_snapshot
            .as_ref()
            .is_none_or(|s| s.generation != cur_gen);
        if needs_reload {
            let loaded = GraphSnapshot::load(&self.store).map_err(ApiError::from_core)?;
            self.graph_snapshot = Some(loaded);
        }
        Ok(self.graph_snapshot.as_ref().expect("snapshot populated"))
    }
}

/// Core UI-independent application service powering both Tauri commands and adversarial tests.
pub struct AppService {
    settings_path: PathBuf,
    settings: Mutex<AppSettings>,
    vault: Arc<Mutex<Option<OpenVault>>>,
    pending_external_files: Mutex<Vec<String>>,
    allowed_standalone_files: Mutex<HashSet<PathBuf>>,
}

impl Default for AppService {
    fn default() -> Self {
        Self::new()
    }
}

impl AppService {
    pub fn new() -> Self {
        let settings_path = default_settings_path();
        let settings = load_settings(&settings_path);
        Self {
            settings_path,
            settings: Mutex::new(settings),
            vault: Arc::new(Mutex::new(None)),
            pending_external_files: Mutex::new(Vec::new()),
            allowed_standalone_files: Mutex::new(HashSet::new()),
        }
    }

    pub fn with_settings_path(settings_path: PathBuf) -> Self {
        let settings = load_settings(&settings_path);
        Self {
            settings_path,
            settings: Mutex::new(settings),
            vault: Arc::new(Mutex::new(None)),
            pending_external_files: Mutex::new(Vec::new()),
            allowed_standalone_files: Mutex::new(HashSet::new()),
        }
    }

    pub fn get_settings(&self) -> AppSettings {
        self.settings
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn set_settings(&self, mut next: AppSettings) -> ApiResult<AppSettings> {
        next.font_size = next.font_size.clamp(12, 24);
        if !matches!(next.theme.as_str(), "system" | "light" | "dark") {
            next.theme = "system".into();
        }
        if !matches!(next.language.as_str(), "zh-CN" | "en-US") {
            next.language = "zh-CN".into();
        }
        if !matches!(next.editor_width.as_str(), "normal" | "wide") {
            next.editor_width = "normal".into();
        }
        save_settings(&self.settings_path, &next)?;
        *self.settings.lock().unwrap_or_else(|e| e.into_inner()) = next.clone();
        Ok(next)
    }

    pub fn open_vault(&self, path: &str, cache_override: Option<&Path>) -> ApiResult<VaultInfo> {
        let manager = match cache_override {
            Some(c) => VaultManager::open_with_cache_dir(path, c).map_err(ApiError::from_core)?,
            None => VaultManager::open(path).map_err(ApiError::from_core)?,
        };
        let mut store = IndexStore::open(&manager.index_db_path()).map_err(ApiError::from_core)?;
        let stats = store.sync_vault(&manager).map_err(ApiError::from_core)?;

        let root_str = manager.root().to_string_lossy().to_string();
        let name = manager
            .root()
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "Vault".into());
        let info = VaultInfo {
            id: manager.id().to_string(),
            root_path: root_str.clone(),
            cache_dir: manager.cache_dir().to_string_lossy().to_string(),
            name,
            notes_indexed: stats.notes_indexed,
            dbs_indexed: stats.dbs_indexed,
        };

        *self.vault.lock().unwrap_or_else(|e| e.into_inner()) = Some(OpenVault {
            manager,
            store,
            graph_snapshot: None,
        });

        // Persist recent vault list.
        let mut s = self.get_settings();
        s.last_vault_path = Some(root_str.clone());
        s.recent_vaults.retain(|p| p != &root_str);
        s.recent_vaults.insert(0, root_str);
        s.recent_vaults.truncate(8);
        let _ = self.set_settings(s);

        Ok(info)
    }

    /// Core handle for tests that want a direct callback watcher.
    pub fn start_callback_watcher<F>(&self, on_event: F) -> ApiResult<Option<CallbackWatcher>>
    where
        F: Fn(VaultEvent) + Send + 'static,
    {
        let manager = {
            let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
            let Some(ref v) = *guard else {
                return Ok(None);
            };
            v.manager.clone()
        };
        VaultWatcher::start_with_callback(
            manager.root().to_path_buf(),
            manager.suppressor(),
            on_event,
        )
        .map(Some)
        .map_err(ApiError::from_core)
    }

    pub fn handle_watcher_event(&self, ev: &VaultEvent) -> ApiResult<()> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let Some(ref mut v) = *guard else {
            return Ok(());
        };
        match ev {
            VaultEvent::Upsert(rel) => {
                if v.manager.resolve(rel).exists() {
                    let _ = v.store.upsert_single_file(&v.manager, rel);
                }
            }
            VaultEvent::Remove(rel) => {
                let _ = v.store.remove_single_file(rel);
            }
            VaultEvent::Rescan => {
                let _ = v.store.sync_vault(&v.manager);
            }
        }
        Ok(())
    }

    pub fn create_sample_vault(&self, target_dir: &str) -> ApiResult<VaultInfo> {
        let root = PathBuf::from(target_dir);
        fs::create_dir_all(&root).map_err(|e| ApiError::simple("io", e.to_string()))?;
        let projects = root.join("Projects");
        fs::create_dir_all(&projects).map_err(|e| ApiError::simple("io", e.to_string()))?;

        let files: &[(&str, &str)] = &[
            (
                "欢迎.md",
                "---\ntitle: 欢迎使用 Yundian（云点）\ntags:\n  - guide/start\nstatus: done\n---\n\n# 欢迎使用 Yundian（云点）\n\n这是一个 **Markdown-First** 本地优先知识库，融合 [[架构设计|双链网络]] 与 [[Projects/_db.ydbase.yaml|强类型数据库]]。 #欢迎/入门 ^welcome-intro\n\n:::columns [50, 50]\n:::column\n### 左侧栏：知识笔记\n- 输入 `/` 打开斜杠菜单\n- 输入 `[[` 插入双链自动补全\n- 悬停段落左侧 `⋮⋮` 可拖拽重排块\n- [x] 已支持中文 Live Preview\n- [ ] 试试拖动栏间分隔线调整宽度\n:::\n:::column\n### 右侧栏：实时任务\n> [!tip] 本地纯文本真相\n> 所有卡片状态改动都会**无损写回**对应 `.md` 的 YAML Frontmatter。\n:::\n:::\n\n![[Projects/_db.ydbase.yaml]]\n",
            ),
            (
                "架构设计.md",
                "---\ntitle: 架构设计\ntags:\n  - project/yundian\n  - rust\nstatus: doing # 行内注释保留\n---\n\n# 架构设计\n\n## 无损写回\n\n所有属性更新、栏宽调整和双链重命名都只替换目标字节区间（Span Patching）。 ^span-patch\n\n关联任务：[[Projects/体验多栏布局]] 与 [[Projects/尝试看板拖拽]]。\n",
            ),
            (
                "Projects/_db.ydbase.yaml",
                "schema_version: 1\nid: projects-db\nname: 项目进度库\nsource:\n  folder: Projects\n  include_subfolders: true\nproperties:\n  status:\n    type: select\n    label: 状态\n    options:\n      - { value: todo, label: 待办, color: gray }\n      - { value: doing, label: 进行中, color: blue }\n      - { value: done, label: 已完成, color: green }\n  priority:\n    type: number\n    label: 优先级\n  due:\n    type: date\n    label: 截止日期\n  owner_doc:\n    type: relation\n    label: 关联文档\n  done:\n    type: checkbox\n    label: 完成\n  link:\n    type: url\n    label: 链接\nviews:\n  - id: main-table\n    name: 表格视图\n    type: table\n    columns: [\"title\", \"status\", \"priority\", \"due\", \"owner_doc\", \"done\", \"link\"]\n    sorts: [{ field: priority, dir: desc }]\n  - id: main-board\n    name: 看板视图\n    type: kanban\n    group_by: status\n    card_fields: [\"priority\", \"due\"]\n    sorts: [{ field: priority, dir: desc }]\n",
            ),
            (
                "Projects/体验多栏布局.md",
                "---\ntitle: 体验多栏布局\nstatus: doing\npriority: 10\ndue: 2026-12-28\nowner_doc:\n  - \"[[架构设计]]\"\ndone: false\nlink: https://github.com/yundian-notes/yundian\n---\n\n# 体验多栏布局\n\n在笔记里输入 `/` 选择双栏或三栏，即可创建 `:::columns` 容器。\n",
            ),
            (
                "Projects/尝试看板拖拽.md",
                "---\ntitle: 尝试看板拖拽\nstatus: todo\npriority: 8\ndue: 2027-01-05\nowner_doc:\n  - \"[[架构设计]]\"\ndone: false\n---\n\n# 尝试看板拖拽\n\n切换到看板视图，把这张卡片拖到「进行中」或「已完成」，磁盘 YAML 会即时无损更新。\n",
            ),
            (
                "Projects/发布开源版.md",
                "---\ntitle: 发布开源版\nstatus: done\npriority: 6\ndue: 2026-12-24\ndone: true\n---\n\n# 发布开源版\n\n已完成 MIT OR Apache-2.0 双协议开源骨架。\n",
            ),
        ];

        for (rel, content) in files {
            let abs = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            if !abs.exists() {
                fs::write(abs, content).map_err(|e| ApiError::simple("io", e.to_string()))?;
            }
        }
        self.open_vault(target_dir, None)
    }

    pub fn list_tree(&self) -> ApiResult<Vec<TreeNode>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let root = v.manager.root();

        let mut folders: BTreeMap<String, Vec<TreeNode>> = BTreeMap::new();
        folders.entry(String::new()).or_default();

        for entry in WalkDir::new(root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| {
                if e.path() == root {
                    return true;
                }
                !e.file_name().to_str().is_some_and(|n| {
                    matches!(
                        n,
                        ".git" | ".yundian" | ".yundian-trash" | ".obsidian" | "node_modules"
                    ) || n.starts_with(".yundian-tmp-")
                })
            })
        {
            let Ok(entry) = entry else { continue };
            if entry.path() == root {
                continue;
            }
            let Ok(stripped) = entry.path().strip_prefix(root) else {
                continue;
            };
            let rel_raw = stripped.to_string_lossy().replace('\\', "/");
            if entry.file_type().is_dir() {
                folders.entry(rel_raw).or_default();
                continue;
            }
            let Ok(rel) = RelPath::parse(&rel_raw) else {
                continue;
            };
            if !rel.is_markdown() && !rel.is_database() {
                continue;
            }
            let parent = rel.parent().unwrap_or("").to_string();
            let kind = if rel.is_database() {
                "database"
            } else {
                "note"
            };
            let mtime_ms = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            folders.entry(parent).or_default().push(TreeNode {
                name: rel.file_name().to_string(),
                rel_path: rel.as_str().to_string(),
                kind: kind.into(),
                mtime_ms,
                children: Vec::new(),
            });
        }

        // Build nested folder tree bottom-up.
        let mut dir_keys: Vec<String> = folders.keys().cloned().collect();
        dir_keys.sort_by_key(|k| {
            std::cmp::Reverse(k.matches('/').count() + usize::from(!k.is_empty()))
        });

        let mut built: BTreeMap<String, Vec<TreeNode>> = folders;
        for key in dir_keys {
            if key.is_empty() {
                continue;
            }
            let mut children = built.remove(&key).unwrap_or_default();
            sort_tree_nodes(&mut children);
            let max_mtime = children.iter().map(|c| c.mtime_ms).max().unwrap_or(0);
            let (parent, name) = key.rsplit_once('/').unwrap_or(("", key.as_str()));
            built.entry(parent.to_string()).or_default().push(TreeNode {
                name: name.to_string(),
                rel_path: key,
                kind: "folder".into(),
                mtime_ms: max_mtime,
                children,
            });
        }

        let mut top = built.remove("").unwrap_or_default();
        sort_tree_nodes(&mut top);
        Ok(top)
    }

    pub fn rebuild_index(&self) -> ApiResult<VaultInfo> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let stats = v
            .store
            .rebuild_all(&v.manager)
            .map_err(ApiError::from_core)?;
        Ok(VaultInfo {
            id: v.manager.id().to_string(),
            root_path: v.manager.root().to_string_lossy().to_string(),
            cache_dir: v.manager.cache_dir().to_string_lossy().to_string(),
            name: v
                .manager
                .root()
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Vault".into()),
            notes_indexed: stats.notes_indexed,
            dbs_indexed: stats.dbs_indexed,
        })
    }

    pub fn read_note(&self, rel_path: &str) -> ApiResult<NoteDocument> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let (content, content_sha) = v.manager.read_text(&rel).map_err(ApiError::from_core)?;
        let parsed = parse_markdown(&content);
        let title = parsed
            .title
            .clone()
            .unwrap_or_else(|| rel.stem().to_string());
        Ok(NoteDocument {
            rel_path: rel.as_str().to_string(),
            title,
            content,
            content_sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn create_note(&self, rel_path: &str, content: Option<&str>) -> ApiResult<NoteDocument> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        // Validate raw input BEFORE appending `.md` so trailing spaces/dots or reserved names are rejected.
        let _ = validate_safe_rel_path(&v.manager, rel_path)?;
        let normalized = if rel_path.to_ascii_lowercase().ends_with(".md")
            || rel_path.to_ascii_lowercase().ends_with(".markdown")
        {
            rel_path.to_string()
        } else {
            format!("{rel_path}.md")
        };
        let rel = validate_safe_rel_path(&v.manager, &normalized)?;
        let abs = v.manager.resolve(&rel);
        if abs.exists() {
            return Err(ApiError::simple(
                "already_exists",
                format!("文件已存在：{rel}"),
            ));
        }
        let body = content
            .map(str::to_string)
            .unwrap_or_else(|| format!("# {}\n\n", rel.stem()));
        let sha = v
            .manager
            .write_text_atomic(&rel, &body, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        let parsed = parse_markdown(&body);
        Ok(NoteDocument {
            rel_path: rel.as_str().to_string(),
            title: parsed.title.unwrap_or_else(|| rel.stem().to_string()),
            content: body,
            content_sha: sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn create_folder(&self, rel_path: &str) -> ApiResult<String> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let abs = v.manager.resolve(&rel);
        fs::create_dir_all(&abs).map_err(|e| ApiError::simple("io", e.to_string()))?;
        Ok(rel.as_str().to_string())
    }

    pub fn save_note(
        &self,
        rel_path: &str,
        content: &str,
        expected_sha: Option<&str>,
    ) -> ApiResult<NoteSaveResult> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let new_sha = v
            .manager
            .write_text_atomic(&rel, content, expected_sha)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        let parsed = parse_markdown(content);
        Ok(NoteSaveResult {
            content_sha: new_sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn patch_frontmatter(
        &self,
        rel_path: &str,
        key: &str,
        value: Option<&PropertyValue>,
        expected_sha: Option<&str>,
    ) -> ApiResult<NoteSaveResult> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let (patched, sha) = v
            .manager
            .patch_frontmatter(&rel, key, value, expected_sha)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        let parsed = parse_markdown(&patched);
        Ok(NoteSaveResult {
            content_sha: sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn patch_columns(
        &self,
        rel_path: &str,
        block_span: Span,
        widths: &[u16],
        expected_sha: Option<&str>,
    ) -> ApiResult<NoteDocument> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let (patched, sha) = v
            .manager
            .patch_columns(&rel, block_span, widths, expected_sha)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        let parsed = parse_markdown(&patched);
        Ok(NoteDocument {
            rel_path: rel.as_str().to_string(),
            title: parsed.title.unwrap_or_else(|| rel.stem().to_string()),
            content: patched,
            content_sha: sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn rename_note(
        &self,
        old_rel_path: &str,
        new_rel_path: &str,
        update_backlinks: bool,
    ) -> ApiResult<RenameResult> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let old_rel = validate_safe_rel_path(&v.manager, old_rel_path)?;
        let normalized_new = if old_rel.is_markdown()
            && !new_rel_path.to_ascii_lowercase().ends_with(".md")
            && !new_rel_path.to_ascii_lowercase().ends_with(".markdown")
        {
            format!("{new_rel_path}.md")
        } else if old_rel.is_database()
            && !new_rel_path.to_ascii_lowercase().ends_with(".ydbase.yaml")
        {
            format!("{new_rel_path}.ydbase.yaml")
        } else {
            new_rel_path.to_string()
        };
        let new_rel = validate_safe_rel_path(&v.manager, &normalized_new)?;
        v.manager
            .rename_file(&old_rel, &new_rel)
            .map_err(ApiError::from_core)?;

        let mut updated_files = 0usize;
        let mut updated_links = 0usize;

        if update_backlinks && old_rel.is_markdown() {
            let old_stem = old_rel.stem().to_string();
            let old_full = old_rel.strip_md_extension().to_string();
            let new_target = new_rel.strip_md_extension().to_string();

            let discovered = v.manager.scan_files().map_err(ApiError::from_core)?;
            for f in discovered {
                if !f.rel_path.is_markdown() {
                    continue;
                }
                let Ok((src, sha)) = v.manager.read_text(&f.rel_path) else {
                    continue;
                };
                // Rewrite path-qualified links first, then bare stem links.
                let (p1, c1) = patch_rename_wikilink(&src, &old_full, &new_target);
                let new_stem = new_rel.stem();
                let (p2, c2) =
                    if normalize_link_target(&old_stem) != normalize_link_target(&old_full) {
                        patch_rename_wikilink(&p1, &old_stem, new_stem)
                    } else {
                        (p1, 0)
                    };
                let total = c1 + c2;
                if total > 0 {
                    v.manager
                        .write_text_atomic(&f.rel_path, &p2, Some(&sha))
                        .map_err(ApiError::from_core)?;
                    updated_files += 1;
                    updated_links += total;
                }
            }
        }

        v.store
            .remove_single_file(&old_rel)
            .map_err(ApiError::from_core)?;
        v.store
            .sync_vault(&v.manager)
            .map_err(ApiError::from_core)?;

        Ok(RenameResult {
            new_rel_path: new_rel.as_str().to_string(),
            updated_files,
            updated_links,
        })
    }

    /// Moves a note/database to `<vault>/.yundian-trash/` so deletion is safely recoverable.
    pub fn delete_note(&self, rel_path: &str) -> ApiResult<String> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let src = v.manager.resolve(&rel);
        if !src.exists() {
            return Err(ApiError::simple("not_found", format!("文件不存在：{rel}")));
        }
        let trash_dir = v.manager.root().join(".yundian-trash");
        fs::create_dir_all(&trash_dir).map_err(|e| ApiError::simple("io", e.to_string()))?;
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let dst_name = format!("{ts}_{}", rel.file_name());
        let mut dst = trash_dir.join(&dst_name);
        let mut final_name = dst_name.clone();
        if dst.exists() {
            let unique = Uuid::new_v4().simple().to_string();
            final_name = format!("{ts}_{}_{}", &unique[..6], rel.file_name());
            dst = trash_dir.join(&final_name);
        }
        fs::rename(&src, &dst).map_err(|e| ApiError::simple("io", e.to_string()))?;
        let mut manifest = load_trash_manifest(&trash_dir);
        manifest.insert(final_name, rel.as_str().to_string());
        let _ = save_trash_manifest(&trash_dir, &manifest);
        v.store
            .remove_single_file(&rel)
            .map_err(ApiError::from_core)?;
        Ok(dst.to_string_lossy().to_string())
    }

    pub fn list_trash(&self) -> ApiResult<Vec<TrashEntryDto>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let trash_dir = v.manager.root().join(".yundian-trash");
        if !trash_dir.is_dir() {
            return Ok(Vec::new());
        }
        let manifest = load_trash_manifest(&trash_dir);
        let mut out = Vec::new();
        for entry in fs::read_dir(&trash_dir).map_err(|e| ApiError::simple("io", e.to_string()))? {
            let entry = entry.map_err(|e| ApiError::simple("io", e.to_string()))?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name == ".manifest.json" {
                continue;
            }
            let meta = entry
                .metadata()
                .map_err(|e| ApiError::simple("io", e.to_string()))?;
            let deleted_at_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let original_rel_path = manifest
                .get(&name)
                .cloned()
                .unwrap_or_else(|| strip_trash_timestamp(&name));
            out.push(TrashEntryDto {
                trash_name: name,
                original_rel_path,
                size_bytes: meta.len(),
                deleted_at_ms,
            });
        }
        out.sort_by_key(|a| std::cmp::Reverse(a.deleted_at_ms));
        Ok(out)
    }

    pub fn restore_trash(&self, trash_name: &str) -> ApiResult<String> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let safe_name = validate_trash_filename(trash_name)?;
        let trash_dir = v.manager.root().join(".yundian-trash");
        let src = trash_dir.join(&safe_name);
        if !src.is_file() {
            return Err(ApiError::simple(
                "not_found",
                format!("回收站文件不存在：{safe_name}"),
            ));
        }

        let mut manifest = load_trash_manifest(&trash_dir);
        let preferred = manifest
            .get(&safe_name)
            .cloned()
            .unwrap_or_else(|| strip_trash_timestamp(&safe_name));
        let target_rel = pick_non_conflicting_rel_path(&v.manager, &preferred)?;
        let dst = v.manager.resolve(&target_rel);
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| ApiError::simple("io", e.to_string()))?;
        }
        fs::rename(&src, &dst).map_err(|e| ApiError::simple("io", e.to_string()))?;
        manifest.remove(&safe_name);
        let _ = save_trash_manifest(&trash_dir, &manifest);
        v.store
            .upsert_single_file(&v.manager, &target_rel)
            .map_err(ApiError::from_core)?;
        Ok(target_rel.as_str().to_string())
    }

    pub fn purge_trash(&self, trash_name: Option<&str>) -> ApiResult<usize> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let trash_dir = v.manager.root().join(".yundian-trash");
        if !trash_dir.is_dir() {
            return Ok(0);
        }
        let mut manifest = load_trash_manifest(&trash_dir);
        if let Some(name) = trash_name {
            let safe_name = validate_trash_filename(name)?;
            let target = trash_dir.join(&safe_name);
            if !target.is_file() {
                return Err(ApiError::simple(
                    "not_found",
                    format!("回收站文件不存在：{safe_name}"),
                ));
            }
            fs::remove_file(&target).map_err(|e| ApiError::simple("io", e.to_string()))?;
            manifest.remove(&safe_name);
            let _ = save_trash_manifest(&trash_dir, &manifest);
            return Ok(1);
        }
        let mut count = 0usize;
        for entry in fs::read_dir(&trash_dir).map_err(|e| ApiError::simple("io", e.to_string()))? {
            let entry = entry.map_err(|e| ApiError::simple("io", e.to_string()))?;
            let path = entry.path();
            if path.is_file() && entry.file_name().to_string_lossy() != ".manifest.json" {
                fs::remove_file(&path).map_err(|e| ApiError::simple("io", e.to_string()))?;
                count += 1;
            }
        }
        manifest.clear();
        let _ = save_trash_manifest(&trash_dir, &manifest);
        Ok(count)
    }

    /// Approves external `.md`/`.markdown` paths received from OS launch args or single-instance.
    pub fn ingest_external_args(&self, args: impl IntoIterator<Item = String>) -> Vec<String> {
        let mut approved = Vec::new();
        for raw in args.into_iter().skip(1) {
            if raw.starts_with('-') {
                continue;
            }
            if let Ok(canon) = self.approve_standalone_file(&raw) {
                let display = strip_verbatim_prefix(&canon);
                approved.push(display.clone());
                let mut pending = self
                    .pending_external_files
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if !pending.contains(&display) {
                    pending.push(display);
                }
            }
        }
        approved
    }

    pub fn approve_standalone_file(&self, raw_path: &str) -> ApiResult<PathBuf> {
        let path = PathBuf::from(raw_path.trim());
        if !path.is_file() {
            return Err(ApiError::simple(
                "not_found",
                format!("文件不存在：{raw_path}"),
            ));
        }
        if !is_markdown_path(&path) {
            return Err(ApiError::simple(
                "validation",
                "仅支持打开 .md / .markdown 文件",
            ));
        }
        let canon = fs::canonicalize(&path).map_err(|e| ApiError::simple("io", e.to_string()))?;
        self.allowed_standalone_files
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(canon.clone());
        Ok(canon)
    }

    pub fn take_pending_external_files(&self) -> Vec<String> {
        let mut pending = self
            .pending_external_files
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut *pending)
    }

    /// Classifies and authorizes paths received from a genuine OS drag-and-drop event.
    pub fn ingest_dropped_paths(&self, paths: &[PathBuf]) -> DroppedPathsResult {
        let mut result = DroppedPathsResult::default();
        for path in paths {
            if path.is_dir() {
                if result.vault_dir.is_none()
                    && let Ok(canon) = fs::canonicalize(path)
                {
                    result.vault_dir = Some(strip_verbatim_prefix(&canon));
                }
            } else if path.is_file() && is_markdown_path(path) {
                let raw = path.to_string_lossy().to_string();
                if let Ok(canon) = self.approve_standalone_file(&raw) {
                    let display = strip_verbatim_prefix(&canon);
                    if !result.opened_files.contains(&display) {
                        result.opened_files.push(display);
                    }
                } else {
                    result.ignored_count += 1;
                }
            } else if path.is_file() && is_image_path(path) {
                if let Ok(rel_asset) = self.import_dropped_image(path) {
                    result.image_rel_paths.push(rel_asset);
                } else {
                    result.ignored_count += 1;
                }
            } else {
                result.ignored_count += 1;
            }
        }
        result
    }

    fn import_dropped_image(&self, path: &Path) -> ApiResult<String> {
        let safe_ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !matches!(safe_ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
            return Err(ApiError::simple("validation", "不支持的图片格式"));
        }
        let meta = fs::metadata(path).map_err(|e| ApiError::simple("io", e.to_string()))?;
        if meta.len() > 20 * 1024 * 1024 {
            return Err(ApiError::simple("validation", "图片大小超过 20 MB 上限"));
        }
        let bytes = fs::read(path).map_err(|e| ApiError::simple("io", e.to_string()))?;
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let filename = format!("img-{}.{safe_ext}", Uuid::new_v4().simple());
        let rel = RelPath::parse(&format!("assets/{filename}")).map_err(ApiError::from_core)?;
        let abs = v.manager.resolve(&rel);
        if let Some(parent) = abs.parent() {
            fs::create_dir_all(parent).map_err(|e| ApiError::simple("io", e.to_string()))?;
        }
        fs::write(&abs, &bytes).map_err(|e| ApiError::simple("io", e.to_string()))?;
        Ok(rel.as_str().to_string())
    }

    fn verify_allowed_standalone(&self, raw_path: &str) -> ApiResult<PathBuf> {
        let path = PathBuf::from(raw_path.trim());
        if !is_markdown_path(&path) {
            return Err(ApiError::simple(
                "validation",
                "仅支持 .md / .markdown 文件",
            ));
        }
        let canon = fs::canonicalize(&path).map_err(|e| ApiError::simple("io", e.to_string()))?;
        let allowed = self
            .allowed_standalone_files
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if !allowed.contains(&canon) {
            return Err(ApiError::simple(
                "forbidden",
                "未授权的外部文件路径，请通过系统打开或文件选择器打开",
            ));
        }
        Ok(canon)
    }

    pub fn standalone_read(&self, raw_path: &str) -> ApiResult<StandaloneNoteDocument> {
        let canon = self.verify_allowed_standalone(raw_path)?;
        let bytes = fs::read(&canon).map_err(|e| ApiError::simple("io", e.to_string()))?;
        let content_sha = blake3_hex(&bytes);
        let content = String::from_utf8(bytes)
            .map_err(|_| ApiError::simple("encoding", "仅支持 UTF-8 编码的 Markdown 文件"))?;
        let parsed = parse_markdown(&content);
        let display_path = strip_verbatim_prefix(&canon);
        let parent_dir = canon
            .parent()
            .map(strip_verbatim_prefix)
            .unwrap_or_default();
        let file_stem = canon
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "Untitled".into());
        let title = parsed.title.clone().unwrap_or(file_stem);

        let vault_rel_path = {
            let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
            guard.as_ref().and_then(|v| {
                let root = fs::canonicalize(v.manager.root()).ok()?;
                let rel = canon.strip_prefix(&root).ok()?;
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                if rel_str.is_empty() {
                    None
                } else {
                    Some(rel_str)
                }
            })
        };

        Ok(StandaloneNoteDocument {
            abs_path: display_path,
            parent_dir,
            vault_rel_path,
            title,
            content,
            content_sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn standalone_save(
        &self,
        raw_path: &str,
        content: &str,
        expected_sha: Option<&str>,
    ) -> ApiResult<NoteSaveResult> {
        let canon = self.verify_allowed_standalone(raw_path)?;
        if let Some(exp) = expected_sha {
            let disk_bytes = fs::read(&canon).map_err(|e| ApiError::simple("io", e.to_string()))?;
            let disk_sha = blake3_hex(&disk_bytes);
            if disk_sha != exp {
                return Err(ApiError {
                    code: "conflict".into(),
                    message: "文件已在外部被修改，请先刷新或选择强制覆盖".into(),
                    conflict: Some(ConflictInfo {
                        rel_path: strip_verbatim_prefix(&canon),
                        expected_sha: exp.to_string(),
                        disk_sha,
                    }),
                });
            }
        }
        let parent = canon
            .parent()
            .ok_or_else(|| ApiError::simple("io", "无法获取目标目录"))?;
        let tmp_name = format!(".yundian-tmp-{}", Uuid::new_v4().simple());
        let tmp_path = parent.join(tmp_name);
        fs::write(&tmp_path, content.as_bytes())
            .map_err(|e| ApiError::simple("io", e.to_string()))?;
        if let Err(err) = fs::rename(&tmp_path, &canon) {
            let _ = fs::remove_file(&tmp_path);
            return Err(ApiError::simple("io", err.to_string()));
        }
        let content_sha = blake3_hex(content.as_bytes());
        let parsed = parse_markdown(content);
        Ok(NoteSaveResult {
            content_sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn file_assoc_status(&self) -> FileAssocStatusDto {
        query_file_assoc_status()
    }

    pub fn file_assoc_register(&self) -> ApiResult<FileAssocStatusDto> {
        register_file_assoc_hkcu()?;
        Ok(query_file_assoc_status())
    }

    pub fn import_preview(&self, source_path: &str, kind: ImportKind) -> ApiResult<ImportPreview> {
        let p = PathBuf::from(source_path.trim());
        preview_import(&p, kind).map_err(ApiError::from_core)
    }

    pub fn import_execute(
        &self,
        source_path: &str,
        kind: ImportKind,
        target_name: Option<&str>,
    ) -> ApiResult<ImportResult> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let p = PathBuf::from(source_path.trim());
        let res = execute_import(&v.manager, &p, kind, target_name).map_err(ApiError::from_core)?;
        v.store
            .rebuild_all(&v.manager)
            .map_err(ApiError::from_core)?;
        Ok(res)
    }

    pub fn save_clipboard_image(&self, base64_data: &str, ext: &str) -> ApiResult<String> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let safe_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
        if !matches!(safe_ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
            return Err(ApiError::simple(
                "validation",
                format!("不支持的图片格式：{safe_ext}"),
            ));
        }
        let stripped = base64_data
            .split_once(',')
            .map_or(base64_data, |(_, payload)| payload);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(stripped)
            .map_err(|e| ApiError::simple("validation", format!("无效的 base64 图片数据：{e}")))?;
        if bytes.len() > 20 * 1024 * 1024 {
            return Err(ApiError::simple("validation", "图片大小超过 20 MB 上限"));
        }
        let filename = format!("img-{}.{safe_ext}", Uuid::new_v4().simple());
        let rel = RelPath::parse(&format!("assets/{filename}")).map_err(ApiError::from_core)?;
        let abs = v.manager.resolve(&rel);
        if let Some(parent) = abs.parent() {
            fs::create_dir_all(parent).map_err(|e| ApiError::simple("io", e.to_string()))?;
        }
        fs::write(&abs, &bytes).map_err(|e| ApiError::simple("io", e.to_string()))?;
        Ok(rel.as_str().to_string())
    }

    pub fn read_asset_data_url(&self, target: &str) -> ApiResult<Option<String>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = match validate_safe_rel_path(&v.manager, target) {
            Ok(r) => r,
            Err(_) => return Ok(None),
        };
        let mut abs = v.manager.resolve(&rel);
        if !abs.exists() {
            let assets_rel = RelPath::parse(&format!("assets/{}", rel.file_name()))
                .map_err(ApiError::from_core)?;
            abs = v.manager.resolve(&assets_rel);
        }
        if !abs.exists() || !abs.is_file() {
            return Ok(None);
        }
        let ext = abs
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let mime = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            _ => return Ok(None),
        };
        let bytes = fs::read(&abs).map_err(|e| ApiError::simple("io", e.to_string()))?;
        if bytes.len() > 20 * 1024 * 1024 {
            return Ok(None);
        }
        let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(Some(format!("data:{mime};base64,{b64}")))
    }

    pub fn search_notes(&self, query: SearchQuery) -> ApiResult<Vec<SearchHit>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let engine = SqliteFts5Search::new(&v.store);
        engine.search(&query).map_err(ApiError::from_core)
    }

    pub fn backlinks(&self, rel_path: &str) -> ApiResult<Vec<BacklinkEntry>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        v.store
            .backlinks_for(rel.as_str())
            .map_err(ApiError::from_core)
    }

    pub fn outline(&self, rel_path: &str) -> ApiResult<Vec<HeadingRef>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        v.store
            .outline_for(rel.as_str())
            .map_err(ApiError::from_core)
    }

    pub fn wikilink_suggest(&self, query: &str, limit: usize) -> ApiResult<Vec<WikilinkCandidate>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        v.store
            .suggest_wikilinks(query, limit.clamp(1, 50))
            .map_err(ApiError::from_core)
    }

    pub fn list_tags(&self) -> ApiResult<Vec<TagCount>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        v.store.list_tags().map_err(ApiError::from_core)
    }

    pub fn list_databases(&self) -> ApiResult<Vec<DatabaseSummary>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let list = v.store.list_databases().map_err(ApiError::from_core)?;
        Ok(list
            .into_iter()
            .map(|(rel_path, spec)| DatabaseSummary {
                rel_path,
                id: spec.id,
                name: spec.name,
            })
            .collect())
    }

    pub fn create_database(&self, folder: &str, name: &str) -> ApiResult<String> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let safe_folder = folder
            .trim()
            .replace('\\', "/")
            .trim_matches('/')
            .to_string();
        let rel_raw = if safe_folder.is_empty() {
            format!("{name}.ydbase.yaml")
        } else {
            format!("{safe_folder}/_db.ydbase.yaml")
        };
        let rel = validate_safe_rel_path(&v.manager, &rel_raw)?;
        let abs = v.manager.resolve(&rel);
        if abs.exists() {
            return Err(ApiError::simple(
                "already_exists",
                format!("数据库已存在：{rel}"),
            ));
        }

        let mut props = BTreeMap::new();
        props.insert(
            "status".into(),
            PropertySchema {
                prop_type: PropertyType::Select,
                label: Some("状态".into()),
                options: vec![
                    SelectOption {
                        value: "todo".into(),
                        label: Some("待办".into()),
                        color: Some("gray".into()),
                    },
                    SelectOption {
                        value: "doing".into(),
                        label: Some("进行中".into()),
                        color: Some("blue".into()),
                    },
                    SelectOption {
                        value: "done".into(),
                        label: Some("已完成".into()),
                        color: Some("green".into()),
                    },
                ],
                formula: None,
            },
        );
        props.insert(
            "priority".into(),
            PropertySchema {
                prop_type: PropertyType::Number,
                label: Some("优先级".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "due".into(),
            PropertySchema {
                prop_type: PropertyType::Date,
                label: Some("截止日期".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "tags".into(),
            PropertySchema {
                prop_type: PropertyType::MultiSelect,
                label: Some("标签".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "done".into(),
            PropertySchema {
                prop_type: PropertyType::Checkbox,
                label: Some("完成".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "owner_doc".into(),
            PropertySchema {
                prop_type: PropertyType::Relation,
                label: Some("关联文档".into()),
                options: Vec::new(),
                formula: None,
            },
        );
        props.insert(
            "link".into(),
            PropertySchema {
                prop_type: PropertyType::Url,
                label: Some("链接".into()),
                options: Vec::new(),
                formula: None,
            },
        );

        let spec = DatabaseSpec {
            schema_version: 1,
            id: format!("db-{}", &Uuid::new_v4().simple().to_string()[..8]),
            name: name.trim().to_string(),
            source: core_model::DatabaseSource {
                folder: (!safe_folder.is_empty()).then_some(safe_folder),
                include_subfolders: true,
                tags: Vec::new(),
                exclude_paths: Vec::new(),
            },
            properties: props,
            views: vec![
                ViewSpec {
                    id: "main-table".into(),
                    name: "表格视图".into(),
                    view_type: ViewType::Table,
                    columns: vec![
                        "title".into(),
                        "status".into(),
                        "priority".into(),
                        "due".into(),
                        "tags".into(),
                        "owner_doc".into(),
                        "done".into(),
                        "link".into(),
                    ],
                    column_widths: BTreeMap::new(),
                    group_by: None,
                    date_field: None,
                    card_fields: Vec::new(),
                    sorts: vec![SortSpec {
                        field: "priority".into(),
                        dir: SortDir::Desc,
                    }],
                    filters: Vec::new(),
                },
                ViewSpec {
                    id: "main-board".into(),
                    name: "看板视图".into(),
                    view_type: ViewType::Kanban,
                    columns: Vec::new(),
                    column_widths: BTreeMap::new(),
                    group_by: Some("status".into()),
                    date_field: None,
                    card_fields: vec!["priority".into(), "due".into(), "tags".into()],
                    sorts: vec![SortSpec {
                        field: "priority".into(),
                        dir: SortDir::Desc,
                    }],
                    filters: Vec::new(),
                },
            ],
        };
        let yaml = serde_yaml_ng::to_string(&spec)
            .map_err(|e| ApiError::simple("parse", e.to_string()))?;
        v.manager
            .write_text_atomic(&rel, &yaml, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        Ok(rel.as_str().to_string())
    }

    pub fn read_database_view(
        &self,
        db_rel_path: &str,
        view_id: Option<&str>,
    ) -> ApiResult<DatabaseViewResult> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        let (yaml, _) = v.manager.read_text(&rel).map_err(ApiError::from_core)?;
        let spec = parse_database_spec(&yaml).map_err(ApiError::from_core)?;
        execute_database_view(&v.store, rel.as_str(), &spec, view_id).map_err(ApiError::from_core)
    }

    pub fn update_database_spec(&self, db_rel_path: &str, spec: DatabaseSpec) -> ApiResult<()> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        validate_database_spec(&spec).map_err(ApiError::from_core)?;
        let yaml = serde_yaml_ng::to_string(&spec)
            .map_err(|e| ApiError::simple("parse", e.to_string()))?;
        v.manager
            .write_text_atomic(&rel, &yaml, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        Ok(())
    }

    pub fn update_database_cell(
        &self,
        db_rel_path: &str,
        row_rel_path: &str,
        field: &str,
        value: PropertyValue,
        expected_sha: Option<&str>,
    ) -> ApiResult<CellUpdateResult> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let db_rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        let row_rel = validate_safe_rel_path(&v.manager, row_rel_path)?;

        let (yaml, _) = v.manager.read_text(&db_rel).map_err(ApiError::from_core)?;
        let spec = parse_database_spec(&yaml).map_err(ApiError::from_core)?;
        let coerced = validate_cell_value(&spec, field, &value).map_err(ApiError::from_core)?;

        let patch_val = if coerced.is_null() {
            None
        } else {
            Some(&coerced)
        };
        let (_, new_sha) = v
            .manager
            .patch_frontmatter(&row_rel, field, patch_val, expected_sha)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &row_rel)
            .map_err(ApiError::from_core)?;
        Ok(CellUpdateResult {
            rel_path: row_rel.as_str().to_string(),
            content_sha: new_sha,
            field: field.to_string(),
            value: coerced,
        })
    }

    pub fn create_database_row(
        &self,
        db_rel_path: &str,
        title: &str,
        initial: BTreeMap<String, PropertyValue>,
    ) -> ApiResult<NoteDocument> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let db_rel = validate_safe_rel_path(&v.manager, db_rel_path)?;
        let (yaml, _) = v.manager.read_text(&db_rel).map_err(ApiError::from_core)?;
        let spec = parse_database_spec(&yaml).map_err(ApiError::from_core)?;

        let folder = spec
            .source
            .folder
            .as_deref()
            .unwrap_or_else(|| db_rel.parent().unwrap_or(""))
            .trim_matches('/');
        let clean_title = sanitize_filename(if title.trim().is_empty() {
            "未命名记录"
        } else {
            title.trim()
        });

        let mut candidate = if folder.is_empty() {
            format!("{clean_title}.md")
        } else {
            format!("{folder}/{clean_title}.md")
        };
        let mut n = 2usize;
        while v
            .manager
            .resolve(&validate_safe_rel_path(&v.manager, &candidate)?)
            .exists()
        {
            candidate = if folder.is_empty() {
                format!("{clean_title} {n}.md")
            } else {
                format!("{folder}/{clean_title} {n}.md")
            };
            n += 1;
        }
        let rel = validate_safe_rel_path(&v.manager, &candidate)?;
        let mut body = format!("# {}\n\n", title.trim().if_empty("未命名记录"));
        body = core_vault::patch_frontmatter_field(
            &body,
            "title",
            Some(&PropertyValue::Text(
                title.trim().if_empty("未命名记录").to_string(),
            )),
        )
        .map_err(ApiError::from_core)?;
        for (k, val) in initial {
            if let Ok(coerced) = validate_cell_value(&spec, &k, &val)
                && !coerced.is_null()
            {
                body = core_vault::patch_frontmatter_field(&body, &k, Some(&coerced))
                    .map_err(ApiError::from_core)?;
            }
        }
        let sha = v
            .manager
            .write_text_atomic(&rel, &body, None)
            .map_err(ApiError::from_core)?;
        v.store
            .upsert_single_file(&v.manager, &rel)
            .map_err(ApiError::from_core)?;
        let parsed = parse_markdown(&body);
        Ok(NoteDocument {
            rel_path: rel.as_str().to_string(),
            title: parsed.title.unwrap_or_else(|| rel.stem().to_string()),
            content: body,
            content_sha: sha,
            line_ending: parsed.line_ending,
            properties: parsed.properties,
            headings: parsed.headings,
            diagnostics: parsed.diagnostics,
        })
    }

    pub fn graph_query(&self, scope: GraphScope) -> ApiResult<GraphPayload> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let cur_gen = v.store.generation();
        if v.graph_snapshot
            .as_ref()
            .is_none_or(|s| s.generation != cur_gen)
        {
            v.graph_snapshot = Some(GraphSnapshot::load(&v.store).map_err(ApiError::from_core)?);
        }
        let snap = v.graph_snapshot.as_ref().expect("snapshot populated");
        build_graph_from_snapshot(&v.store, snap, &scope).map_err(ApiError::from_core)
    }

    pub fn graph_local(
        &self,
        rel_path: &str,
        hops: u8,
        direction: &str,
        edge_kinds: Vec<GraphEdgeKind>,
    ) -> ApiResult<GraphPayload> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let snap = v.ensure_graph_snapshot()?;
        Ok(build_local_graph_from_snapshot(
            snap,
            rel.as_str(),
            hops,
            direction,
            &edge_kinds,
        ))
    }

    pub fn graph_find_paths(
        &self,
        from_rel: &str,
        to_rel: &str,
        directed: bool,
        max_depth: usize,
    ) -> ApiResult<Vec<GraphPathResult>> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let from = validate_safe_rel_path(&v.manager, from_rel)?;
        let to = validate_safe_rel_path(&v.manager, to_rel)?;
        let snap = v.ensure_graph_snapshot()?;
        Ok(find_paths_from_snapshot(
            snap,
            from.as_str(),
            to.as_str(),
            directed,
            max_depth,
            3,
        ))
    }

    pub fn graph_suggestions(
        &self,
        rel_path: &str,
        limit: usize,
    ) -> ApiResult<GraphSuggestionsBundle> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let rel = validate_safe_rel_path(&v.manager, rel_path)?;
        let snap = v.ensure_graph_snapshot()?;
        Ok(suggest_for_note_from_snapshot(snap, rel.as_str(), limit))
    }

    pub fn graph_health(&self) -> ApiResult<GraphHealthReport> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let snap = v.ensure_graph_snapshot()?;
        Ok(compute_health_report_from_snapshot(snap))
    }

    pub fn vault_writing_stats(&self) -> ApiResult<VaultWritingStatsDto> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        v.store.load_writing_stats().map_err(ApiError::from_core)
    }

    /// Safely inserts a wikilink into `src_rel_path` pointing at `target_rel_path`.
    /// When `body_span` is provided (from `UnlinkedMention`), offsets are relative to `plain_body`
    /// (after frontmatter/BOM) and verified against disk bytes before replacing.
    pub fn graph_insert_wikilink(
        &self,
        src_rel_path: &str,
        target_rel_path: &str,
        body_span: Option<Span>,
        expected_matched: Option<&str>,
        expected_sha: Option<&str>,
    ) -> ApiResult<NoteDocument> {
        let mut guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_mut().ok_or_else(no_vault_err)?;
        let src_rel = validate_safe_rel_path(&v.manager, src_rel_path)?;
        let dst_rel = validate_safe_rel_path(&v.manager, target_rel_path)?;

        let (src_text, disk_sha) = v.manager.read_text(&src_rel).map_err(ApiError::from_core)?;
        if let Some(exp) = expected_sha
            && exp != disk_sha
        {
            return Err(ApiError::from_core(CoreError::Conflict {
                rel_path: src_rel.to_string(),
                expected_sha: exp.to_string(),
                disk_sha,
            }));
        }

        let target_doc = v
            .manager
            .read_text(&dst_rel)
            .map_err(ApiError::from_core)?
            .0;
        let target_parsed = parse_markdown(&target_doc);
        let dst_stem = dst_rel.stem().to_string();
        let dst_title = target_parsed
            .title
            .clone()
            .unwrap_or_else(|| dst_stem.clone());

        // Use full path without `.md` if multiple notes share the same stem.
        let stem_collision = v
            .store
            .load_graph_notes()
            .map_err(ApiError::from_core)?
            .iter()
            .filter(|n| n.stem_key == dst_stem.to_lowercase())
            .count()
            > 1;
        let link_target = if stem_collision {
            dst_rel.strip_md_extension().to_string()
        } else {
            dst_stem.clone()
        };

        let parsed = parse_markdown(&src_text);
        let eol = parsed.line_ending.as_str();
        let patched = if let Some(sp) = body_span {
            let body_offset = parsed.frontmatter_span.map_or(parsed.bom_len, |s| s.end);
            let abs_start = body_offset.saturating_add(sp.start);
            let abs_end = body_offset.saturating_add(sp.end);
            if abs_start >= abs_end
                || abs_end > src_text.len()
                || !src_text.is_char_boundary(abs_start)
                || !src_text.is_char_boundary(abs_end)
            {
                return Err(ApiError::simple(
                    "conflict",
                    "提及位置已过期，请刷新图谱后再试",
                ));
            }
            let slice = &src_text[abs_start..abs_end];
            let matches_expected = match expected_matched {
                Some(m) => slice.eq_ignore_ascii_case(m),
                None => {
                    slice.eq_ignore_ascii_case(&dst_title) || slice.eq_ignore_ascii_case(&dst_stem)
                }
            };
            if !matches_expected {
                return Err(ApiError::simple(
                    "conflict",
                    "源笔记正文已变更，已取消自动替换",
                ));
            }
            let replacement = if slice.eq_ignore_ascii_case(&link_target) {
                format!("[[{link_target}]]")
            } else {
                format!("[[{link_target}|{slice}]]")
            };
            let mut out = String::with_capacity(src_text.len() + replacement.len());
            out.push_str(&src_text[..abs_start]);
            out.push_str(&replacement);
            out.push_str(&src_text[abs_end..]);
            out
        } else {
            let link_line = format!("- [[{link_target}]]");
            if src_text.contains(&format!("[[{link_target}]]")) {
                src_text.clone()
            } else if let Some(pos) = src_text
                .find("## 相关链接")
                .or_else(|| src_text.find("## Related"))
            {
                let after_heading = src_text[pos..]
                    .find('\n')
                    .map_or(src_text.len(), |off| pos + off + 1);
                let mut out = String::with_capacity(src_text.len() + link_line.len() + 4);
                out.push_str(&src_text[..after_heading]);
                out.push_str(&link_line);
                out.push_str(eol);
                out.push_str(&src_text[after_heading..]);
                out
            } else {
                let mut out = src_text.clone();
                if !out.is_empty() && !out.ends_with('\n') {
                    out.push_str(eol);
                }
                if !out.is_empty() && !out.ends_with(&format!("{eol}{eol}")) {
                    out.push_str(eol);
                }
                out.push_str("## 相关链接");
                out.push_str(eol);
                out.push_str(&link_line);
                out.push_str(eol);
                out
            }
        };

        let new_sha = if patched == src_text {
            disk_sha
        } else {
            let sha = v
                .manager
                .write_text_atomic(&src_rel, &patched, Some(&disk_sha))
                .map_err(ApiError::from_core)?;
            v.store
                .upsert_single_file(&v.manager, &src_rel)
                .map_err(ApiError::from_core)?;
            sha
        };

        let fresh = parse_markdown(&patched);
        let title = fresh
            .title
            .clone()
            .unwrap_or_else(|| src_rel.stem().to_string());
        Ok(NoteDocument {
            rel_path: src_rel.as_str().to_string(),
            title,
            content: patched,
            content_sha: new_sha,
            line_ending: fresh.line_ending,
            properties: fresh.properties,
            headings: fresh.headings,
            diagnostics: fresh.diagnostics,
        })
    }

    pub fn graph_list_presets(&self) -> ApiResult<Vec<GraphViewPreset>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let path = v.manager.root().join(".yundian").join("graph-views.yaml");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            return Ok(Vec::new());
        };
        let Ok(file) = serde_yaml_ng::from_str::<GraphViewsFile>(&raw) else {
            return Ok(Vec::new());
        };
        Ok(file.presets)
    }

    pub fn graph_save_preset(
        &self,
        mut preset: GraphViewPreset,
    ) -> ApiResult<Vec<GraphViewPreset>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        preset.name = preset.name.trim().to_string();
        if preset.name.is_empty() {
            return Err(ApiError::simple("validation", "视图名称不能为空"));
        }
        if preset.id.trim().is_empty() {
            preset.id = format!("gv-{}", &Uuid::new_v4().simple().to_string()[..8]);
        }
        let path = v.manager.root().join(".yundian").join("graph-views.yaml");
        let mut file: GraphViewsFile = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_yaml_ng::from_str(&raw).ok())
            .unwrap_or_default();

        if let Some(existing) = file.presets.iter_mut().find(|p| p.id == preset.id) {
            *existing = preset;
        } else {
            if file.presets.len() >= 30 {
                return Err(ApiError::simple("validation", "最多保存 30 个图谱视图预设"));
            }
            file.presets.push(preset);
        }
        let yaml = serde_yaml_ng::to_string(&file)
            .map_err(|e| ApiError::simple("parse", e.to_string()))?;
        core_vault::atomic_write_with_check(&path, ".yundian/graph-views.yaml", &yaml, None)
            .map_err(ApiError::from_core)?;
        Ok(file.presets)
    }

    pub fn graph_delete_preset(&self, preset_id: &str) -> ApiResult<Vec<GraphViewPreset>> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        let path = v.manager.root().join(".yundian").join("graph-views.yaml");
        if !path.exists() {
            return Ok(Vec::new());
        }
        let mut file: GraphViewsFile = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_yaml_ng::from_str(&raw).ok())
            .unwrap_or_default();
        file.presets.retain(|p| p.id != preset_id);
        let yaml = serde_yaml_ng::to_string(&file)
            .map_err(|e| ApiError::simple("parse", e.to_string()))?;
        core_vault::atomic_write_with_check(&path, ".yundian/graph-views.yaml", &yaml, None)
            .map_err(ApiError::from_core)?;
        Ok(file.presets)
    }

    pub fn resolve_vault_abs_path(&self, rel_path: Option<&str>) -> ApiResult<PathBuf> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        match rel_path {
            Some(r) if !r.trim().is_empty() => {
                let rel = validate_safe_rel_path(&v.manager, r)?;
                Ok(v.manager.resolve(&rel))
            }
            _ => Ok(v.manager.root().to_path_buf()),
        }
    }

    pub fn vault_manager_clone(&self) -> Option<VaultManager> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        guard.as_ref().map(|v| v.manager.clone())
    }
}

trait StrExt {
    fn if_empty<'a>(&'a self, fallback: &'a str) -> &'a str;
}
impl StrExt for str {
    fn if_empty<'a>(&'a self, fallback: &'a str) -> &'a str {
        if self.is_empty() { fallback } else { self }
    }
}

pub fn validate_safe_rel_path(manager: &VaultManager, raw: &str) -> ApiResult<RelPath> {
    let rel = RelPath::parse(raw).map_err(ApiError::from_core)?;
    for seg in rel.as_str().split('/') {
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err(ApiError::simple(
                "invalid_path",
                format!("文件名不能以空格或句点结尾：{seg}"),
            ));
        }
        if seg
            .chars()
            .any(|c| matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        {
            return Err(ApiError::simple(
                "invalid_path",
                format!("路径包含 Windows 非法字符：{seg}"),
            ));
        }
        let stem = seg.split('.').next().unwrap_or(seg).to_ascii_uppercase();
        if matches!(
            stem.as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        ) {
            return Err(ApiError::simple(
                "invalid_path",
                format!("不能使用 Windows 保留设备名：{seg}"),
            ));
        }
    }

    // Reject symlinks escaping the vault root.
    let abs = manager.resolve(&rel);
    if let Ok(canon) = fs::canonicalize(&abs) {
        if !canon.starts_with(manager.root()) {
            return Err(ApiError::simple(
                "invalid_path",
                "符号链接目标超出 Vault 根目录，已拒绝访问",
            ));
        }
    } else if let Some(parent) = abs.parent() {
        let mut cur = parent;
        while !cur.exists() {
            match cur.parent() {
                Some(p) => cur = p,
                None => break,
            }
        }
        if let Ok(canon_parent) = fs::canonicalize(cur)
            && !canon_parent.starts_with(manager.root())
        {
            return Err(ApiError::simple(
                "invalid_path",
                "父目录路径超出 Vault 根目录，已拒绝访问",
            ));
        }
    }
    Ok(rel)
}

pub fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "未命名记录".into()
    } else {
        trimmed.into()
    }
}

pub fn is_safe_external_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:")
}

fn sort_tree_nodes(nodes: &mut [TreeNode]) {
    nodes.sort_by(|a, b| {
        let rank = |k: &str| match k {
            "folder" => 0,
            "database" => 1,
            _ => 2,
        };
        rank(&a.kind)
            .cmp(&rank(&b.kind))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

fn no_vault_err() -> ApiError {
    ApiError::simple("no_vault", "尚未打开任何 Vault")
}

fn default_settings_path() -> PathBuf {
    ProjectDirs::from("app", "yundian", "yundian")
        .map(|p| p.config_dir().join("settings.json"))
        .unwrap_or_else(|| PathBuf::from("yundian-settings.json"))
}

fn load_settings(path: &Path) -> AppSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_settings(path: &Path, settings: &AppSettings) -> ApiResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| ApiError::simple("io", e.to_string()))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| ApiError::simple("io", e.to_string()))?;
    fs::write(path, json).map_err(|e| ApiError::simple("io", e.to_string()))
}

fn validate_trash_filename(name: &str) -> ApiResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed == ".manifest.json"
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err(ApiError::simple("validation", "非法的回收站文件名"));
    }
    Ok(trimmed.to_string())
}

fn strip_trash_timestamp(name: &str) -> String {
    if let Some((prefix, rest)) = name.split_once('_')
        && !prefix.is_empty()
        && prefix.bytes().all(|b| b.is_ascii_digit())
        && !rest.is_empty()
    {
        return rest.to_string();
    }
    name.to_string()
}

fn load_trash_manifest(trash_dir: &Path) -> BTreeMap<String, String> {
    fs::read_to_string(trash_dir.join(".manifest.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_trash_manifest(trash_dir: &Path, manifest: &BTreeMap<String, String>) -> ApiResult<()> {
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| ApiError::simple("io", e.to_string()))?;
    fs::write(trash_dir.join(".manifest.json"), json)
        .map_err(|e| ApiError::simple("io", e.to_string()))
}

fn pick_non_conflicting_rel_path(vault: &VaultManager, preferred: &str) -> ApiResult<RelPath> {
    let base_rel = validate_safe_rel_path(vault, preferred)?;
    if !vault.resolve(&base_rel).exists() {
        return Ok(base_rel);
    }
    let full = base_rel.as_str();
    let (parent, file_name) = match full.rsplit_once('/') {
        Some((p, f)) => (Some(p), f),
        None => (None, full),
    };
    let (stem, ext) = if let Some(stripped) = file_name.strip_suffix(".ydbase.yaml") {
        (stripped, ".ydbase.yaml")
    } else if let Some((s, _)) = file_name.rsplit_once('.') {
        (s, &file_name[s.len()..])
    } else {
        (file_name, "")
    };
    for i in 1..=999 {
        let suffix = if i == 1 {
            " (recovered)".to_string()
        } else {
            format!(" (recovered {i})")
        };
        let candidate = match parent {
            Some(p) => format!("{p}/{stem}{suffix}{ext}"),
            None => format!("{stem}{suffix}{ext}"),
        };
        let rel = validate_safe_rel_path(vault, &candidate)?;
        if !vault.resolve(&rel).exists() {
            return Ok(rel);
        }
    }
    Err(ApiError::simple("io", "无法生成不冲突的恢复文件名"))
}

fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

fn is_image_path(path: &Path) -> bool {
    path.extension().is_some_and(|e| {
        matches!(
            e.to_ascii_lowercase().to_str(),
            Some("png" | "jpg" | "jpeg" | "gif" | "webp")
        )
    })
}

fn strip_verbatim_prefix(path: &Path) -> String {
    let s = path.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

#[cfg(windows)]
fn query_file_assoc_status() -> FileAssocStatusDto {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let exe_path = std::env::current_exe()
        .map(|p| strip_verbatim_prefix(&p))
        .unwrap_or_default();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let expected_cmd = format!("\"{exe_path}\" \"%1\"");
    let registered = hkcu
        .open_subkey(r"Software\Classes\Yundian.Markdown\shell\open\command")
        .and_then(|k| k.get_value::<String, _>(""))
        .is_ok_and(|cmd| cmd.eq_ignore_ascii_case(&expected_cmd));

    let current_prog_id = hkcu
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice")
        .and_then(|k| k.get_value::<String, _>("ProgId"))
        .ok()
        .or_else(|| {
            hkcu.open_subkey(r"Software\Classes\.md")
                .and_then(|k| k.get_value::<String, _>(""))
                .ok()
                .filter(|s| !s.is_empty())
        });

    let is_default_md = current_prog_id
        .as_deref()
        .is_some_and(|p| p.eq_ignore_ascii_case("Yundian.Markdown"));

    FileAssocStatusDto {
        supported: true,
        registered,
        is_default_md,
        current_prog_id,
        exe_path,
    }
}

#[cfg(not(windows))]
fn query_file_assoc_status() -> FileAssocStatusDto {
    FileAssocStatusDto {
        supported: false,
        registered: false,
        is_default_md: false,
        current_prog_id: None,
        exe_path: String::new(),
    }
}

#[cfg(windows)]
fn register_file_assoc_hkcu() -> ApiResult<()> {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let exe_path = std::env::current_exe()
        .map(|p| strip_verbatim_prefix(&p))
        .map_err(|e| ApiError::simple("io", e.to_string()))?;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    let (prog, _) = hkcu
        .create_subkey(r"Software\Classes\Yundian.Markdown")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    prog.set_value("", &"Markdown 文档")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (icon, _) = hkcu
        .create_subkey(r"Software\Classes\Yundian.Markdown\DefaultIcon")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    icon.set_value("", &format!("\"{exe_path}\",0"))
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (cmd, _) = hkcu
        .create_subkey(r"Software\Classes\Yundian.Markdown\shell\open\command")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    cmd.set_value("", &format!("\"{exe_path}\" \"%1\""))
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    for ext in [".md", ".markdown"] {
        let (owp, _) = hkcu
            .create_subkey(format!(r"Software\Classes\{ext}\OpenWithProgids"))
            .map_err(|e| ApiError::simple("registry", e.to_string()))?;
        owp.set_value("Yundian.Markdown", &"")
            .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    }

    let (caps, _) = hkcu
        .create_subkey(r"Software\Yundian\Capabilities")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    caps.set_value("ApplicationName", &"Yundian（云点）")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    caps.set_value(
        "ApplicationDescription",
        &"本地优先 Markdown 与知识库编辑器",
    )
    .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (fa, _) = hkcu
        .create_subkey(r"Software\Yundian\Capabilities\FileAssociations")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    fa.set_value(".md", &"Yundian.Markdown")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    fa.set_value(".markdown", &"Yundian.Markdown")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (reg_apps, _) = hkcu
        .create_subkey(r"Software\RegisteredApplications")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    reg_apps
        .set_value("Yundian", &r"Software\Yundian\Capabilities")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    Ok(())
}

#[cfg(not(windows))]
fn register_file_assoc_hkcu() -> ApiResult<()> {
    Err(ApiError::simple(
        "unsupported",
        "当前平台暂不支持自动注册文件关联",
    ))
}
