// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

const listNotesMock = vi.fn();
const readNoteMock = vi.fn();
const writeAndroidNoteMock = vi.fn();
const deleteAndroidNoteMock = vi.fn();
vi.mock("./storage", () => ({
  listNotes: (...args: unknown[]) => listNotesMock(...args),
  readNote: (...args: unknown[]) => readNoteMock(...args),
  writeAndroidNote: (...args: unknown[]) => writeAndroidNoteMock(...args),
  deleteAndroidNote: (...args: unknown[]) => deleteAndroidNoteMock(...args),
  invalidateNoteCache: vi.fn(),
  invalidateLibraryCache: vi.fn(),
}));

import {
  buildConflictPath,
  defaultWebDavConfig,
  hashSyncContent,
  runWebDavSync,
  saveSyncManifest,
} from "./webdavSync";
import { recordDeletedNote } from "./syncTombstones";

describe("WebDAV 云同步引擎", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    invokeMock.mockReset();
    listNotesMock.mockReset();
    readNoteMock.mockReset();
    writeAndroidNoteMock.mockReset();
    deleteAndroidNoteMock.mockReset();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
  });

  it("生成带时间戳的冲突副本路径并保留原扩展名", () => {
    const fixed = new Date(2026, 10, 28, 21, 35);
    expect(buildConflictPath("生活/思考.qn", fixed)).toBe(
      "生活/思考 (冲突副本 11-28 2135).qn",
    );
    expect(buildConflictPath("随记/2026-11-28.md", fixed)).toBe(
      "随记/2026-11-28 (冲突副本 11-28 2135).md",
    );
  });

  it("双向同步：本地新增上传、云端新增下载、双端同时改动保留冲突副本", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };

    // 上次同步记录：冲突文件曾经一致
    saveSyncManifest("/vault", {
      "冲突.qn": {
        localHash: hashSyncContent("旧版本"),
        remoteEtag: "etag-old",
        syncedAt: 1000,
      },
    });

    listNotesMock.mockResolvedValue([
      { path: "仅本地.qn", name: "仅本地", folder: "", format: "qingji" },
      { path: "冲突.qn", name: "冲突", folder: "", format: "qingji" },
    ]);

    readNoteMock.mockImplementation(async (_android: boolean, _root: string, path: string) => {
      if (path === "仅本地.qn") return { content: "本地新内容", revision: "1" };
      return { content: "本地修改版", revision: "2" };
    });

    invokeMock.mockImplementation(async (cmd: string, payload: Record<string, unknown>) => {
      if (cmd === "webdav_list_remote") {
        return [
          { path: "仅云端.qn", size: 20, etag: "etag-cloud-1" },
          { path: "冲突.qn", size: 20, etag: "etag-new" },
        ];
      }
      if (cmd === "webdav_put_file") {
        return `etag-uploaded-${String(payload.relPath)}`;
      }
      if (cmd === "webdav_get_file") {
        if (payload.relPath === "仅云端.qn") {
          return ["云端新内容", "etag-cloud-1"];
        }
        return ["云端修改版", "etag-new"];
      }
      if (cmd === "write_sync_note") {
        return "rev-new";
      }
      return null;
    });

    const result = await runWebDavSync({
      android: false,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.uploaded).toBe(1);
    expect(result.downloaded).toBe(1);
    expect(result.conflicts).toBe(1);

    // 验证冲突记录已进入可视化冲突解决队列，不再向目录树产生冲突副本文件，且原文件不被覆盖
    const writeCalls = invokeMock.mock.calls.filter(([cmd]) => cmd === "write_sync_note");
    expect(writeCalls.some(([, p]) => String((p as { path: string }).path) === "仅云端.qn")).toBe(true);
    expect(writeCalls.some(([, p]) => String((p as { path: string }).path).includes("冲突 (冲突副本"))).toBe(false);
    const { loadPendingConflicts } = await import("./syncMerge");
    const pending = loadPendingConflicts("/vault");
    expect(pending.length).toBe(1);
    expect(pending[0].path).toBe("冲突.qn");
    expect(pending[0].remoteContent).toBe("云端修改版");
  });
  it("本地删除后同步会把云端那份也删掉（双向删除）", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    // 这篇笔记之前同步过，云端 etag 与清单一致
    saveSyncManifest("/vault", {
      "要删的.qn": {
        localHash: hashSyncContent("旧内容"),
        remoteEtag: "etag-del-1",
        syncedAt: 1000,
      },
    });
    recordDeletedNote("/vault", "要删的.qn");
    listNotesMock.mockResolvedValue([
      { path: "保留.qn", name: "保留", folder: "", format: "qingji" },
    ]);

    invokeMock.mockImplementation(
      async (cmd: string, payload: Record<string, unknown>) => {
        if (cmd === "webdav_get_index") return null;
        if (cmd === "webdav_list_remote") {
          return [
            { path: "要删的.qn", size: 10, etag: "etag-del-1" },
            { path: "保留.qn", size: 10, etag: "etag-keep" },
          ];
        }
        if (cmd === "webdav_delete_file") return null;
        if (cmd === "webdav_put_file") return "etag-up";
        if (cmd === "webdav_get_file") return ["远端内容", "etag-del-1"];
        return null;
      },
    );

    const result = await runWebDavSync({
      android: false,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.deleted).toBe(1);
    expect(invokeMock).toHaveBeenCalledWith(
      "webdav_delete_file",
      expect.objectContaining({ relPath: "要删的.qn" }),
    );
    // 墓碑用掉后要清掉，清单里也不再保留
    const { loadTombstones } = await import("./syncTombstones");
    expect(loadTombstones("/vault")["要删的.qn"]).toBeUndefined();
  });

  it("云端删除后同步会把本地那份也删掉（反方向）", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    const content = "别处已经删掉的内容";
    saveSyncManifest("/vault", {
      "别处删的.qn": {
        localHash: hashSyncContent(content),
        remoteEtag: "etag-gone",
        syncedAt: 1000,
      },
    });
    listNotesMock.mockResolvedValue([
      { path: "别处删的.qn", name: "别处删的", folder: "", format: "qingji" },
    ]);
    readNoteMock.mockResolvedValue({ content, revision: "r1" });

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "webdav_get_index") return null;
      if (cmd === "webdav_list_remote") return []; // 云端已经没有这篇了
      if (cmd === "trash_note") return null;
      return null;
    });

    const result = await runWebDavSync({
      android: false,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.deleted).toBe(1);
    expect(invokeMock).toHaveBeenCalledWith(
      "trash_note",
      expect.objectContaining({ path: "别处删的.qn" }),
    );
  });
});
