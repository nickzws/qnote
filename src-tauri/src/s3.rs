//! 纯 Rust S3 兼容对象存储客户端（AWS Signature V4 + reqwest rustls + quick-xml）。
//! 支持 Cloudflare R2、阿里云 OSS、腾讯云 COS、AWS S3、Backblaze B2、MinIO 等。
//! 零重型 AWS SDK 依赖，保持 macOS 与 Android APK 极小体积。

use base64::Engine;
use hmac::{Hmac, Mac};
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE, ETAG, IF_NONE_MATCH};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use url::Url;

use crate::webdav::{RemoteIndexFetch, WebDavRemoteFile};

type HmacSha256 = Hmac<Sha256>;

/// RFC 3986 unreserved characters: ALPHA / DIGIT / "-" / "." / "_" / "~"
const AWS_URI_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

static S3_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();

fn s3_client() -> Result<&'static reqwest::Client, String> {
    if let Some(c) = S3_CLIENT.get() {
        return Ok(c);
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| format!("创建 S3 网络客户端失败：{e}"))?;
    Ok(S3_CLIENT.get_or_init(|| client))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3Config {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub prefix: String,
    pub access_key_id: String,
    pub secret_access_key: String,
    #[serde(default = "default_force_path_style")]
    pub force_path_style: bool,
}

fn default_force_path_style() -> bool {
    true
}

fn clean_prefix(prefix: &str) -> String {
    prefix
        .replace('\\', "/")
        .split('/')
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .collect::<Vec<_>>()
        .join("/")
}

fn object_key(prefix: &str, rel_path: &str) -> Result<String, String> {
    let mut segs = Vec::new();
    let p = clean_prefix(prefix);
    if !p.is_empty() {
        segs.push(p);
    }
    for seg in rel_path.replace('\\', "/").split('/') {
        let t = seg.trim();
        if t.is_empty() || t == "." {
            continue;
        }
        if t == ".." {
            return Err("非法的对象路径".into());
        }
        segs.push(t.to_string());
    }
    if segs.is_empty() {
        return Err("对象路径为空".into());
    }
    Ok(segs.join("/"))
}

fn build_s3_url(cfg: &S3Config, key: Option<&str>, query: &[(&str, &str)]) -> Result<(Url, String), String> {
    let raw_ep = cfg.endpoint.trim().trim_end_matches('/');
    if raw_ep.is_empty() {
        return Err("请填写 S3 Endpoint 地址".into());
    }
    let normalized = if raw_ep.starts_with("http://") || raw_ep.starts_with("https://") {
        raw_ep.to_string()
    } else {
        format!("https://{raw_ep}")
    };
    let mut url = Url::parse(&normalized).map_err(|e| format!("S3 Endpoint 无效：{e}"))?;
    let bucket = cfg.bucket.trim();
    if bucket.is_empty() {
        return Err("请填写 Bucket 名称".into());
    }

    let base_host = url.host_str().ok_or("Endpoint 缺少主机名")?.to_string();
    let encoded_key = key.map(|k| {
        k.split('/')
            .map(|seg| utf8_percent_encode(seg, AWS_URI_ENCODE_SET).to_string())
            .collect::<Vec<_>>()
            .join("/")
    });

    if cfg.force_path_style {
        let path = match encoded_key {
            Some(ref ek) => format!("/{bucket}/{ek}"),
            None => format!("/{bucket}"),
        };
        url.set_path(&path);
    } else {
        let vhost = format!("{bucket}.{base_host}");
        url.set_host(Some(&vhost))
            .map_err(|e| format!("无法设置虚拟主机名：{e}"))?;
        let path = match encoded_key {
            Some(ref ek) => format!("/{ek}"),
            None => "/".to_string(),
        };
        url.set_path(&path);
    }

    if !query.is_empty() {
        let mut pairs = url.query_pairs_mut();
        for (k, v) in query {
            pairs.append_pair(k, v);
        }
    }

    let host_header = match url.port() {
        Some(port) => format!("{}:{port}", url.host_str().unwrap_or("")),
        None => url.host_str().unwrap_or("").to_string(),
    };
    Ok((url, host_header))
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key size");
    mac.update(data);
    mac.finalize().into_bytes().to_vec()
}

