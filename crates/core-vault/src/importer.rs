//! Read-only preview & traversal-safe importer for Obsidian vaults and Notion exports (CSV / MD folder).

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use core_model::{CoreError, CoreResult, RelPath};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::VaultManager;

const MAX_ATTACHMENT_BYTES: u64 = 25 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportKind {
    ObsidianVault,
    NotionFolder,
    NotionCsv,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportPreview {
    pub kind: ImportKind,
    pub source_name: String,
    pub notes_count: usize,
    pub attachments_count: usize,
    pub databases_count: usize,
    pub skipped_count: usize,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportResult {
    pub target_folder: String,
    pub notes_imported: usize,
    pub attachments_imported: usize,
    pub databases_created: usize,
    pub skipped_count: usize,
    pub warnings: Vec<String>,
}

fn is_attachment_ext(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        matches!(
            e.to_ascii_lowercase().as_str(),
            "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "pdf"
        )
    })
}

fn is_markdown_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "md" | "markdown"))
}

fn is_csv_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("csv"))
}

fn sanitize_segment(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1f' => '_',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim_matches([' ', '.']).to_string();
    if trimmed.is_empty() || trimmed == ".." {
        "imported".into()
    } else {
        trimmed
    }
}

/// Strips Notion's trailing 32-hex page/database ID suffix (e.g. `Roadmap 0123...abcd`).
pub fn strip_notion_id_suffix(stem: &str) -> String {
    let trimmed = stem.trim();
    if let Some((prefix, last)) = trimmed.rsplit_once(' ')
        && last.len() == 32
        && last.chars().all(|c| c.is_ascii_hexdigit())
    {
        let p = prefix.trim();
        if !p.is_empty() {
            return p.to_string();
        }
    }
    trimmed.to_string()
}

/// RFC 4180 quote-safe CSV parser (handles UTF-8 BOM, CRLF/LF, commas & newlines inside quotes, `""` escapes).
pub fn parse_csv(input: &str) -> Vec<Vec<String>> {
    let s = input.strip_prefix('\u{feff}').unwrap_or(input);
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut in_quotes = false;
    let mut chars = s.chars().peekable();

    while let Some(c) = chars.next() {
        if in_quotes {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    cell.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                cell.push(c);
            }
        } else {
            match c {
                '"' => in_quotes = true,
                ',' => {
                    row.push(cell.trim().to_string());
                    cell.clear();
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(cell.trim().to_string());
                    cell.clear();
                    if row.iter().any(|x| !x.is_empty()) {
                        rows.push(row);
                    }
                    row = Vec::new();
                }
                '\n' => {
                    row.push(cell.trim().to_string());
                    cell.clear();
                    if row.iter().any(|x| !x.is_empty()) {
                        rows.push(row);
                    }
                    row = Vec::new();
                }
                other => cell.push(other),
            }
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell.trim().to_string());
        if row.iter().any(|x| !x.is_empty()) {
            rows.push(row);
        }
    }
    rows
}

fn should_skip_dir(name: &str) -> bool {
    matches!(
        name,
        ".obsidian" | ".trash" | ".git" | ".yundian-trash" | "node_modules"
    )
}

pub fn preview_import(source: &Path, kind: ImportKind) -> CoreResult<ImportPreview> {
    if !source.exists() {
        return Err(CoreError::NotFound(format!(
            "import source not found: {}",
            source.display()
        )));
    }
    let source_name = source
        .file_stem()
        .or_else(|| source.file_name())
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "import".into());

    let mut preview = ImportPreview {
        kind,
        source_name,
        notes_count: 0,
        attachments_count: 0,
        databases_count: 0,
        skipped_count: 0,
        warnings: Vec::new(),
    };

    match kind {
        ImportKind::NotionCsv => {
            if !source.is_file() || !is_csv_ext(source) {
                return Err(CoreError::Validation(
                    "Notion CSV source must be a .csv file".into(),
                ));
            }
            let text = fs::read_to_string(source)?;
            let rows = parse_csv(&text);
            if rows.len() < 2 {
                preview
                    .warnings
                    .push("CSV 缺少数据行（仅含表头或为空）".into());
            } else {
                preview.databases_count = 1;
                preview.notes_count = rows.len() - 1;
            }
        }
        ImportKind::ObsidianVault | ImportKind::NotionFolder => {
            if !source.is_dir() {
                return Err(CoreError::Validation(
                    "Import source must be a directory".into(),
                ));
            }
            for entry in WalkDir::new(source)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| {
                    if e.depth() == 0 {
                        return true;
                    }
                    if e.file_type().is_dir() {
                        return !should_skip_dir(&e.file_name().to_string_lossy());
                    }
                    true
                })
                .filter_map(Result::ok)
            {
                if !entry.file_type().is_file() {
                    continue;
                }
                let p = entry.path();
                if is_markdown_ext(p) {
                    preview.notes_count += 1;
                } else if kind == ImportKind::NotionFolder && is_csv_ext(p) {
                    preview.databases_count += 1;
                } else if is_attachment_ext(p) {
                    let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    if size <= MAX_ATTACHMENT_BYTES {
                        preview.attachments_count += 1;
                    } else {
                        preview.skipped_count += 1;
                        preview
                            .warnings
                            .push(format!("跳过超大附件 (>25MB): {}", p.display()));
                    }
                } else {
                    preview.skipped_count += 1;
                }
            }
        }
    }

    Ok(preview)
}

