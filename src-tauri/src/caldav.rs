//! CalDAV 客户端模块 —— 纯 Rust + rustls，无 openssl 依赖。
//!
//! 实现最小化的 CalDAV 核心操作：连接测试、拉取事件、推送事件、删除事件。
//! 依赖 reqwest（HTTP）+ quick-xml（解析 WebDAV PROPFIND 响应）。
//! .ics 解析和生成用手写极简实现，避免引入重量级 iCalendar crate。

use base64::Engine;
use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE, ETAG, IF_MATCH};
use serde::{Deserialize, Serialize};
use std::time::Duration;

/// 用户提供的 CalDAV 服务器连接配置。
#[derive(Debug, Clone, Deserialize)]
pub struct SyncConfig {
    pub server_url: String,
    pub username: String,
    pub password: String,
}

/// 从远程 CalDAV 拉回来的一个日程事件。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEvent {
    /// CalDAV 资源在服务器上的完整路径。
    pub href: String,
    /// 事件 UID。
    pub uid: String,
    /// 标题。
    pub title: String,
    /// 开始时间（RFC3339 / ISO8601 字符串，可能为空）。
    pub start: Option<String>,
    /// 结束时间。
    pub end: Option<String>,
    /// 描述。
    pub description: Option<String>,
    /// 地点。
    pub location: Option<String>,
    /// 原始 .ics 内容。
    pub ics: String,
    /// 服务器 etag。
    pub etag: Option<String>,
    /// 最后修改时间字符串（LAST-MODIFIED 或 DTSTAMP）。
    pub last_modified: Option<String>,
    /// 事件颜色（来自 ICS COLOR 或 X-APPLE-CALENDAR-COLOR）。
    #[serde(default)]
    pub color: Option<String>,
    /// 是否全天事件（DTSTART 为 DATE 类型）。
    #[serde(default)]
    pub all_day: bool,
}

/// 创建一个带 Basic Auth 的 reqwest Client。
fn build_client(config: &SyncConfig) -> Result<reqwest::Client, String> {
    let auth = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD
            .encode(format!("{}:{}", config.username, config.password))
    );
    let mut auth_val = HeaderValue::from_str(&auth)
        .map_err(|e| format!("认证凭据编码失败：{e}"))?;
    auth_val.set_sensitive(true);

    let mut headers = HeaderMap::new();
    headers.insert("Authorization", auth_val);
    headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/xml; charset=utf-8"),
    );

    reqwest::Client::builder()
        .default_headers(headers)
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败：{e}"))
}

// ===== WebDAV PROPFIND 请求体 =====

const PROPFIND_REQUEST: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:getetag/>
    <D:getcontenttype/>
  </D:prop>
</D:propfind>"#;

// ===== 连接测试 =====

pub async fn test_connection(config: &SyncConfig) -> Result<String, String> {
    let client = build_client(config)?;
    let url = ensure_trailing_slash(&config.server_url);

    let resp = client
        .request(reqwest::Method::from_bytes(b"PROPFIND").unwrap(), &url)
        .header("Depth", "0")
        .body(PROPFIND_REQUEST)
        .send()
        .await
        .map_err(|e| map_http_error(e))?;

    let status = resp.status();
    if status.is_success() {
        Ok("连接成功".into())
    } else if status == reqwest::StatusCode::UNAUTHORIZED {
        Err("用户名或密码错误".into())
    } else if status == reqwest::StatusCode::FORBIDDEN {
        Err("服务器拒绝访问，请检查 CalDAV 地址".into())
    } else {
        let body = resp.text().await.unwrap_or_default();
        Err(format!(
            "连接失败（{}）：{}",
            status.as_u16(),
            truncate(&body, 200)
        ))
    }
}

// ===== 拉取事件 =====

pub async fn fetch_events(config: &SyncConfig) -> Result<Vec<RemoteEvent>, String> {
    let client = build_client(config)?;
    let url = ensure_trailing_slash(&config.server_url);

    let propfind_resp = client
        .request(reqwest::Method::from_bytes(b"PROPFIND").unwrap(), &url)
        .header("Depth", "1")
        .body(PROPFIND_REQUEST)
        .send()
        .await
        .map_err(|e| map_http_error(e))?;

    if !propfind_resp.status().is_success() {
        return Err(format!(
            "PROPFIND 失败（{}）",
            propfind_resp.status().as_u16()
        ));
    }

    let xml = propfind_resp.text().await.map_err(|e| e.to_string())?;
    let resources = parse_propfind_resources(&xml)?;

    let mut events = Vec::new();
    for res in &resources {
        if is_self_or_parent(&res.href, &config.server_url) {
            continue;
        }
        let Some(ct) = &res.content_type else {
            continue;
        };
        if !ct.contains("calendar") && !ct.contains("ics") {
            continue;
        }

        let full_url = build_href_url(&config.server_url, &res.href);
        match fetch_single_event(&client, &full_url, res.etag.as_deref()).await {
            Ok(e) => events.push(e),
            Err(e) => {
                eprintln!("[caldav] 跳过事件 {}: {}", res.href, e);
                continue;
            }
        }
    }
    Ok(events)
}

