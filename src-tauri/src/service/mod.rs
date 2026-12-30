mod database;
mod graph;
mod helpers;
mod media;
mod notes;
mod standalone;

pub use helpers::is_safe_external_url;
use helpers::*;

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use core_graph::GraphSnapshot;
use core_index::IndexStore;
use core_model::{CoreError, Diagnostic, HeadingRef, LineEnding, PropertyValue, RelPath};
use core_vault::{CallbackWatcher, VaultEvent, VaultManager, VaultWatcher};
use serde::{Deserialize, Serialize};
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
    #[serde(default)]
    pub is_dir: bool,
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

pub(super) struct OpenVault {
    pub(super) manager: VaultManager,
    pub(super) store: IndexStore,
    pub(super) graph_snapshot: Option<GraphSnapshot>,
}

impl OpenVault {
    pub(super) fn ensure_graph_snapshot(&mut self) -> ApiResult<&GraphSnapshot> {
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
    pub(super) settings_path: PathBuf,
    pub(super) settings: Mutex<AppSettings>,
    pub(super) vault: Arc<Mutex<Option<OpenVault>>>,
    pub(super) pending_external_files: Mutex<Vec<String>>,
    pub(super) allowed_standalone_files: Mutex<HashSet<PathBuf>>,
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
}
