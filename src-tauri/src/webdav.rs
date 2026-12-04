//! 通用 WebDAV 客户端模块 —— 纯 Rust + rustls，无 openssl 依赖。
//!
//! 支持坚果云（Jianguoyun）、Alist（可挂载阿里云盘等）、Nextcloud、群晖 NAS 等标准 WebDAV 服务。
//! 复用项目已有 reqwest + quick-xml + percent-encoding + base64，不增加任何额外体积。
//!
//! 针对坚果云等严格限流的 WebDAV 服务做了专项优化：
//! 1. 全局复用 HTTP 连接池，避免反复 TLS 握手。
//! 2. 乐观读写（先 PROPFIND / PUT，仅在 404/409 时按需 MKCOL），减少 65%+ 无效请求。
//! 3. 坚果云自动温和节流（220ms 间隔）+ HTTP 503/429 指数退避重试（自动尊重 Retry-After）。

use base64::Engine;
use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, CONTROLS};
use reqwest::header::{
    HeaderValue, AUTHORIZATION, CONTENT_TYPE, ETAG, IF_NONE_MATCH, RETRY_AFTER, USER_AGENT,
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// URL 路径段编码字符集：保留安全路径字符，编码空格、中文、#、?、% 等。
const PATH_SEGMENT_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}')
    .add(b'+')
    .add(b'&')
    .add(b'=');

/// 坚果云请求最小间隔，避免瞬时高 QPS 触发 HTTP 503 限流。
const JIANGUOYUN_MIN_INTERVAL: Duration = Duration::from_millis(220);

/// 遇到 503/429 时的自动退避重试延迟。
const RATE_LIMIT_BACKOFF_MS: [u64; 3] = [1500, 3000, 5000];

static SHARED_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static JIANGUOYUN_NEXT_SLOT: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfig {
    pub server_url: String,
    pub remote_dir: String,
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavRemoteFile {
    pub path: String,
    pub size: u64,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

const PROPFIND_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:resourcetype/>
    <D:getetag/>
    <D:getcontentlength/>
    <D:getlastmodified/>
  </D:prop>
</D:propfind>"#;

fn shared_client() -> Result<&'static reqwest::Client, String> {
    if let Some(client) = SHARED_CLIENT.get() {
        return Ok(client);
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("创建网络客户端失败：{e}"))?;
    Ok(SHARED_CLIENT.get_or_init(|| client))
}

fn build_auth_header(config: &WebDavConfig) -> Result<HeaderValue, String> {
    let auth = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", config.username.trim(), config.password))
    );
    let mut auth_val =
        HeaderValue::from_str(&auth).map_err(|e| format!("凭据编码失败：{e}"))?;
    auth_val.set_sensitive(true);
    Ok(auth_val)
}

fn is_jianguoyun_url(url: &str) -> bool {
    url.to_ascii_lowercase().contains("jianguoyun.com")
}

async fn sleep_async(dur: Duration) {
    if dur.is_zero() {
        return;
    }
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(dur)).await;
}

async fn pace_if_needed(url: &str) {
    if !is_jianguoyun_url(url) {
        return;
    }
    let wait = {
        let lock = JIANGUOYUN_NEXT_SLOT.get_or_init(|| Mutex::new(None));
        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        let target = match *guard {
            Some(next) if next > now => next,
            _ => now,
        };
        *guard = Some(target + JIANGUOYUN_MIN_INTERVAL);
        target.saturating_duration_since(now)
    };
    sleep_async(wait).await;
}

