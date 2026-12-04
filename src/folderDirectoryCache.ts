import { extractNoteSummary, type DirectoryEntry } from "./folderDirectory";
import { extractPlainText } from "./fullTextSearch";
import { readNote } from "./storage";
import { isAttachmentNote, type Note } from "./types";

const SUMMARY_CACHE_LIMIT = 400;
const PIN_PREFIX = "qingji.dirPin.";

/**
 * 摘要缓存同时存一份正文纯文本。
 * 目录页正文搜索与摘要本来就来自同一次 readNote，
 * 把纯文本一起留着，搜索时零额外 IPC。
 */
type CachedEntry = {
  signature: number;
  entry: DirectoryEntry;
  plain: string;
};

const summaryCache = new Map<string, CachedEntry>();
const pendingReads = new Map<string, Promise<DirectoryEntry>>();

function cacheKey(root: string, note: Note): string {
  return `${root}::${note.path}`;
}

function noteSignature(note: Note): number {
  return typeof note.modifiedMs === "number" ? note.modifiedMs : -1;
}

function trimSummaryCache(): void {
  while (summaryCache.size > SUMMARY_CACHE_LIMIT) {
    const oldest = summaryCache.keys().next().value;
    if (oldest === undefined) return;
    summaryCache.delete(oldest);
  }
}

/** Returns a cached outline for the exact note revision, if one exists. */
export function getCachedDirectoryEntry(
  root: string,
  note: Note,
): DirectoryEntry | null {
  const cached = summaryCache.get(cacheKey(root, note));
  if (!cached || cached.signature !== noteSignature(note)) return null;
  return cached.entry;
}

/** 摘要缓存里顺带存的正文纯文本；没读过这篇时返回 null。 */
export function getCachedNotePlainText(
  root: string,
  note: Note,
): string | null {
  const cached = summaryCache.get(cacheKey(root, note));
  if (!cached || cached.signature !== noteSignature(note)) return null;
  return cached.plain;
}

/** Reads a note and extracts its outline, reusing the in-memory summary cache. */
export async function loadDirectoryEntry(
  android: boolean,
  root: string,
  note: Note,
): Promise<DirectoryEntry> {
  if (isAttachmentNote(note)) {
    return { note, headings: [], qaItems: [], steps: [] };
  }
  const key = cacheKey(root, note);
  const signature = noteSignature(note);
  const cached = summaryCache.get(key);
  if (cached && cached.signature === signature) return cached.entry;

  const pending = pendingReads.get(key);
  if (pending) return pending;

  const request = (async () => {
    try {
      const data = await readNote(android, root, note.path);
      const entry = extractNoteSummary(note, data.content);
      let plain = "";
      try {
        plain = extractPlainText(note, data.content);
      } catch {
        // 正文提纯失败不影响目录摘要
        plain = "";
      }
      summaryCache.delete(key);
      summaryCache.set(key, { signature, entry, plain });
      trimSummaryCache();
      return entry;
    } catch (error) {
      return {
        note,
        headings: [],
        qaItems: [],
        steps: [],
        error: error instanceof Error ? error.message : String(error),
      } satisfies DirectoryEntry;
    } finally {
      pendingReads.delete(key);
    }
  })();

  pendingReads.set(key, request);
  return request;
}

function pinStorageKey(root: string, folder: string): string {
  return `${PIN_PREFIX}${root}::${folder}`;
}

function normalizePinnedList(value: unknown): string[] {
  const list = Array.isArray(value)
    ? value
    : typeof value === "string" && value
      ? [value]
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string" || !item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * 读取本文件夹钉住的笔记（可多篇）。
 *
 * 历史版本存的是单个路径字符串，这里一并兼容：
 * 解析失败或不是数组时按单值处理，老数据不用迁移就能继续用。
 */
export function readPinnedNotePaths(root: string, folder: string): string[] {
  try {
    const raw = localStorage.getItem(pinStorageKey(root, folder));
    if (!raw) return [];
    try {
      return normalizePinnedList(JSON.parse(raw));
    } catch {
      return normalizePinnedList(raw);
    }
  } catch {
    return [];
  }
}

export function writePinnedNotePaths(
  root: string,
  folder: string,
  paths: string[],
): void {
  const list = normalizePinnedList(paths);
  try {
    if (list.length > 0) {
      localStorage.setItem(pinStorageKey(root, folder), JSON.stringify(list));
    } else {
      localStorage.removeItem(pinStorageKey(root, folder));
    }
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

/** 旧接口：取第一篇钉住的笔记，保留给只关心单篇的调用方。 */
export function readPinnedNotePath(root: string, folder: string): string | null {
  return readPinnedNotePaths(root, folder)[0] ?? null;
}

/** 旧接口：整体替换为单篇（传 null 即清空）。 */
export function writePinnedNotePath(
  root: string,
  folder: string,
  path: string | null,
): void {
  writePinnedNotePaths(root, folder, path ? [path] : []);
}
