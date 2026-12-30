//! Chrome / Edge Native Messaging host for the Yundian Web Clipper extension.
//! Communicates over stdio using 4-byte little-endian length-prefixed JSON frames (zero open TCP ports).

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use base64::Engine;
use core_index::IndexStore;
use core_model::{CoreError, CoreResult, RelPath};
use core_vault::VaultManager;
use directories::ProjectDirs;
use serde::Deserialize;
use serde_json::{Value, json};

pub const NATIVE_HOST_NAME: &str = "com.yundian.clipper";
const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const MAX_IMAGES_PER_CLIP: usize = 200;

#[derive(Debug, Deserialize)]
struct ClipImage {
    rel_path: String,
    #[serde(default)]
    data_base64: String,
}

#[derive(Debug, Deserialize)]
struct SaveClipRequest {
    #[serde(default)]
    vault_path: Option<String>,
    #[serde(default = "default_folder")]
    folder: String,
    file_name: String,
    markdown: String,
    #[serde(default)]
    images: Vec<ClipImage>,
    #[serde(default = "default_true")]
    open_in_app: bool,
}

fn default_folder() -> String {
    "Clippings".into()
}

fn default_true() -> bool {
    true
}

fn is_allowed_image_ext(rel: &str) -> bool {
    Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| {
            matches!(
                e.to_ascii_lowercase().as_str(),
                "png" | "jpg" | "jpeg" | "gif" | "webp"
            )
        })
}

fn is_valid_extension_id(id: &str) -> bool {
    let t = id.trim();
    t.len() == 32 && t.bytes().all(|b| (b'a'..=b'p').contains(&b))
}

fn default_settings_path() -> Option<PathBuf> {
    ProjectDirs::from("app", "yundian", "yundian").map(|p| p.config_dir().join("settings.json"))
}

fn read_last_vault_path() -> Option<String> {
    let p = default_settings_path()?;
    let raw = fs::read_to_string(p).ok()?;
    let val: Value = serde_json::from_str(&raw).ok()?;
    val.get("last_vault_path")
        .and_then(Value::as_str)
        .map(|s| s.trim())
        .map(|s| s.strip_prefix(r"\\?\").unwrap_or(s).to_string())
        .filter(|s| !s.is_empty())
}

fn find_desktop_exe() -> Option<PathBuf> {
    let cur = std::env::current_exe().ok()?;
    let dir = cur.parent()?;
    let candidates = if cfg!(windows) {
        vec![
            dir.join("yundian-desktop.exe"),
            dir.join("Yundian.exe"),
            dir.join("yundian.exe"),
        ]
    } else {
        vec![dir.join("yundian-desktop"), dir.join("yundian")]
    };
    candidates.into_iter().find(|p| p.is_file())
}

fn strip_verbatim(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    s.strip_prefix(r"\\?\").unwrap_or(&s).to_string()
}

fn sanitize_note_stem(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_end_matches(".md")
        .trim_end_matches(".markdown");
    let cleaned: String = trimmed
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1f' => '_',
            _ => c,
        })
        .collect();
    let compact = cleaned.trim().trim_matches('.').trim();
    let limited: String = compact.chars().take(80).collect();
    if limited.is_empty() {
        "Web Clip".into()
    } else {
        limited
    }
}

fn allocate_unique_note_rel(
    vault: &VaultManager,
    folder_rel: &str,
    stem: &str,
) -> CoreResult<RelPath> {
    let safe_stem = sanitize_note_stem(stem);
    let prefix = if folder_rel.is_empty() {
        String::new()
    } else {
        format!("{folder_rel}/")
    };
    let first = RelPath::parse(&format!("{prefix}{safe_stem}.md"))?;
    if !vault.resolve(&first).exists() {
        return Ok(first);
    }
    for n in 2..=999 {
        let cand = RelPath::parse(&format!("{prefix}{safe_stem} ({n}).md"))?;
        if !vault.resolve(&cand).exists() {
            return Ok(cand);
        }
    }
    Err(CoreError::Validation("同名剪藏文件过多，请更换标题".into()))
}

fn read_frame<R: Read>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }
    let len = u32::from_le_bytes(len_buf) as usize;
    if len == 0 || len > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("invalid native messaging frame length: {len}"),
        ));
    }
    let mut payload = vec![0u8; len];
    reader.read_exact(&mut payload)?;
    Ok(Some(payload))
}

fn write_frame<W: Write>(writer: &mut W, value: &Value) -> io::Result<()> {
    let encoded = serde_json::to_vec(value)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e.to_string()))?;
    if encoded.len() > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "response frame exceeds 32 MB limit",
        ));
    }
    let len = (encoded.len() as u32).to_le_bytes();
    writer.write_all(&len)?;
    writer.write_all(&encoded)?;
    writer.flush()
}

