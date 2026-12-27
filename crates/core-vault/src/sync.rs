//! Deterministic snapshot export and 3-way conflict-safe merge for offline / Git / cloud-drive sync.
//! Never silently overwrites divergent edits; preserves `.conflict.md` copies side by side.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use core_model::{CoreError, CoreResult, RelPath};
use serde::{Deserialize, Serialize};
use walkdir::WalkDir;

use crate::{VaultManager, blake3_hex};

pub const SYNC_SCHEMA_VERSION: u32 = 1;
const MAX_SNAPSHOT_BYTES: u64 = 100 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncFileEntry {
    pub sha: String,
    pub size: u64,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncSnapshot {
    pub version: u32,
    pub exported_at_ms: i64,
    pub vault_name: String,
    pub files: BTreeMap<String, SyncFileEntry>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncMergeReport {
    pub created: Vec<String>,
    pub updated: Vec<String>,
    pub unchanged: usize,
    pub conflicts: Vec<String>,
    pub skipped: Vec<String>,
}

fn should_skip_dir(name: &str) -> bool {
    matches!(
        name,
        ".obsidian" | ".trash" | ".git" | ".yundian-trash" | "node_modules" | ".cache"
    )
}

fn is_syncable_text(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown") || lower.ends_with(".ydbase.yaml")
}

/// Exports all text notes and `.ydbase.yaml` databases into a deterministic JSON snapshot file.
pub fn export_sync_snapshot(vault: &VaultManager, out_path: &Path) -> CoreResult<SyncSnapshot> {
    let mut files = BTreeMap::new();
    let root = vault.root();

    for entry in WalkDir::new(root)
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
    {
        let entry = entry.map_err(|e| CoreError::Io(std::io::Error::other(e.to_string())))?;
        if !entry.file_type().is_file() {
            continue;
        }
        let rel_path = entry
            .path()
            .strip_prefix(root)
            .map_err(|e| CoreError::InvalidPath(e.to_string()))?;
        let rel_str = rel_path
            .components()
            .map(|c| c.as_os_str().to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join("/");
        if !is_syncable_text(&rel_str) {
            continue;
        }
        let Ok(content) = fs::read_to_string(entry.path()) else {
            continue;
        };
        let sha = blake3_hex(content.as_bytes());
        let size = content.len() as u64;
        files.insert(rel_str, SyncFileEntry { sha, size, content });
    }

    let exported_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let vault_name = root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Vault".into());

    let snapshot = SyncSnapshot {
        version: SYNC_SCHEMA_VERSION,
        exported_at_ms,
        vault_name,
        files,
    };
    let encoded = serde_json::to_string_pretty(&snapshot)
        .map_err(|e| CoreError::Parse(format!("sync serialize error: {e}")))?;
    if let Some(parent) = out_path.parent()
        && !parent.as_os_str().is_empty()
    {
        fs::create_dir_all(parent)?;
    }
    fs::write(out_path, encoded.as_bytes())?;
    Ok(snapshot)
}

fn load_snapshot(path: &Path) -> CoreResult<SyncSnapshot> {
    let meta = fs::metadata(path)?;
    if meta.len() > MAX_SNAPSHOT_BYTES {
        return Err(CoreError::Validation(format!(
            "sync snapshot exceeds 100 MB limit: {}",
            path.display()
        )));
    }
    let raw = fs::read_to_string(path)?;
    let snap: SyncSnapshot = serde_json::from_str(&raw)
        .map_err(|e| CoreError::Parse(format!("invalid sync snapshot: {e}")))?;
    if snap.version != SYNC_SCHEMA_VERSION {
        return Err(CoreError::Validation(format!(
            "unsupported sync snapshot version: {}",
            snap.version
        )));
    }
    Ok(snap)
}

fn conflict_rel_path(rel: &RelPath) -> CoreResult<RelPath> {
    let s = rel.as_str();
    let candidate = if let Some(stem) = s.strip_suffix(".ydbase.yaml") {
        format!("{stem}.conflict.ydbase.yaml")
    } else if let Some((stem, ext)) = s.rsplit_once('.') {
        format!("{stem}.conflict.{ext}")
    } else {
        format!("{s}.conflict.md")
    };
    RelPath::parse(&candidate)
}

/// Merges `incoming_path` into `vault`, optionally using `base_path` for 3-way conflict resolution.
/// Divergent edits never overwrite local content; they produce a sibling `.conflict.<ext>` file.
pub fn merge_sync_snapshot(
    vault: &VaultManager,
    incoming_path: &Path,
    base_path: Option<&Path>,
) -> CoreResult<SyncMergeReport> {
    let incoming = load_snapshot(incoming_path)?;
    let base = match base_path {
        Some(p) => Some(load_snapshot(p)?),
        None => None,
    };

    let mut report = SyncMergeReport::default();

    for (raw_rel, entry) in &incoming.files {
        let Ok(rel) = RelPath::parse(raw_rel) else {
            report.skipped.push(raw_rel.clone());
            continue;
        };
        if !is_syncable_text(rel.as_str()) {
            report.skipped.push(raw_rel.clone());
            continue;
        }
        let actual_incoming_sha = blake3_hex(entry.content.as_bytes());
        if actual_incoming_sha != entry.sha {
            report.skipped.push(format!("{raw_rel} (sha mismatch)"));
            continue;
        }

        let abs = vault.resolve(&rel);
        if !abs.exists() {
            vault.write_text_atomic(&rel, &entry.content, None)?;
            report.created.push(rel.as_str().to_string());
            continue;
        }

        let (local_content, local_sha) = vault.read_text(&rel)?;
        if local_sha == actual_incoming_sha || local_content == entry.content {
            report.unchanged += 1;
            continue;
        }

        let base_sha = base
            .as_ref()
            .and_then(|b| b.files.get(raw_rel))
            .map(|e| e.sha.as_str());

        if let Some(bsha) = base_sha {
            if local_sha == bsha {
                // Only remote modified since base -> safe fast-forward.
                vault.write_text_atomic(&rel, &entry.content, Some(&local_sha))?;
                report.updated.push(rel.as_str().to_string());
                continue;
            }
            if actual_incoming_sha == bsha {
                // Only local modified since base -> keep local.
                report.unchanged += 1;
                continue;
            }
        }

        // Divergent edit: preserve local file untouched and write sibling conflict copy.
        let mut target = conflict_rel_path(&rel)?;
        let mut n = 2usize;
        while vault.resolve(&target).exists() && n < 100 {
            let base_c = target
                .as_str()
                .replace(".conflict.", &format!(".conflict-{n}."));
            target = RelPath::parse(&base_c)?;
            n += 1;
        }
        vault.write_text_atomic(&target, &entry.content, None)?;
        report.conflicts.push(target.as_str().to_string());
    }

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn snapshot_export_and_three_way_merge_preserves_conflicts() {
        let base_dir = tempdir().unwrap();
        let remote_dir = tempdir().unwrap();
        let local_dir = tempdir().unwrap();
        let snap_dir = tempdir().unwrap();

        fs::write(base_dir.path().join("Shared.md"), "v1\n").unwrap();
        fs::write(base_dir.path().join("Divergent.md"), "base\n").unwrap();

        let base_vm =
            VaultManager::open_with_cache_dir(base_dir.path(), base_dir.path().join(".c")).unwrap();
        let base_snap = snap_dir.path().join("base.json");
        export_sync_snapshot(&base_vm, &base_snap).unwrap();

        // Remote updates Shared, edits Divergent, adds RemoteOnly
        fs::write(remote_dir.path().join("Shared.md"), "v2-remote\n").unwrap();
        fs::write(remote_dir.path().join("Divergent.md"), "remote-edit\n").unwrap();
        fs::write(remote_dir.path().join("RemoteOnly.md"), "hello\n").unwrap();
        let remote_vm =
            VaultManager::open_with_cache_dir(remote_dir.path(), remote_dir.path().join(".c"))
                .unwrap();
        let incoming_snap = snap_dir.path().join("incoming.json");
        let mut snap = export_sync_snapshot(&remote_vm, &incoming_snap).unwrap();
        // Inject traversal entry to ensure merge rejects it.
        snap.files.insert(
            "../evil.md".into(),
            SyncFileEntry {
                sha: blake3_hex(b"bad"),
                size: 3,
                content: "bad".into(),
            },
        );
        fs::write(&incoming_snap, serde_json::to_string(&snap).unwrap()).unwrap();

        // Local leaves Shared at v1, edits Divergent differently
        fs::write(local_dir.path().join("Shared.md"), "v1\n").unwrap();
        fs::write(local_dir.path().join("Divergent.md"), "local-edit\n").unwrap();
        let local_vm =
            VaultManager::open_with_cache_dir(local_dir.path(), local_dir.path().join(".c"))
                .unwrap();

        let report = merge_sync_snapshot(&local_vm, &incoming_snap, Some(&base_snap)).unwrap();
        assert_eq!(report.created, vec!["RemoteOnly.md"]);
        assert_eq!(report.updated, vec!["Shared.md"]);
        assert_eq!(report.conflicts, vec!["Divergent.conflict.md"]);
        assert_eq!(report.skipped, vec!["../evil.md"]);
        assert_eq!(
            fs::read_to_string(local_dir.path().join("Shared.md")).unwrap(),
            "v2-remote\n"
        );
        assert_eq!(
            fs::read_to_string(local_dir.path().join("Divergent.md")).unwrap(),
            "local-edit\n"
        );
        assert_eq!(
            fs::read_to_string(local_dir.path().join("Divergent.conflict.md")).unwrap(),
            "remote-edit\n"
        );
        assert!(!local_dir.path().join("../evil.md").exists());
    }
}
