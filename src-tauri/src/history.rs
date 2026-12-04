use crate::envelope;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

const HISTORY_DIR_NAME: &str = "history";
const BLOBS_DIR_NAME: &str = "blobs";
const INDEX_FILE_NAME: &str = "index.json";

/// 每隔多少个版本落一次完整关键帧（其余存轻量增量 Delta，兼顾 1/10 空间占用与毫秒级还原）
const KEYFRAME_INTERVAL: usize = 10;
/// 自动版本门控：距上次版本至少 90 秒，或字符变化量 >= 24 字
const AUTO_MIN_INTERVAL_MS: u64 = 90 * 1000;
const AUTO_MIN_CHAR_DELTA: i64 = 24;
/// 非里程碑版本单笔记最多保留条数
const MAX_NON_PINNED_VERSIONS: usize = 120;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub created_at_ms: u64,
    /// "keyframe" | "delta"
    pub kind: String,
    #[serde(default)]
    pub base_id: Option<String>,
    /// "auto" | "manual" | "pre_qa" | "pre_sync" | "pre_restore" | "pre_ai"
    pub trigger: String,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub pinned: bool,
    pub sha256: String,
    pub word_count: usize,
    pub delta_chars: i64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum DiffOp {
    Equal { count: usize },
    Delete { count: usize },
    Insert { lines: Vec<String> },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DeltaPatch {
    ops: Vec<DiffOp>,
}

fn note_locks() -> &'static Mutex<HashMap<String, Arc<Mutex<()>>>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock_for_key(key: &str) -> Arc<Mutex<()>> {
    let mut map = note_locks().lock().unwrap_or_else(|e| e.into_inner());
    map.entry(key.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(())))
        .clone()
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
    format!("{:x}", hasher.finalize())
}

fn content_sha256(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    format!("{:x}", hasher.finalize())
}

fn collect_json_text_chars(val: &serde_json::Value, acc: &mut usize) {
    match val {
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_json_text_chars(item, acc);
            }
        }
        serde_json::Value::Object(map) => {
            if let Some(serde_json::Value::String(text)) = map.get("text") {
                *acc += text.chars().filter(|c| !c.is_whitespace()).count();
            }
            if let Some(serde_json::Value::Object(attrs)) = map.get("attrs") {
                if let Some(serde_json::Value::String(q)) = attrs.get("question") {
                    *acc += q.chars().filter(|c| !c.is_whitespace()).count();
                }
            }
            if let Some(serde_json::Value::String(q)) = map.get("question") {
                *acc += q.chars().filter(|c| !c.is_whitespace()).count();
            }
            if let Some(content) = map.get("content") {
                collect_json_text_chars(content, acc);
            }
        }
        _ => {}
    }
}

fn approx_char_count(content: &str) -> usize {
    if content.trim_start().starts_with('{') {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(content) {
            let mut acc = 0usize;
            collect_json_text_chars(&val, &mut acc);
            return acc;
        }
    }
    content.chars().filter(|c| !c.is_whitespace()).count()
}

fn history_dir_for_note(app_data_dir: &Path, root: &str, path: &str) -> PathBuf {
    app_data_dir
        .join(HISTORY_DIR_NAME)
        .join(key_hash(root, path))
}

fn read_index(dir: &Path) -> Vec<HistoryEntry> {
    let index_path = dir.join(INDEX_FILE_NAME);
    let Ok(raw) = fs::read_to_string(index_path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<HistoryEntry>>(&raw).unwrap_or_default()
}

fn write_index(dir: &Path, entries: &[HistoryEntry]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("创建历史目录失败：{e}"))?;
    let index_path = dir.join(INDEX_FILE_NAME);
    let tmp_path = dir.join(format!("{INDEX_FILE_NAME}.tmp"));
    let json =
        serde_json::to_string_pretty(entries).map_err(|e| format!("序列化历史索引失败：{e}"))?;
    fs::write(&tmp_path, json).map_err(|e| format!("写入历史索引失败：{e}"))?;
    fs::rename(&tmp_path, &index_path).map_err(|e| format!("更新历史索引失败：{e}"))?;
    Ok(())
}

