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
  isRemoteNotFoundError,
  loadSyncManifest,
  runWebDavSync,
  saveSyncManifest,
} from "./webdavSync";
import { loadTombstones, recordDeletedNote } from "./syncTombstones";
import { saveSyncBase } from "./syncMerge";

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

  it("isRemoteNotFoundError 正确识别 404/409/410/NoSuchKey，且不误判 503/401/500", () => {
    expect(isRemoteNotFoundError(new Error("下载失败（HTTP 404）"))).toBe(true);
    expect(isRemoteNotFoundError(new Error("下载 subpages/01 茶文化（5 千字）.qn失败（HTTP 409）"))).toBe(true);
    expect(isRemoteNotFoundError(new Error("下载失败（409）"))).toBe(true);
    expect(isRemoteNotFoundError(new Error("资源已永久移除（HTTP 410）"))).toBe(true);
    expect(isRemoteNotFoundError(new Error("S3 NoSuchKey"))).toBe(true);
    expect(isRemoteNotFoundError(new Error("Not Found"))).toBe(true);

    expect(isRemoteNotFoundError(new Error("坚果云触发频率限制（HTTP 503）"))).toBe(false);
    expect(isRemoteNotFoundError(new Error("账号或应用密码错误（401）"))).toBe(false);
    expect(isRemoteNotFoundError(new Error("服务器内部错误（HTTP 500）"))).toBe(false);
  });

  it("云端索引残留已删子页面幽灵条目且下载返回 HTTP 409 时自动自愈清除索引和清单", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    const ghostPath = "subpages/01 茶文化（5 千字）.qn";
    const keepContent = "正常笔记内容";
    const keepHash = hashSyncContent(keepContent);

    saveSyncManifest("/vault", {
      "保留.qn": {
        localHash: keepHash,
        remoteEtag: "etag-keep",
        syncedAt: 1000,
        localMtime: 500,
      },
      [ghostPath]: {
        localHash: hashSyncContent("旧子页面内容"),
        remoteEtag: "etag-ghost-old",
        syncedAt: 1000,
        localMtime: 500,
      },
    });
    listNotesMock.mockResolvedValue([
      { path: "保留.qn", name: "保留", folder: "", format: "qingji", modifiedMs: 500 },
    ]);
    readNoteMock.mockResolvedValue({ content: keepContent, revision: "rev-keep" });

    let putIndexPayload = "";
    invokeMock.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "webdav_get_index") {
        return {
          status: "ok",
          etag: "idx-1",
          content: JSON.stringify({
            version: 2,
            seq: 1,
            updatedAt: 1000,
            files: {
              "保留.qn": { hash: keepHash, mtime: 500, size: 10, kind: "note", etag: "etag-keep" },
              [ghostPath]: { hash: "etag-ghost-new", mtime: 600, size: 20, kind: "note", etag: "etag-ghost-new" },
            },
          }),
        };
      }
      if (cmd === "webdav_get_file" && args?.relPath === ghostPath) {
        throw new Error(`下载 ${ghostPath}失败（HTTP 409）`);
      }
      if (cmd === "webdav_put_index") {
        putIndexPayload = String(args?.content || "");
        return "idx-2";
      }
      return null;
    });

    const result = await runWebDavSync({
      android: false,
      root: "/vault",
      config: cfg,
      mode: "sync",
    });

    expect(result.unchanged).toBe(1);
    expect(loadSyncManifest("/vault")[ghostPath]).toBeUndefined();
    expect(putIndexPayload).not.toBe("");
    const parsedIdx = JSON.parse(putIndexPayload) as { files: Record<string, unknown> };
    expect(parsedIdx.files[ghostPath]).toBeUndefined();
    expect(parsedIdx.files["保留.qn"]).toBeDefined();
  });

  it("本地删除文件在 webdav_delete_file 返回 HTTP 409 时视为已删除并清理墓碑和索引", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };
    const delPath = "subpages/已删子页.qn";
    const delHash = hashSyncContent("已删内容");

    saveSyncManifest("/vault", {
      [delPath]: {
        localHash: delHash,
        remoteEtag: "etag-del",
        syncedAt: 1000,
        localMtime: 500,
      },
    });
    recordDeletedNote("/vault", delPath, 2000);
    listNotesMock.mockResolvedValue([]);

    let putIndexPayload = "";
    invokeMock.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "webdav_get_index") {
        return {
          status: "ok",
          etag: "idx-1",
          content: JSON.stringify({
            version: 2,
            seq: 1,
            updatedAt: 1000,
            files: {
              [delPath]: { hash: delHash, mtime: 500, size: 10, kind: "note", etag: "etag-del" },
            },
          }),
        };
      }
      if (cmd === "webdav_delete_file" && args?.relPath === delPath) {
        throw new Error(`删除远程文件 ${delPath}失败（HTTP 409）`);
      }
      if (cmd === "webdav_put_index") {
        putIndexPayload = String(args?.content || "");
        return "idx-2";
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
    expect(loadTombstones("/vault")[delPath]).toBeUndefined();
    expect(loadSyncManifest("/vault")[delPath]).toBeUndefined();
    expect(putIndexPayload).not.toBe("");
    const parsedIdx = JSON.parse(putIndexPayload) as { files: Record<string, unknown> };
    expect(parsedIdx.files[delPath]).toBeUndefined();
  });

  it("PDF 与离线 HTML 文件走附件二进制通道参与上传、下载与本地删除传播，不走文本笔记通道", async () => {
    const cfg = {
      ...defaultWebDavConfig(),
      username: "user@example.com",
      password: "app-password",
    };

    saveSyncManifest("/vault", {
      "资料/旧网页.html": {
        localHash: "asset:120",
        remoteEtag: "etag-old-html",
        syncedAt: 1000,
        localMtime: 500,
      },
    });
    recordDeletedNote("/vault", "资料/旧网页.html", 2000);

    listNotesMock.mockResolvedValue([
      { path: "资料/Go圣经.pdf", name: "Go圣经", folder: "资料", format: "pdf", modifiedMs: 100 },
    ]);

    const uploadedBytes: string[] = [];
    const downloadedBytes: string[] = [];
    const deletedPaths: string[] = [];
    invokeMock.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "webdav_get_index") return null;
      if (cmd === "list_local_assets") {
        return [{ path: "资料/Go圣经.pdf", size: 2048, modifiedMs: 100 }];
      }
      if (cmd === "read_local_asset_b64" && args?.path === "资料/Go圣经.pdf") {
        return "JVBERi0xLjQ=";
      }
      if (cmd === "webdav_list_remote") {
        return [
          { path: "资料/离线文章.html", size: 512, etag: "etag-html-1" },
          { path: "资料/旧网页.html", size: 120, etag: "etag-old-html" },
        ];
      }
      if (cmd === "webdav_put_bytes_b64") {
        uploadedBytes.push(String(args?.relPath || ""));
        return "etag-pdf-1";
      }
      if (cmd === "webdav_get_bytes_b64") {
        downloadedBytes.push(String(args?.relPath || ""));
        return ["PGh0bWw+PC9odG1sPg==", "etag-html-1"];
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

    expect(result.uploaded).toBe(1);
    expect(result.downloaded).toBe(1);
    expect(result.deleted).toBe(1);
    expect(uploadedBytes).toEqual(["资料/Go圣经.pdf"]);
    expect(downloadedBytes).toEqual(["资料/离线文章.html"]);
    expect(deletedPaths).toEqual(["资料/旧网页.html"]);
    expect(invokeMock).not.toHaveBeenCalledWith("webdav_put_file", expect.anything());
    expect(invokeMock).toHaveBeenCalledWith("write_sync_asset_b64", {
      root: "/vault",
      path: "资料/离线文章.html",
      dataB64: "PGh0bWw+PC9odG1sPg==",
    });
    expect(loadTombstones("/vault")["资料/旧网页.html"]).toBeUndefined();
  });

  it("Read-Before-Overwrite 防丢字：本地 mtime 未变但磁盘内容有新闪念时绝不被云端覆盖，而是三路合并", async () => {
    const suijiPath = "闪念/2026/2026-12/2026-12-04.md";
    const baseContent = "# 2026-12-04\n\n## 08:00\n早安\n";
    const localDiskContent = "# 2026-12-04\n\n## 09:30\n手机端刚写的闪念\n\n## 08:00\n早安\n";
    const remoteContent = "# 2026-12-04\n\n## 10:15\n电脑端刚写的闪念\n\n## 08:00\n早安\n";

    saveSyncManifest("/vault", {
      [suijiPath]: {
        localHash: hashSyncContent(baseContent),
        remoteEtag: "etag-old",
        syncedAt: 1000,
        localMtime: 500, // 模拟 Android SAF 粗粒度时间戳未变化
      },
    });
    await saveSyncBase("/vault", suijiPath, baseContent);

    const cfg: WebDavSyncConfig = {
      ...defaultWebDavConfig(),
      username: "u@example.com",
      password: "pwd",
    };

    const writtenLocal: string[] = [];
    const uploadedRemote: string[] = [];

    listNotesMock.mockResolvedValue([
      { path: suijiPath, name: "2026-12-04", folder: "闪念/2026/2026-12", format: "md", modifiedMs: 500 },
    ]);
    readNoteMock.mockImplementation(async (_android: boolean, _root: string, path: string) => {
      if (path === suijiPath) {
        return { content: localDiskContent, revision: "rev-1" };
      }
      throw new Error(`unexpected readNote: ${path}`);
    });

    invokeMock.mockImplementation(async (cmd: string, args?: any) => {
      if (cmd === "webdav_get_index") return null;
      if (cmd === "list_local_assets") return [];
      if (cmd === "webdav_list_remote") {
        return [{ path: suijiPath, size: remoteContent.length, etag: "etag-remote-new" }];
      }
      if (cmd === "webdav_get_file" && args?.relPath === suijiPath) {
        return [remoteContent, "etag-remote-new"];
      }
      if (cmd === "write_sync_note" && args?.path === suijiPath) {
        writtenLocal.push(String(args?.content || ""));
        return "rev-2";
      }
      if (cmd === "webdav_put_file" && args?.relPath === suijiPath) {
        uploadedRemote.push(String(args?.content || ""));
        return "etag-merged";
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
    expect(result.downloaded).toBe(0);
    expect(writtenLocal).toHaveLength(1);
    expect(writtenLocal[0]).toContain("手机端刚写的闪念");
    expect(writtenLocal[0]).toContain("电脑端刚写的闪念");
    expect(uploadedRemote).toHaveLength(1);
    expect(uploadedRemote[0]).toContain("手机端刚写的闪念");
    expect(uploadedRemote[0]).toContain("电脑端刚写的闪念");
  });
});
