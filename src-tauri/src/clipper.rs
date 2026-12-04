use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};

use crate::envelope;

#[derive(Default)]
pub struct ClipperState {
    inner: Mutex<Option<ClipperHandle>>,
    last_error: Mutex<String>,
}

struct ClipperHandle {
    port: u16,
    root: String,
    stop_flag: Arc<AtomicBool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipperStatus {
    pub running: bool,
    pub port: u16,
    pub root: String,
    pub last_error: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipImagePayload {
    key: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    data_b64: String,
    #[serde(default)]
    mime: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipRequestPayload {
    #[serde(default = "default_mode")]
    mode: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    folder: String,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    blocks: Vec<Value>,
    #[serde(default)]
    images: Vec<ClipImagePayload>,
    #[serde(default)]
    text: String,
}

fn default_mode() -> String {
    "article".to_string()
}

pub fn status(state: &ClipperState) -> ClipperStatus {
    let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    let err = state
        .last_error
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    if let Some(handle) = guard.as_ref() {
        ClipperStatus {
            running: !handle.stop_flag.load(Ordering::Relaxed),
            port: handle.port,
            root: handle.root.clone(),
            last_error: err,
        }
    } else {
        ClipperStatus {
            running: false,
            port: 0,
            root: String::new(),
            last_error: err,
        }
    }
}

pub fn stop(state: &ClipperState) {
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(handle) = guard.take() {
        handle.stop_flag.store(true, Ordering::Relaxed);
        // 唤醒 accept() 阻塞
        let _ = TcpStream::connect(("127.0.0.1", handle.port));
    }
}

pub fn start(
    app: AppHandle,
    state: &ClipperState,
    root: String,
    port: u16,
    token: String,
) -> Result<ClipperStatus, String> {
    if root.trim().is_empty() {
        return Err("请先选择本地笔记库文件夹".into());
    }
    if port < 1024 {
        return Err("端口号请设置在 1024 ～ 65535 之间".into());
    }
    if token.trim().len() < 6 {
        return Err("配对密钥长度不能少于 6 位".into());
    }

    stop(state);

    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| {
        let msg = format!("端口 {port} 启动失败：{e}");
        if let Ok(mut err_g) = state.last_error.lock() {
            *err_g = msg.clone();
        }
        msg
    })?;
    let _ = listener.set_nonblocking(false);

    let stop_flag = Arc::new(AtomicBool::new(false));
    let thread_stop = Arc::clone(&stop_flag);
    let thread_root = root.clone();
    let thread_token = token.clone();
    let thread_app = app.clone();

    if let Ok(mut err_g) = state.last_error.lock() {
        err_g.clear();
    }

    thread::spawn(move || {
        for incoming in listener.incoming() {
            if thread_stop.load(Ordering::Relaxed) {
                break;
            }
            match incoming {
                Ok(stream) => {
                    if thread_stop.load(Ordering::Relaxed) {
                        break;
                    }
                    let app_c = thread_app.clone();
                    let root_c = thread_root.clone();
                    let token_c = thread_token.clone();
                    thread::spawn(move || {
                        handle_connection(stream, &app_c, &root_c, &token_c);
                    });
                }
                Err(_) => {
                    if thread_stop.load(Ordering::Relaxed) {
                        break;
                    }
                }
            }
        }
    });

    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    *guard = Some(ClipperHandle {
        port,
        root: root.clone(),
        stop_flag,
    });

    Ok(ClipperStatus {
        running: true,
        port,
        root,
        last_error: String::new(),
    })
}

fn handle_connection(mut stream: TcpStream, app: &AppHandle, root: &str, expected_token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let (method, path, auth_header, body) = match read_http_request(&mut stream) {
        Ok(req) => req,
        Err(msg) => {
            write_json_response(&mut stream, 400, &json!({ "ok": false, "error": msg }));
            return;
        }
    };

    if method.eq_ignore_ascii_case("OPTIONS") {
        write_cors_preflight(&mut stream);
        return;
    }

    // 校验 Bearer Token（防止任意网页扫描 127.0.0.1 写入数据）
    let provided = auth_header
        .strip_prefix("Bearer ")
        .or_else(|| auth_header.strip_prefix("bearer "))
        .unwrap_or("")
        .trim();
    if provided != expected_token.trim() {
        write_json_response(
            &mut stream,
            401,
            &json!({ "ok": false, "error": "配对密钥无效或缺失" }),
        );
        return;
    }

    match (method.as_str(), path.as_str()) {
        ("GET", "/v1/ping") => {
            let root_name = Path::new(root)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("QNote");
            write_json_response(
                &mut stream,
                200,
                &json!({
                    "ok": true,
                    "app": "QNote",
                    "rootName": root_name,
                    "defaultFolder": "剪藏"
                }),
            );
        }
        ("GET", "/v1/folders") => match list_vault_folders(root) {
            Ok(folders) => write_json_response(&mut stream, 200, &json!({ "ok": true, "folders": folders })),
            Err(e) => write_json_response(&mut stream, 500, &json!({ "ok": false, "error": e })),
        },
        ("POST", "/v1/clip") => {
            let payload: ClipRequestPayload = match serde_json::from_slice(&body) {
                Ok(p) => p,
                Err(e) => {
                    write_json_response(
                        &mut stream,
                        400,
                        &json!({ "ok": false, "error": format!("请求体 JSON 格式错误：{e}") }),
                    );
                    return;
                }
            };
            match process_clip(app, root, payload) {
                Ok(res) => write_json_response(&mut stream, 200, &res),
                Err(e) => write_json_response(&mut stream, 500, &json!({ "ok": false, "error": e })),
            }
        }
        _ => write_json_response(
            &mut stream,
            404,
            &json!({ "ok": false, "error": "未找到对应接口" }),
        ),
    }
}

fn read_http_request(stream: &mut TcpStream) -> Result<(String, String, String, Vec<u8>), String> {
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 4096];
    let header_end;
    loop {
        let n = stream
            .read(&mut temp)
            .map_err(|e| format!("读取请求失败：{e}"))?;
        if n == 0 {
            return Err("连接提前关闭".into());
        }
        buf.extend_from_slice(&temp[..n]);
        if let Some(pos) = find_subslice(&buf, b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Err("请求头过大".into());
        }
    }

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_str.lines();
    let request_line = lines.next().ok_or("缺少请求行")?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().ok_or("缺少请求方法")?.to_uppercase();
    let raw_target = parts.next().ok_or("缺少请求路径")?;
    let path = raw_target.split('?').next().unwrap_or(raw_target).to_string();

    let mut content_length: usize = 0;
    let mut auth_header = String::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val.parse().unwrap_or(0);
            } else if key == "authorization" {
                auth_header = val.to_string();
            }
        }
    }

    // 上限 32MB，防止超大恶意请求
    if content_length > 32 * 1024 * 1024 {
        return Err("请求体超过 32MB 上限".into());
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        let n = stream
            .read(&mut temp)
            .map_err(|e| format!("读取请求体失败：{e}"))?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&temp[..n]);
    }
    body.truncate(content_length);

    Ok((method, path, auth_header, body))
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn write_cors_preflight(stream: &mut TcpStream) {
    let resp = "HTTP/1.1 204 No Content\r\n\
        Access-Control-Allow-Origin: *\r\n\
        Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
        Access-Control-Allow-Headers: Authorization, Content-Type\r\n\
        Access-Control-Max-Age: 86400\r\n\
        Content-Length: 0\r\n\
        Connection: close\r\n\r\n";
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn write_json_response(stream: &mut TcpStream, status_code: u16, body: &Value) {
    let status_text = match status_code {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        _ => "Internal Server Error",
    };
    let json_bytes = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {status_code} {status_text}\r\n\
        Content-Type: application/json; charset=utf-8\r\n\
        Access-Control-Allow-Origin: *\r\n\
        Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
        Access-Control-Allow-Headers: Authorization, Content-Type\r\n\
        Content-Length: {}\r\n\
        Connection: close\r\n\r\n",
        json_bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(&json_bytes);
    let _ = stream.flush();
}

fn list_vault_folders(root: &str) -> Result<Vec<String>, String> {
    let root_dir = fs::canonicalize(root).map_err(|e| format!("无法访问笔记库：{e}"))?;
    let mut out = Vec::new();
    collect_folders(&root_dir, &root_dir, &mut out);
    out.sort();
    Ok(out)
}

fn collect_folders(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with('.') || name_str == "assets" || name_str == "闪念" {
            continue;
        }
        if let Ok(rel) = path.strip_prefix(root) {
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if !rel_str.is_empty() {
                out.push(rel_str);
            }
        }
        collect_folders(root, &path, out);
    }
}