async fn fetch_single_event(
    client: &reqwest::Client,
    url: &str,
    _known_etag: Option<&str>,
) -> Result<RemoteEvent, String> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| map_http_error(e))?;

    if !resp.status().is_success() {
        return Err(format!("GET 失败（{}）", resp.status().as_u16()));
    }

    let etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim_matches('"').to_string());

    let ics = resp.text().await.map_err(|e| e.to_string())?;
    parse_ics_event(url, &ics, etag)
}

// ===== 推送事件 =====

pub async fn push_event(
    config: &SyncConfig,
    href: &str,
    ics_content: &str,
    existing_etag: Option<&str>,
) -> Result<(String, String), String> {
    let client = build_client(config)?;
    let full_url = build_href_url(&config.server_url, href);

    let mut req = client
        .put(&full_url)
        .header(CONTENT_TYPE, "text/calendar; charset=utf-8")
        .body(ics_content.to_string());

    if let Some(etag) = existing_etag {
        req = req.header(IF_MATCH, format!("\"{etag}\""));
    }

    let resp = req.send().await.map_err(|e| map_http_error(e))?;
    let status = resp.status();

    if status == reqwest::StatusCode::PRECONDITION_FAILED {
        return Err("CONFLICT".into());
    }
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "PUT 失败（{}）：{}",
            status.as_u16(),
            truncate(&body, 200)
        ));
    }

    let new_etag = resp
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.trim_matches('"').to_string())
        .unwrap_or_default();

    Ok((href.to_string(), new_etag))
}

pub async fn delete_event(config: &SyncConfig, href: &str) -> Result<(), String> {
    let client = build_client(config)?;
    let full_url = build_href_url(&config.server_url, href);
    let resp = client
        .delete(&full_url)
        .send()
        .await
        .map_err(|e| map_http_error(e))?;

    if !resp.status().is_success() && resp.status() != reqwest::StatusCode::NOT_FOUND {
        return Err(format!("DELETE 失败（{}）", resp.status().as_u16()));
    }
    Ok(())
}

// ===== PROPFIND XML 解析（quick-xml 0.36 events 接口）=====

#[derive(Debug, Default, Clone)]
struct PropfindResource {
    href: String,
    etag: Option<String>,
    content_type: Option<String>,
}