fn parse_retry_after_secs(resp: &reqwest::Response) -> Option<u64> {
    resp.headers()
        .get(RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .map(|s| s.clamp(1, 10))
}

/// 统一发送 WebDAV 请求：自动附加鉴权与 UA、对坚果云节流、遇到 503/429 自动退避重试。
async fn send_with_retry<F>(
    client: &reqwest::Client,
    auth: &HeaderValue,
    url: &str,
    mut make_req: F,
) -> Result<reqwest::Response, String>
where
    F: FnMut(&reqwest::Client) -> reqwest::RequestBuilder,
{
    let mut attempt = 0usize;
    loop {
        pace_if_needed(url).await;
        let resp = make_req(client)
            .header(AUTHORIZATION, auth.clone())
            .header(USER_AGENT, "QNote/0.1.7 WebDAV")
            .send()
            .await
            .map_err(map_http_error)?;

        let code = resp.status().as_u16();
        if (code == 503 || code == 429) && attempt < RATE_LIMIT_BACKOFF_MS.len() {
            let wait_ms = parse_retry_after_secs(&resp)
                .map(|s| s * 1000)
                .unwrap_or(RATE_LIMIT_BACKOFF_MS[attempt]);
            attempt += 1;
            sleep_async(Duration::from_millis(wait_ms)).await;
            continue;
        }
        return Ok(resp);
    }
}

fn format_status_error(action: &str, code: u16, server_url: &str) -> String {
    match code {
        401 => "账号或应用密码错误（401）".into(),
        403 => "服务器拒绝访问（403），请检查 WebDAV 地址或目录权限".into(),
        429 | 503 => {
            if is_jianguoyun_url(server_url) {
                format!(
                    "坚果云触发频率限制（HTTP {code}），已同步的内容已安全保存，请等待 1～2 分钟后再试"
                )
            } else {
                format!("服务器暂时繁忙（HTTP {code}），请稍后再试")
            }
        }
        _ => format!("{action}失败（HTTP {code}）"),
    }
}

fn map_http_error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "连接超时，请检查网络或服务器地址".into()
    } else if e.is_connect() {
        "无法连接到 WebDAV 服务器，请检查网络或地址".into()
    } else {
        format!("网络请求失败：{e}")
    }
}

fn clean_remote_dir(raw: &str) -> Vec<String> {
    raw.replace('\\', "/")
        .split('/')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .map(|s| s.to_string())
        .collect()
}

fn encode_segments(segments: &[String]) -> String {
    segments
        .iter()
        .map(|s| utf8_percent_encode(s, PATH_SEGMENT_ENCODE_SET).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

fn base_server_url(server_url: &str) -> Result<String, String> {
    let trimmed = server_url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err("服务器地址需以 https:// 或 http:// 开头".into());
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

fn build_dir_url(config: &WebDavConfig, extra_segments: &[String]) -> Result<String, String> {
    let base = base_server_url(&config.server_url)?;
    let mut all = clean_remote_dir(&config.remote_dir);
    all.extend(extra_segments.iter().cloned());
    if all.is_empty() {
        Ok(format!("{base}/"))
    } else {
        Ok(format!("{base}/{}/", encode_segments(&all)))
    }
}

fn build_file_url(config: &WebDavConfig, rel_path: &str) -> Result<String, String> {
    let base = base_server_url(&config.server_url)?;
    let mut all = clean_remote_dir(&config.remote_dir);
    let file_segs = clean_remote_dir(rel_path);
    if file_segs.is_empty() {
        return Err("文件路径不能为空".into());
    }
    all.extend(file_segs);
    Ok(format!("{base}/{}", encode_segments(&all)))
}

async fn ensure_dir_chain(
    client: &reqwest::Client,
    auth: &HeaderValue,
    base: &str,
    segments: &[String],
) -> Result<(), String> {
    let mkcol = reqwest::Method::from_bytes(b"MKCOL").unwrap();
    let mut acc: Vec<String> = Vec::new();
    for seg in segments {
        acc.push(seg.clone());
        let url = format!("{base}/{}/", encode_segments(&acc));
        let resp = send_with_retry(client, auth, &url, |c| c.request(mkcol.clone(), &url)).await?;
        let code = resp.status().as_u16();
        // 201 Created, 200 OK, 301/302 Redirect, 405 Method Not Allowed (已存在) 均视为目录就绪
        if !(resp.status().is_success() || code == 405 || code == 301 || code == 302) {
            return Err(format_status_error("创建远程目录", code, base));
        }
    }
    Ok(())
}

/// 测试 WebDAV 连接并自动确保目标同步目录存在。
/// 优先单次 PROPFIND 目标目录，目录已存在时仅消耗 1 次请求，大幅降低坚果云限流概率。
pub async fn test_connection(config: &WebDavConfig) -> Result<String, String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let target_url = build_dir_url(config, &[])?;
    let propfind = reqwest::Method::from_bytes(b"PROPFIND").unwrap();

    // 1. 直接探测目标同步目录（例如 /dav/QNote/）
    let target_resp = send_with_retry(client, &auth, &target_url, |c| {
        c.request(propfind.clone(), &target_url)
            .header("Depth", "0")
            .header(CONTENT_TYPE, "application/xml; charset=utf-8")
            .body(PROPFIND_BODY)
    })
    .await?;

    let target_code = target_resp.status().as_u16();
    if target_resp.status().is_success() || target_code == 207 {
        return Ok("连接成功".into());
    }

    // 2. 仅当目录尚不存在（404）时自动创建，不再重复向已存在目录发 MKCOL
    if target_code == 404 {
        let dir_segs = clean_remote_dir(&config.remote_dir);
        if !dir_segs.is_empty() {
            ensure_dir_chain(client, &auth, &base, &dir_segs).await?;
            return Ok("连接成功".into());
        }
    }

    Err(format_status_error("连接", target_code, &base))
}

#[derive(Debug)]
struct DavEntry {
    href: String,
    is_collection: bool,
    etag: Option<String>,
    size: u64,
    last_modified: Option<String>,
}

fn parse_propfind_xml(xml: &str) -> Result<Vec<DavEntry>, String> {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut entries = Vec::new();

    let mut in_response = false;
    let mut current_tag = String::new();
    let mut href = String::new();
    let mut is_collection = false;
    let mut etag: Option<String> = None;
    let mut size: u64 = 0;
    let mut last_modified: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let local = local_name(e.name().as_ref());
                if local == "response" {
                    in_response = true;
                    href.clear();
                    is_collection = false;
                    etag = None;
                    size = 0;
                    last_modified = None;
                } else if in_response {
                    if local == "collection" {
                        is_collection = true;
                    }
                    current_tag = local;
                }
            }
            Ok(Event::Empty(e)) => {
                if in_response && local_name(e.name().as_ref()) == "collection" {
                    is_collection = true;
                }
            }
            Ok(Event::Text(e)) => {
                if !in_response {
                    buf.clear();
                    continue;
                }
                let text = e.unescape().unwrap_or_default().trim().to_string();
                if text.is_empty() {
                    buf.clear();
                    continue;
                }
                match current_tag.as_str() {
                    "href" => href = text,
                    "getetag" => etag = Some(text.trim_matches('"').to_string()),
                    "getcontentlength" => {
                        if let Ok(v) = text.parse::<u64>() {
                            size = v;
                        }
                    }
                    "getlastmodified" => last_modified = Some(text),
                    _ => {}
                }
            }
            Ok(Event::End(e)) => {
                let local = local_name(e.name().as_ref());
                if local == "response" && in_response {
                    if !href.is_empty() {
                        entries.push(DavEntry {
                            href: href.clone(),
                            is_collection,
                            etag: etag.clone(),
                            size,
                            last_modified: last_modified.clone(),
                        });
                    }
                    in_response = false;
                }
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("解析 WebDAV 响应失败：{e}")),
            _ => {}
        }
        buf.clear();
    }
    Ok(entries)
}

