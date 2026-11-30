use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024; // 2 MB per ring file
const LOG_DIR_NAME: &str = "logs";
const LOG_FILE_NAME: &str = "diag.jsonl";
const LOG_PREV_FILE_NAME: &str = "diag.prev.jsonl";

static LOG_LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize)]
struct DiagEvent<'a> {
    ts: u64,
    version: &'static str,
    os: &'static str,
    event: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    duration_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path_hash: Option<String>,
}

/// 严格匿名化路径：只取 SHA-256 前 8 位十六进制，无法反推任何文件名或目录结构。
pub fn path_short_hash(raw_path: &str) -> String {
    let digest = Sha256::digest(raw_path.as_bytes());
    let hex = format!("{:x}", digest);
    hex[..8].to_string()
}

fn logs_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(LOG_DIR_NAME)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 写入一条严格白名单脱敏技术诊断事件（绝不记录正文、标题、原路径、密码或凭据）。
pub fn log_event(
    app_data_dir: &Path,
    event: &str,
    code: Option<&str>,
    bytes: Option<usize>,
    duration_ms: Option<u64>,
    raw_path: Option<&str>,
) {
    let Ok(_guard) = LOG_LOCK.lock() else {
        return;
    };
    let dir = logs_dir(app_data_dir);
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let current = dir.join(LOG_FILE_NAME);
    let prev = dir.join(LOG_PREV_FILE_NAME);

    if let Ok(meta) = fs::metadata(&current) {
        if meta.len() >= MAX_LOG_BYTES {
            let _ = fs::remove_file(&prev);
            let _ = fs::rename(&current, &prev);
        }
    }

    let entry = DiagEvent {
        ts: now_ms(),
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        event,
        code,
        bytes,
        duration_ms,
        path_hash: raw_path.map(path_short_hash),
    };

    let Ok(line) = serde_json::to_string(&entry) else {
        return;
    };
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&current) {
        let _ = writeln!(file, "{line}");
    }
}

/// 导出脱敏诊断日志内容（合并 prev + current）。
pub fn export_logs(app_data_dir: &Path) -> Result<String, String> {
    let _guard = LOG_LOCK.lock().map_err(|_| "诊断日志锁异常".to_string())?;
    let dir = logs_dir(app_data_dir);
    let prev = dir.join(LOG_PREV_FILE_NAME);
    let current = dir.join(LOG_FILE_NAME);

    let mut out = String::new();
    out.push_str(&format!(
        "# Qingji Privacy-Free Diagnostic Log | version={} | os={}\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS
    ));
    if prev.is_file() {
        if let Ok(s) = fs::read_to_string(&prev) {
            out.push_str(&s);
        }
    }
    if current.is_file() {
        if let Ok(s) = fs::read_to_string(&current) {
            out.push_str(&s);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diag_log_writes_anonymized_jsonl_without_raw_path() {
        let dir = std::env::temp_dir().join(format!("qingji-diag-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);

        let secret_path = "私密日记/2026年个人财务规划.qn";
        log_event(&dir, "SAVE_OK", Some("L1"), Some(1024), Some(12), Some(secret_path));
        log_event(&dir, "SAVE_ERR", Some("IO_BUSY"), None, Some(280), Some(secret_path));

        let exported = export_logs(&dir).expect("export logs");
        assert!(exported.contains("\"event\":\"SAVE_OK\""));
        assert!(exported.contains("\"event\":\"SAVE_ERR\""));
        assert!(exported.contains(&path_short_hash(secret_path)));
        // Raw path and Chinese title must NEVER appear in diagnostic log
        assert!(!exported.contains("私密日记"));
        assert!(!exported.contains("个人财务规划"));

        let _ = fs::remove_dir_all(&dir);
    }
}