fn split_lines_keep_empty(s: &str) -> Vec<String> {
    s.split('\n').map(|line| line.to_string()).collect()
}

/// 基于 LCS 的行级增量生成（跳过相同前后缀，长文档也能毫秒级完成）
fn compute_line_delta(old_text: &str, new_text: &str) -> DeltaPatch {
    let old_lines = split_lines_keep_empty(old_text);
    let new_lines = split_lines_keep_empty(new_text);
    let mut prefix = 0usize;
    while prefix < old_lines.len()
        && prefix < new_lines.len()
        && old_lines[prefix] == new_lines[prefix]
    {
        prefix += 1;
    }
    let mut suffix = 0usize;
    while prefix + suffix < old_lines.len()
        && prefix + suffix < new_lines.len()
        && old_lines[old_lines.len() - 1 - suffix] == new_lines[new_lines.len() - 1 - suffix]
    {
        suffix += 1;
    }

    let old_mid = &old_lines[prefix..old_lines.len() - suffix];
    let new_mid = &new_lines[prefix..new_lines.len() - suffix];

    let mut ops: Vec<DiffOp> = Vec::new();
    if prefix > 0 {
        ops.push(DiffOp::Equal { count: prefix });
    }

    // 超大中间段（> 1800 行）直接用单次替换兜底，避免 O(N*M) 内存峰值
    if old_mid.len().saturating_mul(new_mid.len()) > 1_200_000 {
        if !old_mid.is_empty() {
            ops.push(DiffOp::Delete {
                count: old_mid.len(),
            });
        }
        if !new_mid.is_empty() {
            ops.push(DiffOp::Insert {
                lines: new_mid.to_vec(),
            });
        }
    } else {
        let m = old_mid.len();
        let n = new_mid.len();
        let mut dp = vec![vec![0usize; n + 1]; m + 1];
        for i in (0..m).rev() {
            for j in (0..n).rev() {
                dp[i][j] = if old_mid[i] == new_mid[j] {
                    dp[i + 1][j + 1] + 1
                } else {
                    dp[i + 1][j].max(dp[i][j + 1])
                };
            }
        }
        let mut i = 0usize;
        let mut j = 0usize;
        while i < m || j < n {
            if i < m && j < n && old_mid[i] == new_mid[j] {
                if let Some(DiffOp::Equal { count }) = ops.last_mut() {
                    *count += 1;
                } else {
                    ops.push(DiffOp::Equal { count: 1 });
                }
                i += 1;
                j += 1;
            } else if j < n && (i == m || dp[i][j + 1] >= dp[i + 1][j]) {
                if let Some(DiffOp::Insert { lines }) = ops.last_mut() {
                    lines.push(new_mid[j].clone());
                } else {
                    ops.push(DiffOp::Insert {
                        lines: vec![new_mid[j].clone()],
                    });
                }
                j += 1;
            } else if i < m {
                if let Some(DiffOp::Delete { count }) = ops.last_mut() {
                    *count += 1;
                } else {
                    ops.push(DiffOp::Delete { count: 1 });
                }
                i += 1;
            }
        }
    }

    if suffix > 0 {
        if let Some(DiffOp::Equal { count }) = ops.last_mut() {
            *count += suffix;
        } else {
            ops.push(DiffOp::Equal { count: suffix });
        }
    }
    DeltaPatch { ops }
}

fn apply_line_delta(base_text: &str, patch: &DeltaPatch) -> Result<String, String> {
    let base_lines = split_lines_keep_empty(base_text);
    let mut out: Vec<String> = Vec::with_capacity(base_lines.len());
    let mut idx = 0usize;
    for op in &patch.ops {
        match op {
            DiffOp::Equal { count } => {
                let end = idx.saturating_add(*count);
                if end > base_lines.len() {
                    return Err("历史增量基准越界".to_string());
                }
                out.extend_from_slice(&base_lines[idx..end]);
                idx = end;
            }
            DiffOp::Delete { count } => {
                let end = idx.saturating_add(*count);
                if end > base_lines.len() {
                    return Err("历史增量删除越界".to_string());
                }
                idx = end;
            }
            DiffOp::Insert { lines } => {
                out.extend(lines.iter().cloned());
            }
        }
    }
    Ok(out.join("\n"))
}

