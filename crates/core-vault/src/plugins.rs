//! Declarative, zero-eval plugin manifest loader reading `<vault>/.yundian/plugins/*.json`.
//! Plugins can only contribute static Markdown templates and snippet macros; no code execution occurs.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

const MAX_PLUGIN_FILES: usize = 64;
const MAX_PLUGIN_BYTES: u64 = 64 * 1024;
const MAX_ITEMS_PER_PLUGIN: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginTemplate {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginCommand {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub description: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    #[serde(default = "default_version")]
    pub version: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub templates: Vec<PluginTemplate>,
    #[serde(default)]
    pub commands: Vec<PluginCommand>,
}

fn default_version() -> String {
    "0.1.0".into()
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoadedPlugins {
    pub plugins: Vec<PluginManifest>,
    pub warnings: Vec<String>,
}

fn is_valid_id(id: &str) -> bool {
    let t = id.trim();
    !t.is_empty()
        && t.len() <= 64
        && t.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// Loads all valid declarative plugin manifests under `<vault_root>/.yundian/plugins/*.json`.
pub fn load_vault_plugins(vault_root: &Path) -> LoadedPlugins {
    let dir = vault_root.join(".yundian").join("plugins");
    let mut out = LoadedPlugins::default();
    if !dir.is_dir() {
        return out;
    }

    let entries = match fs::read_dir(&dir) {
        Ok(rd) => rd,
        Err(e) => {
            out.warnings
                .push(format!("无法读取插件目录 {}：{e}", dir.display()));
            return out;
        }
    };

    let mut paths = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
            && let Ok(meta) = fs::symlink_metadata(&p)
            && meta.file_type().is_file()
        {
            paths.push(p);
        }
    }
    paths.sort();

    for p in paths.into_iter().take(MAX_PLUGIN_FILES) {
        let fname = p
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let meta = match fs::metadata(&p) {
            Ok(m) => m,
            Err(e) => {
                out.warnings.push(format!("跳过插件 {fname}：{e}"));
                continue;
            }
        };
        if meta.len() > MAX_PLUGIN_BYTES {
            out.warnings
                .push(format!("跳过超大插件清单 {fname} (>64KB)"));
            continue;
        }
        let raw = match fs::read_to_string(&p) {
            Ok(s) => s,
            Err(e) => {
                out.warnings.push(format!("跳过非 UTF-8 插件 {fname}：{e}"));
                continue;
            }
        };
        let mut manifest: PluginManifest = match serde_json::from_str(&raw) {
            Ok(m) => m,
            Err(e) => {
                out.warnings.push(format!("插件清单解析失败 {fname}：{e}"));
                continue;
            }
        };
        if !is_valid_id(&manifest.id) || manifest.name.trim().is_empty() {
            out.warnings
                .push(format!("插件清单缺少合法 id/name：{fname}"));
            continue;
        }
        manifest
            .templates
            .retain(|t| is_valid_id(&t.id) && !t.label.trim().is_empty());
        manifest.templates.truncate(MAX_ITEMS_PER_PLUGIN);
        manifest
            .commands
            .retain(|c| is_valid_id(&c.id) && !c.label.trim().is_empty());
        manifest.commands.truncate(MAX_ITEMS_PER_PLUGIN);
        out.plugins.push(manifest);
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn loads_valid_declarative_plugins_and_skips_bad_or_oversized_files() {
        let dir = tempdir().unwrap();
        let pdir = dir.path().join(".yundian").join("plugins");
        fs::create_dir_all(&pdir).unwrap();

        fs::write(
            pdir.join("meeting.json"),
            r###"{
                "id": "meeting-pack",
                "name": "会议模板包",
                "version": "1.0.0",
                "templates": [
                    { "id": "standup", "label": "站会记录", "snippet": "## 站会\n- 昨日\n- 今日\n" }
                ],
                "commands": [
                    { "id": "todo-box", "label": "插入待办块", "snippet": "- [ ] 跟进项\n" }
                ]
            }"###,
        )
        .unwrap();
        fs::write(pdir.join("broken.json"), "{ invalid json").unwrap();
        fs::write(pdir.join("bad_id.json"), r#"{"id":"../evil","name":"X"}"#).unwrap();
        fs::write(pdir.join("huge.json"), "x".repeat(70_000)).unwrap();

        let loaded = load_vault_plugins(dir.path());
        assert_eq!(loaded.plugins.len(), 1);
        assert_eq!(loaded.plugins[0].id, "meeting-pack");
        assert_eq!(loaded.plugins[0].templates.len(), 1);
        assert_eq!(loaded.plugins[0].commands.len(), 1);
        assert_eq!(loaded.warnings.len(), 3);
    }
}
