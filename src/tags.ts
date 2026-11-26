import { useCallback, useSyncExternalStore } from "react";
import {
  normalizeSuijiTag,
  resolveSuijiTagColor,
  type SuijiTagColorId,
  type SuijiTagLevel,
} from "./suiji";
import type { Note } from "./types";

/** 全局标签池上限：文件、闪念、任务共用同一套标签。 */
export const MAX_GLOBAL_TAGS = 10;

export type FavoriteEntry = {
  path: string;
  name: string;
  folder: string;
  format: Note["format"];
};

export type TagStoreState = {
  /** 文件路径 -> 标签列表 */
  fileTags: Record<string, string[]>;
  favorites: FavoriteEntry[];
};

const FILE_TAGS_PREFIX = "qingji.fileTags.v1:";
const FAVORITES_PREFIX = "qingji.favorites.v1:";

const EMPTY_STATE: TagStoreState = { fileTags: {}, favorites: [] };

const storeCache = new Map<string, TagStoreState>();
const listeners = new Map<string, Set<() => void>>();

const scopeKey = (root: string) => root || "local";

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 忽略配额或隐私模式下的写入失败
  }
}

export function normalizeTagName(raw: string): string {
  return normalizeSuijiTag(raw).slice(0, 24);
}

function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = normalizeTagName(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    if (result.length >= MAX_GLOBAL_TAGS) break;
  }
  return result;
}

function parseFileTags(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object") return {};
  const result: Record<string, string[]> = {};
  for (const [path, tags] of Object.entries(value as Record<string, unknown>)) {
    if (!path || !Array.isArray(tags)) continue;
    const clean = dedupeTags(tags.filter((t): t is string => typeof t === "string"));
    if (clean.length > 0) result[path] = clean;
  }
  return result;
}

function parseFavorites(value: unknown): FavoriteEntry[] {
  if (!Array.isArray(value)) return [];
  const result: FavoriteEntry[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const path = typeof record.path === "string" ? record.path : "";
    if (!path || seen.has(path)) continue;
    seen.add(path);
    result.push({
      path,
      name:
        typeof record.name === "string" && record.name
          ? record.name
          : path.split("/").pop() || path,
      folder: typeof record.folder === "string" ? record.folder : "",
      format: record.format === "md" ? "md" : "qingji",
    });
  }
  return result;
}

function loadStore(scope: string): TagStoreState {
  const cached = storeCache.get(scope);
  if (cached) return cached;
  const state: TagStoreState = {
    fileTags: parseFileTags(readJSON(FILE_TAGS_PREFIX + scope, EMPTY_STATE.fileTags)),
    favorites: parseFavorites(readJSON(FAVORITES_PREFIX + scope, EMPTY_STATE.favorites)),
  };
  storeCache.set(scope, state);
  return state;
}

function commit(scope: string, next: TagStoreState) {
  storeCache.set(scope, next);
  writeJSON(FILE_TAGS_PREFIX + scope, next.fileTags);
  writeJSON(FAVORITES_PREFIX + scope, next.favorites);
  listeners.get(scope)?.forEach((listener) => listener());
}

function subscribe(scope: string, listener: () => void): () => void {
  let set = listeners.get(scope);
  if (!set) {
    set = new Set();
    listeners.set(scope, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

/** 订阅当前笔记库的标签与收藏数据，返回不可变快照。 */
export function useTagStore(root: string): TagStoreState {
  const scope = scopeKey(root);
  const subscribeFn = useCallback(
    (listener: () => void) => subscribe(scope, listener),
    [scope],
  );
  const getSnapshot = useCallback(() => loadStore(scope), [scope]);
  return useSyncExternalStore(subscribeFn, getSnapshot, getSnapshot);
}

export function getNoteTags(root: string, path: string): string[] {
  return loadStore(scopeKey(root)).fileTags[path] || [];
}

export function setNoteTags(root: string, path: string, tags: string[]) {
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const clean = dedupeTags(tags);
  const fileTags = { ...state.fileTags };
  if (clean.length === 0) {
    delete fileTags[path];
  } else {
    fileTags[path] = clean;
  }
  commit(scope, { ...state, fileTags });
}

/** 切换某篇笔记的一个标签，返回切换后的标签列表。 */
export function toggleNoteTag(root: string, path: string, tag: string): string[] {
  const current = getNoteTags(root, path);
  const next = current.includes(tag)
    ? current.filter((t) => t !== tag)
    : dedupeTags([...current, tag]);
  setNoteTags(root, path, next);
  return next;
}

/** 从所有文件上摘除某个标签（标签池删除标签时调用）。 */
export function removeTagFromAllNotes(root: string, tag: string) {
  const scope = scopeKey(root);
  const state = loadStore(scope);
  let changed = false;
  const fileTags: Record<string, string[]> = {};
  for (const [path, tags] of Object.entries(state.fileTags)) {
    if (!tags.includes(tag)) {
      fileTags[path] = tags;
      continue;
    }
    changed = true;
    const next = tags.filter((t) => t !== tag);
    if (next.length > 0) fileTags[path] = next;
  }
  if (changed) commit(scope, { ...state, fileTags });
}

export function isFavorite(root: string, path: string): boolean {
  return loadStore(scopeKey(root)).favorites.some((item) => item.path === path);
}

/** 切换收藏状态，返回切换后是否已收藏。 */
export function toggleFavorite(root: string, note: Note): boolean {
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const exists = state.favorites.some((item) => item.path === note.path);
  const favorites = exists
    ? state.favorites.filter((item) => item.path !== note.path)
    : [
        {
          path: note.path,
          name: note.name,
          folder: note.folder,
          format: note.format,
        },
        ...state.favorites,
      ];
  commit(scope, { ...state, favorites });
  return !exists;
}

/** 文件重命名后同步收藏与标签的路径。 */
export function renameNoteMeta(
  root: string,
  from: string,
  to: string,
  name: string,
) {
  if (from === to) return;
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const tags = state.fileTags[from];
  let fileTags = state.fileTags;
  if (tags) {
    fileTags = { ...state.fileTags, [to]: tags };
    delete fileTags[from];
  }
  const favorites = state.favorites.map((item) =>
    item.path === from ? { ...item, path: to, name } : item,
  );
  commit(scope, { fileTags, favorites });
}

/** 文件删除后清理其标签与收藏。 */
export function removeNoteMeta(root: string, path: string) {
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const favorites = state.favorites.filter((item) => item.path !== path);
  if (!state.fileTags[path] && favorites.length === state.favorites.length) return;
  const fileTags = { ...state.fileTags };
  delete fileTags[path];
  commit(scope, { fileTags, favorites });
}

const FALLBACK_COLORS: SuijiTagColorId[] = [
  "blue",
  "mint",
  "iris",
  "rose",
  "amber",
  "cyan",
  "coral",
  "slate",
];

/** 标签颜色：标签池内的标签沿用随记分级配色，其余用稳定哈希取色。 */
export function resolveTagColor(
  tag: string,
  levels: Record<string, SuijiTagLevel> | undefined,
  pool: readonly string[] | undefined,
): SuijiTagColorId {
  if (!pool || pool.includes(tag)) {
    return resolveSuijiTagColor(levels?.[tag]);
  }
  let hash = 0;
  for (let i = 0; i < tag.length; i += 1) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}
