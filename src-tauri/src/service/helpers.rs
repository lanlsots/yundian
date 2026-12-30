use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use core_vault::VaultManager;
use directories::ProjectDirs;

use super::{ApiError, ApiResult, AppSettings, FileAssocStatusDto, TreeNode};
use core_model::RelPath;

pub(super) trait StrExt {
    fn if_empty<'a>(&'a self, fallback: &'a str) -> &'a str;
}
impl StrExt for str {
    fn if_empty<'a>(&'a self, fallback: &'a str) -> &'a str {
        if self.is_empty() { fallback } else { self }
    }
}

pub fn validate_safe_rel_path(manager: &VaultManager, raw: &str) -> ApiResult<RelPath> {
    let rel = RelPath::parse(raw).map_err(ApiError::from_core)?;
    for seg in rel.as_str().split('/') {
        if seg.ends_with('.') || seg.ends_with(' ') {
            return Err(ApiError::simple(
                "invalid_path",
                format!("文件名不能以空格或句点结尾：{seg}"),
            ));
        }
        if seg
            .chars()
            .any(|c| matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*'))
        {
            return Err(ApiError::simple(
                "invalid_path",
                format!("路径包含 Windows 非法字符：{seg}"),
            ));
        }
        let stem = seg.split('.').next().unwrap_or(seg).to_ascii_uppercase();
        if matches!(
            stem.as_str(),
            "CON"
                | "PRN"
                | "AUX"
                | "NUL"
                | "COM1"
                | "COM2"
                | "COM3"
                | "COM4"
                | "COM5"
                | "COM6"
                | "COM7"
                | "COM8"
                | "COM9"
                | "LPT1"
                | "LPT2"
                | "LPT3"
                | "LPT4"
                | "LPT5"
                | "LPT6"
                | "LPT7"
                | "LPT8"
                | "LPT9"
        ) {
            return Err(ApiError::simple(
                "invalid_path",
                format!("不能使用 Windows 保留设备名：{seg}"),
            ));
        }
    }

    // Reject symlinks escaping the vault root.
    let abs = manager.resolve(&rel);
    if let Ok(canon) = fs::canonicalize(&abs) {
        if !canon.starts_with(manager.root()) {
            return Err(ApiError::simple(
                "invalid_path",
                "符号链接目标超出 Vault 根目录，已拒绝访问",
            ));
        }
    } else if let Some(parent) = abs.parent() {
        let mut cur = parent;
        while !cur.exists() {
            match cur.parent() {
                Some(p) => cur = p,
                None => break,
            }
        }
        if let Ok(canon_parent) = fs::canonicalize(cur)
            && !canon_parent.starts_with(manager.root())
        {
            return Err(ApiError::simple(
                "invalid_path",
                "父目录路径超出 Vault 根目录，已拒绝访问",
            ));
        }
    }
    Ok(rel)
}

pub fn sanitize_filename(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() {
        "未命名记录".into()
    } else {
        trimmed.into()
    }
}

pub fn is_safe_external_url(url: &str) -> bool {
    let lower = url.trim().to_ascii_lowercase();
    lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:")
}

pub(super) fn sort_tree_nodes(nodes: &mut [TreeNode]) {
    nodes.sort_by(|a, b| {
        let rank = |k: &str| match k {
            "folder" => 0,
            "database" => 1,
            _ => 2,
        };
        rank(&a.kind)
            .cmp(&rank(&b.kind))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

pub(super) fn no_vault_err() -> ApiError {
    ApiError::simple("no_vault", "尚未打开任何 Vault")
}

pub(super) fn default_settings_path() -> PathBuf {
    ProjectDirs::from("app", "yundian", "yundian")
        .map(|p| p.config_dir().join("settings.json"))
        .unwrap_or_else(|| PathBuf::from("yundian-settings.json"))
}

pub(super) fn load_settings(path: &Path) -> AppSettings {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub(super) fn save_settings(path: &Path, settings: &AppSettings) -> ApiResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| ApiError::simple("io", e.to_string()))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| ApiError::simple("io", e.to_string()))?;
    fs::write(path, json).map_err(|e| ApiError::simple("io", e.to_string()))
}

pub(super) fn validate_trash_filename(name: &str) -> ApiResult<String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed == ".manifest.json"
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err(ApiError::simple("validation", "非法的回收站文件名"));
    }
    Ok(trimmed.to_string())
}