fn sanitize_filename(raw: &str) -> String {
    let trimmed = raw.trim();
    let base = if trimmed.is_empty() {
        "网页剪藏"
    } else {
        trimmed
    };
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' | '\t' => ' ',
            _ => c,
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let truncated: String = collapsed.chars().take(72).collect();
    if truncated.is_empty() {
        "网页剪藏".to_string()
    } else {
        truncated
    }
}

fn sanitize_rel_folder(raw: &str) -> String {
    let cleaned = raw.trim().replace('\\', "/");
    let parts: Vec<&str> = cleaned
        .split('/')
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .collect();
    if parts.is_empty() {
        "剪藏".to_string()
    } else {
        parts.join("/")
    }
}

fn ext_from_mime_or_url(mime: &str, url: &str) -> &'static str {
    let m = mime.to_ascii_lowercase();
    if m.contains("png") {
        return "png";
    }
    if m.contains("webp") {
        return "webp";
    }
    if m.contains("gif") {
        return "gif";
    }
    if m.contains("svg") {
        return "svg";
    }
    if m.contains("jpeg") || m.contains("jpg") {
        return "jpg";
    }
    let u = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if u.ends_with(".png") {
        "png"
    } else if u.ends_with(".webp") {
        "webp"
    } else if u.ends_with(".gif") {
        "gif"
    } else if u.ends_with(".svg") {
        "svg"
    } else {
        "jpg"
    }
}

