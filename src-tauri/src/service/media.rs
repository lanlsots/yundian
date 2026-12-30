use std::fs;

use base64::Engine;
use core_model::{
    BacklinkEntry, HeadingRef, RelPath, SearchHit, SearchQuery, TagCount, WikilinkCandidate,
};
use core_search::{SearchEngine, SqliteFts5Search};
use uuid::Uuid;

use super::helpers::*;
use super::{ApiError, ApiResult, AppService};

impl AppService {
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

    pub fn read_asset_data_url(
        &self,
        target: &str,
        note_path: Option<&str>,
        is_standalone: bool,
    ) -> ApiResult<Option<String>> {
        let normalized_target = target
            .trim()
            .replace('\\', "/")
            .split(['?', '#'])
            .next()
            .unwrap_or("")
            .trim_start_matches("./")
            .to_string();
        if normalized_target.is_empty()
            || normalized_target.contains('\0')
            || normalized_target.starts_with('/')
            || normalized_target.contains(':')
            || normalized_target.split('/').any(|s| s == "..")
        {
            return Ok(None);
        }

        let abs = if is_standalone {
            let Some(np) = note_path else {
                return Ok(None);
            };
            let canon_note = match self.verify_allowed_standalone(np) {
                Ok(p) => p,
                Err(_) => return Ok(None),
            };
            let Some(parent) = canon_note.parent() else {
                return Ok(None);
            };
            let canon_parent = match fs::canonicalize(parent) {
                Ok(p) => p,
                Err(_) => return Ok(None),
            };
            let candidate = canon_parent.join(&normalized_target);
            let Ok(canon_img) = fs::canonicalize(&candidate) else {
                return Ok(None);
            };
            if !canon_img.starts_with(&canon_parent) || !canon_img.is_file() {
                return Ok(None);
            }
            canon_img
        } else {
            let guard = self.vault.lock().unwrap_or_else(|e| e.into_inner());
            let v = guard.as_ref().ok_or_else(no_vault_err)?;
            let mut found = None;
            // 1. Prefer note-relative path (e.g. Clippings/note.md -> Clippings/assets/img.png).
            if let Some(np) = note_path
                && let Ok(note_rel) = validate_safe_rel_path(&v.manager, np)
                && let Some((dir, _)) = note_rel.as_str().rsplit_once('/')
                && let Ok(rel_from_note) =
                    validate_safe_rel_path(&v.manager, &format!("{dir}/{normalized_target}"))
            {
                let p = v.manager.resolve(&rel_from_note);
                if p.exists() && p.is_file() {
                    found = Some(p);
                }
            }
            // 2. Fall back to vault-root path and flat assets/<filename>.
            if found.is_none()
                && let Ok(rel) = validate_safe_rel_path(&v.manager, &normalized_target)
            {
                let p = v.manager.resolve(&rel);
                if p.exists() && p.is_file() {
                    found = Some(p);
                } else {
                    let assets_rel = RelPath::parse(&format!("assets/{}", rel.file_name()))
                        .map_err(ApiError::from_core)?;
                    let ap = v.manager.resolve(&assets_rel);
                    if ap.exists() && ap.is_file() {
                        found = Some(ap);
                    }
                }
            }
            match found {
                Some(p) => p,
                None => return Ok(None),
            }
        };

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
}
