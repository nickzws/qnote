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

  it("快路径同步（fastDelta + 云端索引）下本地删除不会误撤墓碑，且会从云端及索引中移除", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    const delHash = hashSyncContent("旧内容");
    const keepHash = hashSyncContent("保留内容");
    saveSyncManifest("/vault", {
      "要删的.qn": {
        localHash: delHash,
        remoteEtag: "etag-del-1",
        syncedAt: 1000,
        localMtime: 1000,
      },
      "保留.qn": {
        localHash: keepHash,
        remoteEtag: "etag-keep",
        syncedAt: 1000,
        localMtime: 1000,
      },
    });
    recordDeletedNote("/vault", "要删的.qn");

    let putIndexPayload = "";
    invokeMock.mockImplementation(
      async (cmd: string, payload: Record<string, unknown>) => {
        if (cmd === "webdav_get_index") {
          return {
            status: "ok",
            etag: "idx-etag-1",
            content: JSON.stringify({
              version: 2,
              seq: 1,
              updatedAt: 1000,
              files: {
                "要删的.qn": { hash: delHash, mtime: 1000, size: 0, kind: "note" },
                "保留.qn": { hash: keepHash, mtime: 1000, size: 0, kind: "note" },
              },
            }),
          };
        }
        if (cmd === "webdav_delete_file") return null;
        if (cmd === "webdav_put_index") {
          putIndexPayload = String(payload.content || "");
          return "idx-etag-2";
        }
        return null;
      },
    );

    const result = await runWebDavSync({
      android: true,
      root: "/vault",
      config: cfg,
      mode: "sync",
      fastDelta: true,
    });

    expect(result.deleted).toBe(1);
    expect(result.downloaded).toBe(0);
    expect(invokeMock).toHaveBeenCalledWith(
      "webdav_delete_file",
      expect.objectContaining({ relPath: "要删的.qn" }),
    );
    expect(writeAndroidNoteMock).not.toHaveBeenCalled();
    const { loadTombstones } = await import("./syncTombstones");
    expect(loadTombstones("/vault")["要删的.qn"]).toBeUndefined();
    const writtenIndex = JSON.parse(putIndexPayload) as {
      files: Record<string, unknown>;
    };
    expect(writtenIndex.files["要删的.qn"]).toBeUndefined();
    expect(writtenIndex.files["保留.qn"]).toBeDefined();
  });

  it("快路径同步（fastDelta + 304）下本地删除也能传播到云端", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    saveSyncManifest("/vault", {
      "要删的.qn": {
        localHash: hashSyncContent("旧内容"),
        remoteEtag: "etag-del-304",
        syncedAt: 1000,
        localMtime: 1000,
      },
    });
    recordDeletedNote("/vault", "要删的.qn");

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "webdav_get_index") {
        return { status: "not_modified", etag: "idx-etag-304" };
      }
      if (cmd === "webdav_delete_file") return null;
      if (cmd === "webdav_put_index") return "idx-etag-next";
      return null;
    });

    const result = await runWebDavSync({
      android: true,
      root: "/vault",
      config: cfg,
      mode: "sync",
      fastDelta: true,
    });

    expect(result.deleted).toBe(1);
    expect(invokeMock).toHaveBeenCalledWith(
      "webdav_delete_file",
      expect.objectContaining({ relPath: "要删的.qn" }),
    );
    const { loadTombstones } = await import("./syncTombstones");
    expect(loadTombstones("/vault")["要删的.qn"]).toBeUndefined();
  });

  it("系统文件管理器删掉本地文件（无墓碑）后点同步，应删除云端而不是恢复回来", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    saveSyncManifest("/vault", {
      "手机端外部删的.qn": {
        localHash: hashSyncContent("旧内容"),
        remoteEtag: "etag-ext-del",
        syncedAt: 1000,
      },
    });
    // 本地已不存在，且没有墓碑
    listNotesMock.mockResolvedValue([]);

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "webdav_get_index") return null;
      if (cmd === "webdav_list_remote") {
        return [{ path: "手机端外部删的.qn", size: 10, etag: "etag-ext-del" }];
      }
      if (cmd === "webdav_delete_file") return null;
      return null;
    });

    const result = await runWebDavSync({
      android: true,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.deleted).toBe(1);
    expect(result.downloaded).toBe(0);
    expect(invokeMock).toHaveBeenCalledWith(
      "webdav_delete_file",
      expect.objectContaining({ relPath: "手机端外部删的.qn" }),
    );
    expect(writeAndroidNoteMock).not.toHaveBeenCalled();
  });

  it("本地删掉后若云端被其他设备改过，或使用恢复模式，仍会从云端拉回最新内容", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    saveSyncManifest("/vault", {
      "云端新版.qn": {
        localHash: hashSyncContent("旧内容"),
        remoteEtag: "etag-v1",
        syncedAt: 1000,
      },
    });
    listNotesMock.mockResolvedValue([]);

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "webdav_get_index") return null;
      if (cmd === "webdav_list_remote") {
        return [{ path: "云端新版.qn", size: 20, etag: "etag-v2" }];
      }
      if (cmd === "webdav_get_file") return ["云端更新内容", "etag-v2"];
      return null;
    });

    const result = await runWebDavSync({
      android: true,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.deleted).toBe(0);
    expect(result.downloaded).toBe(1);
    expect(writeAndroidNoteMock).toHaveBeenCalledWith(
      "/vault",
      "云端新版.qn",
      "云端更新内容",
    );
  });

  it("删除文件夹/笔记后即使云端 ETag 与清单不一致，只要内容哈希未变仍应删云端而非误恢复", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    const content = "待删除文件夹里的内容";
    saveSyncManifest("/vault", {
      "测试文件夹/笔记.qn": {
        localHash: hashSyncContent(content),
        remoteEtag: hashSyncContent(content), // 模拟旧索引写入的内容哈希
        syncedAt: 1000,
      },
    });
    recordDeletedNote("/vault", "测试文件夹/笔记.qn", 2000);
    listNotesMock.mockResolvedValue([]);

    const deletedPaths: string[] = [];
    invokeMock.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "webdav_get_index") return null;
      if (cmd === "webdav_list_remote") {
        // 服务端 PROPFIND 返回了与内容哈希不同的 ETag
        return [
          { path: "测试文件夹/笔记.qn", size: 30, etag: "server-propfind-etag" },
        ];
      }
      if (cmd === "webdav_get_file") {
        return [content, "server-propfind-etag"];
      }
      if (cmd === "webdav_delete_file") {
        deletedPaths.push(String(args?.relPath || ""));
        return null;
      }
      return null;
    });

    const result = await runWebDavSync({
      android: false,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(deletedPaths).toEqual(["测试文件夹/笔记.qn"]);
    expect(result.deleted).toBe(1);
    expect(result.conflicts).toBe(0);
    expect(invokeMock).not.toHaveBeenCalledWith(
      "save_note_raw",
      expect.anything(),
    );
  });

  it("快速索引模式下云端已删除的笔记，本地未改动时应同步删除而非重新上传", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    const content = "另一台设备已删掉的内容";
    saveSyncManifest("/vault", {
      "已删目录/笔记.qn": {
        localHash: hashSyncContent(content),
        remoteEtag: "etag-1",
        syncedAt: 1000,
        localMtime: 500,
      },
    });
    listNotesMock.mockResolvedValue([
      { path: "已删目录/笔记.qn", modifiedMs: 500 },
    ]);
    readNoteMock.mockResolvedValue({ content, revision: "rev-1" });

    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "webdav_get_index") {
        return {
          status: "ok",
          etag: "idx-2",
          content: JSON.stringify({
            version: 2,
            seq: 2,
            updatedAt: 2000,
            files: {},
          }),
        };
      }
      return null;
    });

    const result = await runWebDavSync({
      android: false,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.deleted).toBe(1);
    expect(result.uploaded).toBe(0);
    expect(invokeMock).toHaveBeenCalledWith("trash_note", {
      root: "/vault",
      path: "已删目录/笔记.qn",
      expectedRevision: "rev-1",
    });
  });
});
