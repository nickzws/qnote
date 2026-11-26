use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Component, Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{Emitter, State};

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
/// 笔记文件后缀：md 为普通 Markdown，qnote 为轻记结构化笔记。
/// 内部格式标识仍使用 "qingji"，避免影响前端与文档内容格式。
fn note_format(ext: &str) -> Option<&'static str> {
    match ext {
        "md" => Some("md"),
        "qnote" => Some("qingji"),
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
            notes.push(Note {
                path: rel.to_string_lossy().into_owned(),
                name: path
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                folder: rel
                    .parent()
                    .unwrap_or(Path::new(""))
                    .to_string_lossy()
                    .into_owned(),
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
            .into_owned();
        if kind.is_dir() && name != "assets" && !name.starts_with('.') {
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
                    folder: folder.clone(),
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
async fn read_note(root: String, path: String) -> Result<NoteData, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let file = existing_file(&root_path(&root)?, &path)?;
        let bytes = fs::read(file).map_err(|e| format!("读取失败：{e}"))?;
        let rev = revision(&bytes);
        let content = String::from_utf8(bytes).map_err(|_| "文件不是 UTF-8 文本".to_string())?;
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
fn read_limited_image(path: &Path) -> Result<Vec<u8>, String> {
    use std::io::Read;
    const LIMIT: u64 = 16 * 1024 * 1024;
    let file = fs::File::open(path).map_err(|e| format!("读取图片失败：{e}"))?;
    let mut bytes = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("读取图片失败：{e}"))?;
    if bytes.len() as u64 > LIMIT {
        return Err("图片超过 16 MB".into());
    }
    Ok(bytes)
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
fn import_image_file(root: String, path: String, source: String) -> Result<String, String> {
    use std::io::Write;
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
    let directory = note.parent().ok_or("无法读取笔记目录")?.join("assets");
    fs::create_dir_all(&directory).map_err(|e| format!("创建附件目录失败：{e}"))?;
    let directory = fs::canonicalize(directory).map_err(|e| e.to_string())?;
    if !directory.starts_with(&root) {
        return Err("附件目录不在笔记库中".into());
    }
    let stem = source
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("image");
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
                if let Err(e) = output.write_all(&bytes).and_then(|_| output.sync_all()) {
                    drop(output);
                    let _ = fs::remove_file(&target);
                    return Err(format!("保存图片失败：{e}"));
                }
                return Ok(format!("assets/{name}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if fs::canonicalize(&target)
                    .map(|p| p.starts_with(&root))
                    .unwrap_or(false)
                    && read_limited_image(&target)
                        .map(|old| old == bytes)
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
#[tauri::command]
async fn create_note(
    root: String,
    folder: String,
    name: String,
    format: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || create_note_file(root, folder, name, format))
        .await
        .map_err(|e| format!("新建笔记失败：{e}"))?
}
fn create_note_file(
    root: String,
    folder: String,
    name: String,
    format: String,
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
        "markdown" => "md",
        "qingji" => "qnote",
        _ => return Err("不支持的文件格式".into()),
    };
    let filename = format!("{name}.{ext}");
    let path = if folder.is_empty() {
        filename.clone()
    } else {
        format!("{folder}/{filename}")
    };
    let content = if ext == "md" {
        ""
    } else {
        "{\"format\":\"qingji\",\"version\":1,\"content\":{\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\"}]}}\n"
    };
    use std::io::Write;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dir.join(filename))
        .map_err(|e| format!("无法新建笔记：{e}"))?;
    file.write_all(content.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("写入失败，可能留下不完整的新文件：{e}"))?;
    Ok(path)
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
        || name.contains('/')
        || name.contains('\\')
        || name.starts_with('.')
    {
        return Err("请输入有效的文件夹名称".into());
    }
    fs::create_dir(dir.join(name)).map_err(|e| format!("无法新建文件夹：{e}"))
}
#[tauri::command]
async fn save_copy(root: String, path: String, content: String) -> Result<CopyData, String> {
    tauri::async_runtime::spawn_blocking(move || save_copy_file(&root, &path, &content))
        .await
        .map_err(|e| format!("保存副本失败：{e}"))?
}
fn save_copy_file(root: &str, path: &str, content: &str) -> Result<CopyData, String> {
    use std::io::Write;
    let root = root_path(root)?;
    let relative = relative_path(path)?;
    let ext = relative
        .extension()
        .and_then(|v| v.to_str())
        .filter(|v| *v == "md" || *v == "qnote")
        .ok_or("不支持的笔记格式")?;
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
            .write_all(content.as_bytes())
            .and_then(|_| file.sync_all())
        {
            drop(file);
            let _ = fs::remove_file(&destination);
            return Err(format!("保存副本失败：{e}"));
        }
        return Ok(CopyData {
            path: parent.join(filename).to_string_lossy().into_owned(),
            content: content.to_string(),
            revision: revision(content.as_bytes()),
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
    tauri::async_runtime::spawn_blocking(move || {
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
        for entry in entries {
            let relative = relative_path(&entry.path)?;
            let file = target.join(relative);
            if let Some(parent) = file.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建备份目录失败：{e}"))?;
            }
            fs::write(&file, entry.content.as_bytes())
                .map_err(|e| format!("写入备份失败：{e}"))?;
        }
        Ok(id)
    })
    .await
    .map_err(|e| format!("备份失败：{e}"))?
}

/// 用指定备份覆盖回库内文件，返回恢复的文件数。
#[tauri::command]
async fn restore_backup(root: String, backup: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = root_path(&root)?;
        let id = Path::new(&backup);
        let mut parts = id.components();
        match (parts.next(), parts.next()) {
            (Some(Component::Normal(_)), None) => {}
            _ => return Err("备份标识无效".into()),
        }
        let base = fs::canonicalize(backup_root(&root))
            .map_err(|e| format!("找不到备份目录：{e}"))?;
        let source =
            fs::canonicalize(base.join(id)).map_err(|e| format!("找不到备份：{e}"))?;
        if !source.starts_with(&base) || !source.is_dir() {
            return Err("备份不在笔记库中".into());
        }
        let mut count = 0usize;
        copy_backup_files(&base, &source, &root, &mut count)?;
        Ok(count)
    })
    .await
    .map_err(|e| format!("回滚失败：{e}"))?
}

fn copy_backup_files(
    base: &Path,
    dir: &Path,
    root: &Path,
    count: &mut usize,
) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| format!("读取备份失败：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        if kind.is_dir() {
            copy_backup_files(base, &path, root, count)?;
        } else if kind.is_file() {
            let relative = path.strip_prefix(base).map_err(|e| e.to_string())?;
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
    if source.extension().and_then(|s| s.to_str()) != Some("qnote") {
        return Err("只能导出轻记格式的笔记".into());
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
async fn save_note(
    root: String,
    path: String,
    content: String,
    expected_revision: String,
    lock: State<'_, FileLock>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "保存锁不可用".to_string())?;
        save_file(&root, &path, &content, &expected_revision)
    })
    .await
    .map_err(|e| format!("保存失败：{e}"))?
}
fn save_file(
    root: &str,
    path: &str,
    content: &str,
    expected_revision: &str,
) -> Result<String, String> {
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
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let tmp = file.with_file_name(format!(
        ".{}.qnote-tmp-{}-{nonce}",
        file.file_name().unwrap_or_default().to_string_lossy(),
        std::process::id()
    ));
    save_with_temp(&file, &tmp, content, expected_revision, permissions)?;
    Ok(revision(content.as_bytes()))
}
fn save_with_temp(
    file: &Path,
    tmp: &Path,
    content: &str,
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
            .write_all(content.as_bytes())
            .and_then(|_| output.sync_all())
            .map_err(|e| format!("保存失败：{e}"))?;
        if file_revision(file)? != expected_revision {
            return Err("文件在保存期间被修改，未覆盖原文件。".into());
        }
        fs::rename(tmp, file).map_err(|e| format!("替换文件失败：{e}"))?;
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
            "新内容",
            &revision("原笔记".as_bytes()),
            permissions
        )
        .is_err());
        assert_eq!(fs::read_to_string(&note).unwrap(), "原笔记");
        assert_eq!(fs::read_to_string(&tmp).unwrap(), "已有内容");
        fs::remove_dir_all(&dir).unwrap();
    }
    #[test]
    fn create_note_never_overwrites_and_rejects_invalid_names() {
        let dir = std::env::temp_dir().join(format!("qingji-create-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("已有.md"), "原内容").unwrap();
        let root = dir.to_string_lossy().into_owned();
        assert!(
            create_note_file(root.clone(), "".into(), "已有".into(), "markdown".into()).is_err()
        );
        assert!(
            create_note_file(root.clone(), "".into(), "../越界".into(), "markdown".into()).is_err()
        );
        assert_eq!(fs::read_to_string(dir.join("已有.md")).unwrap(), "原内容");
        assert_eq!(
            create_note_file(root, "".into(), "新笔记".into(), "qingji".into()).unwrap(),
            "新笔记.qnote"
        );
        assert!(fs::read_to_string(dir.join("新笔记.qnote"))
            .unwrap()
            .contains("\"format\":\"qingji\""));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    #[cfg(target_os = "macos")]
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
    #[cfg(target_os = "macos")]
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
        fs::write(dir.join("note.qnote"), "{}").unwrap();
        fs::write(dir.join("note.md"), "原有内容").unwrap();
        assert!(export_markdown_file(
            dir.to_string_lossy().into(),
            "note.qnote".into(),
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
        fs::write(root.join("note.qnote"), "{}").unwrap();
        let source = base.join("photo.png");
        fs::write(&source, [1u8, 2, 3]).unwrap();
        let args = || {
            (
                root.to_string_lossy().into_owned(),
                "note.qnote".to_string(),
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
#[tauri::command]
fn platform() -> String {
    std::env::consts::OS.to_string()
}
#[tauri::command]
async fn reveal_in_finder(root: String, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || reveal_in_finder_impl(root, path))
        .await
        .map_err(|e| format!("无法打开访达：{e}"))?
}
fn reveal_in_finder_impl(root: String, path: String) -> Result<(), String> {
    let file = existing_file(&root_path(&root)?, &path)?;
    #[cfg(target_os = "macos")]
    {
        let result = std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(file)
            .status()
            .map_err(|e| format!("无法打开访达：{e}"))?;
        if !result.success() {
            return Err("无法在访达中显示文件".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = file;
        Err("此平台不支持在访达中显示文件".into())
    }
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
    #[cfg(not(target_os = "macos"))]
    Err("此平台暂不支持打开网页链接".into())
}
#[tauri::command]
async fn trash_note(
    root: String,
    path: String,
    expected_revision: String,
    lock: State<'_, FileLock>,
) -> Result<(), String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        trash_file(&root, &path, &expected_revision)
    })
    .await
    .map_err(|e| format!("操作失败：{e}"))?
}
fn trash_file(root: &str, path: &str, expected_revision: &str) -> Result<(), String> {
    let file = existing_file(&root_path(root)?, path)?;
    if !matches!(
        file.extension().and_then(|v| v.to_str()),
        Some("md" | "qnote")
    ) {
        return Err("只能将笔记移入废纸篓".into());
    }
    if file_revision(&file)? != expected_revision {
        return Err("文件已被外部修改，未移入废纸篓。请先重新打开。".into());
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let name = file.to_str().ok_or("文件路径不是有效的 UTF-8")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(name));
        NSFileManager::defaultManager()
            .trashItemAtURL_resultingItemURL_error(&url, None)
            .map_err(|e| format!("无法移入废纸篓：{e}"))?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    Err("此平台暂不支持移入废纸篓".into())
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
        if name == "assets" || name.starts_with('.') {
            return Err("不能移除附件或隐藏文件夹".into());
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
        let _ = folder;
        Err("此平台暂不支持移入废纸篓".into())
    }
}
#[tauri::command]
async fn rename_note(
    root: String,
    path: String,
    name: String,
    expected_revision: String,
    lock: State<'_, FileLock>,
) -> Result<String, String> {
    let lock = Arc::clone(&lock.0);
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = lock.lock().map_err(|_| "文件锁不可用".to_string())?;
        rename_note_file(&root, &path, &name, &expected_revision)
    })
    .await
    .map_err(|e| format!("重命名失败：{e}"))?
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
        .filter(|v| *v == "md" || *v == "qnote")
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
        let _ = (parent, filename, dest);
        Err("此平台暂不支持重命名笔记".into())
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
            .map(|s| s == "assets" || s.starts_with('.'))
            .unwrap_or(true),
        _ => true,
    }) {
        return Err("不能重命名附件或隐藏文件夹".into());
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
        let _ = (parent, target);
        Err("此平台暂不支持重命名文件夹".into())
    }
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(FileLock::default())
        .plugin(tauri_plugin_dialog::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_notes_saf::init());
    builder
        .menu(|app| {
            let menu = tauri::menu::Menu::default(app)?;
            #[cfg(target_os = "macos")]
            {
                // 在应用菜单「关于」之后加入「设置…」，作为界面上隐藏入口的兜底
                let settings_item = tauri::menu::MenuItem::with_id(
                    app,
                    "settings",
                    "设置…",
                    true,
                    Some("CmdOrCtrl+,"),
                )?;
                if let Some(tauri::menu::MenuItemKind::Submenu(app_menu)) =
                    menu.items()?.into_iter().next()
                {
                    app_menu.insert(&settings_item, 2)?;
                    app_menu.insert(&tauri::menu::PredefinedMenuItem::separator(app)?, 3)?;
                }
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "settings" {
                let _ = app.emit("qingji-open-settings", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            platform,
            reveal_in_finder,
            open_external_link,
            trash_note,
            trash_folder,
            rename_note,
            rename_folder,
            list_notes,
            list_directory,
            read_note,
            read_asset,
            import_image,
            create_note,
            create_directory,
            save_copy,
            backup_notes,
            restore_backup,
            export_markdown,
            save_note
        ])
        .run(tauri::generate_context!())
        .expect("轻记启动失败");
}