fn format_amz_datetime(unix_secs: u64) -> (String, String) {
    // Civil date from Unix timestamp (Howard Hinnant algorithm, UTC)
    let days = (unix_secs / 86400) as i64;
    let rem = unix_secs % 86400;
    let hh = rem / 3600;
    let mm = (rem % 3600) / 60;
    let ss = rem % 60;

    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };

    let date = format!("{year:04}{m:02}{d:02}");
    let full = format!("{date}T{hh:02}{mm:02}{ss:02}Z");
    (date, full)
}

fn canonical_query_string(url: &Url) -> String {
    let mut items: Vec<(String, String)> = url
        .query_pairs()
        .map(|(k, v)| {
            (
                utf8_percent_encode(k.as_ref(), AWS_URI_ENCODE_SET).to_string(),
                utf8_percent_encode(v.as_ref(), AWS_URI_ENCODE_SET).to_string(),
            )
        })
        .collect();
    items.sort();
    items
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}

fn sign_s3_headers(
    method: &str,
    url: &Url,
    host_header: &str,
    region: &str,
    access_key: &str,
    secret_key: &str,
    payload: &[u8],
    extra_headers: &[(&str, &str)],
    unix_secs: u64,
) -> Result<HeaderMap, String> {
    if access_key.trim().is_empty() || secret_key.trim().is_empty() {
        return Err("请填写 S3 AccessKey 与 SecretKey".into());
    }
    let effective_region = if region.trim().is_empty() {
        "auto"
    } else {
        region.trim()
    };
    let (date_stamp, amz_date) = format_amz_datetime(unix_secs);
    let payload_hash = sha256_hex(payload);

    let mut hdr_map: BTreeMap<String, String> = BTreeMap::new();
    hdr_map.insert("host".into(), host_header.to_string());
    hdr_map.insert("x-amz-content-sha256".into(), payload_hash.clone());
    hdr_map.insert("x-amz-date".into(), amz_date.clone());
    for (k, v) in extra_headers {
        hdr_map.insert(k.to_ascii_lowercase(), v.trim().to_string());
    }

    let canonical_headers = hdr_map
        .iter()
        .map(|(k, v)| format!("{k}:{v}\n"))
        .collect::<String>();
    let signed_headers = hdr_map.keys().cloned().collect::<Vec<_>>().join(";");
    let canonical_uri = if url.path().is_empty() { "/" } else { url.path() };
    let canonical_query = canonical_query_string(url);

    let canonical_request = format!(
        "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let scope = format!("{date_stamp}/{effective_region}/s3/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(
        format!("AWS4{}", secret_key.trim()).as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, effective_region.as_bytes());
    let k_service = hmac_sha256(&k_region, b"s3");
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature: String = hmac_sha256(&k_signing, string_to_sign.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={signed_headers}, Signature={signature}",
        access_key.trim()
    );

    let mut out = HeaderMap::new();
    for (k, v) in &hdr_map {
        if k == "host" {
            continue;
        }
        let name = HeaderName::from_bytes(k.as_bytes())
            .map_err(|e| format!("无效请求头名称 {k}：{e}"))?;
        let val = HeaderValue::from_str(v).map_err(|e| format!("无效请求头值：{e}"))?;
        out.insert(name, val);
    }
    let auth_val =
        HeaderValue::from_str(&authorization).map_err(|e| format!("签名头编码失败：{e}"))?;
    out.insert(reqwest::header::AUTHORIZATION, auth_val);
    Ok(out)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

async fn send_s3(
    cfg: &S3Config,
    method: reqwest::Method,
    key: Option<&str>,
    query: &[(&str, &str)],
    payload: Vec<u8>,
    extra_headers: &[(&str, &str)],
) -> Result<reqwest::Response, String> {
    let client = s3_client()?;
    let (url, host_header) = build_s3_url(cfg, key, query)?;
    let headers = sign_s3_headers(
        method.as_str(),
        &url,
        &host_header,
        &cfg.region,
        &cfg.access_key_id,
        &cfg.secret_access_key,
        &payload,
        extra_headers,
        now_unix_secs(),
    )?;
    client
        .request(method, url)
        .headers(headers)
        .body(payload)
        .send()
        .await
        .map_err(|e| format!("S3 网络请求失败：{e}"))
}

#[derive(Debug, Default)]
struct ListObjectsPage {
    entries: Vec<(String, u64, Option<String>, Option<String>)>,
    next_token: Option<String>,
}

fn parse_list_objects_xml(xml: &str) -> Result<ListObjectsPage, String> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut page = ListObjectsPage::default();

    let mut in_contents = false;
    let mut cur_tag = String::new();
    let mut cur_key = String::new();
    let mut cur_size: u64 = 0;
    let mut cur_etag: Option<String> = None;
    let mut cur_mtime: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).to_string();
                cur_tag = name.clone();
                if name == "Contents" {
                    in_contents = true;
                    cur_key.clear();
                    cur_size = 0;
                    cur_etag = None;
                    cur_mtime = None;
                }
            }
            Ok(Event::Text(e)) => {
                let text = e.unescape().unwrap_or_default().to_string();
                if in_contents {
                    match cur_tag.as_str() {
                        "Key" => cur_key = text,
                        "Size" => cur_size = text.trim().parse::<u64>().unwrap_or(0),
                        "ETag" => cur_etag = Some(text.trim_matches('"').to_string()),
                        "LastModified" => cur_mtime = Some(text),
                        _ => {}
                    }
                } else if cur_tag == "NextContinuationToken" && !text.trim().is_empty() {
                    page.next_token = Some(text.trim().to_string());
                }
            }
            Ok(Event::End(e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).to_string();
                if name == "Contents" && in_contents {
                    if !cur_key.is_empty() {
                        page.entries.push((
                            cur_key.clone(),
                            cur_size,
                            cur_etag.clone(),
                            cur_mtime.clone(),
                        ));
                    }
                    in_contents = false;
                }
                cur_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("解析 S3 目录 XML 失败：{e}")),
            _ => {}
        }
    }
    Ok(page)
}