pub fn execute_save_clip(req_val: &Value) -> CoreResult<Value> {
    let req: SaveClipRequest = serde_json::from_value(req_val.clone())
        .map_err(|e| CoreError::Validation(format!("无效的 save_clip 参数：{e}")))?;

    if req.images.len() > MAX_IMAGES_PER_CLIP {
        return Err(CoreError::Validation(format!(
            "单篇剪藏图片数量超过 {MAX_IMAGES_PER_CLIP} 上限"
        )));
    }

    let vault_root_str = req
        .vault_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .or_else(read_last_vault_path)
        .ok_or_else(|| {
            CoreError::Validation("未指定 Vault 目录，且未找到 Yundian 最近打开的知识库".into())
        })?;
    let vault_root = PathBuf::from(&vault_root_str);
    if !vault_root.is_dir() {
        return Err(CoreError::NotFound(format!(
            "Vault 目录不存在：{}",
            vault_root.display()
        )));
    }

    let folder_trimmed = req.folder.trim().trim_matches('/').trim_matches('\\');
    let folder_rel = if folder_trimmed.is_empty() {
        String::new()
    } else {
        RelPath::parse(folder_trimmed)?.as_str().to_string()
    };

    let vault = VaultManager::open(&vault_root)?;
    let note_rel = allocate_unique_note_rel(&vault, &folder_rel, &req.file_name)?;

    let mut images_saved = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    for img in &req.images {
        let img_rel_raw = img
            .rel_path
            .trim()
            .replace('\\', "/")
            .trim_start_matches("./")
            .to_string();
        if !is_allowed_image_ext(&img_rel_raw) {
            warnings.push(format!("跳过不支持的图片格式：{img_rel_raw}"));
            continue;
        }
        let full_img_rel_str = if folder_rel.is_empty() {
            img_rel_raw.clone()
        } else {
            format!("{folder_rel}/{img_rel_raw}")
        };
        let Ok(img_rel) = RelPath::parse(&full_img_rel_str) else {
            warnings.push(format!("跳过非法图片路径：{img_rel_raw}"));
            continue;
        };
        let b64 = img
            .data_base64
            .split_once(',')
            .map_or(img.data_base64.as_str(), |(_, payload)| payload)
            .trim();
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) else {
            warnings.push(format!("跳过无效 base64 图片：{img_rel_raw}"));
            continue;
        };
        if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
            warnings.push(format!("跳过空或超大图片 (>20MB)：{img_rel_raw}"));
            continue;
        }
        let abs_img = vault.resolve(&img_rel);
        if let Some(parent) = abs_img.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&abs_img, &bytes)?;
        images_saved += 1;
    }

    vault.write_text_atomic(&note_rel, &req.markdown, None)?;
    if let Ok(mut store) = IndexStore::open(&vault.index_db_path()) {
        let _ = store.sync_vault(&vault);
    }

    let abs_note = vault.resolve(&note_rel);
    let abs_note_str = strip_verbatim(&abs_note);
    let mut opened = false;
    if req.open_in_app
        && let Some(desktop_exe) = find_desktop_exe()
    {
        opened = Command::new(desktop_exe)
            .arg(&abs_note_str)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok();
    }

    Ok(json!({
        "ok": true,
        "vault_path": strip_verbatim(&vault_root),
        "rel_path": note_rel.as_str(),
        "abs_path": abs_note_str,
        "images_saved": images_saved,
        "opened_in_app": opened,
        "warnings": warnings,
    }))
}

pub fn handle_native_message(msg: &Value) -> Value {
    let op = msg.get("op").and_then(Value::as_str).unwrap_or("");
    match op {
        "ping" => json!({
            "ok": true,
            "host": NATIVE_HOST_NAME,
            "version": env!("CARGO_PKG_VERSION"),
            "last_vault_path": read_last_vault_path(),
            "desktop_exe": find_desktop_exe().map(|p| strip_verbatim(&p)),
        }),
        "save_clip" => match execute_save_clip(msg) {
            Ok(res) => res,
            Err(e) => json!({
                "ok": false,
                "error": e.to_string(),
            }),
        },
        other => json!({
            "ok": false,
            "error": format!("Unsupported native host op: {other}"),
        }),
    }
}