fn allocate_unique_rel(vault: &VaultManager, desired: &str) -> CoreResult<RelPath> {
    let first = RelPath::parse(desired)?;
    if !vault.resolve(&first).exists() {
        return Ok(first);
    }
    let parent = first.parent().map(|p| format!("{p}/")).unwrap_or_default();
    let file_name = first.file_name();
    let (stem, ext) = match file_name.rsplit_once('.') {
        Some((s, e)) => (s, format!(".{e}")),
        None => (file_name, String::new()),
    };
    for i in 2..=999 {
        let candidate = RelPath::parse(&format!("{parent}{stem} ({i}){ext}"))?;
        if !vault.resolve(&candidate).exists() {
            return Ok(candidate);
        }
    }
    Err(CoreError::Validation(format!(
        "too many collisions for {desired}"
    )))
}

fn infer_csv_prop_type(col_values: &[&str]) -> &'static str {
    let non_empty: Vec<&str> = col_values
        .iter()
        .copied()
        .filter(|s| !s.is_empty())
        .collect();
    if non_empty.is_empty() {
        return "text";
    }
    if non_empty.iter().all(|v| {
        matches!(
            v.to_ascii_lowercase().as_str(),
            "true" | "false" | "yes" | "no"
        )
    }) {
        return "checkbox";
    }
    if non_empty
        .iter()
        .all(|v| v.parse::<f64>().is_ok_and(f64::is_finite))
    {
        return "number";
    }
    if non_empty.iter().all(|v| {
        v.len() >= 10 && v.as_bytes().get(4) == Some(&b'-') && v.as_bytes().get(7) == Some(&b'-')
    }) {
        return "date";
    }
    if non_empty
        .iter()
        .all(|v| v.starts_with("http://") || v.starts_with("https://"))
    {
        return "url";
    }
    "text"
}

fn slug_key(header: &str, idx: usize) -> String {
    let mut out = String::new();
    for ch in header.trim().chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
        } else if (ch.is_whitespace() || ch == '-' || ch == '_') && !out.ends_with('_') {
            out.push('_');
        }
    }
    let clean = out.trim_matches('_');
    if clean.is_empty() {
        format!("col_{idx}")
    } else {
        clean.to_string()
    }
}