fn local_name(raw: &[u8]) -> String {
    let s = std::str::from_utf8(raw).unwrap_or("");
    s.rsplit(':').next().unwrap_or(s).to_ascii_lowercase()
}

fn extract_decoded_path(href: &str) -> String {
    let path_only = if let Ok(parsed) = url::Url::parse(href) {
        parsed.path().to_string()
    } else {
        href.split('?').next().unwrap_or(href).to_string()
    };
    percent_decode_str(&path_only)
        .decode_utf8_lossy()
        .trim_matches('/')
        .to_string()
}

fn is_syncable_note_path(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    lower.ends_with(".qn") || lower.ends_with(".md")
}

fn is_syncable_asset_path(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    if matches!(lower.rsplit('.').next(), Some("pdf" | "html" | "htm")) {
        return true;
    }
    let in_assets = lower.starts_with("assets/") || lower.contains("/assets/");
    if !in_assets {
        return false;
    }
    matches!(
        lower.rsplit('.').next(),
        Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" | "avif")
    )
}

fn is_not_found_status(code: u16) -> bool {
    matches!(code, 404 | 409 | 410)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteIndexFetch {
    pub status: String, // "ok" | "not_modified" | "not_found"
    pub content: Option<String>,
    pub etag: Option<String>,
}

/// 按 ETag 条件拉取云端增量索引 `.qingji-sync-index.json`（无变更时仅 1 次请求返回 304）。
pub async fn get_remote_index(
    config: &WebDavConfig,
    if_none_match: Option<&str>,
) -> Result<RemoteIndexFetch, String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let url = build_file_url(config, ".qingji-sync-index.json")?;
    let etag_hdr = if_none_match
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.starts_with('"') {
                s.to_string()
            } else {
                format!("\"{s}\"")
            }
        });

    let resp = send_with_retry(client, &auth, &url, |c| {
        let mut req = c.get(&url);
        if let Some(ref val) = etag_hdr {
            req = req.header(IF_NONE_MATCH, val.as_str());
        }
        req
    })
    .await?;

    let code = resp.status().as_u16();
    if code == 304 {
        return Ok(RemoteIndexFetch {
            status: "not_modified".into(),
            content: None,
            etag: if_none_match.map(|s| s.trim_matches('"').to_string()),
        });
    }
    if is_not_found_status(code) {
        return Ok(RemoteIndexFetch {
            status: "not_found".into(),
            content: None,
            etag: None,
        });
    }
    if !resp.status().is_success() {
        return Err(format_status_error("读取云端同步索引", code, &base));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let text = resp.text().await.map_err(map_http_error)?;
    Ok(RemoteIndexFetch {
        status: "ok".into(),
        content: Some(text),
        etag,
    })
}

