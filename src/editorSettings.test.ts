// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EDITOR_SETTINGS_KEY,
  defaultEditorSettings,
  loadEditorSettings,
  normalizeEditorSettings,
  saveEditorSettings,
  subscribeEditorSettings,
} from "./editorSettings";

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
});

describe("编辑器保存与恢复设置", () => {
  it("缺省值与既有实现一致（700ms 落盘 / 400ms 草稿 / 7 天保留 / 显示字数）", () => {
    installStorage();
    expect(loadEditorSettings()).toEqual({
      showWordCount: true,
      autosaveDelayMs: 700,
      draftDelayMs: 400,
      draftKeepDays: 7,
    });
    expect(defaultEditorSettings().autosaveDelayMs).toBe(700);
  });

  it("非法值与越界值都被夹回安全区间", () => {
    expect(normalizeEditorSettings(null)).toEqual(defaultEditorSettings());
    expect(normalizeEditorSettings("垃圾")).toEqual(defaultEditorSettings());
    // 自动保存延迟不能快到每键落盘，也不能慢到丢内容
    expect(normalizeEditorSettings({ autosaveDelayMs: 1 }).autosaveDelayMs).toBe(200);
    expect(normalizeEditorSettings({ autosaveDelayMs: 99999 }).autosaveDelayMs).toBe(5000);
    expect(normalizeEditorSettings({ autosaveDelayMs: "abc" }).autosaveDelayMs).toBe(700);
    // 草稿保留天数有上下限
    expect(normalizeEditorSettings({ draftKeepDays: 0 }).draftKeepDays).toBe(1);
    expect(normalizeEditorSettings({ draftKeepDays: 999 }).draftKeepDays).toBe(90);
    // 非布尔值不当作 false
    expect(normalizeEditorSettings({ showWordCount: "no" }).showWordCount).toBe(true);
    expect(normalizeEditorSettings({ showWordCount: false }).showWordCount).toBe(false);
  });

  it("保存是 patch 合并，不会冲掉其它项", () => {
    installStorage();
    saveEditorSettings({ autosaveDelayMs: 1500 });
    saveEditorSettings({ showWordCount: false });
    expect(loadEditorSettings()).toEqual({
      showWordCount: false,
      autosaveDelayMs: 1500,
      draftDelayMs: 400,
      draftKeepDays: 7,
    });
  });

  it("保存后持久化并广播，订阅者收到合并后的完整设置", () => {
    const store = installStorage();
    const seen: number[] = [];
    const unsubscribe = subscribeEditorSettings((s) => seen.push(s.autosaveDelayMs));
    try {
      saveEditorSettings({ autosaveDelayMs: 3000 });
      expect(seen).toEqual([3000]);
      expect(JSON.parse(store.get(EDITOR_SETTINGS_KEY)!)).toMatchObject({
        autosaveDelayMs: 3000,
      });
    } finally {
      unsubscribe();
    }
    saveEditorSettings({ autosaveDelayMs: 400 });
    expect(seen).toEqual([3000]);
  });

  it("存储损坏时回落默认值而不是抛错", () => {
    const store = installStorage();
    store.set(EDITOR_SETTINGS_KEY, "{坏 JSON");
    expect(loadEditorSettings()).toEqual(defaultEditorSettings());
  });
});
