use std::fs;
use std::path::{Path, PathBuf};

use core_model::RelPath;
use core_parser::parse_markdown;
use core_vault::{
    ImportKind, ImportPreview, ImportResult, LoadedPlugins, blake3_hex, execute_import,
    load_vault_plugins, preview_import,
};
use uuid::Uuid;

use super::helpers::*;
use super::{
    ApiError, ApiResult, AppService, ConflictInfo, DroppedPathsResult, FileAssocStatusDto,
    NoteSaveResult, StandaloneNoteDocument,
};

impl AppService {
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

    pub(super) fn verify_allowed_standalone(&self, raw_path: &str) -> ApiResult<PathBuf> {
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

    pub fn plugins_list(&self) -> ApiResult<LoadedPlugins> {
        let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
        let v = guard.as_ref().ok_or_else(no_vault_err)?;
        Ok(load_vault_plugins(v.manager.root()))
    }
}
