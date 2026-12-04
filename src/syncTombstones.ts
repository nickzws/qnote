/**
 * 同步墓碑（tombstone）：记录「本地删掉的笔记」，让下一次同步能把云端那份也删掉。
 *
 * 单独一个零依赖模块，避免 storage.ts 与 webdavSync.ts 互相 import 成环。
 *
 * 规则：
 * - 删除笔记 / 删除文件夹里的笔记时登记一条墓碑；
 * - 同步时若云端那份自上次同步后没被改过，就删云端；被改过则以云端为准并提示；
 * - 本地又出现同一路径（从废纸篓恢复 / 重新创建）→ 自动撤销墓碑；
 * - 超过 30 天的墓碑会被清掉，不无限增长。
 */

const KEY_PREFIX = "qingji.webdav.tombstones.v1:";
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type Tombstone = {
  /** 删除发生的时间 */
  deletedAt: number;
};

export type Tombstones = Record<string, Tombstone>;

function storageKey(root: string): string {
  return `${KEY_PREFIX}${root || "global"}`;
}

function canUseStorage(): boolean {
  try {
    return typeof window !== "undefined" && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

export function loadTombstones(root: string, now = Date.now()): Tombstones {
  if (!canUseStorage()) return {};
  let parsed: Tombstones = {};
  try {
    const raw = window.localStorage.getItem(storageKey(root));
    if (raw) {
      const value = JSON.parse(raw) as Tombstones;
      if (value && typeof value === "object") parsed = value;
    }
  } catch {
    parsed = {};
  }
  const fresh: Tombstones = {};
  let pruned = false;
  for (const [path, entry] of Object.entries(parsed)) {
    const at = Number(entry?.deletedAt) || 0;
    if (!at || now - at > MAX_AGE_MS) {
      pruned = true;
      continue;
    }
    fresh[path] = { deletedAt: at };
  }
  if (pruned) saveTombstones(root, fresh);
  return fresh;
}

export function saveTombstones(root: string, tombstones: Tombstones): void {
  if (!canUseStorage()) return;
  try {
    if (Object.keys(tombstones).length === 0) {
      window.localStorage.removeItem(storageKey(root));
    } else {
      window.localStorage.setItem(storageKey(root), JSON.stringify(tombstones));
    }
  } catch {
    // 隐私模式 / 配额不足时静默忽略
  }
}

/** 登记一条删除（笔记被删 / 移到废纸篓时调用） */
export function recordDeletedNote(
  root: string,
  path: string,
  now = Date.now(),
): void {
  if (!root || !path) return;
  if (!isSyncableTombstonePath(path)) return;
  const current = loadTombstones(root, now);
  current[path] = { deletedAt: now };
  saveTombstones(root, current);
}

/** 一批笔记被删（删文件夹时用） */
export function recordDeletedNotes(
  root: string,
  paths: string[],
  now = Date.now(),
): void {
  if (!root || paths.length === 0) return;
  const current = loadTombstones(root, now);
  let changed = false;
  for (const path of paths) {
    if (!path || !isSyncableTombstonePath(path)) continue;
    current[path] = { deletedAt: now };
    changed = true;
  }
  if (changed) saveTombstones(root, current);
}

/** 撤销墓碑（本地重新出现这个文件，或用户从废纸篓恢复） */
export function clearDeletedNote(root: string, path: string): void {
  if (!root || !path) return;
  const current = loadTombstones(root);
  if (!current[path]) return;
  delete current[path];
  saveTombstones(root, current);
}

/** 只同步笔记文件，图片与临时文件不参与笔记同步判定 */
export function isSyncableNotePath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith(".qn") || lower.endsWith(".md");
}

/** 同步墓碑允许记录笔记、PDF/HTML 文档附件以及随笔记清理的 assets/ 图片附件 */
export function isSyncableTombstonePath(path: string): boolean {
  if (isSyncableNotePath(path)) return true;
  const lower = path.replace(/\\/g, "/").toLowerCase();
  if (/\.(?:pdf|html?)$/.test(lower)) return true;
  if (!lower.startsWith("assets/") && !lower.includes("/assets/")) return false;
  return /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/.test(lower);
}
