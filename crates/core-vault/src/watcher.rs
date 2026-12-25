use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use core_model::{CoreError, CoreResult, RelPath};
use notify_debouncer_mini::notify::RecursiveMode;
use notify_debouncer_mini::{DebounceEventResult, DebouncedEventBatch, Debouncer, new_debouncer};

use crate::{blake3_hex, is_ignored_path, to_rel_path};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VaultEvent {
    Upsert(RelPath),
    Remove(RelPath),
    Rescan,
}

/// Tracks recent internal writes by `(rel_path, content_sha)` so filesystem watcher
/// events caused by our own atomic writes are suppressed without hiding external edits.
#[derive(Debug, Clone, Default)]
pub struct EchoSuppressor {
    inner: Arc<Mutex<HashMap<(RelPath, String), Instant>>>,
}

impl EchoSuppressor {
    const TTL: Duration = Duration::from_secs(3);

    pub fn new() -> Self {
        Self::default()
    }

    pub fn record_write(&self, rel: &RelPath, content_sha: &str) {
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        map.retain(|_, exp| *exp > now);
        map.insert((rel.clone(), content_sha.to_string()), now + Self::TTL);
    }

    pub fn is_echo(&self, rel: &RelPath, content_sha: &str) -> bool {
        let mut map = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        map.retain(|_, exp| *exp > now);
        map.remove(&(rel.clone(), content_sha.to_string()))
            .is_some()
    }
}

pub struct VaultWatcher {
    _debouncer: Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>,
    pub rx: mpsc::Receiver<VaultEvent>,
}

/// Handle holding a live callback-based watcher; dropping it cleanly stops OS monitoring.
pub struct CallbackWatcher {
    _debouncer: Debouncer<notify_debouncer_mini::notify::RecommendedWatcher>,
}

impl VaultWatcher {
    pub fn start(root: PathBuf, suppressor: EchoSuppressor) -> CoreResult<Self> {
        let (tx, rx) = mpsc::channel();
        let cb = Self::start_with_callback(root, suppressor, move |ev| {
            let _ = tx.send(ev);
        })?;
        Ok(Self {
            _debouncer: cb._debouncer,
            rx,
        })
    }

    pub fn start_with_callback<F>(
        root: PathBuf,
        suppressor: EchoSuppressor,
        on_event: F,
    ) -> CoreResult<CallbackWatcher>
    where
        F: Fn(VaultEvent) + Send + 'static,
    {
        let root_for_cb = root.clone();

        let mut debouncer = new_debouncer(
            Duration::from_millis(200),
            move |res: DebounceEventResult| match res {
                Ok(DebouncedEventBatch::Events(events)) => {
                    for ev in events {
                        if let Some(ve) = classify_fs_event(&root_for_cb, &ev.path, &suppressor) {
                            on_event(ve);
                        }
                    }
                }
                Ok(DebouncedEventBatch::Rescan) => {
                    on_event(VaultEvent::Rescan);
                }
                Ok(_) | Err(_) => {}
            },
        )
        .map_err(|e| CoreError::Watch(e.to_string()))?;

        debouncer
            .watcher()
            .watch(&root, RecursiveMode::Recursive)
            .map_err(|e| CoreError::Watch(e.to_string()))?;

        Ok(CallbackWatcher {
            _debouncer: debouncer,
        })
    }
}

fn classify_fs_event(
    root: &Path,
    abs_path: &Path,
    suppressor: &EchoSuppressor,
) -> Option<VaultEvent> {
    let rel = to_rel_path(root, abs_path).ok()?;
    if is_ignored_path(&rel) || (!rel.is_markdown() && !rel.is_database()) {
        return None;
    }

    if abs_path.exists() {
        let bytes = std::fs::read(abs_path).ok()?;
        let sha = blake3_hex(&bytes);
        if suppressor.is_echo(&rel, &sha) {
            return None;
        }
        Some(VaultEvent::Upsert(rel))
    } else {
        Some(VaultEvent::Remove(rel))
    }
}
