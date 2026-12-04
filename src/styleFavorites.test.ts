import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearStyleFavoritesCacheForTests,
  isStyleFavorite,
  loadStyleFavorites,
  subscribeStyleFavorites,
  toggleStyleFavorite,
} from "./styleFavorites";
import { EDITOR_STYLE_GROUPS, EDITOR_STYLE_OPTIONS } from "./model";

function installStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearStyleFavoritesCacheForTests();
});

describe("排版风格分组", () => {
  it("11 套风格都归到某个分组，且四个分组都有内容", () => {
    expect(EDITOR_STYLE_OPTIONS).toHaveLength(11);
    for (const option of EDITOR_STYLE_OPTIONS) {
      expect(EDITOR_STYLE_GROUPS.some((g) => g.value === option.group)).toBe(true);
    }
    for (const group of EDITOR_STYLE_GROUPS) {
      expect(
        EDITOR_STYLE_OPTIONS.some((o) => o.group === group.value),
      ).toBe(true);
    }
  });
});

describe("排版风格收藏", () => {
  it("缺省没有收藏，切换后前插并持久化", () => {
    const store = installStorage();
    expect(loadStyleFavorites()).toEqual([]);

    toggleStyleFavorite("ink");
    expect(loadStyleFavorites()).toEqual(["ink"]);
    expect(isStyleFavorite("ink")).toBe(true);
    expect(store.get("qingji.style-favorites.v1")).toBe('["ink"]');

    toggleStyleFavorite("warm");
    // 新收藏排最前
    expect(loadStyleFavorites()).toEqual(["warm", "ink"]);
  });

  it("再切一次即取消收藏", () => {
    installStorage();
    toggleStyleFavorite("ink");
    toggleStyleFavorite("ink");
    expect(loadStyleFavorites()).toEqual([]);
    expect(isStyleFavorite("ink")).toBe(false);
  });

  it("丢弃非法值与重复项", () => {
    const store = installStorage();
    store.set(
      "qingji.style-favorites.v1",
      JSON.stringify(["ink", "ink", "不存在的风格", 42, null]),
    );
    clearStyleFavoritesCacheForTests();
    expect(loadStyleFavorites()).toEqual(["ink"]);
  });

  it("存储损坏时回落到空列表而不是抛错", () => {
    const store = installStorage();
    store.set("qingji.style-favorites.v1", "{坏掉的 JSON");
    clearStyleFavoritesCacheForTests();
    expect(loadStyleFavorites()).toEqual([]);
  });

  it("变更会通知订阅者，取消订阅后不再收到", () => {
    installStorage();
    const seen: number[] = [];
    const unsubscribe = subscribeStyleFavorites(() =>
      seen.push(loadStyleFavorites().length),
    );
    try {
      toggleStyleFavorite("ink");
      expect(seen).toEqual([1]);
    } finally {
      unsubscribe();
    }
    toggleStyleFavorite("warm");
    expect(seen).toEqual([1]);
  });

  it("读到的快照在未变更时是同一个引用（useSyncExternalStore 要求）", () => {
    installStorage();
    const first = loadStyleFavorites();
    const second = loadStyleFavorites();
    expect(first).toBe(second);
    toggleStyleFavorite("ink");
    const third = loadStyleFavorites();
    // 变更后必须换新引用，否则 useSyncExternalStore 不会重渲染
    expect(third).not.toBe(first);
    expect(loadStyleFavorites()).toBe(third);
  });
});
