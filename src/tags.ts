import { useCallback, useSyncExternalStore } from "react";
import {
  normalizeSuijiTag,
  resolveSuijiTagColor,
  type SuijiTagColorId,
  type SuijiTagLevel,
} from "./suiji";
import type { Note } from "./types";

/** 文件标签池上限：仅用于文件归类与批量处理，与闪念「话题」完全独立。 */
export const MAX_GLOBAL_TAGS = 10;

export type FavoriteEntry = {
  path: string;
  name: string;
  folder: string;
  format: Note["format"];
};

export type TagStoreState = {
  /** 文件标签池（独立于闪念话题） */
  poolTags: string[];
  /** 文件路径 -> 标签列表 */
  fileTags: Record<string, string[]>;
  favorites: FavoriteEntry[];
};

const FILE_TAG_POOL_PREFIX = "qingji.fileTagPool.v1:";
const FILE_TAGS_PREFIX = "qingji.fileTags.v1:";
const FAVORITES_PREFIX = "qingji.favorites.v1:";

const EMPTY_STATE: TagStoreState = { poolTags: [], fileTags: {}, favorites: [] };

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

function parsePoolTags(
  value: unknown,
  fileTags: Record<string, string[]>,
): string[] {
  const raw = Array.isArray(value)
    ? value.filter((t): t is string => typeof t === "string")
    : [];
  const used = Object.values(fileTags).flat();
  return dedupeTags([...raw, ...used]);
}

function loadStore(scope: string): TagStoreState {
  const cached = storeCache.get(scope);
  if (cached) return cached;
  const fileTags = parseFileTags(
    readJSON(FILE_TAGS_PREFIX + scope, EMPTY_STATE.fileTags),
  );
  const state: TagStoreState = {
    poolTags: parsePoolTags(
      readJSON(FILE_TAG_POOL_PREFIX + scope, EMPTY_STATE.poolTags),
      fileTags,
    ),
    fileTags,
    favorites: parseFavorites(
      readJSON(FAVORITES_PREFIX + scope, EMPTY_STATE.favorites),
    ),
  };
  storeCache.set(scope, state);
  return state;
}

function commit(scope: string, next: TagStoreState) {
  storeCache.set(scope, next);
  writeJSON(FILE_TAG_POOL_PREFIX + scope, next.poolTags);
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

export type TagStoreImport = {
  poolTags?: string[];
  fileTags?: Record<string, string[]>;
  favorites?: FavoriteEntry[];
};

/**
 * 开发测试数据导入：用给定的标签池、文件标签与收藏整体替换当前笔记库的标签数据。
 * 路径由调用方按笔记库根目录拼好；这里只负责校验、去重与持久化。
 */
export function importTagStore(
  root: string,
  payload: TagStoreImport,
): TagStoreState {
  const scope = scopeKey(root);
  const fileTags = parseFileTags(payload.fileTags || {});
  const state: TagStoreState = {
    poolTags: parsePoolTags(payload.poolTags || [], fileTags),
    fileTags,
    favorites: parseFavorites(payload.favorites || []),
  };
  commit(scope, state);
  return state;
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

function getNoteTags(root: string, path: string): string[] {
  return loadStore(scopeKey(root)).fileTags[path] || [];
}

/** 在文件标签池中新建一个标签，成功或已存在返回 true，已满上限返回 false。 */
export function createFileTag(root: string, rawTag: string): boolean {
  const tag = normalizeTagName(rawTag);
  if (!tag) return false;
  const scope = scopeKey(root);
  const state = loadStore(scope);
  if (state.poolTags.includes(tag)) return true;
  if (state.poolTags.length >= MAX_GLOBAL_TAGS) return false;
  commit(scope, { ...state, poolTags: [...state.poolTags, tag] });
  return true;
}

/** 切换某篇笔记的一个标签，返回切换后的标签列表。 */
export function toggleNoteTag(root: string, path: string, tag: string): string[] {
  const cleanTag = normalizeTagName(tag);
  if (!cleanTag) return getNoteTags(root, path);
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const current = state.fileTags[path] || [];
  const removing = current.includes(cleanTag);
  const next = removing
    ? current.filter((t) => t !== cleanTag)
    : dedupeTags([...current, cleanTag]);
  const fileTags = { ...state.fileTags };
  if (next.length === 0) delete fileTags[path];
  else fileTags[path] = next;
  let poolTags = state.poolTags;
  if (!removing && !poolTags.includes(cleanTag) && poolTags.length < MAX_GLOBAL_TAGS) {
    poolTags = [...poolTags, cleanTag];
  }
  commit(scope, { ...state, poolTags, fileTags });
  return next;
}

/** 批量从指定文件中移除某个标签。 */
/**
 * 给多篇笔记**加上**同一个标签（已带该标签的保持不变）。
 *
 * 不能用 toggleNoteTag 循环实现：它是「切换」语义，
 * 对已带该标签的笔记会变成移除，批量场景下等于误删。
 */
export function addTagToNotes(
  root: string,
  paths: readonly string[],
  tag: string,
) {
  const normalized = normalizeTagName(tag);
  if (paths.length === 0 || !normalized) return;
  const scope = scopeKey(root);
  const state = loadStore(scope);
  if (!state.poolTags.includes(normalized)) return;
  const fileTags = { ...state.fileTags };
  let changed = false;
  for (const path of paths) {
    const current = fileTags[path] ?? [];
    if (current.includes(normalized)) continue;
    fileTags[path] = dedupeTags([...current, normalized]);
    changed = true;
  }
  if (changed) commit(scope, { ...state, fileTags });
}

/** 从多篇笔记上摘除某个标签。 */
export function removeTagFromNotes(
  root: string,
  paths: readonly string[],
  tag: string,
) {
  if (paths.length === 0) return;
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const targetSet = new Set(paths);
  let changed = false;
  const fileTags: Record<string, string[]> = {};
  for (const [path, tags] of Object.entries(state.fileTags)) {
    if (!targetSet.has(path) || !tags.includes(tag)) {
      fileTags[path] = tags;
      continue;
    }
    changed = true;
    const next = tags.filter((t) => t !== tag);
    if (next.length > 0) fileTags[path] = next;
  }
  if (changed) commit(scope, { ...state, fileTags });
}

/** 从文件标签池与所有文件上摘除某个标签。 */
export function removeTagFromAllNotes(root: string, tag: string) {
  const scope = scopeKey(root);
  const state = loadStore(scope);
  let changed = state.poolTags.includes(tag);
  const poolTags = state.poolTags.filter((t) => t !== tag);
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
  if (changed) commit(scope, { ...state, poolTags, fileTags });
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
  commit(scope, { ...state, fileTags, favorites });
}

/** 文件删除后清理其标签与收藏。 */
export function removeNoteMeta(root: string, path: string) {
  const scope = scopeKey(root);
  const state = loadStore(scope);
  const favorites = state.favorites.filter((item) => item.path !== path);
  if (!state.fileTags[path] && favorites.length === state.favorites.length) return;
  const fileTags = { ...state.fileTags };
  delete fileTags[path];
  commit(scope, { ...state, fileTags, favorites });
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

/** 标签颜色：若传入 levels（如随记话题分级）则优先使用，否则按名称稳定哈希取色。 */
export function resolveTagColor(
  tag: string,
  levels?: Record<string, SuijiTagLevel> | undefined,
  pool?: readonly string[] | undefined,
): SuijiTagColorId {
  if (levels && levels[tag] && (!pool || pool.includes(tag))) {
    return resolveSuijiTagColor(levels[tag]);
  }
  let hash = 0;
  for (let i = 0; i < tag.length; i += 1) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}
