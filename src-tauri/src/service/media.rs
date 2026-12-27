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
}