fn decode_image_bytes(img: &ClipImagePayload, page_url: &str) -> Option<(Vec<u8>, &'static str)> {
    if !img.data_b64.trim().is_empty() {
        let raw_b64 = img
            .data_b64
            .trim()
            .split_once(",")
            .map(|(_, b)| b)
            .unwrap_or(img.data_b64.trim());
        if let Ok(bytes) = B64.decode(raw_b64) {
            if !bytes.is_empty() && bytes.len() <= 20 * 1024 * 1024 {
                return Some((bytes, ext_from_mime_or_url(&img.mime, &img.url)));
            }
        }
    }
    if img.url.starts_with("http://") || img.url.starts_with("https://") {
        let fetched = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(12))
                .build()
                .ok()?;
            let mut req = client.get(&img.url).header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            );
            if !page_url.is_empty() {
                req = req.header("Referer", page_url);
            }
            let resp = req.send().await.ok()?;
            if !resp.status().is_success() {
                return None;
            }
            let ct = resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let bytes = resp.bytes().await.ok()?;
            if bytes.is_empty() || bytes.len() > 20 * 1024 * 1024 {
                return None;
            }
            Some((bytes.to_vec(), ext_from_mime_or_url(&ct, &img.url)))
        });
        if fetched.is_some() {
            return fetched;
        }
    }
    None
}

fn save_clip_asset(
    root_dir: &Path,
    assets_dir: &Path,
    stem: &str,
    ext: &str,
    bytes: &[u8],
) -> Result<String, String> {
    fs::create_dir_all(assets_dir).map_err(|e| format!("创建附件目录失败：{e}"))?;
    let canon_assets = fs::canonicalize(assets_dir).map_err(|e| e.to_string())?;
    if !canon_assets.starts_with(root_dir) {
        return Err("附件目录不在笔记库内".into());
    }
    for idx in 0..1000 {
        let filename = if idx == 0 {
            format!("{stem}.{ext}")
        } else {
            format!("{stem}-{idx}.{ext}")
        };
        let target = canon_assets.join(&filename);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut f) => {
                f.write_all(bytes)
                    .and_then(|_| f.sync_all())
                    .map_err(|e| format!("写入图片失败：{e}"))?;
                return Ok(format!("assets/{filename}"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("保存图片失败：{e}")),
        }
    }
    Err("同名图片过多".into())
}

