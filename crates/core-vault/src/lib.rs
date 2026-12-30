pub mod importer;
pub mod patcher;
pub mod plugins;
pub mod sync;
pub mod watcher;

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use core_model::{CoreError, CoreResult, PropertyValue, RelPath, Span, VaultId};
use directories::ProjectDirs;
use uuid::Uuid;
use walkdir::WalkDir;

pub use importer::{
    ImportKind, ImportPreview, ImportResult, execute_import, parse_csv, preview_import,
    strip_notion_id_suffix,
};
pub use patcher::{
    move_top_level_block, patch_columns_widths, patch_frontmatter_field, patch_rename_wikilink,
};
pub use plugins::{
    LoadedPlugins, PluginCommand, PluginManifest, PluginTemplate, load_vault_plugins,
};
pub use sync::{
    SYNC_SCHEMA_VERSION, SyncFileEntry, SyncMergeReport, SyncSnapshot, export_sync_snapshot,
    merge_sync_snapshot,
};
pub use watcher::{CallbackWatcher, EchoSuppressor, VaultEvent, VaultWatcher};

#[derive(Debug, Clone)]
pub struct DiscoveredFile {
    pub rel_path: RelPath,
    pub abs_path: PathBuf,
    pub mtime_ms: i64,
    pub size: u64,
}

#[derive(Debug, Clone)]
pub struct VaultManager {
    root: PathBuf,
    id: VaultId,
    cache_dir: PathBuf,
    suppressor: EchoSuppressor,
}

impl VaultManager {
    /// Opens an existing vault directory and stores derived cache files inside OS AppData
    /// keyed by the canonicalized vault path hash (zero pollution inside the user's vault).
    pub fn open(root: impl AsRef<Path>) -> CoreResult<Self> {
        let canonical = fs::canonicalize(root.as_ref())?;
        if !canonical.is_dir() {
            return Err(CoreError::InvalidPath(format!(
                "vault root is not a directory: {}",
                canonical.display()
            )));
        }
        let id = compute_vault_id(&canonical);
        let cache_dir = default_appdata_cache_dir(&id)?;
        fs::create_dir_all(&cache_dir)?;
        Ok(Self {
            root: canonical,
            id,
            cache_dir,
            suppressor: EchoSuppressor::new(),
        })
    }