fn import_csv_into_folder(
    vault: &VaultManager,
    csv_path: &Path,
    base_folder: &str,
    result: &mut ImportResult,
) -> CoreResult<()> {
    let raw = fs::read_to_string(csv_path)?;
    let rows = parse_csv(&raw);
    if rows.len() < 2 {
        result
            .warnings
            .push(format!("CSV 无数据行，已跳过：{}", csv_path.display()));
        result.skipped_count += 1;
        return Ok(());
    }
    let headers = &rows[0];
    if headers.is_empty() {
        return Ok(());
    }
    let stem = strip_notion_id_suffix(
        &csv_path
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "table".into()),
    );
    let db_folder = format!("{base_folder}/{}", sanitize_segment(&stem));
    let mut prop_keys: Vec<(String, String, &'static str)> = Vec::new();
    for (idx, h) in headers.iter().enumerate().skip(1) {
        let key = slug_key(h, idx);
        let col_vals: Vec<&str> = rows[1..]
            .iter()
            .filter_map(|r| r.get(idx).map(String::as_str))
            .collect();
        let ptype = infer_csv_prop_type(&col_vals);
        prop_keys.push((key, h.clone(), ptype));
    }

    // Write .ydbase.yaml schema using serde_yaml_ng (never unescaped string interpolation).
    let mut properties = BTreeMap::new();
    for (key, label, ptype) in &prop_keys {
        properties.insert(
            key.clone(),
            serde_json::json!({
                "type": ptype,
                "label": label,
                "options": [],
            }),
        );
    }
    let spec_json = serde_json::json!({
        "schema_version": 1,
        "id": slug_key(&stem, 0),
        "name": stem,
        "source": {
            "folder": db_folder,
            "include_subfolders": false,
            "tags": [],
            "exclude_paths": [],
        },
        "properties": properties,
        "views": [
            {
                "id": "table-default",
                "name": "表格",
                "type": "table",
                "columns": std::iter::once("title".to_string()).chain(prop_keys.iter().map(|(k, _, _)| k.clone())).collect::<Vec<_>>(),
                "column_widths": {},
                "sorts": [],
                "filters": [],
            }
        ],
    });
    let spec_yaml = serde_yaml_ng::to_string(&spec_json)
        .map_err(|e| CoreError::Parse(format!("failed to serialize imported db spec: {e}")))?;
    let db_rel = allocate_unique_rel(vault, &format!("{db_folder}/_db.ydbase.yaml"))?;
    vault.write_text_atomic(&db_rel, &spec_yaml, None)?;
    result.databases_created += 1;

    for row in &rows[1..] {
        let title_raw = row
            .first()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or("Untitled");
        let safe_title = sanitize_segment(title_raw);
        let mut fm = serde_yaml_ng::Mapping::new();
        fm.insert(
            serde_yaml_ng::Value::String("title".into()),
            serde_yaml_ng::Value::String(title_raw.to_string()),
        );
        for (i, (key, _, ptype)) in prop_keys.iter().enumerate() {
            let raw_val = row.get(i + 1).map(|s| s.trim()).unwrap_or("");
            if raw_val.is_empty() {
                continue;
            }
            let yaml_val = match *ptype {
                "number" => raw_val
                    .parse::<f64>()
                    .ok()
                    .filter(|n| n.is_finite())
                    .map(|n| serde_yaml_ng::Value::Number(serde_yaml_ng::Number::from(n)))
                    .unwrap_or_else(|| serde_yaml_ng::Value::String(raw_val.to_string())),
                "checkbox" => serde_yaml_ng::Value::Bool(matches!(
                    raw_val.to_ascii_lowercase().as_str(),
                    "true" | "yes"
                )),
                _ => serde_yaml_ng::Value::String(raw_val.to_string()),
            };
            fm.insert(serde_yaml_ng::Value::String(key.clone()), yaml_val);
        }
        let fm_yaml = serde_yaml_ng::to_string(&fm)
            .map_err(|e| CoreError::Parse(format!("frontmatter serialize error: {e}")))?;
        let note_md = format!("---\n{fm_yaml}---\n\n# {title_raw}\n");
        let note_rel = allocate_unique_rel(vault, &format!("{db_folder}/{safe_title}.md"))?;
        vault.write_text_atomic(&note_rel, &note_md, None)?;
        result.notes_imported += 1;
    }

    Ok(())
}

