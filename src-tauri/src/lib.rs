mod caldav;
#[cfg(not(target_os = "android"))]
mod clipper;
mod diag;
mod envelope;
mod history;
mod recovery;
mod s3;
mod webdav;

use caldav::{SyncConfig, build_ics_event as caldav_build_ics_inner, delete_event, fetch_events, push_event, test_connection as caldav_test_connection};
use envelope::VaultKeyState;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager, State};

fn app_data_dir_or_fallback(app: &tauri::AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("qingji-appdata"))
}

fn is_qnote_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| is_qingji_ext(&e.to_ascii_lowercase()))
        .unwrap_or(false)
}

fn resolve_vault_dek_for_write(
    root: &Path,
    keys: &VaultKeyState,
) -> Result<Option<[u8; 32]>, String> {
    if envelope::vault_meta_path(root).is_file() {
        if let Some(dek) = keys.get(root) {
            Ok(Some(*dek))
        } else {
            Err(envelope::EnvelopeError::VaultLocked.to_string())
        }
    } else {
        Ok(None)
    }
}

fn encode_content_for_path(
    path: &Path,
    content: &str,
    dek: Option<&[u8; 32]>,
) -> Result<Vec<u8>, String> {
    if is_qnote_path(path) {
        envelope::encode_note_bytes(content, dek).map_err(|e| e.to_string())
    } else {
        Ok(content.as_bytes().to_vec())
    }
}

#[derive(Default)]
struct FileLock(Arc<Mutex<()>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Note {
    path: String,
    name: String,
    folder: String,
    format: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    modified_ms: Option<u64>,
}

fn file_modified_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}
#[derive(Serialize)]
struct NoteData {
    content: String,
    revision: String,
}
#[derive(Serialize)]
struct CopyData {
    path: String,
    content: String,
    revision: String,
}
#[derive(Serialize)]
struct DirectoryListing {
    folders: Vec<String>,
    notes: Vec<Note>,
}

fn root_path(root: &str) -> Result<PathBuf, String> {
    let path = fs::canonicalize(root).map_err(|e| format!("无法访问笔记库：{e}"))?;
    if !path.is_dir() {
        return Err("笔记库不是文件夹".into());
    }
    Ok(path)
}
fn relative_path(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if p.as_os_str().is_empty() || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err("文件路径无效".into());
    }
    Ok(p)
}
fn existing_file(root: &Path, path: &str) -> Result<PathBuf, String> {
    let target = fs::canonicalize(root.join(relative_path(path)?))
        .map_err(|e| format!("无法打开文件：{e}"))?;
    if !target.starts_with(root) || !target.is_file() {
        return Err("文件不在笔记库中".into());
    }
    Ok(target)
}
fn existing_directory(root: &Path, path: &str) -> Result<PathBuf, String> {
    if path.is_empty() {
        return Ok(root.to_path_buf());
    }
    let target = fs::canonicalize(root.join(relative_path(path)?))
        .map_err(|e| format!("无法打开文件夹：{e}"))?;
    if !target.starts_with(root) || !target.is_dir() {
        return Err("文件夹不在笔记库中".into());
    }
    Ok(target)
}
fn revision(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn file_revision(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let mut file = fs::File::open(path).map_err(|e| format!("读取文件失败：{e}"))?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = file
            .read(&mut buffer)
            .map_err(|e| format!("读取文件失败：{e}"))?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
/// 全应用唯一的 QNote 笔记扩展名，新建、写入、导出、重命名统一使用。
const NOTE_EXT: &str = "qn";

/// `.qn` 文档 JSON 的 format 版本号（对应前端 `CURRENT_DOCUMENT_VERSION`）。
/// 新建空笔记与剪藏落盘都必须写这个值，避免再散落硬编码。
/// 注意：与 `envelope.rs` 的 `ENVELOPE_VERSION`（二进制信封版本）是两个正交的版本轴。
pub(crate) const QN_DOCUMENT_VERSION: u32 = 2;

/// 内部格式标识仍使用 "qingji"，避免影响前端与文档内容格式。
fn is_qingji_ext(ext: &str) -> bool {
    ext == NOTE_EXT
}
fn is_note_ext(ext: &str) -> bool {
    note_format(ext).is_some()
}
fn note_format(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "md" => Some("md"),
        "qn" => Some("qingji"),
        "pdf" => Some("pdf"),
        "html" | "htm" => Some("html"),
        _ => None,
    }
}
fn collect_notes(root: &Path, dir: &Path, notes: &mut Vec<Note>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| format!("读取目录失败：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let typ = entry.file_type().map_err(|e| e.to_string())?;
        let path = entry.path();
        let filename = entry.file_name().to_string_lossy().into_owned();
        if typ.is_dir() {
            if filename != "assets" && !filename.starts_with('.') {
                collect_notes(root, &path, notes)?;
            }
        } else if typ.is_file() {
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            let Some(format) = note_format(ext) else {
                continue;
            };
            let rel = path.strip_prefix(root).map_err(|e| e.to_string())?;
            let rel_slash = rel.to_string_lossy().replace('\\', "/");
            let folder_slash = rel
                .parent()
                .unwrap_or(Path::new(""))
                .to_string_lossy()
                .replace('\\', "/");
            notes.push(Note {
                path: rel_slash,
                name: path
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                folder: folder_slash,
                format: format.into(),
                modified_ms: file_modified_ms(&path),
            });
        }
    }
    Ok(())
}
#[tauri::command]
async fn list_notes(root: String) -> Result<Vec<Note>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = root_path(&root)?;
        let mut notes = Vec::new();
        collect_notes(&root, &root, &mut notes)?;
        notes.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(notes)
    })
    .await
    .map_err(|e| format!("搜索失败：{e}"))?
}
#[tauri::command]
async fn list_directory(root: String, folder: String) -> Result<DirectoryListing, String> {
    tauri::async_runtime::spawn_blocking(move || list_directory_blocking(root, folder))
        .await
        .map_err(|e| format!("读取文件夹失败：{e}"))?
}
fn list_directory_blocking(root: String, folder: String) -> Result<DirectoryListing, String> {
    let root = root_path(&root)?;
    let dir = existing_directory(&root, &folder)?;
    let mut result = DirectoryListing {
        folders: Vec::new(),
        notes: Vec::new(),
    };
    for item in fs::read_dir(dir).map_err(|e| format!("读取文件夹失败：{e}"))? {
        let item = item.map_err(|e| e.to_string())?;
        let kind = item.file_type().map_err(|e| e.to_string())?;
        let name = item.file_name().to_string_lossy().into_owned();
        let path = item.path();
        let relative = path
            .strip_prefix(&root)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        if kind.is_dir() && name != "assets" && name != "subpages" && !name.starts_with('.') {
            result.folders.push(relative.clone());
        }
        if kind.is_file() {
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            if let Some(format) = note_format(ext) {
                result.notes.push(Note {
                    path: relative,
                    name: path
                        .file_stem()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    folder: folder.replace('\\', "/"),
                    format: format.into(),
                    modified_ms: file_modified_ms(&path),
                });
            }
        }
    }
    result.folders.sort();
    result.notes.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(result)
}
#[tauri::command]
async fn read_note(
    root: String,
    path: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<NoteData, String> {
    let root_dir = root_path(&root)?;
    let dek = keys.get(&root_dir);
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let file = existing_file(&root_dir, &path)?;
        let bytes = fs::read(&file).map_err(|e| format!("读取失败：{e}"))?;
        let rev = revision(&bytes);
        let ext_lower = file
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        let content = if is_qnote_path(&file) {
            match envelope::decode_note_bytes(&bytes, dek.as_deref()) {
                Ok((text, _level)) => text,
                Err(err) => {
                    let code = match err {
                        envelope::EnvelopeError::VaultLocked => "VAULT_LOCKED",
                        _ => "DECODE_ERR",
                    };
                    diag::log_event(
                        &data_dir,
                        "ENVELOPE_DECODE_ERR",
                        Some(code),
                        Some(bytes.len()),
                        None,
                        Some(&path),
                    );
                    return Err(err.to_string());
                }
            }
        } else if ext_lower == "pdf" {
            String::new()
        } else if ext_lower == "html" || ext_lower == "htm" {
            String::from_utf8_lossy(&bytes).into_owned()
        } else {
            String::from_utf8(bytes).map_err(|_| "文件不是 UTF-8 文本".to_string())?
        };
        Ok(NoteData {
            content,
            revision: rev,
        })
    })
    .await
    .map_err(|e| format!("读取失败：{e}"))?
}
#[tauri::command]
async fn read_asset(root: String, path: String, asset: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_asset_file(root, path, asset))
        .await
        .map_err(|e| format!("读取图片失败：{e}"))?
}
fn read_limited_bytes(path: &Path, limit: u64, label: &str) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let file = fs::File::open(path).map_err(|e| format!("读取{label}失败：{e}"))?;
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取{label}失败：{e}"))?;
    if bytes.len() as u64 > limit {
        let mb = limit / (1024 * 1024);
        return Err(format!("{label}超过 {mb} MB 上限，建议使用系统应用打开"));
    }
    Ok(bytes)
}
fn read_limited_image(path: &Path) -> Result<Vec<u8>, String> {
    read_limited_bytes(path, 16 * 1024 * 1024, "图片")
}
fn read_asset_file(root: String, path: String, asset: String) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let root = root_path(&root)?;
    let note = existing_file(&root, &path)?;
    let decoded = percent_encoding::percent_decode_str(&asset)
        .decode_utf8()
        .map_err(|_| "附件路径无效".to_string())?;
    let relative = Path::new(decoded.as_ref());
    if relative.is_absolute() || decoded.contains("://") {
        return Err("仅支持笔记库内的相对路径附件".into());
    }
    let file = fs::canonicalize(note.parent().ok_or("无法读取笔记目录")?.join(relative))
        .map_err(|e| format!("无法读取图片：{e}"))?;
    if !file.starts_with(&root) || !file.is_file() {
        return Err("图片不在笔记库中".into());
    }
    let mime = match file
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return Err("不支持的图片格式".into()),
    };
    let bytes = read_limited_image(&file)?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}
