use crate::envelope;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

const RECOVERY_DIR_NAME: &str = "recovery";
const SNAPSHOTS_DIR_NAME: &str = "snapshots";
const SNAPSHOT_THROTTLE_MS: u64 = 5 * 60 * 1000; // 5 minutes
const SNAPSHOT_RETENTION_MS: u64 = 7 * 24 * 60 * 60 * 1000; // 7 days
const SNAPSHOT_MAX_PER_NOTE: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryDraft {
    pub id: String,
    pub root: String,
    pub path: String,
    pub content: String,
    pub reason: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotMeta {
    pub id: String,
    pub created_at_ms: u64,
    pub bytes: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn key_hash(root: &str, path: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(root.as_bytes());
    hasher.update(b"::");
    hasher.update(path.as_bytes());
    format!("{:x}", hasher.finalize())[..24].to_string()
}

fn recovery_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(RECOVERY_DIR_NAME)
}

fn snapshots_dir_for_note(app_data_dir: &Path, root: &str, path: &str) -> PathBuf {
    app_data_dir
        .join(SNAPSHOTS_DIR_NAME)
        .join(key_hash(root, path))
}

/// 原子写入 WAL 崩溃恢复草稿（独立于笔记库与网盘，保存失败时确保 0 丢字）。
pub fn write_recovery_draft(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    content: &str,
    reason: &str,
) -> Result<RecoveryDraft, String> {
    let dir = recovery_dir(app_data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("创建恢复目录失败：{e}"))?;
    let id = key_hash(root, path);
    let draft = RecoveryDraft {
        id: id.clone(),
        root: root.to_string(),
        path: path.to_string(),
        content: content.to_string(),
        reason: reason.to_string(),
        created_at_ms: now_ms(),
    };
    let target = dir.join(format!("{id}.json"));
    let tmp = dir.join(format!("{id}.json.tmp"));
    let json = serde_json::to_string(&draft).map_err(|e| format!("序列化恢复草稿失败：{e}"))?;
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入恢复草稿失败：{e}"))?;
    fs::rename(&tmp, &target).map_err(|e| format!("替换恢复草稿失败：{e}"))?;
    Ok(draft)
}

pub fn list_recovery_drafts(app_data_dir: &Path, root_filter: Option<&str>) -> Vec<RecoveryDraft> {
    let dir = recovery_dir(app_data_dir);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut drafts = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&p) {
            if let Ok(draft) = serde_json::from_str::<RecoveryDraft>(&raw) {
                if let Some(filter) = root_filter {
                    if draft.root != filter {
                        continue;
                    }
                }
                drafts.push(draft);
            }
        }
    }
    drafts.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    drafts
}

pub fn get_recovery_draft(app_data_dir: &Path, id: &str) -> Result<RecoveryDraft, String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("无效的恢复草稿 ID".into());
    }
    let target = recovery_dir(app_data_dir).join(format!("{id}.json"));
    let raw = fs::read_to_string(&target).map_err(|e| format!("读取恢复草稿失败：{e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("解析恢复草稿失败：{e}"))
}

pub fn remove_recovery_draft(app_data_dir: &Path, id: &str) -> Result<(), String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("无效的恢复草稿 ID".into());
    }
    let target = recovery_dir(app_data_dir).join(format!("{id}.json"));
    if target.exists() {
        fs::remove_file(&target).map_err(|e| format!("删除恢复草稿失败：{e}"))?;
    }
    Ok(())
}

pub fn clear_recovery_draft_for_path(app_data_dir: &Path, root: &str, path: &str) {
    let id = key_hash(root, path);
    let target = recovery_dir(app_data_dir).join(format!("{id}.json"));
    if target.exists() {
        let _ = fs::remove_file(&target);
    }
}

/// 按 5 分钟节流写入本地滚动压缩快照（若库启用了 L2，快照同步使用同一 DEK 加密，不泄露明文）。
pub fn maybe_write_snapshot(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    content: &str,
    dek: Option<&[u8; 32]>,
) -> Result<bool, String> {
    maybe_write_snapshot_with_throttle(app_data_dir, root, path, content, dek, SNAPSHOT_THROTTLE_MS)
}