fn write_blob(
    dir: &Path,
    id: &str,
    payload: &str,
    dek: Option<&[u8; 32]>,
) -> Result<u64, String> {
    let blobs_dir = dir.join(BLOBS_DIR_NAME);
    fs::create_dir_all(&blobs_dir).map_err(|e| format!("创建历史数据目录失败：{e}"))?;
    let encoded = envelope::encode_note_bytes(payload, dek).map_err(|e| e.to_string())?;
    let blob_path = blobs_dir.join(format!("{id}.qnh"));
    let tmp_path = blobs_dir.join(format!("{id}.qnh.tmp"));
    fs::write(&tmp_path, &encoded).map_err(|e| format!("写入历史数据失败：{e}"))?;
    fs::rename(&tmp_path, &blob_path).map_err(|e| format!("替换历史数据失败：{e}"))?;
    Ok(encoded.len() as u64)
}

fn read_blob(dir: &Path, id: &str, dek: Option<&[u8; 32]>) -> Result<String, String> {
    let blob_path = dir.join(BLOBS_DIR_NAME).join(format!("{id}.qnh"));
    let bytes = fs::read(&blob_path).map_err(|e| format!("读取历史版本失败：{e}"))?;
    envelope::decode_note_bytes(&bytes, dek)
        .map(|(text, _)| text)
        .map_err(|e| e.to_string())
}

fn reconstruct_from_index(
    dir: &Path,
    entries: &[HistoryEntry],
    target_id: &str,
    dek: Option<&[u8; 32]>,
) -> Result<String, String> {
    let by_id: HashMap<&str, &HistoryEntry> =
        entries.iter().map(|e| (e.id.as_str(), e)).collect();
    let mut chain: Vec<&HistoryEntry> = Vec::new();
    let mut cursor = Some(target_id);
    let mut visited: HashSet<&str> = HashSet::new();

    while let Some(id) = cursor {
        if !visited.insert(id) {
            return Err("历史版本链存在环".to_string());
        }
        let entry = by_id
            .get(id)
            .copied()
            .ok_or_else(|| format!("未找到历史版本：{id}"))?;
        chain.push(entry);
        if entry.kind == "keyframe" {
            break;
        }
        cursor = entry.base_id.as_deref();
        if cursor.is_none() {
            return Err("历史增量缺少关键帧基准".to_string());
        }
    }

    chain.reverse();
    let first = chain
        .first()
        .ok_or_else(|| "历史版本链为空".to_string())?;
    if first.kind != "keyframe" {
        return Err("历史版本链缺少起始关键帧".to_string());
    }
    let mut current = read_blob(dir, &first.id, dek)?;
    for delta_entry in chain.iter().skip(1) {
        let patch_raw = read_blob(dir, &delta_entry.id, dek)?;
        let patch: DeltaPatch =
            serde_json::from_str(&patch_raw).map_err(|e| format!("解析历史增量失败：{e}"))?;
        current = apply_line_delta(&current, &patch)?;
    }
    Ok(current)
}

fn should_keep_in_bucket(ts_ms: u64, now: u64, seen_buckets: &mut HashSet<(u8, u64)>) -> bool {
    let age = now.saturating_sub(ts_ms);
    if age <= 2 * 60 * 60 * 1000 {
        return true;
    }
    let (tier, bucket_size) = if age <= 24 * 60 * 60 * 1000 {
        (1u8, 30 * 60 * 1000u64) // 2h~24h: 每 30 分钟留 1 个
    } else if age <= 30 * 24 * 60 * 60 * 1000 {
        (2u8, 24 * 60 * 60 * 1000u64) // 1d~30d: 每天留 1 个
    } else {
        (3u8, 7 * 24 * 60 * 60 * 1000u64) // >30d: 每周留 1 个
    };
    seen_buckets.insert((tier, ts_ms / bucket_size))
}