fn is_syncable_s3_path(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    if lower.ends_with(".qn")
        || lower.ends_with(".md")
        || lower.ends_with(".pdf")
        || lower.ends_with(".html")
        || lower.ends_with(".htm")
    {
        return true;
    }
    let in_assets = lower.starts_with("assets/") || lower.contains("/assets/");
    in_assets
        && matches!(
            lower.rsplit('.').next(),
            Some("png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" | "avif")
        )
}

pub async fn s3_test_connection(cfg: &S3Config) -> Result<String, String> {
    let prefix = clean_prefix(&cfg.prefix);
    let list_prefix = if prefix.is_empty() {
        String::new()
    } else {
        format!("{prefix}/")
    };
    let resp = send_s3(
        cfg,
        reqwest::Method::GET,
        None,
        &[("list-type", "2"), ("max-keys", "1"), ("prefix", &list_prefix)],
        Vec::new(),
        &[],
    )
    .await?;
    let code = resp.status().as_u16();
    if code == 403 || code == 401 {
        return Err("S3 鉴权失败（请检查 AccessKey / SecretKey / Region）".into());
    }
    if code == 404 {
        return Err("Bucket 不存在或 Endpoint 配置有误".into());
    }
    if !resp.status().is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!("S3 连接失败（HTTP {code}）：{}", body.chars().take(120).collect::<String>()));
    }
    Ok("S3 存储桶连接成功".into())
}

