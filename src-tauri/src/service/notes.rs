use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use core_model::{PropertyValue, Span};
use core_parser::{normalize_link_target, parse_markdown};
use core_vault::patch_rename_wikilink;
use uuid::Uuid;

use super::helpers::*;
use super::{
    ApiError, ApiResult, AppService, NoteDocument, NoteSaveResult, RenameResult, TrashEntryDto,
};

impl AppService {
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
}