fn compact_history(
    dir: &Path,
    entries: &mut Vec<HistoryEntry>,
    now: u64,
    dek: Option<&[u8; 32]>,
) {
    let mut keep_ids: HashSet<String> = HashSet::new();
    let mut seen_buckets: HashSet<(u8, u64)> = HashSet::new();
    let mut non_pinned_kept = 0usize;

    for entry in entries.iter() {
        if entry.pinned || entry.trigger != "auto" {
            keep_ids.insert(entry.id.clone());
            continue;
        }
        if non_pinned_kept < MAX_NON_PINNED_VERSIONS
            && should_keep_in_bucket(entry.created_at_ms, now, &mut seen_buckets)
        {
            keep_ids.insert(entry.id.clone());
            non_pinned_kept += 1;
        }
    }

    if keep_ids.len() == entries.len() {
        return;
    }

    // 在删除任何被其他保留 delta 依赖的节点前，先把受影响的子节点直接升级为 keyframe，保证链永不损坏
    let snapshot_entries = entries.clone();
    for entry in entries.iter_mut() {
        if !keep_ids.contains(&entry.id) {
            continue;
        }
        if entry.kind == "delta" {
            let base_removed = entry
                .base_id
                .as_ref()
                .map(|b| !keep_ids.contains(b))
                .unwrap_or(true);
            if base_removed {
                if let Ok(full_content) =
                    reconstruct_from_index(dir, &snapshot_entries, &entry.id, dek)
                {
                    if let Ok(bytes) = write_blob(dir, &entry.id, &full_content, dek) {
                        entry.kind = "keyframe".to_string();
                        entry.base_id = None;
                        entry.bytes = bytes;
                    }
                }
            }
        }
    }

    entries.retain(|entry| {
        if keep_ids.contains(&entry.id) {
            true
        } else {
            let _ = fs::remove_file(dir.join(BLOBS_DIR_NAME).join(format!("{}.qnh", entry.id)));
            false
        }
    });
}

fn generate_unique_id(existing: &[HistoryEntry], now: u64) -> String {
    let used: HashSet<&str> = existing.iter().map(|e| e.id.as_str()).collect();
    let mut candidate = now.to_string();
    if !used.contains(candidate.as_str()) {
        return candidate;
    }
    for seq in 1..1000 {
        candidate = format!("{now}-{seq}");
        if !used.contains(candidate.as_str()) {
            return candidate;
        }
    }
    format!("{now}-x")
}

