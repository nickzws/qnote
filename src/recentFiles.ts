import type { Note } from "./types";

export const MAX_RECENT_FILES = 20;
const STORAGE_KEY_PREFIX = "qingji.recent-files.v1:";

export interface RecentFileEntry {
  path: string;
  name: string;
  folder: string;
  format: "qingji" | "md";
  updatedAt: number;
}

/** 内存缓存（按笔记库 root 隔离），避免每次渲染重复反序列化 localStorage */
const memoryCache = new Map<string, RecentFileEntry[]>();
const listeners = new Set<() => void>();

function storageKey(root: string): string {
  return `${STORAGE_KEY_PREFIX}${root || "global"}`;
}

function notify(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function subscribeRecentFiles(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function persist(root: string, list: RecentFileEntry[]): RecentFileEntry[] {
  const capped = list.slice(0, MAX_RECENT_FILES);
  memoryCache.set(root, capped);
  try {
    localStorage.setItem(storageKey(root), JSON.stringify(capped));
  } catch {
    /* ignore quota errors */
  }
  notify();
  return capped;
}

export function loadRecentFiles(root: string): RecentFileEntry[] {
  if (!root) return [];
  const cached = memoryCache.get(root);
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(storageKey(root));
    if (!raw) {
      memoryCache.set(root, []);
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      memoryCache.set(root, []);
      return [];
    }
    const valid = parsed
      .filter(
        (item): item is RecentFileEntry =>
          Boolean(item) &&
          typeof item.path === "string" &&
          item.path.trim().length > 0 &&
          typeof item.name === "string",
      )
      .slice(0, MAX_RECENT_FILES);
    memoryCache.set(root, valid);
    return valid;
  } catch {
    memoryCache.set(root, []);
    return [];
  }
}

/**
 * 记录一次文件改动/新建：
 * - 若已在队列中则移至队头并刷新时间；
 * - 若队列已满 20 个，则自动剔除最先进入（队尾最旧）的那个文件。
 */
export function recordRecentFile(
  root: string,
  entry: Omit<RecentFileEntry, "updatedAt"> & { updatedAt?: number },
): RecentFileEntry[] {
  if (!root || !entry.path) return [];
  const current = loadRecentFiles(root);
  const nextItem: RecentFileEntry = {
    path: entry.path,
    name: entry.name,
    folder: entry.folder,
    format: entry.format,
    updatedAt: entry.updatedAt ?? Date.now(),
  };
  const filtered = current.filter((item) => item.path !== entry.path);
  return persist(root, [nextItem, ...filtered]);
}

/**
 * 首次加载目录时若缓存为空，用当前文件列表的 modifiedMs 降序预热最多 20 条，
 * 后续所有读写均走内存缓存，不再扫描磁盘。
 */
export function seedRecentFilesFromNotes(
  root: string,
  notes: Note[],
): RecentFileEntry[] {
  if (!root || notes.length === 0) return loadRecentFiles(root);
  const existing = loadRecentFiles(root);
  if (existing.length > 0) {
    // 剔除已不存在的幽灵路径
    const validSet = new Set(notes.map((n) => n.path));
    const pruned = existing.filter((item) => validSet.has(item.path));
    return pruned.length !== existing.length ? persist(root, pruned) : existing;
  }
  const seeded: RecentFileEntry[] = [...notes]
    .sort((a, b) => (b.modifiedMs || 0) - (a.modifiedMs || 0))
    .slice(0, MAX_RECENT_FILES)
    .map((n) => ({
      path: n.path,
      name: n.name,
      folder: n.folder,
      format: n.format,
      updatedAt: n.modifiedMs || Date.now(),
    }));
  return persist(root, seeded);
}

export function removeRecentFile(root: string, path: string): RecentFileEntry[] {
  if (!root || !path) return [];
  const current = loadRecentFiles(root);
  const next = current.filter((item) => item.path !== path);
  return next.length !== current.length ? persist(root, next) : current;
}

export function renameRecentFile(
  root: string,
  oldPath: string,
  newNote: { path: string; name: string; folder: string; format: "qingji" | "md" },
): RecentFileEntry[] {
  if (!root || !oldPath) return [];
  const current = loadRecentFiles(root);
  const idx = current.findIndex((item) => item.path === oldPath);
  if (idx === -1) return current;
  const next = [...current];
  next[idx] = {
    ...newNote,
    updatedAt: Date.now(),
  };
  return persist(root, next);
}

export function clearRecentFilesCacheForTests(): void {
  memoryCache.clear();
}