fn replace_image_keys(node: &mut Value, map: &std::collections::HashMap<String, String>) {
    if let Some(obj) = node.as_object_mut() {
        if obj.get("type").and_then(|v| v.as_str()) == Some("image") {
            if let Some(attrs) = obj.get_mut("attrs").and_then(|v| v.as_object_mut()) {
                if let Some(key) = attrs.get("imageKey").and_then(|v| v.as_str()) {
                    if let Some(local_src) = map.get(key) {
                        attrs.insert("src".to_string(), Value::String(local_src.clone()));
                    }
                    attrs.remove("imageKey");
                }
            }
        }
        if let Some(content) = obj.get_mut("content").and_then(|v| v.as_array_mut()) {
            for child in content {
                replace_image_keys(child, map);
            }
        }
    }
}

fn process_clip(app: &AppHandle, root: &str, payload: ClipRequestPayload) -> Result<Value, String> {
    let root_dir = fs::canonicalize(root).map_err(|e| format!("无法访问笔记库：{e}"))?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);

    // 闪念模式：直接把图片存到 闪念/assets/ 并通知前端写入今日闪念
    if payload.mode == "suiji" {
        let suiji_assets = root_dir.join("闪念").join("assets");
        let mut asset_paths = Vec::new();
        for (i, img) in payload.images.iter().enumerate() {
            if let Some((bytes, ext)) = decode_image_bytes(img, &payload.url) {
                let stem = format!("clip-{ts}-{i}");
                if let Ok(rel) = save_clip_asset(&root_dir, &suiji_assets, &stem, ext, &bytes) {
                    asset_paths.push(rel);
                }
            }
        }
        let _ = app.emit(
            "qnote-clipper-suiji",
            json!({
                "root": root,
                "text": payload.text,
                "url": payload.url,
                "title": payload.title,
                "tags": payload.tags,
                "assetPaths": asset_paths,
            }),
        );
        return Ok(json!({
            "ok": true,
            "mode": "suiji",
            "title": payload.title,
        }));
    }

    let folder_rel = sanitize_rel_folder(&payload.folder);
    let target_dir = root_dir.join(&folder_rel);
    fs::create_dir_all(&target_dir).map_err(|e| format!("创建剪藏目录失败：{e}"))?;
    let canon_dir = fs::canonicalize(&target_dir).map_err(|e| e.to_string())?;
    if !canon_dir.starts_with(&root_dir) {
        return Err("剪藏目录越界".into());
    }

    // 1. 本地化图片到 <folder>/assets/
    let assets_dir = canon_dir.join("assets");
    let mut image_map = std::collections::HashMap::new();
    for (i, img) in payload.images.iter().enumerate() {
        if let Some((bytes, ext)) = decode_image_bytes(img, &payload.url) {
            let stem = format!("clip-{ts}-{i}");
            if let Ok(rel) = save_clip_asset(&root_dir, &assets_dir, &stem, ext, &bytes) {
                image_map.insert(img.key.clone(), rel);
            }
        }
    }

    // 2. 构建标准 QNote TipTap 文档节点
    let title = sanitize_filename(&payload.title);
    let mut doc_blocks: Vec<Value> = Vec::new();
    doc_blocks.push(json!({
        "type": "heading",
        "attrs": { "level": 1 },
        "content": [{ "type": "text", "text": title }]
    }));

    if !payload.url.trim().is_empty() {
        let mut meta_parts = vec![
            json!({ "type": "text", "text": "来源：" }),
            json!({
                "type": "text",
                "text": payload.url.trim(),
                "marks": [{ "type": "link", "attrs": { "href": payload.url.trim() } }]
            }),
        ];
        if !payload.tags.is_empty() {
            let tag_str = payload
                .tags
                .iter()
                .map(|t| format!("#{}", t.trim().trim_start_matches('#')))
                .collect::<Vec<_>>()
                .join(" ");
            meta_parts.push(json!({ "type": "text", "text": format!("  {tag_str}") }));
        }
        doc_blocks.push(json!({
            "type": "blockquote",
            "content": [{ "type": "paragraph", "content": meta_parts }]
        }));
    }

    if !payload.blocks.is_empty() {
        for mut block in payload.blocks {
            replace_image_keys(&mut block, &image_map);
            doc_blocks.push(block);
        }
    } else if !payload.text.trim().is_empty() {
        for line in payload.text.lines() {
            let l = line.trim();
            if !l.is_empty() {
                doc_blocks.push(json!({
                    "type": "paragraph",
                    "content": [{ "type": "text", "text": l }]
                }));
            }
        }
    }

    // 若只有图片（如截图模式）且 blocks 为空，直接把所有图片追加成图片块
    if image_map.len() > 0 && doc_blocks.iter().all(|b| b.get("type").and_then(|v| v.as_str()) != Some("image")) {
        let mut sorted: Vec<(&String, &String)> = image_map.iter().collect();
        sorted.sort_by(|a, b| a.0.cmp(b.0));
        for (_, src) in sorted {
            doc_blocks.push(json!({
                "type": "image",
                "attrs": { "src": src }
            }));
        }
    }

    if doc_blocks.len() <= 2 {
        doc_blocks.push(json!({ "type": "paragraph" }));
    }

    let qn_doc = json!({
        "format": "qingji",
        "version": 1,
        "content": {
            "type": "doc",
            "content": doc_blocks
        }
    });
    let encoded_json = serde_json::to_string_pretty(&qn_doc).map_err(|e| e.to_string())? + "\n";

    // 若开启了保险箱加密，尝试用已解锁的 DEK 加密落盘
    let keys = app.state::<envelope::VaultKeyState>();
    let dek = if envelope::vault_meta_path(&root_dir).is_file() {
        Some(*keys.get(&root_dir).ok_or("笔记库已锁定，请先在 QNote 解锁后再剪藏")?)
    } else {
        None
    };
    let bytes = envelope::encode_note_bytes(&encoded_json, dek.as_ref()).map_err(|e| e.to_string())?;

    // 3. 原子写入不重名文件
    for idx in 0..200 {
        let name = if idx == 0 {
            format!("{title}.qn")
        } else {
            format!("{title} {}.qn", idx + 1)
        };
        let target = canon_dir.join(&name);
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(mut f) => {
                f.write_all(&bytes)
                    .and_then(|_| f.sync_all())
                    .map_err(|e| format!("保存剪藏笔记失败：{e}"))?;
                let rel_path = format!("{folder_rel}/{name}");
                let _ = app.emit(
                    "qnote-clipper-received",
                    json!({
                        "root": root,
                        "path": rel_path,
                        "folder": folder_rel,
                        "title": name.trim_end_matches(".qn"),
                        "mode": payload.mode,
                    }),
                );
                return Ok(json!({
                    "ok": true,
                    "mode": payload.mode,
                    "path": rel_path,
                    "folder": folder_rel,
                    "imagesSaved": image_map.len(),
                }));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("创建剪藏文件失败：{e}")),
        }
    }

    Err("同名剪藏文件过多，请更换标题".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_filename_strips_illegal_chars() {
        assert_eq!(sanitize_filename("Go/并发:模式?实战*"), "Go 并发 模式 实战");
        assert_eq!(sanitize_filename("   "), "网页剪藏");
    }

    #[test]
    fn sanitize_rel_folder_defaults_to_clip() {
        assert_eq!(sanitize_rel_folder(""), "剪藏");
        assert_eq!(sanitize_rel_folder("../evil/剪藏"), "evil/剪藏");
        assert_eq!(sanitize_rel_folder("剪藏/技术"), "剪藏/技术");
    }
}