pub fn record_version(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    content: &str,
    dek: Option<&[u8; 32]>,
    trigger: &str,
    label: Option<&str>,
) -> Result<Option<HistoryEntry>, String> {
    record_version_at(
        app_data_dir,
        root,
        path,
        content,
        dek,
        trigger,
        label,
        now_ms(),
        AUTO_MIN_INTERVAL_MS,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn record_version_at(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    content: &str,
    dek: Option<&[u8; 32]>,
    trigger: &str,
    label: Option<&str>,
    now: u64,
    auto_min_interval_ms: u64,
) -> Result<Option<HistoryEntry>, String> {
    let lock = lock_for_key(&key_hash(root, path));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());

    let dir = history_dir_for_note(app_data_dir, root, path);
    let mut entries = read_index(&dir);
    let sha = content_sha256(content);
    let words = approx_char_count(content);

    if let Some(newest) = entries.first() {
        if newest.sha256 == sha && trigger != "manual" {
            return Ok(None);
        }
        if trigger == "auto" {
            let elapsed = now.saturating_sub(newest.created_at_ms);
            let char_diff = (words as i64 - newest.word_count as i64).abs();
            if elapsed < auto_min_interval_ms && char_diff < AUTO_MIN_CHAR_DELTA {
                return Ok(None);
            }
        }
    }

    let delta_chars = entries
        .first()
        .map(|prev| words as i64 - prev.word_count as i64)
        .unwrap_or(words as i64);

    // 计算距最近关键帧的距离，决定存 keyframe 还是 delta
    let mut deltas_since_keyframe = 0usize;
    for entry in &entries {
        if entry.kind == "keyframe" {
            break;
        }
        deltas_since_keyframe += 1;
    }

    let id = generate_unique_id(&entries, now);
    let pinned = trigger == "manual";
    let clean_label = label.unwrap_or("").trim().to_string();

    let mut kind = "keyframe".to_string();
    let mut base_id: Option<String> = None;
    let mut bytes: u64 = 0;

    if !entries.is_empty() && deltas_since_keyframe < KEYFRAME_INTERVAL && !pinned {
        let prev_id = entries[0].id.clone();
        if let Ok(prev_content) = reconstruct_from_index(&dir, &entries, &prev_id, dek) {
            let patch = compute_line_delta(&prev_content, content);
            if let Ok(patch_json) = serde_json::to_string(&patch) {
                if patch_json.len() * 2 < content.len() {
                    bytes = write_blob(&dir, &id, &patch_json, dek)?;
                    kind = "delta".to_string();
                    base_id = Some(prev_id);
                }
            }
        }
    }

    if kind == "keyframe" {
        bytes = write_blob(&dir, &id, content, dek)?;
    }

    let new_entry = HistoryEntry {
        id,
        created_at_ms: now,
        kind,
        base_id,
        trigger: trigger.to_string(),
        label: clean_label,
        pinned,
        sha256: sha,
        word_count: words,
        delta_chars,
        bytes,
    };

    entries.insert(0, new_entry.clone());
    compact_history(&dir, &mut entries, now, dek);
    write_index(&dir, &entries)?;

    Ok(Some(new_entry))
}

pub fn list_versions(app_data_dir: &Path, root: &str, path: &str) -> Vec<HistoryEntry> {
    let dir = history_dir_for_note(app_data_dir, root, path);
    read_index(&dir)
}

pub fn read_version(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    id: &str,
    dek: Option<&[u8; 32]>,
) -> Result<String, String> {
    let lock = lock_for_key(&key_hash(root, path));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let dir = history_dir_for_note(app_data_dir, root, path);
    let entries = read_index(&dir);
    reconstruct_from_index(&dir, &entries, id, dek)
}

pub fn delete_version(
    app_data_dir: &Path,
    root: &str,
    path: &str,
    id: &str,
    dek: Option<&[u8; 32]>,
) -> Result<bool, String> {
    let lock = lock_for_key(&key_hash(root, path));
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let dir = history_dir_for_note(app_data_dir, root, path);
    let mut entries = read_index(&dir);
    if !entries.iter().any(|e| e.id == id) {
        return Ok(false);
    }
    let snapshot_entries = entries.clone();
    for entry in entries.iter_mut() {
        if entry.id != id && entry.kind == "delta" && entry.base_id.as_deref() == Some(id) {
            if let Ok(full_content) = reconstruct_from_index(&dir, &snapshot_entries, &entry.id, dek) {
                if let Ok(bytes) = write_blob(&dir, &entry.id, &full_content, dek) {
                    entry.kind = "keyframe".to_string();
                    entry.base_id = None;
                    entry.bytes = bytes;
                }
            }
        }
    }
    entries.retain(|e| e.id != id);
    let _ = fs::remove_file(dir.join(BLOBS_DIR_NAME).join(format!("{id}.qnh")));
    write_index(&dir, &entries)?;
    Ok(true)
}

/// 笔记重命名或移动目录时迁移历史目录，保证历史不因改名断链
pub fn migrate_note_history(app_data_dir: &Path, root: &str, old_path: &str, new_path: &str) {
    if old_path == new_path {
        return;
    }
    let old_dir = history_dir_for_note(app_data_dir, root, old_path);
    if !old_dir.exists() {
        return;
    }
    let new_dir = history_dir_for_note(app_data_dir, root, new_path);
    if !new_dir.exists() {
        if let Some(parent) = new_dir.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::rename(&old_dir, &new_dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir() -> PathBuf {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let seq = SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("qingji-history-test-{nanos}-{seq}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn keyframe_and_delta_chain_reconstructs_every_version_faithfully() {
        let dir = temp_dir();
        let dek = [9u8; 32];
        let mut texts = Vec::new();
        let mut ids = Vec::new();
        let base_t = 1_700_000_000_000u64;

        for i in 0..14 {
            let mut lines = Vec::new();
            for l in 0..30 {
                if l == i {
                    lines.push(format!("第 {l} 行已修订版本 {i} 内容较长用于触发增量压缩"));
                } else {
                    lines.push(format!("第 {l} 行稳定正文内容保持不变用于共享上下文"));
                }
            }
            let body = lines.join("\n");
            let entry = record_version_at(
                &dir,
                "/vault",
                "notes/test.qn",
                &body,
                Some(&dek),
                "auto",
                None,
                base_t + (i as u64) * 120_000,
                AUTO_MIN_INTERVAL_MS,
            )
            .unwrap()
            .expect("version should be recorded");
            texts.push(body);
            ids.push(entry.id);
        }

        let listed = list_versions(&dir, "/vault", "notes/test.qn");
        assert_eq!(listed.len(), 14);
        assert!(listed.iter().any(|e| e.kind == "delta"));
        assert!(listed.iter().any(|e| e.kind == "keyframe"));

        for (i, id) in ids.iter().enumerate() {
            let restored =
                read_version(&dir, "/vault", "notes/test.qn", id, Some(&dek)).unwrap();
            assert_eq!(restored, texts[i]);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn deleting_base_keyframe_promotes_dependent_delta_safely() {
        let dir = temp_dir();
        let base_t = 1_700_000_000_000u64;
        let v1_text = (0..20)
            .map(|i| format!("第 {i} 行稳定正文内容保持不变用于触发增量压缩"))
            .collect::<Vec<_>>()
            .join("\n");
        let v2_text = (0..20)
            .map(|i| {
                if i == 2 {
                    "第 2 行已修改".to_string()
                } else {
                    format!("第 {i} 行稳定正文内容保持不变用于触发增量压缩")
                }
            })
            .collect::<Vec<_>>()
            .join("\n");

        let v1 = record_version_at(
            &dir,
            "/vault",
            "a.qn",
            &v1_text,
            None,
            "auto",
            None,
            base_t,
            AUTO_MIN_INTERVAL_MS,
        )
        .unwrap()
        .unwrap();
        let v2 = record_version_at(
            &dir,
            "/vault",
            "a.qn",
            &v2_text,
            None,
            "auto",
            None,
            base_t + 120_000,
            AUTO_MIN_INTERVAL_MS,
        )
        .unwrap()
        .unwrap();

        assert_eq!(v1.kind, "keyframe");
        assert_eq!(v2.kind, "delta");

        assert!(delete_version(&dir, "/vault", "a.qn", &v1.id, None).unwrap());
        let restored_v2 = read_version(&dir, "/vault", "a.qn", &v2.id, None).unwrap();
        assert_eq!(restored_v2, v2_text);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rename_migration_preserves_history() {
        let dir = temp_dir();
        let v1 = record_version_at(
            &dir,
            "/vault",
            "old.qn",
            "hello world",
            None,
            "manual",
            Some("里程碑"),
            1_700_000_000_000,
            AUTO_MIN_INTERVAL_MS,
        )
        .unwrap()
        .unwrap();
        migrate_note_history(&dir, "/vault", "old.qn", "folder/new.qn");
        let list = list_versions(&dir, "/vault", "folder/new.qn");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].label, "里程碑");
        assert_eq!(
            read_version(&dir, "/vault", "folder/new.qn", &v1.id, None).unwrap(),
            "hello world"
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