pub fn run_native_host_stdio() -> Result<(), String> {
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    while let Some(raw) = read_frame(&mut stdin).map_err(|e| e.to_string())? {
        let resp = match serde_json::from_slice::<Value>(&raw) {
            Ok(msg) => handle_native_message(&msg),
            Err(e) => json!({ "ok": false, "error": format!("Invalid JSON frame: {e}") }),
        };
        write_frame(&mut stdout, &resp).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Writes the Chrome/Edge NativeMessagingHosts manifest JSON and registers it under HKCU (Windows).
pub fn install_clipper_host(extension_id: &str) -> Result<Value, String> {
    let ext_id = extension_id.trim().to_ascii_lowercase();
    if !is_valid_extension_id(&ext_id) {
        return Err(
            "扩展 ID 格式无效：必须是 32 位 a-p 小写字母（可在 chrome://extensions 查看）".into(),
        );
    }
    let exe_path = std::env::current_exe().map_err(|e| e.to_string())?;
    let host_dir = ProjectDirs::from("app", "yundian", "yundian")
        .map(|p| p.config_dir().join("native-host"))
        .ok_or_else(|| "无法定位用户配置目录".to_string())?;
    fs::create_dir_all(&host_dir).map_err(|e| e.to_string())?;
    let manifest_path = host_dir.join(format!("{NATIVE_HOST_NAME}.json"));

    let manifest = json!({
        "name": NATIVE_HOST_NAME,
        "description": "Yundian Web Clipper Native Messaging Host",
        "path": strip_verbatim(&exe_path),
        "type": "stdio",
        "allowed_origins": [
            format!("chrome-extension://{ext_id}/")
        ]
    });
    fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;

    let mut registered = Vec::new();
    #[cfg(windows)]
    {
        use winreg::RegKey;
        use winreg::enums::HKEY_CURRENT_USER;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let manifest_str = strip_verbatim(&manifest_path);
        for (browser, base_key) in [
            ("chrome", r"Software\Google\Chrome\NativeMessagingHosts"),
            ("edge", r"Software\Microsoft\Edge\NativeMessagingHosts"),
        ] {
            let full_key = format!(r"{base_key}\{NATIVE_HOST_NAME}");
            let (key, _) = hkcu
                .create_subkey(&full_key)
                .map_err(|e| format!("写入 {browser} 注册表失败：{e}"))?;
            key.set_value("", &manifest_str)
                .map_err(|e| format!("设置 {browser} 注册表值失败：{e}"))?;
            registered.push(browser);
        }
    }

    Ok(json!({
        "ok": true,
        "host": NATIVE_HOST_NAME,
        "extension_id": ext_id,
        "manifest_path": strip_verbatim(&manifest_path),
        "cli_exe": strip_verbatim(&exe_path),
        "registered_browsers": registered,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use tempfile::tempdir;

    #[test]
    fn roundtrips_native_messaging_length_prefixed_frames() {
        let msg = json!({ "op": "ping" });
        let mut buf = Vec::new();
        write_frame(&mut buf, &msg).unwrap();
        let mut reader = Cursor::new(buf);
        let decoded = read_frame(&mut reader).unwrap().unwrap();
        let parsed: Value = serde_json::from_slice(&decoded).unwrap();
        assert_eq!(parsed["op"], "ping");
        assert!(read_frame(&mut reader).unwrap().is_none());
    }

    #[test]
    fn saves_clip_with_local_images_collision_suffix_and_blocks_traversal() {
        let dir = tempdir().unwrap();
        let png_b64 = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\ntest");
        let payload = json!({
            "op": "save_clip",
            "vault_path": dir.path().to_string_lossy(),
            "folder": "Clippings",
            "file_name": "测试: 公众号/文章",
            "markdown": "---\ntitle: 测试\n---\n\n![图1](./assets/demo-01.png)\n",
            "images": [
                { "rel_path": "./assets/demo-01.png", "data_base64": png_b64 },
                { "rel_path": "../escape.png", "data_base64": png_b64 },
                { "rel_path": "assets/bad.exe", "data_base64": png_b64 }
            ],
            "open_in_app": false
        });

        let r1 = handle_native_message(&payload);
        assert_eq!(r1["ok"], true, "{r1}");
        assert_eq!(r1["images_saved"], 1);
        assert_eq!(r1["warnings"].as_array().unwrap().len(), 2);
        let rel1 = r1["rel_path"].as_str().unwrap();
        assert!(rel1.starts_with("Clippings/") && rel1.ends_with(".md"));
        assert!(dir.path().join("Clippings/assets/demo-01.png").is_file());
        assert!(!dir.path().join("escape.png").exists());

        // Second clip with same title must append (2) without overwriting first note.
        let r2 = handle_native_message(&payload);
        assert_eq!(r2["ok"], true);
        assert_ne!(r1["rel_path"], r2["rel_path"]);
        assert!(r2["rel_path"].as_str().unwrap().contains("(2)"));
    }

    #[test]
    fn rejects_invalid_extension_id_and_traversal_folder() {
        assert!(install_clipper_host("not-a-valid-id").is_err());
        let dir = tempdir().unwrap();
        let bad = json!({
            "op": "save_clip",
            "vault_path": dir.path().to_string_lossy(),
            "folder": "../outside",
            "file_name": "x",
            "markdown": "hi",
            "open_in_app": false
        });
        assert_eq!(handle_native_message(&bad)["ok"], false);
    }
}
