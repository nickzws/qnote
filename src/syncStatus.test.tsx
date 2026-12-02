// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SyncFloatingToast } from "./components/SyncFloatingToast";
import {
  dismissSyncToast,
  getSyncSnapshot,
  requestSmartWebDavSync,
  resetSyncRateLimitState,
  showSyncToast,
  startBackgroundWebDavSync,
} from "./syncStatus";
import {
  loadDirtyQueue,
  markSyncDirty,
  type WebDavSyncConfig,
} from "./webdavSync";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === "webdav_list_remote") return [];
    if (cmd === "webdav_put_file") return "etag-1";
    if (cmd === "plugin:notes-saf|notify_sync") return { notified: true };
    return null;
  }),
}));

vi.mock("./storage", () => ({
  listNotes: vi.fn(async () => [
    {
      path: "测试笔记.qn",
      name: "测试笔记",
      folder: "",
      format: "qingji",
    },
  ]),
  readNote: vi.fn(async () => ({ content: "# Hello", revision: "r1" })),
  writeAndroidNote: vi.fn(async () => {}),
}));

const sampleConfig: WebDavSyncConfig = {
  preset: "jianguoyun",
  serverUrl: "https://dav.jianguoyun.com/dav/",
  remoteDir: "QNote",
  username: "test@example.com",
  password: "secret",
  autoSync: true,
  connected: true,
  lastSyncAt: 0,
  lastSyncSummary: "",
};

afterEach(() => {
  dismissSyncToast();
  resetSyncRateLimitState();
  vi.useRealTimers();
});

describe("全局后台同步与浮出胶囊", () => {
  it("macOS 端：同步完成后显示底部居中浮出通知，超时自动消失", async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<SyncFloatingToast android={false} />);
    });
    expect(container.querySelector(".qj-sync-capsule")).toBeNull();

    await act(async () => {
      showSyncToast({
        channel: "webdav",
        kind: "ok",
        title: "已备份到云端",
        detail: "上传 2",
        durationMs: 3600,
      });
    });

    const capsule = container.querySelector(".qj-sync-capsule.is-desktop");
    expect(capsule).toBeTruthy();
    expect(capsule?.textContent).toContain("已备份到云端");
    expect(capsule?.textContent).toContain("上传 2");

    // 超过 durationMs 后自动消失
    await act(async () => {
      vi.advanceTimersByTime(3700);
    });
    expect(container.querySelector(".qj-sync-capsule")).toBeNull();

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("Android 端：后台同步执行完成后弹出顶部灵动胶囊并调用系统通知", async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;

    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(<SyncFloatingToast android={true} />);
    });

    await act(async () => {
      await startBackgroundWebDavSync({
        android: true,
        root: "/tmp/lib",
        config: sampleConfig,
        mode: "upload",
        silent: false,
      });
    });

    const snap = getSyncSnapshot();
    expect(snap.activeTask).toBeNull();
    expect(snap.toast?.title).toBe("已备份到云端");
    expect(container.querySelector(".qj-sync-capsule.is-mobile")).toBeTruthy();

    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it("智能防限流同步：冷却期外立即执行并清空脏队列；冷却期内自动排队并在到期后自行请求", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T13:00:00Z"));

    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    const libRoot = "/tmp/smart-sync-lib";
    const beforeDirtyVer = getSyncSnapshot().dirtyVersion;
    markSyncDirty(libRoot, "测试笔记.qn");
    expect(getSyncSnapshot().dirtyVersion).toBe(beforeDirtyVer + 1);
    expect(loadDirtyQueue(libRoot)).toEqual(["测试笔记.qn"]);

    // 1. 首次满足同步间隔：立即执行，同步完成后脏队列清空（变绿）
    const first = await requestSmartWebDavSync({
      android: false,
      root: libRoot,
      config: sampleConfig,
      mode: "sync",
      silent: false,
    });
    expect(first.status).toBe("started");
    expect(loadDirtyQueue(libRoot)).toEqual([]);

    // 2. 5 秒后再次修改并点击同步：处于 15 秒防限流冷却期内，应自动排队而不立即打云端
    vi.advanceTimersByTime(5_000);
    markSyncDirty(libRoot, "测试笔记.qn");
    const second = await requestSmartWebDavSync({
      android: false,
      root: libRoot,
      config: sampleConfig,
      mode: "sync",
      silent: false,
    });
    expect(second.status).toBe("deferred");
    expect(second.waitMs).toBeGreaterThanOrEqual(9_500);
    expect(getSyncSnapshot().scheduledSyncAt).not.toBeNull();
    expect(loadDirtyQueue(libRoot)).toEqual(["测试笔记.qn"]);

    // 3. 冷却时间到达后，后台自动触发请求并清空脏队列（变绿）
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(getSyncSnapshot().scheduledSyncAt).toBeNull();
    expect(loadDirtyQueue(libRoot)).toEqual([]);

    vi.unstubAllGlobals();
  });
});