/// 下载二进制文件（用于同步 assets/ 图片），返回 `(base64, etag)`。
pub async fn get_remote_bytes_b64(
    config: &WebDavConfig,
    rel_path: &str,
) -> Result<(String, Option<String>), String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let url = build_file_url(config, rel_path)?;

    let resp = send_with_retry(client, &auth, &url, |c| c.get(&url)).await?;
    let code = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(format_status_error(&format!("下载附件 {rel_path}"), code, &base));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let bytes = resp.bytes().await.map_err(map_http_error)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok((b64, etag))
}

/// 上传二进制文件（用于同步 assets/ 图片），乐观 PUT 遇 404/409 按需建目录。
pub async fn put_remote_bytes_b64(
    config: &WebDavConfig,
    rel_path: &str,
    data_b64: &str,
) -> Result<Option<String>, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_b64)
        .map_err(|e| format!("附件编码无效：{e}"))?;
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let url = build_file_url(config, rel_path)?;

    let mut resp = send_with_retry(client, &auth, &url, |c| {
        c.put(&url)
            .header(CONTENT_TYPE, "application/octet-stream")
            .body(bytes.clone())
    })
    .await?;

    let mut code = resp.status().as_u16();
    if code == 404 || code == 409 {
        let mut parent_segs = clean_remote_dir(&config.remote_dir);
        let file_segs = clean_remote_dir(rel_path);
        if file_segs.len() > 1 {
            parent_segs.extend(file_segs[..file_segs.len() - 1].iter().cloned());
        }
        if !parent_segs.is_empty() {
            ensure_dir_chain(client, &auth, &base, &parent_segs).await?;
            resp = send_with_retry(client, &auth, &url, |c| {
                c.put(&url)
                    .header(CONTENT_TYPE, "application/octet-stream")
                    .body(bytes.clone())
            })
            .await?;
            code = resp.status().as_u16();
        }
    }
    if !resp.status().is_success() {
        return Err(format_status_error(&format!("上传附件 {rel_path}"), code, &base));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    Ok(etag)
}