#[tauri::command]
async fn import_image(root: String, path: String, source: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || import_image_file(root, path, source))
        .await
        .map_err(|e| format!("导入图片失败：{e}"))?
}
#[tauri::command]
async fn save_pasted_image(
    root: String,
    path: String,
    data_b64: String,
    extension: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        use std::time::{SystemTime, UNIX_EPOCH};

        let root_dir = root_path(&root)?;
        let note_file = existing_file(&root_dir, &path)?;
        let raw_b64 = data_b64
            .trim()
            .split_once(";base64,")
            .map(|(_, body)| body)
            .unwrap_or_else(|| data_b64.trim());
        let bytes = STANDARD
            .decode(raw_b64.as_bytes())
            .map_err(|_| "剪贴板图片数据无效".to_string())?;
        const LIMIT: usize = 16 * 1024 * 1024;
        if bytes.is_empty() {
            return Err("剪贴板图片为空".into());
        }
        if bytes.len() > LIMIT {
            return Err("图片超过 16 MB".into());
        }
        let ext_lower = extension.trim().trim_start_matches('.').to_ascii_lowercase();
        let ext = if is_image_ext(&ext_lower) {
            ext_lower
        } else {
            "png".to_string()
        };
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let stem = format!("paste-{ts}");
        save_image_bytes(&root_dir, &note_file, &stem, &ext, &bytes)
    })
    .await
    .map_err(|e| format!("保存粘贴图片失败：{e}"))?
}
fn save_image_bytes(
    root: &Path,
    note: &Path,
    stem: &str,
    extension: &str,
    bytes: &[u8],
) -> Result<String, String> {
    use std::io::Write;
    let directory = note.parent().ok_or("无法读取笔记目录")?.join("assets");
    fs::create_dir_all(&directory).map_err(|e| format!("创建附件目录失败：{e}"))?;
    let directory = fs::canonicalize(directory).map_err(|e| e.to_string())?;
    if !directory.starts_with(root) {
        return Err("附件目录不在笔记库中".into());
    }
    for index in 0..10000 {
        let name = if index == 0 {
            format!("{stem}.{extension}")
        } else {
            format!("{stem}-{index}.{extension}")
        };
        let target = directory.join(&name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut output) => {
                if let Err(e) = output.write_all(bytes).and_then(|_| output.sync_all()) {
                    drop(output);
                    let _ = fs::remove_file(&target);
                    return Err(format!("保存图片失败：{e}"));
                }
                return Ok(format!("assets/{name}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if fs::canonicalize(&target)
                    .map(|p| p.starts_with(root))
                    .unwrap_or(false)
                    && read_limited_image(&target)
                        .map(|old| old.as_slice() == bytes)
                        .unwrap_or(false)
                {
                    return Ok(format!("assets/{name}"));
                }
            }
            Err(e) => return Err(format!("保存图片失败：{e}")),
        }
    }
    Err("同名附件过多，无法保存图片".into())
}
fn import_image_file(root: String, path: String, source: String) -> Result<String, String> {
    let root = root_path(&root)?;
    let note = existing_file(&root, &path)?;
    let source = Path::new(&source);
    let extension = source
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Err("仅支持 PNG、JPEG、GIF 和 WebP 图片".into());
    }
    let bytes = read_limited_image(source)?;
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image");
    save_image_bytes(&root, &note, stem, &extension, &bytes)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportSourceFile {
    abs_path: String,
    source_dir: String,
    rel_path: String,
    ext: String,
    text: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportSkippedFile {
    rel_path: String,
    reason: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportScanResult {
    files: Vec<ImportSourceFile>,
    skipped: Vec<ImportSkippedFile>,
}

fn is_supported_import_ext(ext: &str) -> bool {
    matches!(ext, "md" | "markdown" | "qn")
}

fn is_image_ext(ext: &str) -> bool {
    matches!(ext, "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg")
}

fn collect_import_file(
    file_path: &Path,
    rel_path: String,
    from_dir: bool,
    out: &mut ImportScanResult,
) {
    let ext = file_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !is_supported_import_ext(&ext) {
        if !(from_dir && is_image_ext(&ext)) {
            out.skipped.push(ImportSkippedFile {
                rel_path,
                reason: "仅支持 .md、.markdown 或 .qn 文件".into(),
            });
        }
        return;
    }
    const MAX_IMPORT_BYTES: u64 = 16 * 1024 * 1024;
    let Ok(meta) = fs::metadata(file_path) else {
        out.skipped.push(ImportSkippedFile {
            rel_path,
            reason: "无法读取文件信息".into(),
        });
        return;
    };
    if meta.len() > MAX_IMPORT_BYTES {
        out.skipped.push(ImportSkippedFile {
            rel_path,
            reason: "文件超过 16MB 限制".into(),
        });
        return;
    }
    let Ok(text) = fs::read_to_string(file_path) else {
        out.skipped.push(ImportSkippedFile {
            rel_path,
            reason: "文件不是有效的 UTF-8 文本".into(),
        });
        return;
    };
    let source_dir = file_path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    out.files.push(ImportSourceFile {
        abs_path: file_path.to_string_lossy().to_string(),
        source_dir,
        rel_path: rel_path.replace('\\', "/"),
        ext,
        text,
    });
}

fn walk_import_dir(dir: &Path, rel_prefix: &str, out: &mut ImportScanResult) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = entries.flatten().collect();
    items.sort_by_key(|e| e.file_name());
    for entry in items {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let path = entry.path();
        let rel = if rel_prefix.is_empty() {
            name.clone()
        } else {
            format!("{rel_prefix}/{name}")
        };
        if path.is_dir() {
            walk_import_dir(&path, &rel, out);
        } else if path.is_file() {
            collect_import_file(&path, rel, true, out);
        }
    }
}

#[tauri::command]
async fn scan_import_sources(paths: Vec<String>) -> Result<ImportScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut result = ImportScanResult {
            files: Vec::new(),
            skipped: Vec::new(),
        };
        for raw in paths {
            let p = PathBuf::from(&raw);
            let name = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&raw)
                .to_string();
            if p.is_dir() {
                walk_import_dir(&p, &name, &mut result);
            } else if p.is_file() {
                collect_import_file(&p, name, false, &mut result);
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| format!("扫描导入文件失败：{e}"))?
}

fn decode_percent_path(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
async fn import_markdown_image(
    root: String,
    path: String,
    source_dir: String,
    ref_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let trimmed = ref_path.trim();
        let cleaned = if let Ok(parsed) = url::Url::parse(trimmed) {
            if parsed.scheme() == "file" {
                parsed
                    .to_file_path()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|_| trimmed.to_string())
            } else {
                return Err("非本地图片路径".into());
            }
        } else {
            decode_percent_path(trimmed)
        };
        let candidate = PathBuf::from(&cleaned);
        let resolved = if candidate.is_absolute() && candidate.is_file() {
            candidate
        } else {
            let base = Path::new(&source_dir);
            let direct = base.join(&cleaned);
            if direct.is_file() {
                direct
            } else if let Some(file_name) = candidate.file_name() {
                ["assets", "images", "attachments", "media"]
                    .iter()
                    .map(|sub| base.join(sub).join(file_name))
                    .find(|p| p.is_file())
                    .unwrap_or(direct)
            } else {
                direct
            }
        };
        if !resolved.is_file() {
            return Err(format!("找不到本地图片：{cleaned}"));
        }
        import_image_file(root, path, resolved.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("迁移本地图片失败：{e}"))?
}
#[tauri::command]
async fn download_image_asset(root: String, path: String, url: String) -> Result<String, String> {
    const LIMIT: usize = 16 * 1024 * 1024;
    let parsed = url::Url::parse(url.trim()).map_err(|_| "图片地址无效".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("仅支持 HTTP/HTTPS 外链图片".into());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("初始化网络请求失败：{e}"))?;
    let resp = client
        .get(parsed.clone())
        .send()
        .await
        .map_err(|e| format!("下载图片失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载图片失败：HTTP {}", resp.status()));
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let url_ext = parsed
        .path_segments()
        .and_then(|mut s| s.next_back())
        .and_then(|seg| Path::new(seg).extension())
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let extension = if content_type.contains("image/png") {
        "png"
    } else if content_type.contains("image/jpeg") || content_type.contains("image/jpg") {
        "jpg"
    } else if content_type.contains("image/gif") {
        "gif"
    } else if content_type.contains("image/webp") {
        "webp"
    } else if matches!(url_ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        if url_ext == "jpeg" { "jpg" } else { url_ext.as_str() }
    } else {
        return Err("不支持的图片格式".into());
    }
    .to_string();

    if let Some(len) = resp.content_length() {
        if len as usize > LIMIT {
            return Err("图片超过 16 MB".into());
        }
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取图片数据失败：{e}"))?;
    if bytes.len() > LIMIT {
        return Err("图片超过 16 MB".into());
    }
    let raw_stem = parsed
        .path_segments()
        .and_then(|mut s| s.next_back())
        .and_then(|seg| Path::new(seg).file_stem())
        .and_then(|s| s.to_str())
        .unwrap_or("image");
    let stem: String = raw_stem
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(48)
        .collect();
    let stem = if stem.is_empty() {
        "image".to_string()
    } else {
        stem
    };
    let data = bytes.to_vec();
    tauri::async_runtime::spawn_blocking(move || {
        let root_dir = root_path(&root)?;
        let note_file = existing_file(&root_dir, &path)?;
        save_image_bytes(&root_dir, &note_file, &stem, &extension, &data)
    })
    .await
    .map_err(|e| format!("保存下载图片失败：{e}"))?
}
#[tauri::command]
async fn create_note(
    root: String,
    folder: String,
    name: String,
    format: String,
    keys: State<'_, VaultKeyState>,
) -> Result<String, String> {
    let root_dir = root_path(&root)?;
    let dek = if format == "qingji" {
        resolve_vault_dek_for_write(&root_dir, &keys)?
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        create_note_file_with_dek(root, folder, name, format, dek.as_ref())
    })
    .await
    .map_err(|e| format!("新建笔记失败：{e}"))?
}
#[allow(dead_code)]
fn create_note_file(
    root: String,
    folder: String,
    name: String,
    format: String,
) -> Result<String, String> {
    create_note_file_with_dek(root, folder, name, format, None)
}
fn create_note_file_with_dek(
    root: String,
    folder: String,
    name: String,
    format: String,
    dek: Option<&[u8; 32]>,
) -> Result<String, String> {
    let root = root_path(&root)?;
    let dir = existing_directory(&root, &folder)?;
    let name = name.trim();
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains('/')
        || name.contains('\\')
        || name.starts_with('.')
    {
        return Err("请输入有效的笔记名称".into());
    }
    let ext = match format.as_str() {
        "md" => "md",
        "qingji" => NOTE_EXT,
        _ => return Err("不支持的文件格式".into()),
    };
    let filename = format!("{name}.{ext}");
    let path = if folder.is_empty() {
        filename.clone()
    } else {
        format!("{folder}/{filename}")
    };
    let content = if ext == "md" {
        String::new()
    } else {
        format!(
            "{{\"format\":\"qingji\",\"version\":{QN_DOCUMENT_VERSION},\"content\":{{\"type\":\"doc\",\"content\":[{{\"type\":\"paragraph\"}}]}}}}\n"
        )
    };
    use std::io::Write;
    let target = dir.join(filename);
    let encoded = encode_content_for_path(&target, &content, dek)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| format!("无法新建笔记：{e}"))?;
    if let Err(e) = file
        .write_all(&encoded)
        .and_then(|_| file.sync_all())
    {
        drop(file);
        let _ = fs::remove_file(&target);
        return Err(format!("新建笔记失败：{e}"));
    }
    Ok(path)
}
#[derive(Serialize)]
struct CreatedSubpage {
    path: String,
    relative_path: String,
    name: String,
    folder: String,
}
#[tauri::command]
async fn create_subpage(
    root: String,
    folder: String,
    title: String,
    content: String,
    keys: State<'_, VaultKeyState>,
) -> Result<CreatedSubpage, String> {
    let root_dir = root_path(&root)?;
    let dek = resolve_vault_dek_for_write(&root_dir, &keys)?;
    tauri::async_runtime::spawn_blocking(move || {
        create_subpage_file_with_dek(&root, &folder, &title, &content, dek.as_ref())
    })
    .await
    .map_err(|e| format!("新建子页面失败：{e}"))?
}
fn sanitize_subpage_stem(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
                || c.is_control()
            {
                ' '
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim_start_matches('.').trim();
    let collapsed = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        "未命名子页".into()
    } else {
        collapsed.chars().take(48).collect()
    }
}
#[allow(dead_code)]
fn create_subpage_file(
    root: &str,
    folder: &str,
    title: &str,
    content: &str,
) -> Result<CreatedSubpage, String> {
    create_subpage_file_with_dek(root, folder, title, content, None)
}
fn create_subpage_file_with_dek(
    root: &str,
    folder: &str,
    title: &str,
    content: &str,
    dek: Option<&[u8; 32]>,
) -> Result<CreatedSubpage, String> {
    use std::io::Write;
    let root_dir = root_path(root)?;
    let parent_dir = existing_directory(&root_dir, folder)?;
    let normalized_folder = folder.trim_matches('/');
    let already_in_subpages = normalized_folder == "subpages"
        || normalized_folder.ends_with("/subpages");
    let (target_dir, target_folder, rel_prefix) = if already_in_subpages {
        (parent_dir, normalized_folder.to_string(), String::new())
    } else {
        let dir = parent_dir.join("subpages");
        fs::create_dir_all(&dir).map_err(|e| format!("无法创建子页面目录：{e}"))?;
        let tf = if normalized_folder.is_empty() {
            "subpages".to_string()
        } else {
            format!("{normalized_folder}/subpages")
        };
        (dir, tf, "subpages/".to_string())
    };
    let stem = sanitize_subpage_stem(title);
    let body = if content.trim().is_empty() {
        format!(
            "{{\"format\":\"qingji\",\"version\":{QN_DOCUMENT_VERSION},\"content\":{{\"type\":\"doc\",\"content\":[{{\"type\":\"paragraph\"}}]}}}}\n"
        )
    } else {
        content.to_string()
    };
    let encoded = envelope::encode_note_bytes(&body, dek).map_err(|e| e.to_string())?;
    for index in 0..=10000 {
        let candidate_name = if index == 0 {
            stem.clone()
        } else {
            format!("{stem}-{index}")
        };
        let filename = format!("{candidate_name}.{NOTE_EXT}");
        let target = target_dir.join(&filename);
        let mut file = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法新建子页面：{e}")),
        };
        if let Err(e) = file
            .write_all(&encoded)
            .and_then(|_| file.sync_all())
        {
            drop(file);
            let _ = fs::remove_file(&target);
            return Err(format!("新建子页面失败：{e}"));
        }
        let full_path = format!("{target_folder}/{filename}");
        let relative_path = format!("{rel_prefix}{filename}");
        return Ok(CreatedSubpage {
            path: full_path,
            relative_path,
            name: candidate_name,
            folder: target_folder,
        });
    }
    Err("同名子页面过多，无法创建".into())
}
#[tauri::command]
async fn create_directory(root: String, folder: String, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || create_directory_path(root, folder, name))
        .await
        .map_err(|e| format!("新建文件夹失败：{e}"))?
}
fn create_directory_path(root: String, folder: String, name: String) -> Result<(), String> {
    let root = root_path(&root)?;
    let dir = existing_directory(&root, &folder)?;
    let name = name.trim();
    if name.is_empty()
        || name == "."
        || name == ".."
        || name == "assets"
        || name == "subpages"
        || name.contains('/')
        || name.contains('\\')
        || name.starts_with('.')
    {
        return Err("请输入有效的文件夹名称".into());
    }
    fs::create_dir(dir.join(name)).map_err(|e| format!("无法新建文件夹：{e}"))
}
#[tauri::command]
async fn save_copy(
    root: String,
    path: String,
    content: String,
    keys: State<'_, VaultKeyState>,
) -> Result<CopyData, String> {
    let root_dir = root_path(&root)?;
    let dek = if path.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) {
        resolve_vault_dek_for_write(&root_dir, &keys)?
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        save_copy_file_with_dek(&root, &path, &content, dek.as_ref())
    })
    .await
    .map_err(|e| format!("保存副本失败：{e}"))?
}
#[allow(dead_code)]
fn save_copy_file(root: &str, path: &str, content: &str) -> Result<CopyData, String> {
    save_copy_file_with_dek(root, path, content, None)
}

/// 把内容另存到笔记库**以外**的任意位置（磁盘满 / 库被锁时的最后一条落盘出路）。
///
/// 与 `save_copy` / `write_export_file` 的区别：
/// - 目标路径来自前端的保存对话框，是**完整文件路径**且文件可能尚不存在，
///   所以只能 canonicalize 父目录，不能走 `relative_path`（它只允许库内相对路径）；
/// - 用户在对话框里已经确认过覆盖，所以这里允许覆盖（`truncate`），
///   而 `write_export_file` 是「已存在就跳过」；
/// - 库外文件没有 vault_meta，DEK 无处存放，因此 `.qn` 一律写**明文**，
///   由前端明确提示「库外副本未加密」。
#[tauri::command]
async fn save_note_outside(
    target: String,
    content: String,
) -> Result<CopyData, String> {
    tauri::async_runtime::spawn_blocking(move || save_note_outside_inner(target, content))
        .await
        .map_err(|e| format!("另存失败：{e}"))?
}

fn save_note_outside_inner(target: String, content: String) -> Result<CopyData, String> {
    use std::io::Write;
    let target_path = Path::new(&target);
    let file_name = target_path
        .file_name()
        .and_then(|v| v.to_str())
        .filter(|v| !v.is_empty())
        .ok_or("文件名无效")?;
    if file_name == "." || file_name == ".." || file_name.contains('/') || file_name.contains('\\') {
        return Err("文件名无效".into());
    }
    let parent = target_path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or("保存位置无效")?;
    // 目标文件可能还不存在，只能校验父目录
    let dir = fs::canonicalize(parent).map_err(|e| format!("无法访问保存位置：{e}"))?;
    if !dir.is_dir() {
        return Err("保存位置不是文件夹".into());
    }
    let destination = dir.join(file_name);
    let encoded = content.as_bytes().to_vec();
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&destination)
        .map_err(|e| format!("无法写入文件：{e}"))?;
    if let Err(e) = file.write_all(&encoded).and_then(|_| file.sync_all()) {
        drop(file);
        return Err(format!("另存失败：{e}"));
    }
    Ok(CopyData {
        path: destination.to_string_lossy().into_owned(),
        content,
        revision: revision(&encoded),
    })
}
fn save_copy_file_with_dek(
    root: &str,
    path: &str,
    content: &str,
    dek: Option<&[u8; 32]>,
) -> Result<CopyData, String> {
    use std::io::Write;
    let root = root_path(root)?;
    let relative = relative_path(path)?;
    let ext = relative
        .extension()
        .and_then(|v| v.to_str())
        .filter(|v| is_note_ext(*v))
        .ok_or("不支持的笔记格式")?;
    // 副本是新写入的文件，统一用当前扩展名，不再产生旧版后缀。
    let ext = if ext == "md" { "md" } else { NOTE_EXT };
    let stem = relative
        .file_stem()
        .and_then(|v| v.to_str())
        .filter(|v| !v.is_empty())
        .ok_or("笔记名称无效")?;
    let parent = relative.parent().unwrap_or(Path::new(""));
    let folder = parent.to_str().ok_or("文件夹名称无效")?;
    let dir = existing_directory(&root, folder)?;
    for index in 1..=10000 {
        let filename = if index == 1 {
            format!("{stem} - 副本.{ext}")
        } else {
            format!("{stem} - 副本 {index}.{ext}")
        };
        let destination = dir.join(&filename);
        let encoded = encode_content_for_path(&destination, content, dek)?;
        let mut file = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("无法创建副本：{e}")),
        };
        if let Err(e) = file
            .write_all(&encoded)
            .and_then(|_| file.sync_all())
        {
            drop(file);
            let _ = fs::remove_file(&destination);
            return Err(format!("保存副本失败：{e}"));
        }
        return Ok(CopyData {
            path: parent.join(filename).to_string_lossy().into_owned(),
            content: content.to_string(),
            revision: revision(&encoded),
        });
    }
    Err("同名副本过多，无法保存".into())
}
#[derive(serde::Deserialize)]
struct BackupEntry {
    path: String,
    content: String,
}