pub(super) fn strip_trash_timestamp(name: &str) -> String {
    if let Some((prefix, rest)) = name.split_once('_')
        && !prefix.is_empty()
        && prefix.bytes().all(|b| b.is_ascii_digit())
        && !rest.is_empty()
    {
        return rest.to_string();
    }
    name.to_string()
}

pub(super) fn load_trash_manifest(trash_dir: &Path) -> BTreeMap<String, String> {
    fs::read_to_string(trash_dir.join(".manifest.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub(super) fn save_trash_manifest(
    trash_dir: &Path,
    manifest: &BTreeMap<String, String>,
) -> ApiResult<()> {
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| ApiError::simple("io", e.to_string()))?;
    fs::write(trash_dir.join(".manifest.json"), json)
        .map_err(|e| ApiError::simple("io", e.to_string()))
}

pub(super) fn is_protected_folder(rel: &RelPath) -> bool {
    rel.as_str().split('/').any(|seg| {
        matches!(
            seg,
            ".git" | ".yundian" | ".yundian-trash" | ".obsidian" | "node_modules"
        ) || seg.starts_with(".yundian-tmp-")
    })
}

pub(super) fn remap_folder_prefix(
    path: &str,
    old_folder: &str,
    new_folder: &str,
) -> Option<String> {
    let p_segs: Vec<&str> = path.split('/').collect();
    let o_segs: Vec<&str> = old_folder.split('/').collect();
    if p_segs.len() < o_segs.len() {
        return None;
    }
    let prefix_matches = o_segs
        .iter()
        .zip(p_segs.iter())
        .all(|(o, p)| o.to_lowercase() == p.to_lowercase());
    if !prefix_matches {
        return None;
    }
    if p_segs.len() == o_segs.len() {
        Some(new_folder.to_string())
    } else {
        let rest = p_segs[o_segs.len()..].join("/");
        Some(format!("{new_folder}/{rest}"))
    }
}

pub(super) fn dir_size_bytes(dir: &Path) -> u64 {
    walkdir::WalkDir::new(dir)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok().map(|m| m.len()))
        .sum()
}

pub(super) fn pick_non_conflicting_rel_path(
    vault: &VaultManager,
    preferred: &str,
    is_dir: bool,
) -> ApiResult<RelPath> {
    let base_rel = validate_safe_rel_path(vault, preferred)?;
    if !vault.resolve(&base_rel).exists() {
        return Ok(base_rel);
    }
    let full = base_rel.as_str();
    let (parent, file_name) = match full.rsplit_once('/') {
        Some((p, f)) => (Some(p), f),
        None => (None, full),
    };
    let (stem, ext) = if is_dir {
        (file_name, "")
    } else if let Some(stripped) = file_name.strip_suffix(".ydbase.yaml") {
        (stripped, ".ydbase.yaml")
    } else if let Some((s, _)) = file_name.rsplit_once('.') {
        (s, &file_name[s.len()..])
    } else {
        (file_name, "")
    };
    for i in 1..=999 {
        let suffix = if i == 1 {
            " (recovered)".to_string()
        } else {
            format!(" (recovered {i})")
        };
        let candidate = match parent {
            Some(p) => format!("{p}/{stem}{suffix}{ext}"),
            None => format!("{stem}{suffix}{ext}"),
        };
        let rel = validate_safe_rel_path(vault, &candidate)?;
        if !vault.resolve(&rel).exists() {
            return Ok(rel);
        }
    }
    Err(ApiError::simple("io", "无法生成不冲突的恢复文件名"))
}

pub(super) fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

