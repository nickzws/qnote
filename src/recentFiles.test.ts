import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearRecentFilesCacheForTests,
  loadRecentFiles,
  MAX_RECENT_FILES,
  recordRecentFile,
  removeRecentFile,
  renameRecentFile,
  seedRecentFilesFromNotes,
} from "./recentFiles";

afterEach(() => {
  clearRecentFilesCacheForTests();
  vi.unstubAllGlobals();
});

describe("最近改动文件 20 条缓存队列", () => {
  it("最多保留 20 个，超出时自动剔除最先进入的文件，并命中内存缓存", () => {
    const store = new Map<string, string>();
    const getItemSpy = vi.fn((k: string) => store.get(k) ?? null);
    vi.stubGlobal("localStorage", {
      getItem: getItemSpy,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    const root = "/tmp/recent-lib";
    for (let i = 1; i <= 21; i++) {
      recordRecentFile(root, {
        path: `note-${i}.qn`,
        name: `笔记 ${i}`,
        folder: "",
        format: "qingji",
        updatedAt: 1000 + i,
      });
    }

    const list = loadRecentFiles(root);
    expect(list).toHaveLength(MAX_RECENT_FILES);
    // 最新加入的在队头，最先进入的 note-1.qn 已被剔除
    expect(list[0].path).toBe("note-21.qn");
    expect(list[list.length - 1].path).toBe("note-2.qn");
    expect(list.some((item) => item.path === "note-1.qn")).toBe(false);

    // 重复读取走内存缓存，不再读 localStorage
    const callsBefore = getItemSpy.mock.calls.length;
    loadRecentFiles(root);
    loadRecentFiles(root);
    expect(getItemSpy.mock.calls.length).toBe(callsBefore);
  });

  it("支持首次从目录预热、重命名同步与删除清理", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    const root = "/tmp/recent-seed";
    const seeded = seedRecentFilesFromNotes(root, [
      { path: "a.qn", name: "A", folder: "", format: "qingji", modifiedMs: 100 },
      { path: "b.qn", name: "B", folder: "", format: "qingji", modifiedMs: 300 },
    ]);
    expect(seeded.map((x) => x.path)).toEqual(["b.qn", "a.qn"]);

    renameRecentFile(root, "b.qn", {
      path: "b2.qn",
      name: "B2",
      folder: "",
      format: "qingji",
    });
    expect(loadRecentFiles(root).map((x) => x.path)).toEqual(["b2.qn", "a.qn"]);

    removeRecentFile(root, "a.qn");
    expect(loadRecentFiles(root).map((x) => x.path)).toEqual(["b2.qn"]);
  });
});