fn backup_root(root: &Path) -> PathBuf {
    root.join(".qingji-backups")
}

/// 把要修改的文件原内容写入库内隐藏目录 .qingji-backups/<id>/，返回备份 id。
#[tauri::command]
async fn backup_notes(root: String, entries: Vec<BackupEntry>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || backup_notes_files(root, entries))
        .await
        .map_err(|e| format!("备份失败：{e}"))?
}

fn backup_notes_files(root: String, entries: Vec<BackupEntry>) -> Result<String, String> {
    let root = root_path(&root)?;
    if entries.is_empty() {
        return Err("没有需要备份的文件".into());
    }
    let base = backup_root(&root);
    fs::create_dir_all(&base).map_err(|e| format!("创建备份目录失败：{e}"))?;
    let mut id = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis()
        .to_string();
    while base.join(&id).exists() {
        id.push('_');
    }
    let target = base.join(&id);
    for entry in &entries {
        let relative = relative_path(&entry.path)?;
        let file = target.join(relative);
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建备份目录失败：{e}"))?;
        }
        fs::write(&file, entry.content.as_bytes())
            .map_err(|e| format!("写入备份失败：{e}"))?;
    }
    Ok(id)
}

/// 用指定备份覆盖回库内文件，返回恢复的文件数。
#[tauri::command]
async fn restore_backup(root: String, backup: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || restore_backup_files(root, backup))
        .await
        .map_err(|e| format!("回滚失败：{e}"))?
}

fn restore_backup_files(root: String, backup: String) -> Result<usize, String> {
    let root = root_path(&root)?;
    let id = Path::new(&backup);
    let mut parts = id.components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(_)), None) => {}
        _ => return Err("备份标识无效".into()),
    }
    let base = fs::canonicalize(backup_root(&root))
        .map_err(|e| format!("找不到备份目录：{e}"))?;
    let source = fs::canonicalize(base.join(id)).map_err(|e| format!("找不到备份：{e}"))?;
    if !source.starts_with(&base) || !source.is_dir() {
        return Err("备份不在笔记库中".into());
    }
    let mut count = 0usize;
    // 相对路径必须以「本次备份目录」为基准；用 .qingji-backups 会把备份 id
    // 当成一层目录写回 root/<id>/…，既恢复不了原文件，还会污染笔记库。
    copy_backup_files(&source, &source, &root, &mut count)?;
    Ok(count)
}

fn copy_backup_files(
    backup_dir: &Path,
    dir: &Path,
    root: &Path,
    count: &mut usize,
) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| format!("读取备份失败：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_dir() {
            copy_backup_files(backup_dir, &path, root, count)?;
        } else if kind.is_file() {
            let relative = path.strip_prefix(backup_dir).map_err(|e| e.to_string())?;
            if !relative
                .components()
                .all(|c| matches!(c, Component::Normal(_)))
            {
                return Err("备份内文件路径无效".into());
            }
            let destination = root.join(relative);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
            }
            let permissions = fs::metadata(&destination).map(|m| m.permissions()).ok();
            fs::copy(&path, &destination).map_err(|e| format!("回滚文件失败：{e}"))?;
            if let Some(permissions) = permissions {
                let _ = fs::set_permissions(&destination, permissions);
            }
            *count += 1;
        }
    }
    Ok(())
}

#[tauri::command]
async fn export_markdown(root: String, path: String, content: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || export_markdown_file(root, path, content))
        .await
        .map_err(|e| format!("导出失败：{e}"))?
}
fn export_markdown_file(root: String, path: String, content: String) -> Result<String, String> {
    use std::io::Write;
    let root = root_path(&root)?;
    let source = existing_file(&root, &path)?;
    let extension = source.extension().and_then(|s| s.to_str()).unwrap_or("");
    if !is_qingji_ext(extension) {
        return Err("只能导出 QNote 格式的笔记".into());
    }
    let destination = source.with_extension("md");
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&destination)
        .map_err(|e| format!("导出失败，目标文件可能已存在：{e}"))?;
    if let Err(e) = file
        .write_all(content.as_bytes())
        .and_then(|_| file.sync_all())
    {
        drop(file);
        let _ = fs::remove_file(&destination);
        return Err(format!("导出失败：{e}"));
    }
    Ok(destination
        .strip_prefix(&root)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned())
}

#[tauri::command]
async fn write_export_file(
    destination: String,
    relative: String,
    content: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_export_file_inner(destination, relative, content)
    })
    .await
    .map_err(|e| format!("导出失败：{e}"))?
}

/// 写出一篇导出笔记。目标文件已存在时返回 false，绝不覆盖用户文件。
fn write_export_file_inner(
    destination: String,
    relative: String,
    content: String,
) -> Result<bool, String> {
    use std::io::Write;
    let destination =
        fs::canonicalize(&destination).map_err(|e| format!("无法访问导出文件夹：{e}"))?;
    if !destination.is_dir() {
        return Err("导出位置不是文件夹".into());
    }
    let target = destination.join(relative_path(&relative)?);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建导出目录失败：{e}"))?;
    }
    let mut file = match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
    {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Ok(false),
        Err(e) => return Err(format!("无法写入导出文件：{e}")),
    };
    if let Err(e) = file.write_all(content.as_bytes()).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&target);
        return Err(format!("写入导出文件失败：{e}"));
    }
    Ok(true)
}

#[tauri::command]
async fn copy_export_assets(root: String, destination: String) -> Result<u32, String> {
    tauri::async_runtime::spawn_blocking(move || copy_export_assets_inner(root, destination))
        .await
        .map_err(|e| format!("复制附件失败：{e}"))?
}

/// 把笔记库中每个目录下的 assets、以及库里其它文件（附件）按原结构复制到导出目录。
fn copy_export_assets_inner(root: String, destination: String) -> Result<u32, String> {
    let root = root_path(&root)?;
    let destination =
        fs::canonicalize(&destination).map_err(|e| format!("无法访问导出文件夹：{e}"))?;
    if !destination.is_dir() {
        return Err("导出位置不是文件夹".into());
    }
    let mut copied = 0;
    copy_assets_recursive(&root, &root, &destination, &mut copied)?;
    Ok(copied)
}

fn copy_assets_recursive(
    root: &Path,
    current: &Path,
    destination: &Path,
    copied: &mut u32,
) -> Result<(), String> {
    let entries = fs::read_dir(current).map_err(|e| format!("读取笔记库失败：{e}"))?;
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') {
            continue;
        }
        if file_type.is_dir() {
            let relative = current.strip_prefix(root).map_err(|e| e.to_string())?;
            if name_str.as_ref() == "assets" {
                let target = destination.join(relative).join("assets");
                copy_directory_files(&path, &target, copied)?;
            } else {
                copy_assets_recursive(root, &path, destination, copied)?;
            }
        }
    }
    Ok(())
}