pub fn maybe_write_snapshot_with_throttle(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    content: &str,
    dek: Option<&[u8; 32]>,
    throttle_ms: u64,
) -> Result<bool, String> {
    let dir = snapshots_dir_for_note(app_data_dir, root, path);
    fs::create_dir_all(&dir).map_err(|e| format!("创建快照目录失败：{e}"))?;

    let now = now_ms();
    let mut existing = list_snapshots_in_dir(&dir);

    if let Some(newest) = existing.first() {
        if now.saturating_sub(newest.created_at_ms) < throttle_ms {
            return Ok(false);
        }
    }

    let encoded = envelope::encode_note_bytes(content, dek).map_err(|e| e.to_string())?;
    let snap_path = dir.join(format!("{now}.qns"));
    let tmp_path = dir.join(format!("{now}.qns.tmp"));
    fs::write(&tmp_path, &encoded).map_err(|e| format!("写入快照失败：{e}"))?;
    fs::rename(&tmp_path, &snap_path).map_err(|e| format!("替换快照失败：{e}"))?;

    existing.insert(
        0,
        SnapshotMeta {
            id: now.to_string(),
            created_at_ms: now,
            bytes: encoded.len() as u64,
        },
    );

    // 清理超过 7 天或超出单文件上限（20份）的旧快照
    for (idx, snap) in existing.iter().enumerate() {
        let expired = now.saturating_sub(snap.created_at_ms) > SNAPSHOT_RETENTION_MS;
        if idx >= SNAPSHOT_MAX_PER_NOTE || expired {
            let _ = fs::remove_file(dir.join(format!("{}.qns", snap.id)));
        }
    }

    Ok(true)
}

fn list_snapshots_in_dir(dir: &Path) -> Vec<SnapshotMeta> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) != Some("qns") {
            continue;
        }
        let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(ts) = stem.parse::<u64>() else {
            continue;
        };
        let bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        items.push(SnapshotMeta {
            id: stem.to_string(),
            created_at_ms: ts,
            bytes,
        });
    }
    items.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    items
}

pub fn list_snapshots(app_data_dir: &Path, root: &str, path: &str) -> Vec<SnapshotMeta> {
    let dir = snapshots_dir_for_note(app_data_dir, root, path);
    list_snapshots_in_dir(&dir)
}

/// 读取某个快照的明文内容。快照与笔记使用同一套信封加密。
pub fn read_snapshot(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    id: &str,
    dek: Option<&[u8; 32]>,
) -> Result<String, String> {
    let clean = id.trim();
    if clean.is_empty() || clean.contains('/') || clean.contains('\\') || clean.contains("..") {
        return Err("快照编号无效".into());
    }
    let dir = snapshots_dir_for_note(app_data_dir, root, path);
    let file = dir.join(format!("{clean}.qns"));
    let raw = fs::read(&file).map_err(|e| format!("读取快照失败：{e}"))?;
    let (content, _version) =
        envelope::decode_note_bytes(&raw, dek).map_err(|e| e.to_string())?;
    Ok(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovery_draft_write_list_and_clear() {
        let dir = std::env::temp_dir().join(format!("qingji-rec-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);

        let draft = write_recovery_draft(
            &dir,
            "/vault/a",
            "笔记/测试.qn",
            "{\"text\":\"未保存的珍贵内容\"}",
            "IO_TIMEOUT",
        )
        .expect("write draft");

        let list = list_recovery_drafts(&dir, Some("/vault/a"));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, draft.id);
        assert_eq!(list[0].content, "{\"text\":\"未保存的珍贵内容\"}");

        clear_recovery_draft_for_path(&dir, "/vault/a", "笔记/测试.qn");
        assert!(list_recovery_drafts(&dir, Some("/vault/a")).is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rolling_snapshot_throttles_and_stores_encoded() {
        let dir = std::env::temp_dir().join(format!("qingji-snap-test-{}", now_ms()));
        let _ = fs::remove_dir_all(&dir);

        let written1 = maybe_write_snapshot_with_throttle(
            &dir,
            "/vault/a",
            "笔记/日记.qn",
            "{\"v\":1}",
            None,
            60_000,
        )
        .expect("snap1");
        assert!(written1);

        // Immediate second call within throttle window should skip
        let written2 = maybe_write_snapshot_with_throttle(
            &dir,
            "/vault/a",
            "笔记/日记.qn",
            "{\"v\":2}",
            None,
            60_000,
        )
        .expect("snap2");
        assert!(!written2);

        let snaps = list_snapshots(&dir, "/vault/a", "笔记/日记.qn");
        assert_eq!(snaps.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