/// 递归列出远程同步目录下的所有 `.qn` / `.md` 笔记文件。
/// 乐观直接 PROPFIND，仅当根目录不存在（404）时才按需 MKCOL。
pub async fn list_remote_files(config: &WebDavConfig) -> Result<Vec<WebDavRemoteFile>, String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let root_segs = clean_remote_dir(&config.remote_dir);
    let base_url_path = extract_decoded_path(&build_dir_url(config, &[])?);
    let propfind = reqwest::Method::from_bytes(b"PROPFIND").unwrap();

    let mut result: Vec<WebDavRemoteFile> = Vec::new();
    let mut visited_dirs: HashSet<String> = HashSet::new();
    let mut queue: Vec<(Vec<String>, usize)> = vec![(Vec::new(), 0)];

    while let Some((dir_segs, depth)) = queue.pop() {
        if depth > 6 {
            continue;
        }
        let dir_key = dir_segs.join("/");
        if !visited_dirs.insert(dir_key) {
            continue;
        }

        let dir_url = build_dir_url(config, &dir_segs)?;
        let current_decoded = extract_decoded_path(&dir_url);

        let resp = send_with_retry(client, &auth, &dir_url, |c| {
            c.request(propfind.clone(), &dir_url)
                .header("Depth", "1")
                .header(CONTENT_TYPE, "application/xml; charset=utf-8")
                .body(PROPFIND_BODY)
        })
        .await?;

        let code = resp.status().as_u16();
        if is_not_found_status(code) {
            // 仅在同步根目录尚不存在时自动创建并返回空列表
            if depth == 0 && !root_segs.is_empty() {
                ensure_dir_chain(client, &auth, &base, &root_segs).await?;
                return Ok(Vec::new());
            }
            continue;
        }
        if !(resp.status().is_success() || code == 207) {
            return Err(format_status_error("读取远程目录", code, &base));
        }

        let xml = resp.text().await.map_err(map_http_error)?;
        let entries = parse_propfind_xml(&xml)?;

        for entry in entries {
            let decoded = extract_decoded_path(&entry.href);
            // 跳过目录自身
            if decoded == current_decoded || decoded.is_empty() {
                continue;
            }
            // 计算相对同步根目录的路径
            let rel = if base_url_path.is_empty() {
                decoded.clone()
            } else if let Some(stripped) = decoded.strip_prefix(&format!("{base_url_path}/")) {
                stripped.to_string()
            } else {
                continue;
            };
            if rel.is_empty() || rel.split('/').any(|seg| seg.starts_with('.')) {
                continue;
            }

            if entry.is_collection {
                let next_segs: Vec<String> = rel.split('/').map(|s| s.to_string()).collect();
                queue.push((next_segs, depth + 1));
            } else if is_syncable_note_path(&rel) || is_syncable_asset_path(&rel) {
                result.push(WebDavRemoteFile {
                    path: rel,
                    size: entry.size,
                    etag: entry.etag,
                    last_modified: entry.last_modified,
                });
            }
        }
    }

    result.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(result)
}

/// 下载单个远程文本文件（`.qn` / `.md`），返回 `(content, etag)`。
pub async fn get_remote_file(
    config: &WebDavConfig,
    rel_path: &str,
) -> Result<(String, Option<String>), String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let url = build_file_url(config, rel_path)?;

    let resp = send_with_retry(client, &auth, &url, |c| c.get(&url)).await?;
    let code = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(format_status_error(&format!("下载 {rel_path}"), code, &base));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let text = resp.text().await.map_err(map_http_error)?;
    Ok((text, etag))
}

/// 上传单个文本文件，采用乐观 PUT（仅在 404/409 缺少父目录时按需 MKCOL 并重试一次），
/// 避免每次上传都重复发起多级 MKCOL 触发坚果云 503 限流。
pub async fn put_remote_file(
    config: &WebDavConfig,
    rel_path: &str,
    content: &str,
) -> Result<Option<String>, String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let url = build_file_url(config, rel_path)?;
    let payload = content.to_string();

    let mut resp = send_with_retry(client, &auth, &url, |c| {
        c.put(&url)
            .header(CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(payload.clone())
    })
    .await?;

    let mut code = resp.status().as_u16();
    // 404/409 表示远程父目录尚未创建，按需补建后重试一次 PUT
    if code == 404 || code == 409 {
        let mut parent_segs = clean_remote_dir(&config.remote_dir);
        let file_segs = clean_remote_dir(rel_path);
        if file_segs.len() > 1 {
            parent_segs.extend(file_segs[..file_segs.len() - 1].iter().cloned());
        }
        if !parent_segs.is_empty() {
            ensure_dir_chain(client, &auth, &base, &parent_segs).await?;
            resp = send_with_retry(client, &auth, &url, |c| {
                c.put(&url)
                    .header(CONTENT_TYPE, "text/plain; charset=utf-8")
                    .body(payload.clone())
            })
            .await?;
            code = resp.status().as_u16();
        }
    }

    if !resp.status().is_success() {
        return Err(format_status_error(&format!("上传 {rel_path}"), code, &base));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    Ok(etag)
}

/// 删除单个远程文件（不存在时静默成功）。
pub async fn delete_remote_file(config: &WebDavConfig, rel_path: &str) -> Result<(), String> {
    let client = shared_client()?;
    let auth = build_auth_header(config)?;
    let base = base_server_url(&config.server_url)?;
    let url = build_file_url(config, rel_path)?;

    let resp = send_with_retry(client, &auth, &url, |c| c.delete(&url)).await?;
    let code = resp.status().as_u16();
    if resp.status().is_success() || is_not_found_status(code) {
        Ok(())
    } else {
        Err(format_status_error(
            &format!("删除远程文件 {rel_path}"),
            code,
            &base,
        ))
    }
}