fn copy_directory_files(source: &Path, target: &Path, copied: &mut u32) -> Result<(), String> {
    fs::create_dir_all(target).map_err(|e| format!("创建附件目录失败：{e}"))?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            copy_directory_files(&path, &target.join(entry.file_name()), copied)?;
        } else if file_type.is_file() {
            let target_file = target.join(entry.file_name());
            if target_file.exists() {
                continue;
            }
            fs::copy(&path, &target_file).map_err(|e| format!("复制附件失败：{e}"))?;
            *copied += 1;
        }
    }
    Ok(())
}
#[tauri::command]
async fn save_note(
    root: String,
    path: String,
    content: String,
    expected_revision: String,
    app: tauri::AppHandle,
    lock: State<'_, FileLock>,
    keys: State<'_, VaultKeyState>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    let data_dir = app_data_dir_or_fallback(&app);
    let root_dir_res = root_path(&root);
    let dek_res = match &root_dir_res {
        Ok(rd) if path.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) => {
            resolve_vault_dek_for_write(rd, &keys)
        }
        _ => Ok(None),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let _guard = lock.lock().map_err(|_| "保存锁不可用".to_string())?;
        let dek = match dek_res {
            Ok(d) => d,
            Err(err) => {
                let _ = recovery::write_recovery_draft(&data_dir, &root, &path, &content, "VAULT_LOCKED");
                diag::log_event(
                    &data_dir,
                    "RECOVERY_WRITTEN",
                    Some("VAULT_LOCKED"),
                    Some(content.len()),
                    Some(started.elapsed().as_millis() as u64),
                    Some(&path),
                );
                return Err(err);
            }
        };

        // 瞬时 IO/锁占用自动短退避重试（80ms → 200ms），冲突或只读绝不重试覆盖
        let backoffs = [0u64, 80, 200];
        let mut last_err = String::new();
        for (idx, delay) in backoffs.iter().enumerate() {
            if *delay > 0 {
                std::thread::sleep(Duration::from_millis(*delay));
            }
            match save_file_with_dek(&root, &path, &content, &expected_revision, dek.as_ref()) {
                Ok((new_rev, written_bytes)) => {
                    recovery::clear_recovery_draft_for_path(&data_dir, &root, &path);
                    if path.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) {
                        let _ = recovery::maybe_write_snapshot(
                            &data_dir,
                            &root,
                            &path,
                            &content,
                            dek.as_ref(),
                        );
                    }
                    // 关键帧+增量历史记录异步后台落盘，绝不阻塞主线程保存返回
                    {
                        let bg_data_dir = data_dir.clone();
                        let bg_root = root.clone();
                        let bg_path = path.clone();
                        let bg_content = content.clone();
                        let bg_dek = dek;
                        tauri::async_runtime::spawn_blocking(move || {
                            let _ = history::record_version(
                                &bg_data_dir,
                                &bg_root,
                                &bg_path,
                                &bg_content,
                                bg_dek.as_ref(),
                                "auto",
                                None,
                            );
                        });
                    }
                    let mode_code = if !path.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) {
                        "MD"
                    } else if dek.is_some() {
                        "L2"
                    } else {
                        "L1"
                    };
                    diag::log_event(
                        &data_dir,
                        "SAVE_OK",
                        Some(mode_code),
                        Some(written_bytes),
                        Some(started.elapsed().as_millis() as u64),
                        Some(&path),
                    );
                    return Ok(new_rev);
                }
                Err(err) => {
                    let is_conflict = err.contains("已被外部修改") || err.contains("保存期间被修改");
                    let is_readonly = err.contains("只读");
                    last_err = err;
                    if is_conflict || is_readonly || idx + 1 == backoffs.len() {
                        let code = if is_conflict {
                            "SAVE_CONFLICT"
                        } else if is_readonly {
                            "READONLY"
                        } else {
                            "IO_ERR"
                        };
                        let _ = recovery::write_recovery_draft(&data_dir, &root, &path, &content, code);
                        diag::log_event(
                            &data_dir,
                            if is_conflict { "SAVE_CONFLICT" } else { "SAVE_ERR" },
                            Some(code),
                            Some(content.len()),
                            Some(started.elapsed().as_millis() as u64),
                            Some(&path),
                        );
                        diag::log_event(
                            &data_dir,
                            "RECOVERY_WRITTEN",
                            Some(code),
                            Some(content.len()),
                            None,
                            Some(&path),
                        );
                        return Err(last_err);
                    }
                }
            }
        }
        Err(last_err)
    })
    .await
    .map_err(|e| format!("保存失败：{e}"))?
}
#[allow(dead_code)]
fn save_file(
    root: &str,
    path: &str,
    content: &str,
    expected_revision: &str,
) -> Result<String, String> {
    save_file_with_dek(root, path, content, expected_revision, None).map(|(rev, _)| rev)
}
fn save_file_with_dek(
    root: &str,
    path: &str,
    content: &str,
    expected_revision: &str,
    dek: Option<&[u8; 32]>,
) -> Result<(String, usize), String> {
    let file = existing_file(&root_path(root)?, path)?;
    let permissions = fs::metadata(&file)
        .map_err(|e| format!("检查文件权限失败：{e}"))?
        .permissions();
    if permissions.readonly() {
        return Err("文件为只读，无法保存".into());
    }
    if file_revision(&file)? != expected_revision {
        return Err("文件已被外部修改，未覆盖原文件。请复制当前内容后重新打开。".into());
    }
    let encoded = encode_content_for_path(&file, content, dek)?;
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let tmp = file.with_file_name(format!(
        ".{}.qn-tmp-{}-{nonce}",
        file.file_name().unwrap_or_default().to_string_lossy(),
        std::process::id()
    ));
    save_with_temp(&file, &tmp, &encoded, expected_revision, permissions)?;
    Ok((revision(&encoded), encoded.len()))
}
fn save_with_temp(
    file: &Path,
    tmp: &Path,
    encoded: &[u8],
    expected_revision: &str,
    permissions: fs::Permissions,
) -> Result<(), String> {
    use std::io::Write;
    // Only remove a temporary file after this process successfully created it.
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(tmp)
        .map_err(|e| format!("创建临时文件失败：{e}"))?;
    let result = (|| -> Result<(), String> {
        output
            .set_permissions(permissions)
            .map_err(|e| format!("设置文件权限失败：{e}"))?;
        output
            .write_all(encoded)
            .and_then(|_| output.sync_all())
            .map_err(|e| format!("保存失败：{e}"))?;
        if file_revision(file)? != expected_revision {
            return Err("文件在保存期间被修改，未覆盖原文件。".into());
        }
        fs::rename(tmp, file).map_err(|e| format!("替换文件失败：{e}"))?;
        // 目录项也要落盘，否则断电时内容已写入但文件名仍指向旧 inode。
        // Windows 不允许以这种方式打开目录，失败时安全忽略。
        if let Some(parent) = file.parent() {
            if let Ok(dir_handle) = fs::File::open(parent) {
                let _ = dir_handle.sync_all();
            }
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_and_restore_restores_original_files_in_place() {
        let dir = std::env::temp_dir().join(format!(
            "qingji-backup-restore-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("note.md"), "原始内容").unwrap();
        fs::write(dir.join("sub/nested.md"), "嵌套内容").unwrap();

        let root = dir.to_str().unwrap().to_string();
        let id = backup_notes_files(
            root.clone(),
            vec![
                BackupEntry {
                    path: "note.md".into(),
                    content: "原始内容".into(),
                },
                BackupEntry {
                    path: "sub/nested.md".into(),
                    content: "嵌套内容".into(),
                },
            ],
        )
        .unwrap();

        fs::write(dir.join("note.md"), "整理后").unwrap();
        fs::write(dir.join("sub/nested.md"), "整理后嵌套").unwrap();

        assert_eq!(restore_backup_files(root.clone(), id.clone()).unwrap(), 2);
        assert_eq!(fs::read_to_string(dir.join("note.md")).unwrap(), "原始内容");
        assert_eq!(
            fs::read_to_string(dir.join("sub/nested.md")).unwrap(),
            "嵌套内容"
        );
        // 旧实现以 .qingji-backups 为剥离基准，会把文件写进 root/<id>/。
        assert!(
            !dir.join(&id).exists(),
            "回滚不应在库内新建以备份 id 命名的目录"
        );
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn restore_backup_rejects_path_traversal_ids() {
        let dir = std::env::temp_dir().join(format!(
            "qingji-backup-invalid-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let root = dir.to_str().unwrap().to_string();
        for bad in ["../escape", "a/b", ""] {
            assert!(restore_backup_files(root.clone(), bad.to_string()).is_err());
        }
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn trash_folder_rejects_root_assets_hidden_and_symlink_paths() {
        let dir =
            std::env::temp_dir().join(format!("qingji-trash-folder-guards-{}", std::process::id()));
        fs::create_dir_all(dir.join("assets")).unwrap();
        fs::create_dir_all(dir.join(".hidden")).unwrap();
        fs::create_dir_all(dir.join("normal")).unwrap();
        let root = dir.to_str().unwrap();
        assert!(trash_folder_path(root, "").is_err());
        assert!(trash_folder_path(root, "..").is_err());
        assert!(trash_folder_path(root, "assets").is_err());
        assert!(trash_folder_path(root, ".hidden").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("normal"), dir.join("link")).unwrap();
            assert!(trash_folder_path(root, "link").is_err());
        }
        assert!(dir.join("normal").is_dir());
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    #[cfg(target_os = "macos")]
    fn trash_folder_moves_test_directory_with_contents() {
        let dir = std::env::temp_dir().join(format!(
            "qingji-trash-folder-success-{}",
            std::process::id()
        ));
        fs::create_dir_all(dir.join("folder/assets")).unwrap();
        fs::write(dir.join("folder/note.md"), "内容").unwrap();
        fs::write(dir.join("folder/assets/image.png"), "附件").unwrap();
        trash_folder_path(dir.to_str().unwrap(), "folder").unwrap();
        assert!(!dir.join("folder").exists());
        fs::remove_dir(&dir).unwrap();
    }
    #[test]
    fn successful_save_replaces_content_and_returns_new_revision() {
        let dir = std::env::temp_dir().join(format!("qingji-save-success-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let note = dir.join("note.md");
        fs::write(&note, "原笔记").unwrap();
        let result = save_file(
            dir.to_str().unwrap(),
            "note.md",
            "更新后的笔记",
            &revision("原笔记".as_bytes()),
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&note).unwrap(), "更新后的笔记");
        assert_eq!(result, revision("更新后的笔记".as_bytes()));
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn save_temp_collision_preserves_existing_file_and_note() {
        let dir =
            std::env::temp_dir().join(format!("qingji-temp-collision-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let note = dir.join("note.md");
        let tmp = dir.join("existing.tmp");
        fs::write(&note, "原笔记").unwrap();
        fs::write(&tmp, "已有内容").unwrap();
        let permissions = fs::metadata(&note).unwrap().permissions();
        assert!(save_with_temp(
            &note,
            &tmp,
            "新内容".as_bytes(),
            &revision("原笔记".as_bytes()),
            permissions
        )
        .is_err());
        assert_eq!(fs::read_to_string(&note).unwrap(), "原笔记");
        assert_eq!(fs::read_to_string(&tmp).unwrap(), "已有内容");
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn create_subpage_uses_hidden_subpages_dir_and_handles_duplicates() {
        let dir = std::env::temp_dir().join(format!(
            "qingji-create-subpage-{}-{}",
            std::process::id(),
            "create_subpage"
        ));
        fs::create_dir_all(dir.join("项目")).unwrap();
        let root = dir.to_string_lossy().into_owned();
        let first = create_subpage_file(&root, "项目", "深入/分析", "").unwrap();
        assert_eq!(first.path, format!("项目/subpages/深入 分析.{NOTE_EXT}"));
        assert_eq!(
            first.relative_path,
            format!("subpages/深入 分析.{NOTE_EXT}")
        );
        assert_eq!(first.folder, "项目/subpages");
        // 同名自动编号
        let second = create_subpage_file(&root, "项目", "深入/分析", "").unwrap();
        assert_eq!(
            second.path,
            format!("项目/subpages/深入 分析-1.{NOTE_EXT}")
        );
        // 在子页面内部再次下沉不产生 subpages/subpages
        let nested = create_subpage_file(&root, "项目/subpages", "三级", "").unwrap();
        assert_eq!(nested.path, format!("项目/subpages/三级.{NOTE_EXT}"));
        assert_eq!(nested.relative_path, format!("三级.{NOTE_EXT}"));
        // list_directory 不暴露 subpages 文件夹
        let listing = list_directory_blocking(root.clone(), "项目".into()).unwrap();
        assert!(!listing.folders.iter().any(|f| f.ends_with("subpages")));
        // 禁止手动删除/重命名 subpages
        assert!(trash_folder_path(&root, "项目/subpages").is_err());
        assert!(rename_folder_path(&root, "项目/subpages", "其他").is_err());
        assert!(create_directory_path(root, "项目".into(), "subpages".into()).is_err());
        let _ = fs::remove_dir_all(dir);
    }
    #[test]
    fn create_note_never_overwrites_and_rejects_invalid_names() {
        let dir = std::env::temp_dir().join(format!("qingji-create-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("已有.md"), "原内容").unwrap();
        let root = dir.to_string_lossy().into_owned();
        assert!(
            create_note_file(root.clone(), "".into(), "已有".into(), "md".into()).is_err()
        );
        assert!(
            create_note_file(root.clone(), "".into(), "../越界".into(), "md".into()).is_err()
        );
        assert_eq!(fs::read_to_string(dir.join("已有.md")).unwrap(), "原内容");
        assert_eq!(
            create_note_file(root, "".into(), "新笔记".into(), "qingji".into()).unwrap(),
            "新笔记.qn"
        );
        let raw_qn = fs::read(dir.join("新笔记.qn")).unwrap();
        assert!(raw_qn.starts_with(envelope::MAGIC));
        let (decoded_qn, level) = envelope::decode_note_bytes(&raw_qn, None).unwrap();
        assert_eq!(level, 1);
        assert!(decoded_qn.contains("\"format\":\"qingji\""));
        // 新建空笔记必须写成当前文档版本号，与前端 CURRENT_DOCUMENT_VERSION 对齐
        assert!(decoded_qn.contains("\"version\":2"));
        assert_eq!(QN_DOCUMENT_VERSION, 2);
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn note_format_only_accepts_qn() {
        assert_eq!(note_format("md"), Some("md"));
        assert_eq!(note_format("qn"), Some("qingji"));
        assert_eq!(note_format("pdf"), Some("pdf"));
        assert_eq!(note_format("html"), Some("html"));
        assert_eq!(note_format("htm"), Some("html"));
        assert_eq!(note_format("PDF"), Some("pdf"));
        assert_eq!(note_format("qnote"), None);
        assert_eq!(note_format("qingji"), None);
        assert_eq!(note_format("txt"), None);
    }
    #[test]
    fn write_export_file_never_overwrites_and_copies_assets() {
        let dir = std::env::temp_dir().join(format!("qingji-export-test-{}", std::process::id()));
        let library = dir.join("library");
        let destination = dir.join("export");
        fs::create_dir_all(library.join("笔记/assets")).unwrap();
        fs::write(library.join("笔记/assets/a.png"), [1u8, 2, 3]).unwrap();
        fs::create_dir_all(&destination).unwrap();

        assert!(write_export_file_inner(
            destination.to_string_lossy().into_owned(),
            "笔记/周记.md".into(),
            "# 周记\n".into(),
        )
        .unwrap());
        assert_eq!(
            fs::read_to_string(destination.join("笔记/周记.md")).unwrap(),
            "# 周记\n"
        );
        assert!(!write_export_file_inner(
            destination.to_string_lossy().into_owned(),
            "笔记/周记.md".into(),
            "覆盖".into(),
        )
        .unwrap());
        assert_eq!(
            fs::read_to_string(destination.join("笔记/周记.md")).unwrap(),
            "# 周记\n"
        );
        assert!(write_export_file_inner(
            destination.to_string_lossy().into_owned(),
            "../越界.md".into(),
            "x".into(),
        )
        .is_err());

        let copied = copy_export_assets_inner(
            library.to_string_lossy().into_owned(),
            destination.to_string_lossy().into_owned(),
        )
        .unwrap();
        assert_eq!(copied, 1);
        assert_eq!(
            fs::read(destination.join("笔记/assets/a.png")).unwrap(),
            vec![1u8, 2, 3]
        );
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    #[cfg(unix)]
    fn rename_folder_keeps_contents_and_rejects_collisions() {
        let dir =
            std::env::temp_dir().join(format!("qingji-folder-rename-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("旧目录/assets")).unwrap();
        fs::create_dir_all(dir.join("已存在")).unwrap();
        fs::write(dir.join("旧目录/笔记.md"), "![图片](assets/照片.png)").unwrap();
        fs::write(dir.join("旧目录/assets/照片.png"), [1u8, 2, 3]).unwrap();
        let root = dir.to_str().unwrap();
        std::os::unix::fs::symlink("旧目录", dir.join("快捷方式")).unwrap();
        assert!(rename_folder_path(root, "快捷方式", "新目录").is_err());
        assert!(rename_folder_path(root, "旧目录", "已存在").is_err());
        assert!(rename_folder_path(root, "旧目录/assets", "图片").is_err());
        assert!(rename_folder_path(root, "../旧目录", "新目录").is_err());
        assert_eq!(
            rename_folder_path(root, "旧目录", "新目录").unwrap(),
            "新目录"
        );
        assert_eq!(
            fs::read_to_string(dir.join("新目录/笔记.md")).unwrap(),
            "![图片](assets/照片.png)"
        );
        assert_eq!(
            fs::read(dir.join("新目录/assets/照片.png")).unwrap(),
            [1u8, 2, 3]
        );
        assert!(!dir.join("旧目录").exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn streamed_file_revision_matches_content_across_chunks() {
        let dir = std::env::temp_dir().join(format!("qingji-hash-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("note.md");
        let bytes: Vec<u8> = (0..200_000).map(|i| (i % 251) as u8).collect();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(file_revision(&path).unwrap(), revision(&bytes));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn image_reader_rejects_oversized_files() {
        let dir =
            std::env::temp_dir().join(format!("qingji-image-limit-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let image = dir.join("large.png");
        let file = fs::File::create(&image).unwrap();
        file.set_len(16 * 1024 * 1024 + 1).unwrap();
        drop(file);
        assert!(read_limited_image(&image).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn external_link_rejects_non_web_schemes() {
        assert!(open_external_link_impl("file:///tmp/secret".into()).is_err());
        assert!(open_external_link_impl("javascript:alert(1)".into()).is_err());
        assert!(open_external_link_impl("not a url".into()).is_err());
    }
    #[test]
    fn rename_note_preserves_content_and_rejects_conflicts() {
        let dir = std::env::temp_dir().join(format!("qingji-rename-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("原笔记.md"), "原内容").unwrap();
        fs::write(dir.join("已有笔记.md"), "已有内容").unwrap();
        let root = dir.to_str().unwrap();
        let rev = revision("原内容".as_bytes());
        assert!(rename_note_file(root, "原笔记.md", "已有笔记", &rev).is_err());
        assert!(
            rename_note_file(root, "原笔记.md", "新笔记", &revision("旧内容".as_bytes())).is_err()
        );
        assert!(rename_note_file(root, "原笔记.md", "../越界", &rev).is_err());
        assert_eq!(
            fs::read_to_string(dir.join("已有笔记.md")).unwrap(),
            "已有内容"
        );
        assert_eq!(
            rename_note_file(root, "原笔记.md", "新笔记", &rev).unwrap(),
            "新笔记.md"
        );
        assert_eq!(fs::read_to_string(dir.join("新笔记.md")).unwrap(), "原内容");
        assert!(!dir.join("原笔记.md").exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn rename_entry_never_overwrites_and_supports_case_only_change() {
        let dir = std::env::temp_dir().join(format!(
            "qingji-rename-entry-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("alpha.md"), "正文").unwrap();
        fs::write(dir.join("beta.md"), "另一篇").unwrap();

        // 目标被别的笔记占用：报错，且两边内容都不许动
        let error = rename_entry(&dir.join("alpha.md"), &dir.join("beta.md")).unwrap_err();
        assert!(error.contains("已存在"), "实际错误：{error}");
        assert_eq!(fs::read_to_string(dir.join("beta.md")).unwrap(), "另一篇");
        assert_eq!(fs::read_to_string(dir.join("alpha.md")).unwrap(), "正文");

        // 只改大小写：应当改名成功，内容不丢，临时名不残留
        rename_entry(&dir.join("alpha.md"), &dir.join("Alpha.md")).unwrap();
        assert_eq!(fs::read_to_string(dir.join("Alpha.md")).unwrap(), "正文");
        let names: Vec<String> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(
            names.iter().any(|name| name == "Alpha.md"),
            "目录项：{names:?}"
        );
        assert!(
            !names.iter().any(|name| name == "alpha.md"),
            "旧名字还在：{names:?}"
        );
        assert!(
            !names.iter().any(|name| name.starts_with(".qnote-rename-")),
            "临时文件没清干净：{names:?}"
        );

        // 普通改名
        rename_entry(&dir.join("Alpha.md"), &dir.join("gamma.md")).unwrap();
        assert_eq!(fs::read_to_string(dir.join("gamma.md")).unwrap(), "正文");
        assert!(!dir.join("Alpha.md").exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn move_entry_moves_notes_and_folders_and_rejects_unsafe_targets() {
        let dir = std::env::temp_dir().join(format!("qingji-move-test-{}", std::process::id()));
        fs::create_dir_all(dir.join("工作/子目录")).unwrap();
        fs::create_dir_all(dir.join("归档")).unwrap();
        fs::write(dir.join("工作/笔记.qn"), "内容").unwrap();
        fs::write(dir.join("工作/子目录/深层.qn"), "深层").unwrap();
        fs::write(dir.join("归档/笔记.qn"), "同名").unwrap();
        let root = dir.to_str().unwrap();

        // 同名冲突：目标里已有同名条目时拒绝，不覆盖
        assert!(move_entry_path(root, "工作/笔记.qn", "归档").is_err());
        assert_eq!(
            fs::read_to_string(dir.join("工作/笔记.qn")).unwrap(),
            "内容"
        );

        // 移动笔记到别的文件夹
        fs::remove_file(dir.join("归档/笔记.qn")).unwrap();
        assert_eq!(
            move_entry_path(root, "工作/笔记.qn", "归档").unwrap(),
            "归档/笔记.qn"
        );
        assert_eq!(fs::read_to_string(dir.join("归档/笔记.qn")).unwrap(), "内容");
        assert!(!dir.join("工作/笔记.qn").exists());

        // 移动文件夹（含子目录内容）
        assert_eq!(
            move_entry_path(root, "工作/子目录", "归档").unwrap(),
            "归档/子目录"
        );
        assert_eq!(
            fs::read_to_string(dir.join("归档/子目录/深层.qn")).unwrap(),
            "深层"
        );
        assert!(!dir.join("工作/子目录").exists());

        // 不能移进自己内部，也不能动附件 / 子页面目录
        assert!(move_entry_path(root, "工作", "工作/子目录").is_err());
        assert!(move_entry_path(root, "工作/笔记.qn", "工作/附件").is_err());

        // 已经在目标文件夹里：原样返回
        assert_eq!(
            move_entry_path(root, "归档/笔记.qn", "归档").unwrap(),
            "归档/笔记.qn"
        );

        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn conflict_copy_preserves_source_and_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("qingji-copy-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("note.md"), "外部版本").unwrap();
        fs::write(dir.join("note - 副本.md"), "已有副本").unwrap();
        let copy = save_copy_file(dir.to_str().unwrap(), "note.md", "尚未保存的内容").unwrap();
        assert_eq!(copy.path, "note - 副本 2.md");
        assert_eq!(
            fs::read_to_string(dir.join(&copy.path)).unwrap(),
            "尚未保存的内容"
        );
        assert_eq!(fs::read_to_string(dir.join("note.md")).unwrap(), "外部版本");
        assert_eq!(
            fs::read_to_string(dir.join("note - 副本.md")).unwrap(),
            "已有副本"
        );
        assert!(save_copy_file(dir.to_str().unwrap(), "../outside.md", "文本").is_err());
        assert!(save_copy_file(dir.to_str().unwrap(), "image.png", "文本").is_err());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn trash_rejects_changed_and_non_note_files() {
        let dir =
            std::env::temp_dir().join(format!("qingji-trash-guard-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("note.md"), "外部更改").unwrap();
        fs::write(dir.join("image.png"), "附件").unwrap();
        let root = dir.to_str().unwrap();
        assert!(trash_file(root, "note.md", &revision("旧内容".as_bytes())).is_err());
        assert!(trash_file(root, "image.png", &revision("附件".as_bytes())).is_err());
        assert_eq!(fs::read_to_string(dir.join("note.md")).unwrap(), "外部更改");
        assert_eq!(fs::read_to_string(dir.join("image.png")).unwrap(), "附件");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    #[cfg(target_os = "macos")]
    fn trash_moves_a_test_note_to_system_trash() {
        let dir = std::env::temp_dir().join(format!("qingji-trash-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let name = format!("qingji-temporary-test-{}.md", std::process::id());
        fs::write(dir.join(&name), "仅用于自动化测试").unwrap();
        trash_file(
            dir.to_str().unwrap(),
            &name,
            &revision("仅用于自动化测试".as_bytes()),
        )
        .unwrap();
        assert!(!dir.join(&name).exists());
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn refuses_external_changes_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("qingji-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.md");
        fs::write(&file, "原内容").unwrap();
        let expected = revision("原内容".as_bytes());
        fs::write(&file, "外部修改").unwrap();
        let result = save_file(dir.to_str().unwrap(), "note.md", "本地修改", &expected);
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "外部修改");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn refuses_paths_outside_library() {
        assert!(relative_path("../secret.md").is_err());
        assert!(relative_path("/tmp/secret.md").is_err());
        assert!(relative_path("folder/note.md").is_ok());
    }
    #[test]
    fn export_never_overwrites_existing_markdown() {
        let dir = std::env::temp_dir().join(format!("qingji-export-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("note.qn"), "{}").unwrap();
        fs::write(dir.join("note.md"), "原有内容").unwrap();
        assert!(export_markdown_file(
            dir.to_string_lossy().into(),
            "note.qn".into(),
            "导出内容".into()
        )
        .is_err());
        assert_eq!(fs::read_to_string(dir.join("note.md")).unwrap(), "原有内容");
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn image_must_remain_inside_library() {
        let base = std::env::temp_dir().join(format!("qingji-image-test-{}", std::process::id()));
        let root = base.join("library");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(root.join("assets")).unwrap();
        fs::write(root.join("note.md"), "hello").unwrap();
        fs::write(root.join("assets/image.png"), [1u8, 2, 3]).unwrap();
        fs::write(base.join("outside.png"), [4u8, 5]).unwrap();
        let library = root.to_string_lossy().into_owned();
        assert_eq!(
            read_asset_file(library.clone(), "note.md".into(), "assets/image.png".into()).unwrap(),
            "data:image/png;base64,AQID"
        );
        fs::write(root.join("assets/照片 (1)%20.png"), [1u8, 2, 3]).unwrap();
        assert_eq!(
            read_asset_file(
                library.clone(),
                "note.md".into(),
                "assets/%E7%85%A7%E7%89%87%20%281%29%2520.png".into()
            )
            .unwrap(),
            "data:image/png;base64,AQID"
        );
        assert!(read_asset_file(library, "note.md".into(), "../outside.png".into()).is_err());
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn image_import_reuses_identical_files_and_preserves_name_collisions() {
        let base = std::env::temp_dir().join(format!("qingji-import-test-{}", std::process::id()));
        let root = base.join("library");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("note.qn"), "{}").unwrap();
        let source = base.join("photo.png");
        fs::write(&source, [1u8, 2, 3]).unwrap();
        let args = || {
            (
                root.to_string_lossy().into_owned(),
                "note.qn".to_string(),
                source.to_string_lossy().into_owned(),
            )
        };
        let (a, b, c) = args();
        assert_eq!(import_image_file(a, b, c).unwrap(), "assets/photo.png");
        let (a, b, c) = args();
        assert_eq!(import_image_file(a, b, c).unwrap(), "assets/photo.png");
        fs::write(&source, [4u8, 5, 6]).unwrap();
        let (a, b, c) = args();
        assert_eq!(import_image_file(a, b, c).unwrap(), "assets/photo-1.png");
        assert_eq!(
            fs::read(root.join("assets/photo.png")).unwrap(),
            [1u8, 2, 3]
        );
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    #[cfg(unix)]
    fn save_respects_read_only_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("qingji-readonly-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("note.md");
        fs::write(&file, "原文").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o444)).unwrap();
        let result = save_file(
            dir.to_str().unwrap(),
            "note.md",
            "新内容",
            &revision("原文".as_bytes()),
        );
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "原文");
        fs::remove_dir_all(dir).unwrap();
    }
}
// ===== CalDAV 同步命令 =====

#[derive(Deserialize)]
struct CaldavConfig {
    server_url: String,
    username: String,
    password: String,
}

#[derive(Deserialize)]
struct CaldavPushArgs {
    href: String,
    ics: String,
    #[serde(default)]
    expected_etag: Option<String>,
}

#[tauri::command]
async fn webdav_test(cfg: webdav::WebDavConfig) -> Result<String, String> {
    webdav::test_connection(&cfg).await
}

#[tauri::command]
async fn webdav_list_remote(
    cfg: webdav::WebDavConfig,
) -> Result<Vec<webdav::WebDavRemoteFile>, String> {
    webdav::list_remote_files(&cfg).await
}

#[tauri::command]
async fn webdav_get_file(
    cfg: webdav::WebDavConfig,
    rel_path: String,
) -> Result<(String, Option<String>), String> {
    webdav::get_remote_file(&cfg, &rel_path).await
}

#[tauri::command]
async fn webdav_put_file(
    cfg: webdav::WebDavConfig,
    rel_path: String,
    content: String,
) -> Result<Option<String>, String> {
    webdav::put_remote_file(&cfg, &rel_path, &content).await
}

#[tauri::command]
async fn webdav_delete_file(cfg: webdav::WebDavConfig, rel_path: String) -> Result<(), String> {
    webdav::delete_remote_file(&cfg, &rel_path).await
}

#[tauri::command]
async fn webdav_get_index(
    cfg: webdav::WebDavConfig,
    if_none_match: Option<String>,
) -> Result<webdav::RemoteIndexFetch, String> {
    webdav::get_remote_index(&cfg, if_none_match.as_deref()).await
}

#[tauri::command]
async fn webdav_put_index(
    cfg: webdav::WebDavConfig,
    content: String,
) -> Result<Option<String>, String> {
    webdav::put_remote_file(&cfg, ".qingji-sync-index.json", &content).await
}

#[tauri::command]
async fn webdav_get_bytes_b64(
    cfg: webdav::WebDavConfig,
    rel_path: String,
) -> Result<(String, Option<String>), String> {
    webdav::get_remote_bytes_b64(&cfg, &rel_path).await
}

#[tauri::command]
async fn webdav_put_bytes_b64(
    cfg: webdav::WebDavConfig,
    rel_path: String,
    data_b64: String,
) -> Result<Option<String>, String> {
    webdav::put_remote_bytes_b64(&cfg, &rel_path, &data_b64).await
}

#[tauri::command]
async fn s3_test(cfg: s3::S3Config) -> Result<String, String> {
    s3::s3_test_connection(&cfg).await
}

#[tauri::command]
async fn s3_list_remote(cfg: s3::S3Config) -> Result<Vec<webdav::WebDavRemoteFile>, String> {
    s3::s3_list_remote_files(&cfg).await
}

#[tauri::command]
async fn s3_get_file(cfg: s3::S3Config, rel_path: String) -> Result<(String, Option<String>), String> {
    s3::s3_get_remote_file(&cfg, &rel_path).await
}

#[tauri::command]
async fn s3_put_file(
    cfg: s3::S3Config,
    rel_path: String,
    content: String,
) -> Result<Option<String>, String> {
    s3::s3_put_remote_file(&cfg, &rel_path, &content).await
}

#[tauri::command]
async fn s3_delete_file(cfg: s3::S3Config, rel_path: String) -> Result<(), String> {
    s3::s3_delete_remote_file(&cfg, &rel_path).await
}

#[tauri::command]
async fn s3_get_index(
    cfg: s3::S3Config,
    if_none_match: Option<String>,
) -> Result<webdav::RemoteIndexFetch, String> {
    s3::s3_get_remote_index(&cfg, if_none_match.as_deref()).await
}

#[tauri::command]
async fn s3_put_index(cfg: s3::S3Config, content: String) -> Result<Option<String>, String> {
    s3::s3_put_remote_file(&cfg, ".qingji-sync-index.json", &content).await
}

#[tauri::command]
async fn s3_get_bytes_b64(
    cfg: s3::S3Config,
    rel_path: String,
) -> Result<(String, Option<String>), String> {
    s3::s3_get_remote_bytes_b64(&cfg, &rel_path).await
}

#[tauri::command]
async fn s3_put_bytes_b64(
    cfg: s3::S3Config,
    rel_path: String,
    data_b64: String,
) -> Result<Option<String>, String> {
    s3::s3_put_remote_bytes_b64(&cfg, &rel_path, &data_b64).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalAssetInfo {
    path: String,
    size: u64,
    modified_ms: u64,
}

fn is_syncable_image_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" | "avif")
    )
}

fn is_syncable_doc_attachment_ext(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("pdf" | "html" | "htm")
    )
}

fn collect_local_assets_recursive(
    root: &Path,
    dir: &Path,
    in_assets: bool,
    out: &mut Vec<LocalAssetInfo>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            let next_in_assets = in_assets || name_str.eq_ignore_ascii_case("assets");
            collect_local_assets_recursive(root, &path, next_in_assets, out);
        } else if path.is_file()
            && ((in_assets && is_syncable_image_ext(&path)) || is_syncable_doc_attachment_ext(&path))
        {
            if let Ok(rel) = path.strip_prefix(root) {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                let meta = fs::metadata(&path).ok();
                let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let modified_ms = file_modified_ms(&path).unwrap_or(0);
                out.push(LocalAssetInfo {
                    path: rel_str,
                    size,
                    modified_ms,
                });
            }
        }
    }
}

#[tauri::command]
async fn list_local_assets(root: String) -> Result<Vec<LocalAssetInfo>, String> {
    let root_dir = root_path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        collect_local_assets_recursive(&root_dir, &root_dir, false, &mut out);
        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    })
    .await
    .map_err(|e| format!("读取本地图片列表失败：{e}"))?
}

#[tauri::command]
async fn read_local_asset_b64(root: String, path: String) -> Result<String, String> {
    let root_dir = root_path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let target = existing_file(&root_dir, &path)?;
        let bytes = if is_syncable_doc_attachment_ext(&target) {
            read_limited_bytes(&target, 50 * 1024 * 1024, "附件")?
        } else {
            read_limited_image(&target)?
        };
        Ok(STANDARD.encode(&bytes))
    })
    .await
    .map_err(|e| format!("读取本地附件失败：{e}"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultBinaryFile {
    data: String,
    size: u64,
}

#[tauri::command]
async fn read_vault_file_b64(root: String, path: String) -> Result<VaultBinaryFile, String> {
    let root_dir = root_path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let target = existing_file(&root_dir, &path)?;
        if !is_syncable_doc_attachment_ext(&target) {
            return Err("仅支持读取 PDF 或 HTML 文档附件".into());
        }
        let bytes = read_limited_bytes(&target, 64 * 1024 * 1024, "文档附件")?;
        let size = bytes.len() as u64;
        Ok(VaultBinaryFile {
            data: STANDARD.encode(&bytes),
            size,
        })
    })
    .await
    .map_err(|e| format!("读取文档失败：{e}"))?
}

#[tauri::command]
async fn open_local_file(root: String, path: String) -> Result<(), String> {
    let root_dir = root_path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let target = existing_file(&root_dir, &path)?;
        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open")
                .arg(&target)
                .spawn()
                .map_err(|e| format!("无法调用系统应用打开：{e}"))?;
            return Ok(());
        }
        #[cfg(target_os = "windows")]
        {
            let target_str = target.to_string_lossy().into_owned();
            std::process::Command::new("cmd")
                .args(["/C", "start", "", &target_str])
                .spawn()
                .map_err(|e| format!("无法调用系统应用打开：{e}"))?;
            return Ok(());
        }
        #[cfg(target_os = "linux")]
        {
            std::process::Command::new("xdg-open")
                .arg(&target)
                .spawn()
                .map_err(|e| format!("无法调用系统应用打开：{e}"))?;
            return Ok(());
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        {
            let _ = target;
            Err("当前平台暂不支持外部打开本地文件".into())
        }
    })
    .await
    .map_err(|e| format!("打开本地文件失败：{e}"))?
}

#[tauri::command]
async fn write_sync_asset_b64(
    root: String,
    path: String,
    data_b64: String,
) -> Result<(), String> {
    let root_dir = root_path(&root)?;
    tauri::async_runtime::spawn_blocking(move || {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let lower = path.replace('\\', "/").to_ascii_lowercase();
        let in_assets = lower.starts_with("assets/") || lower.contains("/assets/");
        let is_doc_attachment = is_syncable_doc_attachment_ext(Path::new(&lower));
        if !in_assets && !is_doc_attachment {
            return Err("仅允许写入 assets/ 图片或 PDF/HTML 附件".into());
        }
        let mut target = root_dir.clone();
        for seg in path.replace('\\', "/").split('/') {
            let trimmed = seg.trim();
            if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
                return Err("非法的附件路径".into());
            }
            target.push(trimmed);
        }
        if !((in_assets && is_syncable_image_ext(&target)) || is_syncable_doc_attachment_ext(&target)) {
            return Err("不支持的附件格式".into());
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建附件目录失败：{e}"))?;
        }
        let bytes = STANDARD
            .decode(&data_b64)
            .map_err(|e| format!("附件解码失败：{e}"))?;
        let tmp = target.with_file_name(format!(
            ".{}.qn-asset-tmp-{}",
            target.file_name().unwrap_or_default().to_string_lossy(),
            std::process::id()
        ));
        fs::write(&tmp, &bytes).map_err(|e| format!("写入附件临时文件失败：{e}"))?;
        if let Err(e) = fs::rename(&tmp, &target) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("替换附件文件失败：{e}"));
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("保存同步图片失败：{e}"))?
}

/// 桌面端云同步写入单个笔记文件（自动安全创建父目录并原子写入，仅允许 .qn / .md）
#[tauri::command]
async fn write_sync_note(
    root: String,
    path: String,
    content: String,
    lock: State<'_, FileLock>,
    keys: State<'_, VaultKeyState>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    let root_dir = root_path(&root)?;
    let dek = if path.to_ascii_lowercase().ends_with(&format!(".{NOTE_EXT}")) {
        resolve_vault_dek_for_write(&root_dir, &keys)?
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "保存锁不可用".to_string())?;
        let lower = path.to_ascii_lowercase();
        if !lower.ends_with(".qn") && !lower.ends_with(".md") {
            return Err("仅支持同步 .qn 或 .md 笔记文件".into());
        }
        let mut target = root_dir.clone();
        for seg in path.replace('\\', "/").split('/') {
            let trimmed = seg.trim();
            if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
                return Err("非法的同步路径".into());
            }
            target.push(trimmed);
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
        }
        let encoded = encode_content_for_path(&target, &content, dek.as_ref())?;
        let tmp = target.with_file_name(format!(
            ".{}.qn-sync-tmp-{}",
            target.file_name().unwrap_or_default().to_string_lossy(),
            std::process::id()
        ));
        fs::write(&tmp, &encoded).map_err(|e| format!("写入同步临时文件失败：{e}"))?;
        if let Err(e) = fs::rename(&tmp, &target) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("替换同步文件失败：{e}"));
        }
        Ok(revision(&encoded))
    })
    .await
    .map_err(|e| format!("同步写入失败：{e}"))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultSecurityStatus {
    l2_enabled: bool,
    unlocked: bool,
    default_mode: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnableL2Result {
    recovery_key: String,
    migrated_count: usize,
}

fn collect_qn_files_recursive(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') || name_str == "assets" {
            continue;
        }
        if path.is_dir() {
            collect_qn_files_recursive(&path, out);
        } else if path.is_file() && is_qnote_path(&path) {
            out.push(path);
        }
    }
}

#[tauri::command]
async fn vault_security_status(
    root: String,
    keys: State<'_, VaultKeyState>,
) -> Result<VaultSecurityStatus, String> {
    let root_dir = root_path(&root)?;
    let l2_enabled = envelope::vault_meta_path(&root_dir).is_file();
    let unlocked = !l2_enabled || keys.is_unlocked(&root_dir);
    Ok(VaultSecurityStatus {
        l2_enabled,
        unlocked,
        default_mode: if l2_enabled { "L2".into() } else { "L1".into() },
    })
}

#[tauri::command]
async fn vault_enable_l2(
    root: String,
    password: String,
    migrate_existing: bool,
    app: tauri::AppHandle,
    lock: State<'_, FileLock>,
    keys: State<'_, VaultKeyState>,
) -> Result<EnableL2Result, String> {
    let root_dir = root_path(&root)?;
    if envelope::vault_meta_path(&root_dir).is_file() {
        return Err("当前笔记库已启用 L2 端到端加密".into());
    }
    let data_dir = app_data_dir_or_fallback(&app);
    let lock = Arc::clone(&lock.0);
    let root_clone = root_dir.clone();
    let (dek, recovery_key, migrated_count) = tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "保存锁不可用".to_string())?;
        let (meta, dek, recovery_key) =
            envelope::create_vault_meta(&password).map_err(|e| e.to_string())?;
        envelope::save_vault_meta(&root_clone, &meta)?;

        let mut migrated = 0usize;
        if migrate_existing {
            let mut files = Vec::new();
            collect_qn_files_recursive(&root_clone, &mut files);
            for file in files {
                let Ok(raw) = fs::read(&file) else {
                    continue;
                };
                if envelope::is_l2_encrypted_bytes(&raw) {
                    continue;
                }
                let Ok((plain, _)) = envelope::decode_note_bytes(&raw, None) else {
                    continue;
                };
                let Ok(enc) = envelope::encode_note_bytes(&plain, Some(&dek)) else {
                    continue;
                };
                let tmp = file.with_file_name(format!(
                    ".{}.qn-mig-{}",
                    file.file_name().unwrap_or_default().to_string_lossy(),
                    std::process::id()
                ));
                if fs::write(&tmp, &enc).is_ok() && fs::rename(&tmp, &file).is_ok() {
                    migrated += 1;
                } else {
                    let _ = fs::remove_file(&tmp);
                }
            }
        }
        Ok::<_, String>((dek, recovery_key, migrated))
    })
    .await
    .map_err(|e| format!("启用加密失败：{e}"))??;

    keys.set(&root_dir, dek);
    diag::log_event(
        &data_dir,
        "VAULT_L2_ENABLED",
        Some("XCHACHA20_POLY1305"),
        Some(migrated_count),
        None,
        None,
    );
    Ok(EnableL2Result {
        recovery_key,
        migrated_count,
    })
}

#[tauri::command]
async fn vault_unlock(
    root: String,
    password: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<(), String> {
    let root_dir = root_path(&root)?;
    let data_dir = app_data_dir_or_fallback(&app);
    let root_clone = root_dir.clone();
    let res = tauri::async_runtime::spawn_blocking(move || {
        let meta = envelope::load_vault_meta(&root_clone)?
            .ok_or_else(|| "当前笔记库未启用 L2 加密".to_string())?;
        envelope::unlock_with_password(&meta, &password).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("解锁失败：{e}"))?;

    match res {
        Ok(dek) => {
            keys.set(&root_dir, dek);
            diag::log_event(&data_dir, "VAULT_UNLOCKED", Some("PWD"), None, None, None);
            Ok(())
        }
        Err(err) => {
            diag::log_event(
                &data_dir,
                "VAULT_UNLOCK_ERR",
                Some("INVALID_PWD"),
                None,
                None,
                None,
            );
            Err(err)
        }
    }
}

#[tauri::command]
async fn vault_lock(
    root: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<(), String> {
    let root_dir = root_path(&root)?;
    keys.lock(&root_dir);
    let data_dir = app_data_dir_or_fallback(&app);
    diag::log_event(&data_dir, "VAULT_LOCKED", None, None, None, None);
    Ok(())
}

#[tauri::command]
async fn vault_recover_with_key(
    root: String,
    recovery_key: String,
    new_password: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<(), String> {
    let root_dir = root_path(&root)?;
    let data_dir = app_data_dir_or_fallback(&app);
    let root_clone = root_dir.clone();
    let dek = tauri::async_runtime::spawn_blocking(move || {
        let meta = envelope::load_vault_meta(&root_clone)?
            .ok_or_else(|| "当前笔记库未启用 L2 加密".to_string())?;
        let dek = envelope::unlock_with_recovery_key(&meta, &recovery_key)
            .map_err(|e| e.to_string())?;
        let updated = envelope::rewrap_password(&meta, &dek, &new_password)
            .map_err(|e| e.to_string())?;
        envelope::save_vault_meta(&root_clone, &updated)?;
        Ok::<_, String>(dek)
    })
    .await
    .map_err(|e| format!("恢复密钥解锁失败：{e}"))??;

    keys.set(&root_dir, dek);
    diag::log_event(&data_dir, "VAULT_RECOVERED", Some("RECOVERY_KEY"), None, None, None);
    Ok(())
}

#[tauri::command]
async fn list_recovery_drafts(
    root: Option<String>,
    app: tauri::AppHandle,
) -> Result<Vec<recovery::RecoveryDraft>, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(recovery::list_recovery_drafts(&data_dir, root.as_deref()))
    })
    .await
    .map_err(|e| format!("读取恢复草稿失败：{e}"))?
}

#[tauri::command]
async fn restore_recovery_draft(
    id: String,
    app: tauri::AppHandle,
) -> Result<recovery::RecoveryDraft, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let draft = recovery::get_recovery_draft(&data_dir, &id)?;
        diag::log_event(
            &data_dir,
            "RECOVERY_RESTORED",
            None,
            Some(draft.content.len()),
            None,
            Some(&draft.path),
        );
        Ok(draft)
    })
    .await
    .map_err(|e| format!("读取恢复草稿失败：{e}"))?
}

#[tauri::command]
async fn dismiss_recovery_draft(id: String, app: tauri::AppHandle) -> Result<(), String> {
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || recovery::remove_recovery_draft(&data_dir, &id))
        .await
        .map_err(|e| format!("清理恢复草稿失败：{e}"))?
}

#[tauri::command]
async fn export_diag_log(app: tauri::AppHandle) -> Result<String, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || diag::export_logs(&data_dir))
        .await
        .map_err(|e| format!("导出诊断日志失败：{e}"))?
}

#[tauri::command]
async fn read_note_snapshot(
    root: String,
    path: String,
    id: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<String, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    let root_dir = root_path(&root)?;
    let dek = resolve_vault_dek_for_write(&root_dir, &keys)?;
    tauri::async_runtime::spawn_blocking(move || {
        recovery::read_snapshot(&data_dir, &root, &path, &id, dek.as_ref())
    })
    .await
    .map_err(|e| format!("读取快照失败：{e}"))?
}

#[tauri::command]
async fn record_note_snapshot(
    root: String,
    path: String,
    content: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<bool, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    let root_dir = root_path(&root)?;
    let dek = resolve_vault_dek_for_write(&root_dir, &keys)?;
    tauri::async_runtime::spawn_blocking(move || {
        recovery::maybe_write_snapshot(&data_dir, &root, &path, &content, dek.as_ref())
    })
    .await
    .map_err(|e| format!("记录快照失败：{e}"))?
}

#[tauri::command]
async fn list_note_history(
    root: String,
    path: String,
    app: tauri::AppHandle,
) -> Result<Vec<history::HistoryEntry>, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || {
        let mut entries = history::list_versions(&data_dir, &root, &path);
        // 兼容早期只有 .qns 应急快照的笔记：自动补全进展示列表
        if entries.is_empty() {
            for snap in recovery::list_snapshots(&data_dir, &root, &path) {
                entries.push(history::HistoryEntry {
                    id: format!("legacy:{}", snap.id),
                    created_at_ms: snap.created_at_ms,
                    kind: "keyframe".to_string(),
                    base_id: None,
                    trigger: "auto".to_string(),
                    label: String::new(),
                    pinned: false,
                    sha256: String::new(),
                    word_count: 0,
                    delta_chars: 0,
                    bytes: snap.bytes,
                });
            }
        }
        Ok(entries)
    })
    .await
    .map_err(|e| format!("读取历史列表失败：{e}"))?
}

#[tauri::command]
async fn read_note_history_version(
    root: String,
    path: String,
    id: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<String, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    let root_dir = root_path(&root)?;
    let dek = resolve_vault_dek_for_write(&root_dir, &keys)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(legacy_id) = id.strip_prefix("legacy:") {
            return recovery::read_snapshot(&data_dir, &root, &path, legacy_id, dek.as_ref());
        }
        history::read_version(&data_dir, &root, &path, &id, dek.as_ref())
    })
    .await
    .map_err(|e| format!("读取历史版本失败：{e}"))?
}

#[tauri::command]
async fn record_note_history_version(
    root: String,
    path: String,
    content: String,
    trigger: String,
    label: Option<String>,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<Option<history::HistoryEntry>, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    let root_dir = root_path(&root)?;
    let dek = resolve_vault_dek_for_write(&root_dir, &keys)?;
    tauri::async_runtime::spawn_blocking(move || {
        history::record_version(
            &data_dir,
            &root,
            &path,
            &content,
            dek.as_ref(),
            &trigger,
            label.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("保存历史版本失败：{e}"))?
}

#[tauri::command]
async fn delete_note_history_version(
    root: String,
    path: String,
    id: String,
    app: tauri::AppHandle,
    keys: State<'_, VaultKeyState>,
) -> Result<bool, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    let root_dir = root_path(&root)?;
    let dek = resolve_vault_dek_for_write(&root_dir, &keys)?;
    tauri::async_runtime::spawn_blocking(move || {
        if id.starts_with("legacy:") {
            return Ok(false);
        }
        history::delete_version(&data_dir, &root, &path, &id, dek.as_ref())
    })
    .await
    .map_err(|e| format!("删除历史版本失败：{e}"))?
}

#[tauri::command]
async fn list_note_snapshots(
    root: String,
    path: String,
    app: tauri::AppHandle,
) -> Result<Vec<recovery::SnapshotMeta>, String> {
    let data_dir = app_data_dir_or_fallback(&app);
    tauri::async_runtime::spawn_blocking(move || {
        Ok(recovery::list_snapshots(&data_dir, &root, &path))
    })
    .await
    .map_err(|e| format!("读取本地快照失败：{e}"))?
}

#[tauri::command]
async fn caldav_test_connect(cfg: CaldavConfig) -> Result<String, String> {
    let config = SyncConfig {
        server_url: cfg.server_url,
        username: cfg.username,
        password: cfg.password,
    };
    caldav_test_connection(&config).await
}

#[tauri::command]
async fn caldav_pull_events(cfg: CaldavConfig) -> Result<Vec<caldav::RemoteEvent>, String> {
    let config = SyncConfig {
        server_url: cfg.server_url,
        username: cfg.username,
        password: cfg.password,
    };
    fetch_events(&config).await
}

#[tauri::command]
async fn caldav_push_event(cfg: CaldavConfig, args: CaldavPushArgs) -> Result<(String, String), String> {
    let config = SyncConfig {
        server_url: cfg.server_url,
        username: cfg.username,
        password: cfg.password,
    };
    push_event(&config, &args.href, &args.ics, args.expected_etag.as_deref()).await
}

#[tauri::command]
async fn caldav_delete_event(cfg: CaldavConfig, href: String) -> Result<(), String> {
    let config = SyncConfig {
        server_url: cfg.server_url,
        username: cfg.username,
        password: cfg.password,
    };
    delete_event(&config, &href).await
}

#[tauri::command]
fn caldav_build_ics(
    uid: String,
    title: String,
    start_ms: i64,
    end_ms: Option<i64>,
    description: Option<String>,
    location: Option<String>,
    color: Option<String>,
    all_day: Option<bool>,
) -> Result<String, String> {
    Ok(caldav_build_ics_inner(
        &uid,
        &title,
        start_ms,
        end_ms,
        description.as_deref(),
        location.as_deref(),
        color.as_deref(),
        all_day.unwrap_or(false),
    ))
}

#[tauri::command]
fn platform() -> String {
    std::env::consts::OS.to_string()
}
/// 关闭当前窗口。走 Rust 侧直接销毁，避免前端 ACL 权限未匹配或 onCloseRequested 递归拦截导致关不掉。
#[tauri::command]
fn close_current_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.destroy().map_err(|e| e.to_string())
}
#[tauri::command]
async fn reveal_in_finder(root: String, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || reveal_in_finder_impl(root, path))
        .await
        .map_err(|e| format!("无法打开文件位置：{e}"))?
}
fn reveal_in_finder_impl(root: String, path: String) -> Result<(), String> {
    let root_dir = root_path(&root)?;
    let target = if path.is_empty() {
        root_dir
    } else {
        let resolved = fs::canonicalize(root_dir.join(relative_path(&path)?))
            .map_err(|e| format!("无法打开位置：{e}"))?;
        if !resolved.starts_with(&root_dir) || (!resolved.is_file() && !resolved.is_dir()) {
            return Err("文件或文件夹不在笔记库中".into());
        }
        resolved
    };
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("/usr/bin/open");
        if target.is_file() {
            cmd.arg("-R");
        }
        let result = cmd
            .arg(&target)
            .status()
            .map_err(|e| format!("无法打开访达：{e}"))?;
        if !result.success() {
            return Err("无法在访达中显示".into());
        }
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let mut cmd = std::process::Command::new("explorer");
        if target.is_file() {
            cmd.arg(format!("/select,{}", target.display()));
        } else {
            cmd.arg(&target);
        }
        let _ = cmd
            .spawn()
            .map_err(|e| format!("无法打开资源管理器：{e}"))?;
        Ok(())
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let open_target = if target.is_file() {
            target.parent().unwrap_or(&target).to_path_buf()
        } else {
            target
        };
        let result = std::process::Command::new("xdg-open")
            .arg(&open_target)
            .status()
            .map_err(|e| format!("无法打开文件管理器：{e}"))?;
        if !result.success() {
            return Err("无法在文件管理器中显示".into());
        }
        Ok(())
    }
}
#[tauri::command]
async fn save_share_image(
    app: tauri::AppHandle,
    data: String,
    name: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || save_share_image_impl(&app, &data, &name))
        .await
        .map_err(|e| format!("保存图片失败：{e}"))?
}
/// 桌面端分享图落盘：直接写入系统「图片」文件夹下的 QNote 目录，返回完整路径。
fn save_share_image_impl(
    app: &tauri::AppHandle,
    data_b64: &str,
    name: &str,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    let payload = data_b64
        .split_once(',')
        .map(|(_, body)| body)
        .unwrap_or(data_b64);
    let dir = app
        .path()
        .picture_dir()
        .map_err(|e| format!("找不到图片文件夹：{e}"))?
        .join("QNote");
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建图片文件夹：{e}"))?;
    let safe_name: String = name
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let file_name = if safe_name.trim().is_empty() {
        "QNote 闪念.png".to_string()
    } else {
        safe_name
    };
    let bytes = STANDARD
        .decode(payload)
        .map_err(|e| format!("图片数据无效：{e}"))?;
    let path = dir.join(file_name);
    std::fs::write(&path, bytes).map_err(|e| format!("写入图片失败：{e}"))?;
    Ok(path.to_string_lossy().to_string())
}
#[tauri::command]
async fn open_external_link(href: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_external_link_impl(href))
        .await
        .map_err(|e| format!("无法打开链接：{e}"))?
}
fn open_external_link_impl(href: String) -> Result<(), String> {
    let url = url::Url::parse(&href).map_err(|_| "链接地址无效".to_string())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err("仅支持打开 HTTP 或 HTTPS 网页链接".into());
    }
    #[cfg(target_os = "macos")]
    {
        let status = std::process::Command::new("/usr/bin/open")
            .arg(url.as_str())
            .status()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        if !status.success() {
            return Err("无法打开链接".into());
        }
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        // 不走 cmd /C start：URL 里的 & 和 % 会被 cmd 再解析一遍，容易把链接截断。
        // rundll32 url.dll,FileProtocolHandler 把 URL 当普通参数交给 ShellExecute，
        // 链接里的 & % 原样保留（Go 标准库打开浏览器用的也是这一招）。
        std::process::Command::new("rundll32")
            .arg("url.dll,FileProtocolHandler")
            .arg(url.as_str())
            .spawn()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        let status = std::process::Command::new("xdg-open")
            .arg(url.as_str())
            .status()
            .map_err(|e| format!("无法打开链接：{e}"))?;
        if !status.success() {
            return Err("无法打开链接".into());
        }
        Ok(())
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    )))]
    Err("此平台暂不支持打开网页链接".into())
}
#[tauri::command]
async fn trash_note(
    root: String,
    path: String,
    expected_revision: String,
    lock: State<'_, FileLock>,
) -> Result<Vec<String>, String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        trash_file(&root, &path, &expected_revision)
    })
    .await
    .map_err(|e| format!("操作失败：{e}"))?
}

fn extract_referenced_asset_names(content: &str) -> std::collections::HashSet<String> {
    let mut names = std::collections::HashSet::new();
    let needle = "assets/";
    let mut rest = content;
    while let Some(idx) = rest.find(needle) {
        let after = &rest[idx + needle.len()..];
        let end = after
            .find(|c: char| {
                matches!(
                    c,
                    '"' | '\'' | ')' | '\r' | '\n' | '\t' | '<' | '>' | '?' | '#'
                )
            })
            .unwrap_or(after.len());
        let raw = after[..end].trim();
        if !raw.is_empty() {
            let decoded = percent_encoding::percent_decode_str(raw)
                .decode_utf8_lossy()
                .to_string();
            let clean = decoded.trim_start_matches("./").trim_start_matches('/');
            if !clean.is_empty() && !clean.contains('/') && !clean.contains('\\') && clean != ".." {
                names.insert(clean.to_string());
            }
        }
        rest = &after[end..];
    }
    names
}

fn trash_or_remove_path(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let name = path.to_str().ok_or("文件路径不是有效的 UTF-8")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(name));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| format!("无法移入废纸篓：{e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    remove_file_permanently(path).map_err(|e| format!("无法删除文件：{e}"))
}

fn trash_file(root: &str, path: &str, expected_revision: &str) -> Result<Vec<String>, String> {
    let root_dir = root_path(root)?;
    let file = existing_file(&root_dir, path)?;
    if !is_note_ext(file.extension().and_then(|v| v.to_str()).unwrap_or("")) {
        return Err("只能删除笔记文件".into());
    }
    if file_revision(&file)? != expected_revision {
        return Err("文件已被外部修改，未删除。请先重新打开。".into());
    }
    let deleted_content = fs::read_to_string(&file).unwrap_or_default();
    let candidate_assets = extract_referenced_asset_names(&deleted_content);
    trash_or_remove_path(&file)?;

    let mut trashed_assets = Vec::new();
    if candidate_assets.is_empty() {
        return Ok(trashed_assets);
    }
    let Some(parent_dir) = file.parent() else {
        return Ok(trashed_assets);
    };
    let assets_dir = parent_dir.join("assets");
    if !assets_dir.is_dir() {
        return Ok(trashed_assets);
    }

    let mut still_referenced = std::collections::HashSet::new();
    if let Ok(entries) = fs::read_dir(parent_dir) {
        for entry in entries.flatten() {
            let sibling = entry.path();
            if !sibling.is_file() {
                continue;
            }
            let ext = sibling
                .extension()
                .and_then(|v| v.to_str())
                .unwrap_or("");
            if !is_note_ext(ext) {
                continue;
            }
            if let Ok(sibling_content) = fs::read_to_string(&sibling) {
                for name in extract_referenced_asset_names(&sibling_content) {
                    still_referenced.insert(name);
                }
            }
        }
    }

    let rel_parent = parent_dir
        .strip_prefix(&root_dir)
        .ok()
        .map(|p| {
            p.components()
                .filter_map(|c| c.as_os_str().to_str())
                .collect::<Vec<_>>()
                .join("/")
        })
        .unwrap_or_default();

    for asset_name in candidate_assets {
        if still_referenced.contains(&asset_name) {
            continue;
        }
        let asset_file = assets_dir.join(&asset_name);
        if !asset_file.is_file() {
            continue;
        }
        if let Ok(canonical) = fs::canonicalize(&asset_file) {
            if !canonical.starts_with(&root_dir) {
                continue;
            }
        }
        if trash_or_remove_path(&asset_file).is_ok() {
            let rel = if rel_parent.is_empty() {
                format!("assets/{asset_name}")
            } else {
                format!("{rel_parent}/assets/{asset_name}")
            };
            trashed_assets.push(rel);
        }
    }

    Ok(trashed_assets)
}

/// 直接删除文件。Windows 上只读属性会让删除失败，清掉属性后重试一次。
#[cfg(not(target_os = "macos"))]
fn remove_file_permanently(path: &std::path::Path) -> std::io::Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
            let mut permissions = fs::metadata(path)?.permissions();
            if permissions.readonly() {
                permissions.set_readonly(false);
                fs::set_permissions(path, permissions)?;
            }
            fs::remove_file(path)
        }
        Err(error) => Err(error),
    }
}
#[tauri::command]
async fn trash_folder(root: String, path: String, lock: State<'_, FileLock>) -> Result<(), String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        trash_folder_path(&root, &path)
    })
    .await
    .map_err(|e| format!("操作失败：{e}"))?
}
fn trash_folder_path(root: &str, path: &str) -> Result<(), String> {
    let root = root_path(root)?;
    let relative = relative_path(path)?;
    let mut checked = root.clone();
    for component in relative.components() {
        let Component::Normal(value) = component else {
            return Err("文件夹路径无效".into());
        };
        let name = value.to_str().ok_or("文件夹名称无效")?;
        if name == "assets" || name == "subpages" || name.starts_with('.') {
            return Err("不能移除附件、子页面或隐藏文件夹".into());
        }
        checked.push(value);
        let meta = fs::symlink_metadata(&checked).map_err(|e| format!("无法检查文件夹：{e}"))?;
        if meta.file_type().is_symlink() {
            return Err("不能通过符号链接移除文件夹".into());
        }
    }
    let folder = existing_directory(&root, path)?;
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let name = folder.to_str().ok_or("文件夹路径不是有效的 UTF-8")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(name));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| format!("无法移入废纸篓：{e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        // 与 trash_file 保持一致：非 macOS 直接删除整个文件夹。
        fs::remove_dir_all(&folder).map_err(|e| format!("无法删除文件夹：{e}"))
    }
}
#[tauri::command]
async fn rename_note(
    root: String,
    path: String,
    name: String,
    expected_revision: String,
    app: tauri::AppHandle,
    lock: State<'_, FileLock>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    let data_dir = app_data_dir_or_fallback(&app);
    let root_clone = root.clone();
    let old_path = path.clone();
    let new_path = tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        rename_note_file(&root, &path, &name, &expected_revision)
    })
    .await
    .map_err(|e| format!("重命名失败：{e}"))??;
    history::migrate_note_history(&data_dir, &root_clone, &old_path, &new_path);
    Ok(new_path)
}
/// 非 macOS 的重命名。`fs::rename` 有两个坑，这里用「先挪到临时名再确认」绕开：
/// 1. 目标名称已被另一篇笔记占用时必须报错——Unix 的 rename 会静默覆盖同名文件；
/// 2. 仅大小写不同的改名，目标「已存在」的其实是自己，但要分两步才能真改掉大小写。
///
/// 判断「目标是不是自己」不比对路径字符串（大小写不敏感的文件系统上分不清），
/// 而是先把源挪到同目录的临时名：源让位后目标仍然存在，就说明撞的是别人，挪回去报错。
#[cfg(any(not(target_os = "macos"), test))]
fn rename_entry(source: &Path, target: &Path) -> Result<(), String> {
    if source == target {
        return Ok(());
    }
    if !target.exists() {
        return fs::rename(source, target).map_err(|e| format!("重命名失败：{e}"));
    }
    let parent = target.parent().ok_or("无法读取上级目录")?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_nanos())
        .unwrap_or(0);
    let temp = parent.join(format!(".qnote-rename-{}-{stamp}", std::process::id()));
    fs::rename(source, &temp).map_err(|e| format!("重命名失败：{e}"))?;
    if target.exists() {
        let _ = fs::rename(&temp, source);
        return Err("重命名失败，目标名称已存在".into());
    }
    if let Err(error) = fs::rename(&temp, target) {
        let _ = fs::rename(&temp, source);
        return Err(format!("重命名失败：{error}"));
    }
    Ok(())
}
fn rename_note_file(
    root: &str,
    path: &str,
    name: &str,
    expected_revision: &str,
) -> Result<String, String> {
    let root = root_path(root)?;
    let relative = relative_path(path)?;
    let file = existing_file(&root, path)?;
    let ext = file
        .extension()
        .and_then(|v| v.to_str())
        .filter(|v| is_note_ext(*v))
        .ok_or("只能重命名笔记")?;
    let name = name.trim();
    if name.is_empty() || name.starts_with('.') || name.contains('/') || name.contains('\\') {
        return Err("请输入有效的笔记名称".into());
    }
    if file_revision(&file)? != expected_revision {
        return Err("文件已被外部修改，未重命名。请先重新打开。".into());
    }
    let parent = relative.parent().unwrap_or(Path::new(""));
    let filename = format!("{name}.{ext}");
    let dest = file.parent().ok_or("无法读取笔记目录")?.join(&filename);
    if file == dest {
        return Ok(relative.to_string_lossy().into_owned());
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let source = NSURL::fileURLWithPath(&NSString::from_str(
            file.to_str().ok_or("文件路径不是有效的 UTF-8")?,
        ));
        let target = NSURL::fileURLWithPath(&NSString::from_str(
            dest.to_str().ok_or("文件路径不是有效的 UTF-8")?,
        ));
        NSFileManager::defaultManager()
            .moveItemAtURL_toURL_error(&source, &target)
            .map_err(|e| format!("重命名失败，目标可能已存在：{e}"))?;
        Ok(parent.join(filename).to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "macos"))]
    {
        rename_entry(&file, &dest)?;
        Ok(parent.join(filename).to_string_lossy().into_owned())
    }
}
#[tauri::command]
async fn rename_folder(
    root: String,
    path: String,
    name: String,
    lock: State<'_, FileLock>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        rename_folder_path(&root, &path, &name)
    })
    .await
    .map_err(|e| format!("重命名文件夹失败：{e}"))?
}
fn rename_folder_path(root: &str, path: &str, name: &str) -> Result<String, String> {
    let root = root_path(root)?;
    let relative = relative_path(path)?;
    if relative.components().any(|c| match c {
        Component::Normal(value) => value
            .to_str()
            .map(|s| s == "assets" || s == "subpages" || s.starts_with('.'))
            .unwrap_or(true),
        _ => true,
    }) {
        return Err("不能重命名附件、子页面或隐藏文件夹".into());
    }
    let mut checked = root.clone();
    for component in relative.components() {
        checked.push(component.as_os_str());
        let meta = fs::symlink_metadata(&checked).map_err(|e| format!("无法检查文件夹：{e}"))?;
        if meta.file_type().is_symlink() {
            return Err("不能通过符号链接重命名文件夹".into());
        }
    }
    let source = existing_directory(&root, path)?;
    let name = name.trim();
    if name.is_empty()
        || name.starts_with('.')
        || name == "assets"
        || name == "subpages"
        || name.contains('/')
        || name.contains('\\')
    {
        return Err("请输入有效的文件夹名称".into());
    }
    let parent = relative.parent().unwrap_or(Path::new(""));
    let target = source.parent().ok_or("无法读取上级文件夹")?.join(name);
    if source == target {
        return Ok(relative.to_string_lossy().into_owned());
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let source_url = NSURL::fileURLWithPath(&NSString::from_str(
            source.to_str().ok_or("文件夹路径不是有效的 UTF-8")?,
        ));
        let target_url = NSURL::fileURLWithPath(&NSString::from_str(
            target.to_str().ok_or("文件夹路径不是有效的 UTF-8")?,
        ));
        NSFileManager::defaultManager()
            .moveItemAtURL_toURL_error(&source_url, &target_url)
            .map_err(|e| format!("重命名文件夹失败，目标可能已存在：{e}"))?;
        Ok(parent.join(name).to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "macos"))]
    {
        rename_entry(&source, &target)?;
        Ok(parent.join(name).to_string_lossy().into_owned())
    }
}

