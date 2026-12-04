/**
 * 排版风格的收藏列表（全局，不按笔记库分片）。
 *
 * 11 套风格平铺时用户挑不出常用的两三套，这里允许收藏，收藏的排在最前面。
 * 存储模式照 src/tags.ts 的外部 store + useSyncExternalStore 范式。
 */

import { useCallback, useSyncExternalStore } from "react";
import { EDITOR_STYLE_OPTIONS, type EditorStyle } from "./model";

const STORAGE_KEY = "qingji.style-favorites.v1";
const listeners = new Set<() => void>();
let cache: EditorStyle[] | null = null;

function readFavorites(): EditorStyle[] {
  if (cache) return cache;
  let parsed: unknown = null;
  try {
    if (typeof localStorage !== "undefined") {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) parsed = JSON.parse(raw);
    }
  } catch {
    parsed = null;
  }
  const valid = new Set<string>(EDITOR_STYLE_OPTIONS.map((o) => o.value));
  const list = Array.isArray(parsed)
    ? parsed.filter(
        (item): item is EditorStyle =>
          typeof item === "string" && valid.has(item),
      )
    : [];
  // 去重并保持收藏顺序
  const seen = new Set<EditorStyle>();
  const deduped: EditorStyle[] = [];
  for (const item of list) {
    if (seen.has(item)) continue;
    seen.add(item);
    deduped.push(item);
  }
  cache = deduped;
  return deduped;
}

function commit(next: EditorStyle[]): void {
  cache = next;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  listeners.forEach((listener) => listener());
}

export function loadStyleFavorites(): EditorStyle[] {
  return readFavorites();
}

export function isStyleFavorite(style: EditorStyle): boolean {
  return readFavorites().includes(style);
}

/** 切换收藏状态，返回切换后的收藏列表。 */
export function toggleStyleFavorite(style: EditorStyle): EditorStyle[] {
  const current = readFavorites();
  const next = current.includes(style)
    ? current.filter((item) => item !== style)
    : [style, ...current];
  commit(next);
  return next;
}

export function clearStyleFavorites(): void {
  commit([]);
}

export function subscribeStyleFavorites(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useStyleFavorites(): EditorStyle[] {
  const subscribe = useCallback(
    (listener: () => void) => subscribeStyleFavorites(listener),
    [],
  );
  const getSnapshot = useCallback(() => readFavorites(), []);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 仅供测试重置内存缓存。 */
export function clearStyleFavoritesCacheForTests(): void {
  cache = null;
  listeners.clear();
}
