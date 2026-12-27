use std::fs;
use std::path::PathBuf;

use core_graph::{
    GraphSnapshot, build_graph_from_snapshot, build_local_graph_from_snapshot,
    compute_health_report_from_snapshot, find_paths_from_snapshot, suggest_for_note_from_snapshot,
};
use core_model::{
    CoreError, GraphEdgeKind, GraphHealthReport, GraphPathResult, GraphPayload, GraphScope,
    GraphSuggestionsBundle, GraphViewPreset, GraphViewsFile, Span, VaultWritingStatsDto,
};
use core_parser::parse_markdown;
use core_vault::VaultManager;
use uuid::Uuid;

use super::helpers::*;
use super::{ApiError, ApiResult, AppService, NoteDocument};

impl AppService {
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
