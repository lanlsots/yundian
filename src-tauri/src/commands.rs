use std::collections::BTreeMap;
use std::sync::Arc;

use core_model::{
    BacklinkEntry, DatabaseSpec, DatabaseViewResult, GraphEdgeKind, GraphHealthReport,
    GraphPathResult, GraphPayload, GraphScope, GraphSuggestionsBundle, GraphViewPreset, HeadingRef,
    PropertyValue, SearchHit, SearchQuery, Span, TagCount, VaultWritingStatsDto, WikilinkCandidate,
};
use core_vault::{
    CallbackWatcher, ImportKind, ImportPreview, ImportResult, LoadedPlugins, VaultEvent,
    VaultWatcher,
};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::service::{
    ApiError, ApiResult, AppService, AppSettings, CellUpdateResult, DatabaseSummary,
    FileAssocStatusDto, NoteDocument, NoteSaveResult, RenameResult, StandaloneNoteDocument,
    TrashEntryDto, TreeNode, VaultInfo, is_safe_external_url,
};

pub struct AppState {
    pub service: Arc<AppService>,
    pub watcher: std::sync::Mutex<Option<CallbackWatcher>>,
}

#[tauri::command]
pub fn vault_open(
    path: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> ApiResult<VaultInfo> {
    let info = state.service.open_vault(&path, None)?;
    attach_watcher(&state, &app);
    Ok(info)
}

#[tauri::command]
pub fn vault_create_sample(
    target_dir: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> ApiResult<VaultInfo> {
    let info = state.service.create_sample_vault(&target_dir)?;
    attach_watcher(&state, &app);
    Ok(info)
}

#[tauri::command]
pub fn vault_list_tree(state: State<'_, AppState>) -> ApiResult<Vec<TreeNode>> {
    state.service.list_tree()
}

#[tauri::command]
pub fn vault_rebuild_index(state: State<'_, AppState>) -> ApiResult<VaultInfo> {
    state.service.rebuild_index()
}

#[tauri::command]
pub fn note_read(rel_path: String, state: State<'_, AppState>) -> ApiResult<NoteDocument> {
    state.service.read_note(&rel_path)
}

#[tauri::command]
pub fn note_create(
    rel_path: String,
    content: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<NoteDocument> {
    state.service.create_note(&rel_path, content.as_deref())
}

#[tauri::command]
pub fn folder_create(rel_path: String, state: State<'_, AppState>) -> ApiResult<String> {
    state.service.create_folder(&rel_path)
}

#[tauri::command]
pub fn folder_rename(
    old_rel_path: String,
    new_rel_path: String,
    update_backlinks: bool,
    state: State<'_, AppState>,
) -> ApiResult<RenameResult> {
    state
        .service
        .rename_folder(&old_rel_path, &new_rel_path, update_backlinks)
}

#[tauri::command]
pub fn folder_delete(rel_path: String, state: State<'_, AppState>) -> ApiResult<String> {
    state.service.delete_folder(&rel_path)
}

#[tauri::command]
pub fn note_save(
    rel_path: String,
    content: String,
    expected_sha: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<NoteSaveResult> {
    state
        .service
        .save_note(&rel_path, &content, expected_sha.as_deref())
}

#[tauri::command]
pub fn note_patch_frontmatter(
    rel_path: String,
    key: String,
    value: Option<PropertyValue>,
    expected_sha: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<NoteSaveResult> {
    state
        .service
        .patch_frontmatter(&rel_path, &key, value.as_ref(), expected_sha.as_deref())
}

#[tauri::command]
pub fn note_patch_columns(
    rel_path: String,
    block_span: Span,
    widths: Vec<u16>,
    expected_sha: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<NoteDocument> {
    state
        .service
        .patch_columns(&rel_path, block_span, &widths, expected_sha.as_deref())
}

#[tauri::command]
pub fn note_rename(
    old_rel_path: String,
    new_rel_path: String,
    update_backlinks: bool,
    state: State<'_, AppState>,
) -> ApiResult<RenameResult> {
    state
        .service
        .rename_note(&old_rel_path, &new_rel_path, update_backlinks)
}

#[tauri::command]
pub fn note_delete(rel_path: String, state: State<'_, AppState>) -> ApiResult<String> {
    state.service.delete_note(&rel_path)
}

#[tauri::command]
pub fn asset_save_clipboard(
    base64_data: String,
    ext: String,
    state: State<'_, AppState>,
) -> ApiResult<String> {
    state.service.save_clipboard_image(&base64_data, &ext)
}

#[tauri::command]
pub fn asset_read_data_url(
    target: String,
    note_path: Option<String>,
    is_standalone: Option<bool>,
    state: State<'_, AppState>,
) -> ApiResult<Option<String>> {
    state.service.read_asset_data_url(
        &target,
        note_path.as_deref(),
        is_standalone.unwrap_or(false),
    )
}

#[tauri::command]
pub fn search_notes(query: SearchQuery, state: State<'_, AppState>) -> ApiResult<Vec<SearchHit>> {
    state.service.search_notes(query)
}

#[tauri::command]
pub fn note_backlinks(
    rel_path: String,
    state: State<'_, AppState>,
) -> ApiResult<Vec<BacklinkEntry>> {
    state.service.backlinks(&rel_path)
}

#[tauri::command]
pub fn note_outline(rel_path: String, state: State<'_, AppState>) -> ApiResult<Vec<HeadingRef>> {
    state.service.outline(&rel_path)
}

#[tauri::command]
pub fn wikilink_suggest(
    query: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> ApiResult<Vec<WikilinkCandidate>> {
    state.service.wikilink_suggest(&query, limit.unwrap_or(15))
}

#[tauri::command]
pub fn tag_list(state: State<'_, AppState>) -> ApiResult<Vec<TagCount>> {
    state.service.list_tags()
}

#[tauri::command]
pub fn graph_query(scope: GraphScope, state: State<'_, AppState>) -> ApiResult<GraphPayload> {
    state.service.graph_query(scope)
}

#[tauri::command]
pub fn graph_local(
    rel_path: String,
    hops: Option<u8>,
    direction: Option<String>,
    edge_kinds: Option<Vec<GraphEdgeKind>>,
    state: State<'_, AppState>,
) -> ApiResult<GraphPayload> {
    state.service.graph_local(
        &rel_path,
        hops.unwrap_or(1),
        direction.as_deref().unwrap_or("all"),
        edge_kinds.unwrap_or_default(),
    )
}

#[tauri::command]
pub fn graph_find_paths(
    from_rel: String,
    to_rel: String,
    directed: Option<bool>,
    max_depth: Option<usize>,
    state: State<'_, AppState>,
) -> ApiResult<Vec<GraphPathResult>> {
    state.service.graph_find_paths(
        &from_rel,
        &to_rel,
        directed.unwrap_or(false),
        max_depth.unwrap_or(6),
    )
}

#[tauri::command]
pub fn graph_suggestions(
    rel_path: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> ApiResult<GraphSuggestionsBundle> {
    state
        .service
        .graph_suggestions(&rel_path, limit.unwrap_or(12))
}

#[tauri::command]
pub fn graph_health(state: State<'_, AppState>) -> ApiResult<GraphHealthReport> {
    state.service.graph_health()
}

#[tauri::command]
pub fn vault_writing_stats(state: State<'_, AppState>) -> ApiResult<VaultWritingStatsDto> {
    state.service.vault_writing_stats()
}

#[tauri::command]
pub fn graph_insert_wikilink(
    src_rel_path: String,
    target_rel_path: String,
    body_span: Option<Span>,
    expected_matched: Option<String>,
    expected_sha: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<NoteDocument> {
    state.service.graph_insert_wikilink(
        &src_rel_path,
        &target_rel_path,
        body_span,
        expected_matched.as_deref(),
        expected_sha.as_deref(),
    )
}

#[tauri::command]
pub fn graph_list_presets(state: State<'_, AppState>) -> ApiResult<Vec<GraphViewPreset>> {
    state.service.graph_list_presets()
}

#[tauri::command]
pub fn graph_save_preset(
    preset: GraphViewPreset,
    state: State<'_, AppState>,
) -> ApiResult<Vec<GraphViewPreset>> {
    state.service.graph_save_preset(preset)
}

#[tauri::command]
pub fn graph_delete_preset(
    preset_id: String,
    state: State<'_, AppState>,
) -> ApiResult<Vec<GraphViewPreset>> {
    state.service.graph_delete_preset(&preset_id)
}

#[tauri::command]
pub fn db_list(state: State<'_, AppState>) -> ApiResult<Vec<DatabaseSummary>> {
    state.service.list_databases()
}

#[tauri::command]
pub fn db_create(folder: String, name: String, state: State<'_, AppState>) -> ApiResult<String> {
    state.service.create_database(&folder, &name)
}

#[tauri::command]
pub fn db_read_view(
    db_rel_path: String,
    view_id: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<DatabaseViewResult> {
    state
        .service
        .read_database_view(&db_rel_path, view_id.as_deref())
}

#[tauri::command]
pub fn db_update_spec(
    db_rel_path: String,
    spec: DatabaseSpec,
    state: State<'_, AppState>,
) -> ApiResult<()> {
    state.service.update_database_spec(&db_rel_path, spec)
}

#[tauri::command]
pub fn db_update_cell(
    db_rel_path: String,
    row_rel_path: String,
    field: String,
    value: PropertyValue,
    expected_sha: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<CellUpdateResult> {
    state.service.update_database_cell(
        &db_rel_path,
        &row_rel_path,
        &field,
        value,
        expected_sha.as_deref(),
    )
}

#[tauri::command]
pub fn db_create_row(
    db_rel_path: String,
    title: String,
    initial: Option<BTreeMap<String, PropertyValue>>,
    state: State<'_, AppState>,
) -> ApiResult<NoteDocument> {
    state
        .service
        .create_database_row(&db_rel_path, &title, initial.unwrap_or_default())
}

#[tauri::command]
pub fn app_get_settings(state: State<'_, AppState>) -> AppSettings {
    state.service.get_settings()
}

#[tauri::command]
pub fn app_set_settings(
    settings: AppSettings,
    state: State<'_, AppState>,
) -> ApiResult<AppSettings> {
    state.service.set_settings(settings)
}

#[tauri::command]
pub async fn dialog_pick_folder(app: AppHandle) -> ApiResult<Option<String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().pick_folder(move |folder| {
        let _ = tx.send(folder.map(|p| p.to_string()));
    });
    let res = rx
        .recv()
        .map_err(|e| ApiError::simple("dialog", e.to_string()))?;
    Ok(res)
}

#[tauri::command]
pub fn trash_list(state: State<'_, AppState>) -> ApiResult<Vec<TrashEntryDto>> {
    state.service.list_trash()
}

#[tauri::command]
pub fn trash_restore(trash_name: String, state: State<'_, AppState>) -> ApiResult<String> {
    state.service.restore_trash(&trash_name)
}

#[tauri::command]
pub fn trash_purge(trash_name: Option<String>, state: State<'_, AppState>) -> ApiResult<usize> {
    state.service.purge_trash(trash_name.as_deref())
}

#[tauri::command]
pub fn take_pending_external_files(state: State<'_, AppState>) -> Vec<String> {
    state.service.take_pending_external_files()
}

#[tauri::command]
pub fn standalone_read(
    abs_path: String,
    state: State<'_, AppState>,
) -> ApiResult<StandaloneNoteDocument> {
    state.service.standalone_read(&abs_path)
}

#[tauri::command]
pub fn standalone_save(
    abs_path: String,
    content: String,
    expected_sha: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<NoteSaveResult> {
    state
        .service
        .standalone_save(&abs_path, &content, expected_sha.as_deref())
}

#[tauri::command]
pub async fn dialog_pick_markdown_file(
    app: AppHandle,
    state: State<'_, AppState>,
) -> ApiResult<Option<String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown"])
        .pick_file(move |file| {
            let _ = tx.send(file.map(|p| p.to_string()));
        });
    let picked = rx
        .recv()
        .map_err(|e| ApiError::simple("dialog", e.to_string()))?;
    if let Some(ref p) = picked {
        let canon = state.service.approve_standalone_file(p)?;
        let s = canon.to_string_lossy().to_string();
        return Ok(Some(s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()));
    }
    Ok(None)
}

#[tauri::command]
pub async fn dialog_save_html(
    default_name: String,
    html: String,
    app: AppHandle,
) -> ApiResult<Option<String>> {
    let safe_name = default_name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1f' => '_',
            _ => c,
        })
        .collect::<String>();
    let file_name = if safe_name.trim().is_empty() {
        "yundian-note.html".to_string()
    } else if safe_name.to_ascii_lowercase().ends_with(".html") {
        safe_name
    } else {
        format!("{safe_name}.html")
    };
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("HTML", &["html"])
        .set_file_name(&file_name)
        .save_file(move |file| {
            let _ = tx.send(file.map(|p| p.to_string()));
        });
    let picked = rx
        .recv()
        .map_err(|e| ApiError::simple("dialog", e.to_string()))?;
    if let Some(dest) = picked {
        let path = std::path::PathBuf::from(&dest);
        if path
            .extension()
            .is_none_or(|e| !e.eq_ignore_ascii_case("html") && !e.eq_ignore_ascii_case("htm"))
        {
            return Err(ApiError::simple("validation", "导出目标必须为 .html 文件"));
        }
        std::fs::write(&path, html.as_bytes())
            .map_err(|e| ApiError::simple("io", e.to_string()))?;
        return Ok(Some(dest));
    }
    Ok(None)
}

#[tauri::command]
pub async fn dialog_save_file(
    default_name: String,
    base64_data: String,
    ext: String,
    app: AppHandle,
) -> ApiResult<Option<String>> {
    use base64::Engine as _;
    let safe_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    if !matches!(safe_ext.as_str(), "svg" | "png" | "html" | "md") {
        return Err(ApiError::simple(
            "validation",
            format!("不支持的导出格式：{safe_ext}"),
        ));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|e| ApiError::simple("validation", format!("无效的导出数据：{e}")))?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err(ApiError::simple("validation", "导出文件超过 20 MB 上限"));
    }
    let safe_name: String = default_name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1f' => '_',
            _ => c,
        })
        .collect();
    let label = safe_ext.to_ascii_uppercase();
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter(label, &[safe_ext.as_str()])
        .set_file_name(&safe_name)
        .save_file(move |file| {
            let _ = tx.send(file.map(|p| p.to_string()));
        });
    let picked = rx
        .recv()
        .map_err(|e| ApiError::simple("dialog", e.to_string()))?;
    if let Some(dest) = picked {
        let path = std::path::PathBuf::from(&dest);
        std::fs::write(&path, &bytes).map_err(|e| ApiError::simple("io", e.to_string()))?;
        return Ok(Some(dest));
    }
    Ok(None)
}

#[tauri::command]
pub fn file_assoc_status(state: State<'_, AppState>) -> FileAssocStatusDto {
    state.service.file_assoc_status()
}

#[tauri::command]
pub fn file_assoc_register(
    open_settings: Option<bool>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> ApiResult<FileAssocStatusDto> {
    let status = state.service.file_assoc_register()?;
    if open_settings.unwrap_or(true) {
        let _ = app
            .opener()
            .open_url("ms-settings:defaultapps", None::<&str>);
    }
    Ok(status)
}

#[tauri::command]
pub fn import_preview(
    source_path: String,
    kind: ImportKind,
    state: State<'_, AppState>,
) -> ApiResult<ImportPreview> {
    state.service.import_preview(&source_path, kind)
}

#[tauri::command]
pub fn import_execute(
    source_path: String,
    kind: ImportKind,
    target_name: Option<String>,
    state: State<'_, AppState>,
) -> ApiResult<ImportResult> {
    state
        .service
        .import_execute(&source_path, kind, target_name.as_deref())
}

#[tauri::command]
pub fn plugins_list(state: State<'_, AppState>) -> ApiResult<LoadedPlugins> {
    state.service.plugins_list()
}

#[tauri::command]
pub async fn dialog_pick_import_file(app: AppHandle) -> ApiResult<Option<String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .add_filter("CSV", &["csv"])
        .pick_file(move |file| {
            let _ = tx.send(file.map(|p| p.to_string()));
        });
    rx.recv()
        .map_err(|e| ApiError::simple("dialog", e.to_string()))
}

#[tauri::command]
pub fn shell_reveal_in_explorer(
    rel_path: Option<String>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> ApiResult<()> {
    let target = state.service.resolve_vault_abs_path(rel_path.as_deref())?;
    app.opener()
        .reveal_item_in_dir(target)
        .map_err(|e| ApiError::simple("opener", e.to_string()))
}

#[tauri::command]
pub fn shell_open_url(url: String, app: AppHandle) -> ApiResult<()> {
    if !is_safe_external_url(&url) {
        return Err(ApiError::simple(
            "validation",
            "仅允许打开 http / https / mailto 链接",
        ));
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| ApiError::simple("opener", e.to_string()))
}

fn attach_watcher(state: &State<'_, AppState>, app: &AppHandle) {
    let mut guard = state.watcher.lock().unwrap_or_else(|e| e.into_inner());
    *guard = None;
    let Some(manager) = state.service.vault_manager_clone() else {
        return;
    };
    let svc = Arc::clone(&state.service);
    let app_handle = app.clone();
    match VaultWatcher::start_with_callback(
        manager.root().to_path_buf(),
        manager.suppressor(),
        move |ev| {
            let _ = svc.handle_watcher_event(&ev);
            let payload = match ev {
                VaultEvent::Upsert(rel) => serde_json::json!({
                    "kind": "upsert",
                    "rel_path": rel.as_str(),
                }),
                VaultEvent::Remove(rel) => serde_json::json!({
                    "kind": "remove",
                    "rel_path": rel.as_str(),
                }),
                VaultEvent::Rescan => serde_json::json!({
                    "kind": "rescan",
                    "rel_path": null,
                }),
            };
            let _ = app_handle.emit("vault://file-changed", payload);
        },
    ) {
        Ok(watcher) => {
            *guard = Some(watcher);
        }
        Err(err) => {
            let _ = app.emit("vault://error", err.to_string());
        }
    }
}