pub async fn s3_list_remote_files(cfg: &S3Config) -> Result<Vec<WebDavRemoteFile>, String> {
    let prefix = clean_prefix(&cfg.prefix);
    let list_prefix = if prefix.is_empty() {
        String::new()
    } else {
        format!("{prefix}/")
    };
    let mut out = Vec::new();
    let mut token: Option<String> = None;

    loop {
        let mut query: Vec<(&str, &str)> = vec![("list-type", "2"), ("max-keys", "1000")];
        if !list_prefix.is_empty() {
            query.push(("prefix", &list_prefix));
        }
        let token_owned = token.clone().unwrap_or_default();
        if token.is_some() {
            query.push(("continuation-token", &token_owned));
        }
        let resp = send_s3(cfg, reqwest::Method::GET, None, &query, Vec::new(), &[]).await?;
        let code = resp.status().as_u16();
        if !resp.status().is_success() {
            return Err(format!("读取 S3 文件列表失败（HTTP {code}）"));
        }
        let xml = resp.text().await.map_err(|e| format!("读取 S3 响应失败：{e}"))?;
        let page = parse_list_objects_xml(&xml)?;
        for (full_key, size, etag, last_modified) in page.entries {
            let rel = if !list_prefix.is_empty() {
                match full_key.strip_prefix(&list_prefix) {
                    Some(s) => s.to_string(),
                    None => continue,
                }
            } else {
                full_key
            };
            if rel.is_empty() || rel.split('/').any(|s| s.starts_with('.')) {
                continue;
            }
            if is_syncable_s3_path(&rel) {
                out.push(WebDavRemoteFile {
                    path: rel,
                    size,
                    etag,
                    last_modified,
                });
            }
        }
        if page.next_token.is_none() {
            break;
        }
        token = page.next_token;
    }

    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

pub async fn s3_get_remote_file(
    cfg: &S3Config,
    rel_path: &str,
) -> Result<(String, Option<String>), String> {
    let key = object_key(&cfg.prefix, rel_path)?;
    let resp = send_s3(cfg, reqwest::Method::GET, Some(&key), &[], Vec::new(), &[]).await?;
    let code = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(format!("下载 S3 文件 {rel_path} 失败（HTTP {code}）"));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let text = resp.text().await.map_err(|e| format!("读取 S3 文件失败：{e}"))?;
    Ok((text, etag))
}

pub async fn s3_put_remote_file(
    cfg: &S3Config,
    rel_path: &str,
    content: &str,
) -> Result<Option<String>, String> {
    let key = object_key(&cfg.prefix, rel_path)?;
    let resp = send_s3(
        cfg,
        reqwest::Method::PUT,
        Some(&key),
        &[],
        content.as_bytes().to_vec(),
        &[(CONTENT_TYPE.as_str(), "text/plain; charset=utf-8")],
    )
    .await?;
    let code = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(format!("上传 S3 文件 {rel_path} 失败（HTTP {code}）"));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    Ok(etag)
}

pub async fn s3_delete_remote_file(cfg: &S3Config, rel_path: &str) -> Result<(), String> {
    let key = object_key(&cfg.prefix, rel_path)?;
    let resp = send_s3(cfg, reqwest::Method::DELETE, Some(&key), &[], Vec::new(), &[]).await?;
    let code = resp.status().as_u16();
    if !(resp.status().is_success() || code == 404 || code == 204) {
        return Err(format!("删除 S3 文件 {rel_path} 失败（HTTP {code}）"));
    }
    Ok(())
}

pub async fn s3_get_remote_index(
    cfg: &S3Config,
    if_none_match: Option<&str>,
) -> Result<RemoteIndexFetch, String> {
    let key = object_key(&cfg.prefix, ".qingji-sync-index.json")?;
    let etag_val = if_none_match
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| if s.starts_with('"') { s.to_string() } else { format!("\"{s}\"") });
    let extra: Vec<(&str, &str)> = match etag_val.as_deref() {
        Some(v) => vec![(IF_NONE_MATCH.as_str(), v)],
        None => Vec::new(),
    };
    let resp = send_s3(cfg, reqwest::Method::GET, Some(&key), &[], Vec::new(), &extra).await?;
    let code = resp.status().as_u16();
    if code == 304 {
        return Ok(RemoteIndexFetch {
            status: "not_modified".into(),
            content: None,
            etag: if_none_match.map(|s| s.trim_matches('"').to_string()),
        });
    }
    if code == 404 {
        return Ok(RemoteIndexFetch {
            status: "not_found".into(),
            content: None,
            etag: None,
        });
    }
    if !resp.status().is_success() {
        return Err(format!("读取 S3 同步索引失败（HTTP {code}）"));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let text = resp.text().await.map_err(|e| format!("读取 S3 索引失败：{e}"))?;
    Ok(RemoteIndexFetch {
        status: "ok".into(),
        content: Some(text),
        etag,
    })
}

pub async fn s3_get_remote_bytes_b64(
    cfg: &S3Config,
    rel_path: &str,
) -> Result<(String, Option<String>), String> {
    let key = object_key(&cfg.prefix, rel_path)?;
    let resp = send_s3(cfg, reqwest::Method::GET, Some(&key), &[], Vec::new(), &[]).await?;
    let code = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(format!("下载 S3 附件 {rel_path} 失败（HTTP {code}）"));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    let bytes = resp.bytes().await.map_err(|e| format!("读取 S3 附件失败：{e}"))?;
    Ok((base64::engine::general_purpose::STANDARD.encode(&bytes), etag))
}

pub async fn s3_put_remote_bytes_b64(
    cfg: &S3Config,
    rel_path: &str,
    data_b64: &str,
) -> Result<Option<String>, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_b64)
        .map_err(|e| format!("附件编码无效：{e}"))?;
    let key = object_key(&cfg.prefix, rel_path)?;
    let resp = send_s3(
        cfg,
        reqwest::Method::PUT,
        Some(&key),
        &[],
        bytes,
        &[(CONTENT_TYPE.as_str(), "application/octet-stream")],
    )
    .await?;
    let code = resp.status().as_u16();
    if !resp.status().is_success() {
        return Err(format!("上传 S3 附件 {rel_path} 失败（HTTP {code}）"));
    }
    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_matches('"').to_string());
    Ok(etag)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sigv4_produces_deterministic_authorization_header() {
        let url = Url::parse("https://s3.us-east-1.amazonaws.com/testbucket/notes%2Fa.qn?list-type=2").unwrap();
        let headers = sign_s3_headers(
            "GET",
            &url,
            "s3.us-east-1.amazonaws.com",
            "us-east-1",
            "AKIAEXAMPLE",
            "SECRETEXAMPLE",
            b"",
            &[],
            1732934400,
        )
        .unwrap();
        let auth = headers.get(reqwest::header::AUTHORIZATION).unwrap().to_str().unwrap();
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20241130/us-east-1/s3/aws4_request"));
        assert!(auth.contains("SignedHeaders=host;x-amz-content-sha256;x-amz-date"));
        assert!(auth.contains("Signature="));
    }

    #[test]
    fn list_objects_xml_parses_entries_and_continuation() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult>
          <IsTruncated>true</IsTruncated>
          <NextContinuationToken>tok-2</NextContinuationToken>
          <Contents>
            <Key>qingji/问答/面试.qn</Key>
            <LastModified>2026-11-30T10:00:00Z</LastModified>
            <ETag>"abc123"</ETag>
            <Size>512</Size>
          </Contents>
        </ListBucketResult>"#;
        let page = parse_list_objects_xml(xml).unwrap();
        assert_eq!(page.next_token.as_deref(), Some("tok-2"));
        assert_eq!(page.entries.len(), 1);
        assert_eq!(page.entries[0].0, "qingji/问答/面试.qn");
        assert_eq!(page.entries[0].1, 512);
        assert_eq!(page.entries[0].2.as_deref(), Some("abc123"));
    }
}