/// Executes a read-only import from `source` into `<vault>/Imported/<target_name>/`.
pub fn execute_import(
    vault: &VaultManager,
    source: &Path,
    kind: ImportKind,
    custom_target_name: Option<&str>,
) -> CoreResult<ImportResult> {
    if !source.exists() {
        return Err(CoreError::NotFound(format!(
            "import source not found: {}",
            source.display()
        )));
    }
    let default_name = match kind {
        ImportKind::ObsidianVault => format!(
            "Obsidian-{}",
            source
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| "Vault".into())
        ),
        ImportKind::NotionFolder | ImportKind::NotionCsv => format!(
            "Notion-{}",
            strip_notion_id_suffix(
                &source
                    .file_stem()
                    .or_else(|| source.file_name())
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_else(|| "Export".into())
            )
        ),
    };
    let folder_seg = sanitize_segment(custom_target_name.unwrap_or(&default_name));
    let target_folder = format!("Imported/{folder_seg}");

    let mut result = ImportResult {
        target_folder: target_folder.clone(),
        notes_imported: 0,
        attachments_imported: 0,
        databases_created: 0,
        skipped_count: 0,
        warnings: Vec::new(),
    };

    if kind == ImportKind::NotionCsv {
        import_csv_into_folder(vault, source, &target_folder, &mut result)?;
        return Ok(result);
    }

    if !source.is_dir() {
        return Err(CoreError::Validation(
            "import source must be a directory".into(),
        ));
    }

    for entry in WalkDir::new(source)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                return !should_skip_dir(&e.file_name().to_string_lossy());
            }
            true
        })
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let abs = entry.path();
        let rel_src = abs
            .strip_prefix(source)
            .map_err(|e| CoreError::InvalidPath(e.to_string()))?;
        let mut clean_segs = Vec::new();
        for comp in rel_src.components() {
            let s = comp.as_os_str().to_string_lossy();
            let seg = if kind == ImportKind::NotionFolder {
                let p = Path::new(s.as_ref());
                if let (Some(stem), Some(ext)) = (p.file_stem(), p.extension()) {
                    format!(
                        "{}.{}",
                        sanitize_segment(&strip_notion_id_suffix(&stem.to_string_lossy())),
                        ext.to_string_lossy()
                    )
                } else {
                    sanitize_segment(&strip_notion_id_suffix(&s))
                }
            } else {
                sanitize_segment(&s)
            };
            clean_segs.push(seg);
        }
        let joined = clean_segs.join("/");
        if is_markdown_ext(abs) {
            let content = match fs::read_to_string(abs) {
                Ok(t) => t,
                Err(e) => {
                    result.skipped_count += 1;
                    result
                        .warnings
                        .push(format!("跳过非 UTF-8 笔记 {}：{e}", abs.display()));
                    continue;
                }
            };
            let dest_rel = allocate_unique_rel(vault, &format!("{target_folder}/{joined}"))?;
            vault.write_text_atomic(&dest_rel, &content, None)?;
            result.notes_imported += 1;
        } else if kind == ImportKind::NotionFolder && is_csv_ext(abs) {
            import_csv_into_folder(vault, abs, &target_folder, &mut result)?;
        } else if is_attachment_ext(abs) {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            if size > MAX_ATTACHMENT_BYTES {
                result.skipped_count += 1;
                result
                    .warnings
                    .push(format!("跳过超大附件 (>25MB)：{}", abs.display()));
                continue;
            }
            let dest_rel = allocate_unique_rel(vault, &format!("{target_folder}/{joined}"))?;
            let dest_abs: PathBuf = vault.resolve(&dest_rel);
            if let Some(parent) = dest_abs.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(abs, &dest_abs)?;
            result.attachments_imported += 1;
        } else {
            result.skipped_count += 1;
        }
    }

    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_rfc4180_csv_and_strips_notion_ids() {
        let csv = "\u{feff}Name,Budget,Done,Notes\r\n\"Alpha, Inc.\",120.5,Yes,\"line1\n\"\"quoted\"\"\"\r\n";
        let rows = parse_csv(csv);
        assert_eq!(rows.len(), 2);
        assert_eq!(
            rows[1],
            vec!["Alpha, Inc.", "120.5", "Yes", "line1\n\"quoted\""]
        );
        assert_eq!(
            strip_notion_id_suffix("Roadmap 0123456789abcdef0123456789abcdef"),
            "Roadmap"
        );
        assert_eq!(strip_notion_id_suffix("Plain Title"), "Plain Title");
    }

    #[test]
    fn imports_obsidian_vault_and_notion_csv_without_mutating_source() {
        let src = tempdir().unwrap();
        fs::create_dir_all(src.path().join(".obsidian")).unwrap();
        fs::write(src.path().join(".obsidian/app.json"), "{}").unwrap();
        fs::write(src.path().join("Hello.md"), "# Hello\n\n[[World]]").unwrap();
        fs::write(src.path().join("World.md"), "# World\n").unwrap();

        let dest = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dest.path(), cache.path()).unwrap();

        let pv = preview_import(src.path(), ImportKind::ObsidianVault).unwrap();
        assert_eq!(pv.notes_count, 2);
        let res =
            execute_import(&vault, src.path(), ImportKind::ObsidianVault, Some("Obs")).unwrap();
        assert_eq!(res.notes_imported, 2);
        assert!(dest.path().join("Imported/Obs/Hello.md").exists());
        assert!(!dest.path().join("Imported/Obs/.obsidian").exists());
        // Source remains untouched.
        assert!(src.path().join(".obsidian/app.json").exists());

        let csv_path = src
            .path()
            .join("Tasks 0123456789abcdef0123456789abcdef.csv");
        fs::write(
            &csv_path,
            "Name,Score,Done\nTask A,9,true\nTask B,4,false\n",
        )
        .unwrap();
        let csv_res = execute_import(
            &vault,
            &csv_path,
            ImportKind::NotionCsv,
            Some("NotionTasks"),
        )
        .unwrap();
        assert_eq!(csv_res.databases_created, 1);
        assert_eq!(csv_res.notes_imported, 2);
        assert!(
            dest.path()
                .join("Imported/NotionTasks/Tasks/_db.ydbase.yaml")
                .exists()
        );
        assert!(
            dest.path()
                .join("Imported/NotionTasks/Tasks/Task A.md")
                .exists()
        );
    }
}