/// 把笔记或文件夹移动到目标文件夹（文件树拖拽用），返回移动后的相对路径。
#[tauri::command]
async fn move_entry(
    root: String,
    path: String,
    target_folder: String,
    lock: State<'_, FileLock>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        move_entry_path(&root, &path, &target_folder)
    })
    .await
    .map_err(|e| format!("移动失败：{e}"))?
}
fn move_entry_path(root: &str, path: &str, target_folder: &str) -> Result<String, String> {
    let root = root_path(root)?;
    let relative = relative_path(path)?;
    // 附件 / 子页面 / 隐藏目录不参与拖拽移动
    if relative.components().any(|c| match c {
        Component::Normal(value) => value
            .to_str()
            .map(|s| s == "assets" || s == "subpages" || s.starts_with('.'))
            .unwrap_or(true),
        _ => true,
    }) {
        return Err("不能移动附件、子页面或隐藏项目".into());
    }
    let source = root.join(relative);
    let meta = fs::symlink_metadata(&source)
        .map_err(|e| format!("无法读取要移动的条目：{e}"))?;
    if meta.file_type().is_symlink() {
        return Err("不能通过符号链接移动条目".into());
    }
    if !meta.is_dir() && !meta.is_file() {
        return Err("只能移动笔记或文件夹".into());
    }
    let name = relative
        .file_name()
        .ok_or("无法读取名称")?
        .to_string_lossy()
        .into_owned();
    let target_dir = existing_directory(&root, target_folder)?;
    let target_rel = if target_folder.trim().is_empty() {
        PathBuf::new()
    } else {
        PathBuf::from(relative_path(target_folder)?)
    };
    // 已经在目标文件夹里：不动
    let current_parent = relative.parent().unwrap_or(Path::new(""));
    if current_parent == target_rel {
        return Ok(relative.to_string_lossy().into_owned());
    }
    // 不能把文件夹塞进自己或自己的子孙里
    if target_rel.starts_with(relative) {
        return Err("不能把文件夹移动到自己内部".into());
    }
    let dest = target_dir.join(&name);
    if dest.exists() {
        return Err(format!("目标文件夹里已经有「{name}」"));
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let source_url = NSURL::fileURLWithPath(&NSString::from_str(
            source.to_str().ok_or("源路径不是有效的 UTF-8")?,
        ));
        let target_url = NSURL::fileURLWithPath(&NSString::from_str(
            dest.to_str().ok_or("目标路径不是有效的 UTF-8")?,
        ));
        NSFileManager::defaultManager()
            .moveItemAtURL_toURL_error(&source_url, &target_url)
            .map_err(|e| format!("移动失败，目标可能已存在：{e}"))?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        fs::rename(&source, &dest).map_err(|e| format!("移动失败：{e}"))?;
    }
    Ok(dest
        .strip_prefix(&root)
        .unwrap_or(&dest)
        .to_string_lossy()
        .into_owned())
}
#[cfg(not(target_os = "android"))]
#[derive(Default)]
struct NotesWatcherState(Mutex<Option<(String, notify::RecommendedWatcher)>>);