fn parse_propfind_resources(xml: &str) -> Result<Vec<PropfindResource>, String> {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut resources = Vec::new();
    let mut current: Option<PropfindResource> = None;
    let mut current_tag: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).to_string();
                match name.as_str() {
                    "response" => current = Some(PropfindResource::default()),
                    "href" | "getetag" | "getcontenttype" => current_tag = Some(name),
                    _ => {}
                }
            }
            Ok(Event::End(ref e)) => {
                let name = String::from_utf8_lossy(e.local_name().as_ref()).to_string();
                if name == "response" {
                    if let Some(res) = current.take() {
                        resources.push(res);
                    }
                }
                current_tag = None;
            }
            Ok(Event::Text(e)) => {
                if let Some(cur) = current.as_mut() {
                    if let Some(tag) = &current_tag {
                        let text = e.unescape().unwrap_or_default().to_string();
                        match tag.as_str() {
                            "href" => cur.href = text,
                            "getetag" => cur.etag = Some(text.trim_matches('"').to_string()),
                            "getcontenttype" => cur.content_type = Some(text),
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(e) => return Err(format!("解析 PROPFIND XML 失败：{e}")),
        }
        buf.clear();
    }
    Ok(resources)
}

// ===== 极简 .ics 解析器 =====

fn parse_ics_event(href: &str, ics: &str, etag: Option<String>) -> Result<RemoteEvent, String> {
    let ics_unfolded = unfold_ics_lines(ics);
    let vevent_text = extract_block(&ics_unfolded, "VEVENT")
        .ok_or_else(|| "未找到 VEVENT 组件".to_string())?;

    let uid = get_prop(&vevent_text, "UID").unwrap_or(href.to_string());
    let title = get_prop(&vevent_text, "SUMMARY").unwrap_or_else(|| uid.clone());
    let start = get_prop(&vevent_text, "DTSTART").map(decode_ics_value);
    let end = get_prop(&vevent_text, "DTEND").map(decode_ics_value);
    let description = get_prop(&vevent_text, "DESCRIPTION").map(decode_ics_value);
    let location = get_prop(&vevent_text, "LOCATION").map(decode_ics_value);
    let last_modified = get_prop(&vevent_text, "LAST-MODIFIED")
        .or_else(|| get_prop(&vevent_text, "DTSTAMP"))
        .map(decode_ics_value);
    let color = get_prop(&vevent_text, "COLOR")
        .or_else(|| get_prop(&vevent_text, "X-APPLE-CALENDAR-COLOR"))
        .map(decode_ics_value);
    let all_day = start
        .as_deref()
        .map(|s| s.len() == 8 && s.chars().all(|c| c.is_ascii_digit()))
        .unwrap_or(false);

    Ok(RemoteEvent {
        href: href.to_string(),
        uid,
        title,
        start,
        end,
        description,
        location,
        ics: ics.to_string(),
        etag,
        last_modified,
        color,
        all_day,
    })
}

/// 展开 .ics 长行折叠（续行以 \r\n 或 \n 后接空格/Tab 开头）
fn unfold_ics_lines(ics: &str) -> String {
    // 标准的 .ics 折叠：一行超过 75 字节时，续行以 SPACE 或 HTAB 开头
    ics.replace("\r\n ", "")
        .replace("\n ", "")
        .replace("\r\n\t", "")
        .replace("\n\t", "")
}

/// 从 .ics 文本中提取 BEGIN:X ... END:X 的块内容
fn extract_block(ics: &str, block_type: &str) -> Option<String> {
    let start_marker = format!("BEGIN:{block_type}");
    let end_marker = format!("END:{block_type}");
    let start = ics.find(&start_marker)?;
    let end = ics.find(&end_marker)?;
    if start + start_marker.len() >= end {
        return None;
    }
    let inner_start = start + start_marker.len() + 1; // 跳过 \r 或 \n
    Some(ics[inner_start..end].to_string())
}

/// 获取某个属性的值。
/// .ics 属性格式：`KEY[:PARAMS]:VALUE`，VALUE 可以包含换行（已展开）和冒号。
fn get_prop(block: &str, key: &str) -> Option<String> {
    let needle = format!("\n{key}");
    if let Some(idx) = block.find(&needle) {
        // 从 KEY 之后开始找该行的第一个冒号（属性名+参数:值 的分隔）
        let after_key = &block[idx + 1 + key.len()..];
        // 向前回看：KEY 可能在第一行（没有前置 \n），needle 找到的是 \nKEY
        // after_key 第一个字符应该是 ':' 或 ';'（属性参数）
        let colon = after_key.find(':')?;
        let value = &after_key[colon + 1..];
        let end = value.find('\n').unwrap_or(value.len());
        let trimmed = value[..end.min(value.len())].trim_end_matches('\r');
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    // 再试一遍 KEY 在 block 第一行的情况（无前置 \n）
    let needle_no_nl = format!("{key}:");
    if block.starts_with(&needle_no_nl) {
        let after = &block[key.len()..];
        let value = &after[1..]; // 跳过冒号
        let end = value.find('\n').unwrap_or(value.len());
        let trimmed = value[..end.min(value.len())].trim_end_matches('\r');
        if !trimmed.is_empty() {
            return Some(trimmed.to_string());
        }
    }
    None
}

/// 解码 .ics 值：处理转义字符
fn decode_ics_value(raw: String) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some('r') => out.push('\r'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

// ===== 生成 .ics =====

/// 把毫秒时间戳格式化为 iCalendar UTC 时间串（YYYYMMDDTHHMMSSZ）
fn ms_to_ics_utc(ms: i64) -> String {
    let secs = ms / 1000;
    // 简单的 UTC 格式化，不依赖 chrono
    // 用 gmtime 风格计算
    let (y, mo, d, h, mi, s) = epoch_to_utc(secs);
    format!("{:04}{:02}{:02}T{:02}{:02}{:02}Z", y, mo, d, h, mi, s)
}

fn epoch_to_utc(mut secs: i64) -> (i32, u32, u32, u32, u32, u32) {
    let s = (secs % 60 + 60) % 60;
    secs = secs / 60;
    let mi = (secs % 60 + 60) % 60;
    secs = secs / 60;
    let h = (secs % 24 + 24) % 24;
    let mut days = secs / 24;

    // 1970-01-01 起
    let mut year: i32 = 1970;
    loop {
        let leap = is_leap(year);
        let days_in_year = if leap { 366 } else { 365 };
        if days >= days_in_year {
            days -= days_in_year;
            year += 1;
        } else {
            break;
        }
    }

    let days_of_month = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut month: u32 = 1;
    let leap = is_leap(year);
    let d_leap = if leap { 29 } else { 28 };
    for i in 0..12i32 {
        let dim = if i == 1 { d_leap } else { days_of_month[i as usize] };
        if days >= dim {
            days -= dim;
            month += 1;
        } else {
            break;
        }
    }
    let day = days as u32 + 1;
    (year, month, day, h as u32, mi as u32, s as u32)
}

fn is_leap(y: i32) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

/// 把毫秒时间戳格式化为 iCalendar DATE 串（YYYYMMDD）
fn ms_to_ics_date(ms: i64) -> String {
    let secs = ms / 1000;
    let (y, mo, d, _, _, _) = epoch_to_utc(secs);
    format!("{:04}{:02}{:02}", y, mo, d)
}

pub fn build_ics_event(
    uid: &str,
    title: &str,
    start_ms: i64,
    end_ms: Option<i64>,
    description: Option<&str>,
    location: Option<&str>,
    color: Option<&str>,
    all_day: bool,
) -> String {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let dtstamp = ms_to_ics_utc(now_ms);
    let (dtstart_line, dtend_line) = if all_day {
        let start_d = ms_to_ics_date(start_ms);
        let end_d = end_ms
            .map(ms_to_ics_date)
            .unwrap_or_else(|| ms_to_ics_date(start_ms + 86_400_000));
        (
            format!("DTSTART;VALUE=DATE:{start_d}"),
            format!("DTEND;VALUE=DATE:{end_d}"),
        )
    } else {
        let dtstart = ms_to_ics_utc(start_ms);
        let dtend = end_ms
            .map(ms_to_ics_utc)
            .unwrap_or_else(|| ms_to_ics_utc(start_ms + 3600_000));
        (format!("DTSTART:{dtstart}"), format!("DTEND:{dtend}"))
    };

    let mut lines = vec![
        "BEGIN:VCALENDAR".to_string(),
        "VERSION:2.0".to_string(),
        "PRODID:-//Qingji//CN".to_string(),
        "CALSCALE:GREGORIAN".to_string(),
        "BEGIN:VEVENT".to_string(),
        format!("UID:{uid}"),
        format!("DTSTAMP:{dtstamp}"),
        format!("LAST-MODIFIED:{dtstamp}"),
        dtstart_line,
        dtend_line,
        format!("SUMMARY:{}", escape_ics(title)),
    ];

    if let Some(desc) = description {
        if !desc.is_empty() {
            lines.push(format!("DESCRIPTION:{}", escape_ics(desc)));
        }
    }
    if let Some(loc) = location {
        if !loc.is_empty() {
            lines.push(format!("LOCATION:{}", escape_ics(loc)));
        }
    }
    if let Some(col) = color {
        if !col.is_empty() {
            lines.push(format!("COLOR:{}", escape_ics(col)));
        }
    }

    lines.push("END:VEVENT".to_string());
    lines.push("END:VCALENDAR".to_string());
    lines.join("\r\n") + "\r\n"
}

fn escape_ics(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace(';', "\\;")
        .replace(',', "\\,")
        .replace('\n', "\\n")
        .replace('\r', "")
}

// ===== 工具函数 =====

fn ensure_trailing_slash(url: &str) -> String {
    if url.ends_with('/') {
        url.to_string()
    } else {
        format!("{url}/")
    }
}

fn build_href_url(server: &str, href: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        href.to_string()
    } else {
        let base = if server.ends_with('/') {
            server.to_string()
        } else {
            format!("{server}/")
        };
        let trimmed = href.trim_start_matches('/');
        format!("{base}{trimmed}")
    }
}

fn is_self_or_parent(href: &str, server: &str) -> bool {
    let clean_server = server.trim_end_matches('/');
    let clean_href = href.trim_end_matches('/');
    let href_path = if href.starts_with("http") {
        url::Url::parse(href)
            .ok()
            .and_then(|u| Some(u.path().to_string()))
            .unwrap_or_default()
    } else {
        href.to_string()
    };
    let server_path = url::Url::parse(server)
        .ok()
        .and_then(|u| Some(u.path().trim_end_matches('/').to_string()))
        .unwrap_or_default();

    href_path.trim_end_matches('/') == server_path.as_str()
        || clean_href == clean_server
        || clean_href.is_empty()
}

fn map_http_error(e: reqwest::Error) -> String {
    if e.is_connect() {
        format!("无法连接服务器：{e}")
    } else if e.is_timeout() {
        "请求超时".into()
    } else if e.is_builder() {
        format!("请求构造失败：{e}")
    } else {
        format!("网络错误：{e}")
    }
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let trimmed: String = s.chars().take(max).collect();
        format!("{trimmed}…")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ensure_trailing_slash() {
        assert_eq!(
            ensure_trailing_slash("https://example.com/cal/"),
            "https://example.com/cal/"
        );
        assert_eq!(
            ensure_trailing_slash("https://example.com/cal"),
            "https://example.com/cal/"
        );
    }

    #[test]
    fn test_build_href_url() {
        assert_eq!(
            build_href_url("https://example.com/cal/", "/1234.ics"),
            "https://example.com/cal/1234.ics"
        );
        assert_eq!(
            build_href_url("https://example.com/cal", "1234.ics"),
            "https://example.com/cal/1234.ics"
        );
        assert_eq!(
            build_href_url("https://a.com/", "https://b.com/x.ics"),
            "https://b.com/x.ics"
        );
    }

    #[test]
    fn test_escape_ics() {
        assert_eq!(escape_ics("hello"), "hello");
        assert_eq!(escape_ics("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
    }

    #[test]
    fn test_build_ics_event() {
        let ics = build_ics_event(
            "test-uid",
            "周会",
            1_732_660_800_000,
            None,
            Some("讨论下周计划"),
            None,
            Some("#C83E6B"),
            false,
        );
        assert!(ics.contains("BEGIN:VCALENDAR"));
        assert!(ics.contains("BEGIN:VEVENT"));
        assert!(ics.contains("UID:test-uid"));
        assert!(ics.contains("SUMMARY:周会"));
        assert!(ics.contains("DESCRIPTION:讨论下周计划"));
        assert!(ics.contains("COLOR:#C83E6B"));
    }

    #[test]
    fn test_parse_propfind() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/cal/1234.ics</D:href>
    <D:propstat>
      <D:prop>
        <D:getetag>"abc123"</D:getetag>
        <D:getcontenttype>text/calendar</D:getcontenttype>
      </D:prop>
    </D:propstat>
  </D:response>
</D:multistatus>"#;
        let resources = parse_propfind_resources(xml).unwrap();
        assert_eq!(resources.len(), 1);
        assert_eq!(resources[0].href, "/cal/1234.ics");
        assert_eq!(resources[0].etag.as_deref(), Some("abc123"));
        assert_eq!(resources[0].content_type.as_deref(), Some("text/calendar"));
    }

    #[test]
    fn test_ics_parse_roundtrip() {
        let ics = build_ics_event(
            "uid-001",
            "测试日程",
            1_732_660_800_000,
            Some(1_732_664_400_000),
            Some("这是\n描述"),
            Some("会议室 A"),
            Some("#C83E6B"),
            false,
        );
        let event = parse_ics_event("/test.ics", &ics, None).unwrap();
        assert_eq!(event.uid, "uid-001");
        assert_eq!(event.title, "测试日程");
        assert!(event.description.as_ref().unwrap().contains("这是"));
        assert_eq!(event.location.as_deref(), Some("会议室 A"));
        assert_eq!(event.color.as_deref(), Some("#C83E6B"));
        assert!(!event.all_day);
    }

    #[test]
    fn test_unfold_ics_lines() {
        let ics = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Qing\r\n ji//CN\r\nEND:VCALENDAR\r\n";
        let unfolded = unfold_ics_lines(ics);
        assert!(unfolded.contains("PRODID:-//Qingji//CN"));
    }

    #[test]
    fn test_epoch_format() {
        // 2024-01-01 00:00:00 UTC = 1704067200
        assert_eq!(ms_to_ics_utc(1_704_067_200_000), "20240101T000000Z");
        // 2026-11-27 12:00:00 UTC（估算）
        let ms = 1_795_812_000_000i64;
        let s = ms_to_ics_utc(ms);
        assert_eq!(&s[..8], "20261127");
    }
}