pub(super) fn is_image_path(path: &Path) -> bool {
    path.extension().is_some_and(|e| {
        matches!(
            e.to_ascii_lowercase().to_str(),
            Some("png" | "jpg" | "jpeg" | "gif" | "webp")
        )
    })
}

pub(super) fn strip_verbatim_prefix(path: &Path) -> String {
    let s = path.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

#[cfg(windows)]
pub(super) fn query_file_assoc_status() -> FileAssocStatusDto {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let exe_path = std::env::current_exe()
        .map(|p| strip_verbatim_prefix(&p))
        .unwrap_or_default();
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let expected_cmd = format!("\"{exe_path}\" \"%1\"");
    let registered = hkcu
        .open_subkey(r"Software\Classes\Yundian.Markdown\shell\open\command")
        .and_then(|k| k.get_value::<String, _>(""))
        .is_ok_and(|cmd| cmd.eq_ignore_ascii_case(&expected_cmd));

    let current_prog_id = hkcu
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.md\UserChoice")
        .and_then(|k| k.get_value::<String, _>("ProgId"))
        .ok()
        .or_else(|| {
            hkcu.open_subkey(r"Software\Classes\.md")
                .and_then(|k| k.get_value::<String, _>(""))
                .ok()
                .filter(|s| !s.is_empty())
        });

    let is_default_md = current_prog_id
        .as_deref()
        .is_some_and(|p| p.eq_ignore_ascii_case("Yundian.Markdown"));

    FileAssocStatusDto {
        supported: true,
        registered,
        is_default_md,
        current_prog_id,
        exe_path,
    }
}

#[cfg(not(windows))]
pub(super) fn query_file_assoc_status() -> FileAssocStatusDto {
    FileAssocStatusDto {
        supported: false,
        registered: false,
        is_default_md: false,
        current_prog_id: None,
        exe_path: String::new(),
    }
}

#[cfg(windows)]
pub(super) fn register_file_assoc_hkcu() -> ApiResult<()> {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let exe_path = std::env::current_exe()
        .map(|p| strip_verbatim_prefix(&p))
        .map_err(|e| ApiError::simple("io", e.to_string()))?;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);

    let (prog, _) = hkcu
        .create_subkey(r"Software\Classes\Yundian.Markdown")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    prog.set_value("", &"Markdown 文档")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (icon, _) = hkcu
        .create_subkey(r"Software\Classes\Yundian.Markdown\DefaultIcon")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    icon.set_value("", &format!("\"{exe_path}\",0"))
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (cmd, _) = hkcu
        .create_subkey(r"Software\Classes\Yundian.Markdown\shell\open\command")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    cmd.set_value("", &format!("\"{exe_path}\" \"%1\""))
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    for ext in [".md", ".markdown"] {
        let (owp, _) = hkcu
            .create_subkey(format!(r"Software\Classes\{ext}\OpenWithProgids"))
            .map_err(|e| ApiError::simple("registry", e.to_string()))?;
        owp.set_value("Yundian.Markdown", &"")
            .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    }

    let (caps, _) = hkcu
        .create_subkey(r"Software\Yundian\Capabilities")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    caps.set_value("ApplicationName", &"Yundian（云点）")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    caps.set_value(
        "ApplicationDescription",
        &"本地优先 Markdown 与知识库编辑器",
    )
    .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (fa, _) = hkcu
        .create_subkey(r"Software\Yundian\Capabilities\FileAssociations")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    fa.set_value(".md", &"Yundian.Markdown")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    fa.set_value(".markdown", &"Yundian.Markdown")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    let (reg_apps, _) = hkcu
        .create_subkey(r"Software\RegisteredApplications")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;
    reg_apps
        .set_value("Yundian", &r"Software\Yundian\Capabilities")
        .map_err(|e| ApiError::simple("registry", e.to_string()))?;

    Ok(())
}

#[cfg(not(windows))]
pub(super) fn register_file_assoc_hkcu() -> ApiResult<()> {
    Err(ApiError::simple(
        "unsupported",
        "当前平台暂不支持自动注册文件关联",
    ))
}