#[cfg(target_os = "android")]
#[derive(Default)]
struct NotesWatcherState;

#[cfg(not(target_os = "android"))]
fn should_watch_rel_path(rel: &str) -> bool {
    if rel.is_empty() {
        return false;
    }
    for seg in rel.split('/') {
        if seg.is_empty() || seg.starts_with('.') {
            return false;
        }
    }
    let lower = rel.to_ascii_lowercase();
    lower.ends_with(".qn")
        || lower.ends_with(".md")
        || lower.ends_with(".markdown")
        || lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".gif")
        || lower.ends_with(".webp")
        || lower.ends_with(".svg")
}

#[tauri::command]
fn watch_notes_root(
    app: tauri::AppHandle,
    state: State<'_, NotesWatcherState>,
    root: String,
) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        let _ = (app, state, root);
        return Ok(());
    }
    #[cfg(not(target_os = "android"))]
    {
        use notify::{EventKind, RecursiveMode, Watcher};
        use std::collections::BTreeSet;
        use std::sync::mpsc;
        use std::time::Duration;

        let trimmed = root.trim();
        let mut guard = state.0.lock().map_err(|_| "文件监听锁异常".to_string())?;
        if trimmed.is_empty() {
            *guard = None;
            return Ok(());
        }
        if let Some((current_root, _)) = guard.as_ref() {
            if current_root == trimmed {
                return Ok(());
            }
        }

        let root_path = PathBuf::from(trimmed);
        if !root_path.is_dir() {
            return Err("笔记库根目录不存在".to_string());
        }
        let canonical_root = fs::canonicalize(&root_path).unwrap_or_else(|_| root_path.clone());
        let (tx, rx) = mpsc::channel::<String>();
        let root_for_cb = root_path.clone();
        let canonical_for_cb = canonical_root.clone();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let Ok(event) = res else {
                return;
            };
            match event.kind {
                EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => {}
                _ => return,
            }
            for p in event.paths {
                let rel_opt = p
                    .strip_prefix(&root_for_cb)
                    .or_else(|_| p.strip_prefix(&canonical_for_cb))
                    .ok();
                if let Some(rel) = rel_opt {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    if should_watch_rel_path(&rel_str) {
                        let _ = tx.send(rel_str);
                    }
                }
            }
        })
        .map_err(|e| format!("启动文件监听失败：{e}"))?;

        watcher
            .watch(&root_path, RecursiveMode::Recursive)
            .map_err(|e| format!("监听笔记库目录失败：{e}"))?;

        let emit_root = trimmed.to_string();
        let emit_app = app.clone();
        std::thread::spawn(move || {
            while let Ok(first) = rx.recv() {
                let mut batch = BTreeSet::new();
                batch.insert(first);
                loop {
                    match rx.recv_timeout(Duration::from_millis(350)) {
                        Ok(next) => {
                            batch.insert(next);
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => break,
                        Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    }
                }
                let paths: Vec<String> = batch.into_iter().collect();
                if !paths.is_empty() {
                    let _ = emit_app.emit(
                        "qingji://fs-changed",
                        serde_json::json!({ "root": emit_root, "paths": paths }),
                    );
                }
            }
        });

        *guard = Some((trimmed.to_string(), watcher));
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn clipper_start(
    app: tauri::AppHandle,
    state: State<'_, clipper::ClipperState>,
    root: String,
    port: u16,
    token: String,
) -> Result<clipper::ClipperStatus, String> {
    clipper::start(app, &state, root, port, token)
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn clipper_stop(state: State<'_, clipper::ClipperState>) {
    clipper::stop(&state);
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn clipper_status(state: State<'_, clipper::ClipperState>) -> clipper::ClipperStatus {
    clipper::status(&state)
}

#[cfg(target_os = "android")]
#[tauri::command]
fn clipper_start(_root: String, _port: u16, _token: String) -> Result<serde_json::Value, String> {
    Err("移动端暂不支持本地剪藏端口服务".into())
}

#[cfg(target_os = "android")]
#[tauri::command]
fn clipper_stop() {}

#[cfg(target_os = "android")]
#[tauri::command]
fn clipper_status() -> serde_json::Value {
    serde_json::json!({ "running": false, "port": 0, "root": "", "lastError": "" })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(FileLock::default())
        .manage(VaultKeyState::default())
        .manage(NotesWatcherState::default());
    #[cfg(not(target_os = "android"))]
    let builder = builder.manage(clipper::ClipperState::default());
    let builder = builder
        .plugin(tauri_plugin_dialog::init());
    // 单实例：再次启动时只把已有窗口唤到前台，不新建第二个窗口
    #[cfg(not(target_os = "android"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_notes_saf::init());
    // 应用菜单只在桌面端存在；移动端构建时 tauri::menu 模块不参与编译。
    #[cfg(not(mobile))]
    let builder = builder
        .menu(|app| {
            use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};

            let item = |id: &str, text: &str, accel: Option<&str>| {
                MenuItem::with_id(app, id, text, true, accel)
            };
            let sep = || PredefinedMenuItem::separator(app);

            let app_menu = Submenu::with_items(
                app,
                "QNote",
                true,
                &[
                    &PredefinedMenuItem::about(app, Some("关于 QNote"), None)?,
                    &sep()?,
                    &item("settings", "偏好设置…", Some("CmdOrCtrl+,"))?,
                    &sep()?,
                    &PredefinedMenuItem::services(app, Some("服务"))?,
                    &sep()?,
                    &PredefinedMenuItem::hide(app, Some("隐藏 QNote"))?,
                    &PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?,
                    &PredefinedMenuItem::show_all(app, Some("全部显示"))?,
                    &sep()?,
                    &PredefinedMenuItem::quit(app, Some("退出 QNote"))?,
                ],
            )?;

            let file_menu = Submenu::with_items(
                app,
                "文件",
                true,
                &[
                    &item("file:new-note", "新建笔记", Some("CmdOrCtrl+N"))?,
                    &item("file:new-qa", "新建问答笔记", None)?,
                    &item("file:qa-dropbox", "问答投递箱…", Some("CmdOrCtrl+Shift+Q"))?,
                    &item("file:new-folder", "新建文件夹", Some("CmdOrCtrl+Shift+N"))?,
                    &sep()?,
                    &item("file:open-folder", "打开文件夹…", Some("CmdOrCtrl+O"))?,
                    &item("file:quick-open", "快速打开…", Some("CmdOrCtrl+Shift+O"))?,
                    &sep()?,
                    &item("file:reveal-in-finder", "在 Finder 中显示", None)?,
                    &item("file:refresh", "刷新文件列表", Some("CmdOrCtrl+R"))?,
                    &sep()?,
                    &item("file:save", "保存", Some("CmdOrCtrl+S"))?,
                    &item("file:rename", "重命名…", None)?,
                    &item("file:trash", "移入废纸篓…", None)?,
                    &sep()?,
                    &item("file:close-tab", "关闭当前标签页", Some("CmdOrCtrl+W"))?,
                    &item("file:close-all-tabs", "关闭全部标签页", None)?,
                    &sep()?,
                    &item("file:export-markdown", "导出整库为 Markdown…", None)?,
                    &item("file:print", "打印…", Some("CmdOrCtrl+P"))?,
                ],
            )?;

            let edit_menu = Submenu::with_items(
                app,
                "编辑",
                true,
                &[
                    &PredefinedMenuItem::undo(app, Some("撤销"))?,
                    &PredefinedMenuItem::redo(app, Some("重做"))?,
                    &sep()?,
                    &PredefinedMenuItem::cut(app, Some("剪切"))?,
                    &PredefinedMenuItem::copy(app, Some("复制"))?,
                    &PredefinedMenuItem::paste(app, Some("粘贴"))?,
                    &PredefinedMenuItem::select_all(app, Some("全选"))?,
                    &sep()?,
                    &item("edit:global-search", "全局搜索…", Some("CmdOrCtrl+K"))?,
                ],
            )?;

            let view_menu = Submenu::with_items(
                app,
                "显示",
                true,
                &[
                    &item("view:toggle-sidebar", "显示/隐藏侧边栏", Some("CmdOrCtrl+\\"))?,
                    &item("view:toggle-outline", "显示/隐藏文档目录", None)?,
                    &sep()?,
                    &item("view:home", "主页", None)?,
                    &item("view:files", "文件", None)?,
                    &item("view:suiji", "闪念", None)?,
                    &item("view:tasks", "任务", None)?,
                    &item("view:calendar", "日历", None)?,
                    &sep()?,
                    &PredefinedMenuItem::fullscreen(app, Some("进入/退出全屏"))?,
                ],
            )?;

            let theme_menu = Submenu::with_items(
                app,
                "主题",
                true,
                &[
                    &item("theme:qnote-pure", "沉静石墨", None)?,
                    &item("theme:qnote-iris", "暮光紫", None)?,
                    &item("theme:qnote-sage", "清透青", None)?,
                    &item("theme:qnote-rose", "樱雾粉", None)?,
                    &item("theme:qnote-dark", "静谧夜", None)?,
                ],
            )?;

            let window_menu = Submenu::with_items(
                app,
                "窗口",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, Some("最小化"))?,
                    &PredefinedMenuItem::maximize(app, Some("缩放"))?,
                    &sep()?,
                    &PredefinedMenuItem::close_window(app, Some("关闭窗口"))?,
                ],
            )?;

            let help_menu = Submenu::with_items(
                app,
                "帮助",
                true,
                &[&item("help:settings", "偏好设置与关于", None)?],
            )?;

            Menu::with_items(
                app,
                &[
                    &app_menu,
                    &file_menu,
                    &edit_menu,
                    &view_menu,
                    &theme_menu,
                    &window_menu,
                    &help_menu,
                ],
            )
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id == "settings" || id == "help:settings" {
                let _ = app.emit("qingji-open-settings", ());
            } else if id == "file:close-tab" {
                // ⌘W 按聚焦窗口分流：悬浮窗直接关闭自身，主窗口仍关闭当前标签页
                let focused = app
                    .webview_windows()
                    .values()
                    .find(|w| w.is_focused().unwrap_or(false))
                    .cloned();
                match focused {
                    Some(win) if win.label() != "main" => {
                        let _ = win.close();
                    }
                    _ => {
                        let _ = app.emit("qingji-menu", id);
                    }
                }
            } else {
                let _ = app.emit("qingji-menu", id);
            }
        });
    builder
        .invoke_handler(tauri::generate_handler![
            platform,
            close_current_window,
            reveal_in_finder,
            open_external_link,
            save_share_image,
            trash_note,
            trash_folder,
            rename_note,
            rename_folder,
            move_entry,
            list_notes,
            list_directory,
            read_note,
            read_asset,
            import_image,
            save_pasted_image,
            scan_import_sources,
            import_markdown_image,
            download_image_asset,
            create_note,
            create_subpage,
            create_directory,
            save_copy,
        save_note_outside,
            backup_notes,
            restore_backup,
            export_markdown,
            write_export_file,
            copy_export_assets,
            save_note,
            caldav_test_connect,
            caldav_pull_events,
            caldav_push_event,
            caldav_delete_event,
            caldav_build_ics,
            webdav_test,
            webdav_list_remote,
            webdav_get_file,
            webdav_put_file,
            webdav_delete_file,
            webdav_get_index,
            webdav_put_index,
            webdav_get_bytes_b64,
            webdav_put_bytes_b64,
            s3_test,
            s3_list_remote,
            s3_get_file,
            s3_put_file,
            s3_delete_file,
            s3_get_index,
            s3_put_index,
            s3_get_bytes_b64,
            s3_put_bytes_b64,
            list_local_assets,
            read_local_asset_b64,
            read_vault_file_b64,
            open_local_file,
            write_sync_asset_b64,
            write_sync_note,
            vault_security_status,
            vault_enable_l2,
            vault_unlock,
            vault_lock,
            vault_recover_with_key,
            list_recovery_drafts,
            restore_recovery_draft,
            dismiss_recovery_draft,
            export_diag_log,
            list_note_snapshots,
            read_note_snapshot,
            record_note_snapshot,
            list_note_history,
            read_note_history_version,
            record_note_history_version,
            delete_note_history_version,
            watch_notes_root,
            clipper_start,
            clipper_stop,
            clipper_status
        ])
        .run(tauri::generate_context!())
        .expect("QNote 启动失败");
}