    /// Opens a vault with an explicit cache directory (used for tests or portable mode).
    pub fn open_with_cache_dir(
        root: impl AsRef<Path>,
        cache_dir: impl AsRef<Path>,
    ) -> CoreResult<Self> {
        let canonical = fs::canonicalize(root.as_ref())?;
        if !canonical.is_dir() {
            return Err(CoreError::InvalidPath(format!(
                "vault root is not a directory: {}",
                canonical.display()
            )));
        }
        let id = compute_vault_id(&canonical);
        fs::create_dir_all(cache_dir.as_ref())?;
        Ok(Self {
            root: canonical,
            id,
            cache_dir: cache_dir.as_ref().to_path_buf(),
            suppressor: EchoSuppressor::new(),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn id(&self) -> &VaultId {
        &self.id
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    pub fn index_db_path(&self) -> PathBuf {
        self.cache_dir.join("index.db")
    }

    pub fn suppressor(&self) -> EchoSuppressor {
        self.suppressor.clone()
    }

    pub fn resolve(&self, rel: &RelPath) -> PathBuf {
        let mut p = self.root.clone();
        for seg in rel.as_str().split('/') {
            p.push(seg);
        }
        p
    }

    pub fn read_text(&self, rel: &RelPath) -> CoreResult<(String, String)> {
        let abs = self.resolve(rel);
        let bytes = fs::read(&abs).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                CoreError::NotFound(rel.to_string())
            } else {
                CoreError::Io(e)
            }
        })?;
        let sha = blake3_hex(&bytes);
        let text = String::from_utf8(bytes)
            .map_err(|e| CoreError::Parse(format!("non-UTF-8 file {rel}: {e}")))?;
        Ok((text, sha))
    }

    pub fn write_text_atomic(
        &self,
        rel: &RelPath,
        content: &str,
        expected_sha: Option<&str>,
    ) -> CoreResult<String> {
        let abs = self.resolve(rel);
        let new_sha = atomic_write_with_check(&abs, rel.as_str(), content, expected_sha)?;
        self.suppressor.record_write(rel, &new_sha);
        Ok(new_sha)
    }

    pub fn patch_frontmatter(
        &self,
        rel: &RelPath,
        key: &str,
        value: Option<&PropertyValue>,
        expected_sha: Option<&str>,
    ) -> CoreResult<(String, String)> {
        let (src, disk_sha) = self.read_text(rel)?;
        if let Some(exp) = expected_sha
            && exp != disk_sha
        {
            return Err(CoreError::Conflict {
                rel_path: rel.to_string(),
                expected_sha: exp.to_string(),
                disk_sha,
            });
        }
        let patched = patch_frontmatter_field(&src, key, value)?;
        let new_sha = if patched == src {
            disk_sha
        } else {
            self.write_text_atomic(rel, &patched, Some(&disk_sha))?
        };
        Ok((patched, new_sha))
    }

    pub fn patch_columns(
        &self,
        rel: &RelPath,
        block_span: Span,
        widths: &[u16],
        expected_sha: Option<&str>,
    ) -> CoreResult<(String, String)> {
        let (src, disk_sha) = self.read_text(rel)?;
        if let Some(exp) = expected_sha
            && exp != disk_sha
        {
            return Err(CoreError::Conflict {
                rel_path: rel.to_string(),
                expected_sha: exp.to_string(),
                disk_sha,
            });
        }
        let patched = patch_columns_widths(&src, block_span, widths)?;
        let new_sha = self.write_text_atomic(rel, &patched, Some(&disk_sha))?;
        Ok((patched, new_sha))
    }

    pub fn rename_file(&self, from: &RelPath, to: &RelPath) -> CoreResult<()> {
        let src = self.resolve(from);
        let dst = self.resolve(to);
        if !src.exists() {
            return Err(CoreError::NotFound(from.to_string()));
        }
        if dst.exists() {
            return Err(CoreError::Validation(format!(
                "destination already exists: {to}"
            )));
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(src, dst)?;
        Ok(())
    }

    pub fn scan_files(&self) -> CoreResult<Vec<DiscoveredFile>> {
        let mut files = Vec::new();
        for entry in WalkDir::new(&self.root)
            .follow_links(false)
            .into_iter()
            .filter_entry(|e| !should_skip_dir_entry(e.path(), &self.root))
        {
            let entry = entry.map_err(|e| CoreError::Io(e.into()))?;
            if !entry.file_type().is_file() {
                continue;
            }
            let Ok(rel) = to_rel_path(&self.root, entry.path()) else {
                continue;
            };
            if is_ignored_path(&rel) || (!rel.is_markdown() && !rel.is_database()) {
                continue;
            }
            let meta = entry.metadata().map_err(|e| CoreError::Io(e.into()))?;
            files.push(DiscoveredFile {
                rel_path: rel,
                abs_path: entry.path().to_path_buf(),
                mtime_ms: mtime_to_ms(meta.modified().ok()),
                size: meta.len(),
            });
        }
        files.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
        Ok(files)
    }

    pub fn start_watcher(&self) -> CoreResult<VaultWatcher> {
        VaultWatcher::start(self.root.clone(), self.suppressor.clone())
    }
}

pub fn atomic_write_with_check(
    abs_path: &Path,
    rel_label: &str,
    content: &str,
    expected_sha: Option<&str>,
) -> CoreResult<String> {
    if let Some(exp) = expected_sha
        && abs_path.exists()
    {
        let existing = fs::read(abs_path)?;
        let disk_sha = blake3_hex(&existing);
        if disk_sha != exp {
            return Err(CoreError::Conflict {
                rel_path: rel_label.to_string(),
                expected_sha: exp.to_string(),
                disk_sha,
            });
        }
    }

    let parent = abs_path
        .parent()
        .ok_or_else(|| CoreError::InvalidPath(abs_path.display().to_string()))?;
    fs::create_dir_all(parent)?;

    let bytes = content.as_bytes();
    let new_sha = blake3_hex(bytes);
    let tmp_path = parent.join(format!(".yundian-tmp-{}", Uuid::new_v4()));

    let write_res = (|| -> std::io::Result<()> {
        let mut f = File::create(&tmp_path)?;
        f.write_all(bytes)?;
        f.flush()?;
        f.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(CoreError::Io(err));
    }

    // Retry briefly on Windows where indexers/AV scanners may transiently hold handles.
    let mut last_err = None;
    for attempt in 0..5 {
        match fs::rename(&tmp_path, abs_path) {
            Ok(()) => return Ok(new_sha),
            Err(err) => {
                last_err = Some(err);
                if attempt < 4 {
                    thread::sleep(Duration::from_millis(20 * (attempt + 1)));
                }
            }
        }
    }
    let _ = fs::remove_file(&tmp_path);
    Err(CoreError::Io(last_err.unwrap()))
}

pub fn blake3_hex(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

pub fn compute_vault_id(canonical_root: &Path) -> VaultId {
    let norm = canonical_root
        .to_string_lossy()
        .replace('\\', "/")
        .to_lowercase();
    let hex = blake3::hash(norm.as_bytes()).to_hex().to_string();
    VaultId(hex[..16].to_string())
}

fn default_appdata_cache_dir(vault_id: &VaultId) -> CoreResult<PathBuf> {
    let proj = ProjectDirs::from("app", "yundian", "yundian")
        .ok_or_else(|| CoreError::Io(std::io::Error::other("failed to locate OS AppData dir")))?;
    Ok(proj.data_local_dir().join("vaults").join(&vault_id.0))
}

pub(crate) fn to_rel_path(root: &Path, abs: &Path) -> CoreResult<RelPath> {
    let stripped = abs
        .strip_prefix(root)
        .map_err(|_| CoreError::InvalidPath(format!("path outside vault: {}", abs.display())))?;
    let raw = stripped.to_string_lossy();
    RelPath::parse(&raw)
}

pub(crate) fn is_ignored_path(rel: &RelPath) -> bool {
    for seg in rel.as_str().split('/') {
        if seg.starts_with(".yundian-tmp-")
            || matches!(
                seg,
                ".git" | ".yundian" | ".yundian-trash" | ".obsidian" | "node_modules"
            )
        {
            return true;
        }
    }
    false
}

fn should_skip_dir_entry(path: &Path, root: &Path) -> bool {
    if path == root {
        return false;
    }
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|name| {
            matches!(
                name,
                ".git" | ".yundian" | ".yundian-trash" | ".obsidian" | "node_modules"
            ) || name.starts_with(".yundian-tmp-")
        })
}

fn mtime_to_ms(time: Option<SystemTime>) -> i64 {
    time.and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn atomic_write_conflict_detection_and_echo_suppression() {
        let dir = tempdir().unwrap();
        let cache = tempdir().unwrap();
        let vault = VaultManager::open_with_cache_dir(dir.path(), cache.path()).unwrap();
        let rel = RelPath::parse("notes/hello.md").unwrap();

        let sha1 = vault.write_text_atomic(&rel, "# Hello\n", None).unwrap();
        assert!(vault.suppressor().is_echo(&rel, &sha1));
        assert!(!vault.suppressor().is_echo(&rel, &sha1));

        let err = vault
            .write_text_atomic(&rel, "# Bad\n", Some("deadbeef"))
            .unwrap_err();
        assert!(matches!(err, CoreError::Conflict { .. }));

        let (patched, sha2) = vault
            .patch_frontmatter(
                &rel,
                "status",
                Some(&PropertyValue::Text("doing".into())),
                Some(&sha1),
            )
            .unwrap();
        assert_ne!(sha1, sha2);
        assert!(patched.contains("status: doing"));
        assert!(patched.ends_with("# Hello\n"));
    }

    #[test]
    fn rejects_path_traversal() {
        assert!(RelPath::parse("../secret.md").is_err());
        assert!(RelPath::parse("C:/Windows/win.ini").is_err());
        assert!(RelPath::parse("/etc/passwd").is_err());
        assert_eq!(RelPath::parse("a\\b\\./c.md").unwrap().as_str(), "a/b/c.md");
    }
}
