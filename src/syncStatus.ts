/**
 * 全局后台同步任务中心（macOS 桌面端 + Android 手机端统一复用）。
 *
 * - 统一托管 WebDAV 笔记云同步/备份/恢复 与 CalDAV 日历同步
 * - 脱离设置页生命周期：关闭设置弹窗或切换页面后仍在后台持续执行
 * - 提供结构化进度（阶段 + 百分比 + 当前文件）与自动消失的浮出通知
 * - Android 端完成后自动触发系统通知栏提醒（静默兜底，无权限也不报错）
 */
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  isSyncConfigReady,
  loadDirtyQueue,
  loadWebDavConfig,
  markSyncDirty,
  runWebDavSync,
  type SyncMode,
  type SyncResult as WebDavSyncResult,
  type WebDavSyncConfig,
} from "./webdavSync";
import {
  runSyncNow as runCalDavSyncNow,
  type CalDavConfig,
  type SyncResult as CalDavSyncResult,
} from "./sync";

export type SyncChannel = "webdav" | "caldav";
export type SyncPhase = "scanning" | "transferring";

export interface ActiveSyncTask {
  id: number;
  channel: SyncChannel;
  mode: SyncMode;
  silent: boolean;
  phase: SyncPhase;
  title: string;
  label: string;
  current: number;
  total: number;
  percent: number;
  startedAt: number;
}

export interface SyncToast {
  id: number;
  channel: SyncChannel;
  kind: "ok" | "warn" | "error";
  title: string;
  detail?: string;
  createdAt: number;
  durationMs: number;
  retry?: () => void;
}

export interface GlobalSyncSnapshot {
  activeTask: ActiveSyncTask | null;
  toast: SyncToast | null;
  lastCompletedAt: number;
  unreadBadge: boolean;
}

const listeners = new Set<() => void>();
let seq = 1;
let snapshot: GlobalSyncSnapshot = {
  activeTask: null,
  toast: null,
  lastCompletedAt: 0,
  unreadBadge: false,
};

let inflightWebDav: Promise<WebDavSyncResult> | null = null;
let inflightCalDav: Promise<CalDavSyncResult> | null = null;

function emit(patch: Partial<GlobalSyncSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getSyncSnapshot(): GlobalSyncSnapshot {
  return snapshot;
}

export function subscribeSyncStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSyncStatus(): GlobalSyncSnapshot {
  return useSyncExternalStore(
    subscribeSyncStatus,
    getSyncSnapshot,
    getSyncSnapshot,
  );
}

export function dismissSyncToast(id?: number): void {
  if (id !== undefined && snapshot.toast?.id !== id) return;
  if (snapshot.toast) {
    emit({ toast: null });
  }
}

export function clearSyncUnreadBadge(): void {
  if (snapshot.unreadBadge) {
    emit({ unreadBadge: false });
  }
}

export function showSyncToast(toast: Omit<SyncToast, "id" | "createdAt">): void {
  emit({
    toast: {
      ...toast,
      id: ++seq,
      createdAt: Date.now(),
    },
  });
}

async function sendAndroidSystemNotification(params: {
  title: string;
  body: string;
  ongoing?: boolean;
  progress?: number;
  max?: number;
}): Promise<void> {
  try {
    await invoke("plugin:notes-saf|notify_sync", {
      title: params.title,
      body: params.body,
      ongoing: Boolean(params.ongoing),
      progress: params.progress ?? 0,
      max: params.max ?? 0,
    });
  } catch {
    // 非 Android 环境或系统未授予通知权限时静默跳过，绝不打断同步流程
  }
}

function webDavModeTitle(mode: SyncMode): string {
  if (mode === "upload") return "正在备份到云端";
  if (mode === "restore") return "正在从云端恢复";
  return "正在云同步";
}

function webDavDoneTitle(mode: SyncMode, conflicts: number): string {
  if (conflicts > 0) return "同步完成（含冲突副本）";
  if (mode === "upload") return "已备份到云端";
  if (mode === "restore") return "云端恢复完成";
  return "云同步完成";
}

/**
 * 后台执行 WebDAV 笔记同步 / 备份 / 恢复。
 * 并发调用时自动复用当前任务，不会重复上传。
 */
export function startBackgroundWebDavSync(params: {
  android: boolean;
  root: string;
  config: WebDavSyncConfig;
  mode?: SyncMode;
  /** true 表示自动静默同步：0 变化时不弹完成提示 */
  silent?: boolean;
  onSynced?: (res: WebDavSyncResult) => void;
}): Promise<WebDavSyncResult> {
  if (inflightWebDav) return inflightWebDav;

  const {
    android,
    root,
    config,
    mode = "sync",
    silent = false,
    onSynced,
  } = params;
  const taskId = ++seq;
  const title = webDavModeTitle(mode);

  emit({
    activeTask: {
      id: taskId,
      channel: "webdav",
      mode,
      silent,
      phase: "scanning",
      title,
      label: "正在连接云端…",
      current: 0,
      total: 0,
      percent: 4,
      startedAt: Date.now(),
    },
    // 手动触发时清除旧错误提示
    ...(silent ? {} : { toast: null }),
  });

  if (android && !silent) {
    void sendAndroidSystemNotification({
      title: "轻记",
      body: title,
      ongoing: true,
      progress: 5,
      max: 100,
    });
  }

  let lastAndroidNotifyAt = 0;

  const promise = runWebDavSync({
    android,
    root,
    config,
    mode,
    onProgressDetail: (detail) => {
      if (snapshot.activeTask?.id !== taskId) return;
      emit({
        activeTask: {
          ...snapshot.activeTask,
          phase: detail.phase,
          label: detail.label,
          current: detail.current,
          total: detail.total,
          percent: detail.percent,
        },
      });
      if (android && !silent) {
        const now = Date.now();
        if (now - lastAndroidNotifyAt >= 900) {
          lastAndroidNotifyAt = now;
          void sendAndroidSystemNotification({
            title,
            body: `${detail.label}（${detail.percent}%）`,
            ongoing: true,
            progress: detail.percent,
            max: 100,
          });
        }
      }
    },
  })
    .then((res) => {
      const hasChanges =
        res.uploaded > 0 || res.downloaded > 0 || res.conflicts > 0;
      const doneTitle = webDavDoneTitle(mode, res.conflicts);
      const shouldNotify = !silent || hasChanges;

      emit({
        activeTask: snapshot.activeTask?.id === taskId ? null : snapshot.activeTask,
        lastCompletedAt: res.at,
        unreadBadge: shouldNotify ? true : snapshot.unreadBadge,
        ...(shouldNotify
          ? {
              toast: {
                id: ++seq,
                channel: "webdav",
                kind: res.conflicts > 0 ? "warn" : "ok",
                title: doneTitle,
                detail: res.summary,
                createdAt: Date.now(),
                durationMs: res.conflicts > 0 ? 5200 : 3600,
              },
            }
          : {}),
      });

      if (android && shouldNotify) {
        void sendAndroidSystemNotification({
          title: `轻记 · ${doneTitle}`,
          body: res.summary,
          ongoing: false,
        });
      }

      if (res.downloaded > 0 || res.conflicts > 0) {
        onSynced?.(res);
        if (typeof window !== "undefined") {
          try {
            window.dispatchEvent(
              new CustomEvent("qingji-sync-completed", {
                detail: {
                  root,
                  downloaded: res.downloaded,
                  uploaded: res.uploaded,
                  conflicts: res.conflicts,
                },
              }),
            );
          } catch {
            /* ignore */
          }
        }
      }
      return res;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      emit({
        activeTask: snapshot.activeTask?.id === taskId ? null : snapshot.activeTask,
        toast: {
          id: ++seq,
          channel: "webdav",
          kind: "error",
          title: mode === "upload" ? "云备份失败" : "云同步失败",
          detail: msg,
          createdAt: Date.now(),
          durationMs: 6500,
          retry: () => {
            void startBackgroundWebDavSync({
              android,
              root,
              config,
              mode,
              silent: false,
              onSynced,
            });
          },
        },
      });
      if (android) {
        void sendAndroidSystemNotification({
          title: mode === "upload" ? "轻记 · 云备份失败" : "轻记 · 云同步失败",
          body: msg,
          ongoing: false,
        });
      }
      throw err;
    })
    .finally(() => {
      inflightWebDav = null;
    });

  inflightWebDav = promise;
  return promise;
}

/**
 * 后台执行 CalDAV 日历同步，接入同一套底部/顶部浮出进度与通知。
 */
export function startBackgroundCalDavSync(params: {
  cfg?: CalDavConfig;
  android?: boolean;
  silent?: boolean;
  onSynced?: (res: CalDavSyncResult) => void;
}): Promise<CalDavSyncResult> {
  if (inflightCalDav) return inflightCalDav;

  const { cfg, android = false, silent = false, onSynced } = params;
  const taskId = ++seq;

  emit({
    activeTask: {
      id: taskId,
      channel: "caldav",
      mode: "sync",
      silent,
      phase: "scanning",
      title: "正在同步日历",
      label: "连接 CalDAV 日历服务器…",
      current: 0,
      total: 0,
      percent: 32,
      startedAt: Date.now(),
    },
    ...(silent ? {} : { toast: null }),
  });

  const promise = runCalDavSyncNow(cfg)
    .then((res) => {
      const hasErr = res.errors.length > 0;
      const shouldNotify = !silent || hasErr || res.fetched > 0;
      const title = hasErr ? "日历同步失败" : "日历同步完成";
      const detail = hasErr
        ? res.errors.join("；")
        : `已同步 ${res.fetched} 条日程`;

      emit({
        activeTask: snapshot.activeTask?.id === taskId ? null : snapshot.activeTask,
        lastCompletedAt: Date.now(),
        ...(shouldNotify
          ? {
              toast: {
                id: ++seq,
                channel: "caldav",
                kind: hasErr ? "error" : "ok",
                title,
                detail,
                createdAt: Date.now(),
                durationMs: hasErr ? 6000 : 3600,
                retry: hasErr
                  ? () => {
                      void startBackgroundCalDavSync({
                        cfg,
                        android,
                        silent: false,
                        onSynced,
                      });
                    }
                  : undefined,
              },
            }
          : {}),
      });

      if (android && shouldNotify) {
        void sendAndroidSystemNotification({
          title: `轻记 · ${title}`,
          body: detail,
          ongoing: false,
        });
      }

      onSynced?.(res);
      return res;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      emit({
        activeTask: snapshot.activeTask?.id === taskId ? null : snapshot.activeTask,
        toast: {
          id: ++seq,
          channel: "caldav",
          kind: "error",
          title: "日历同步失败",
          detail: msg,
          createdAt: Date.now(),
          durationMs: 6000,
          retry: () => {
            void startBackgroundCalDavSync({
              cfg,
              android,
              silent: false,
              onSynced,
            });
          },
        },
      });
      throw err;
    })
    .finally(() => {
      inflightCalDav = null;
    });

  inflightCalDav = promise;
  return promise;
}

// ── 单文件保存防抖合并推送队列（15s 防抖 / 最长 60s 必推一次，防坚果云 503 限流且不丢更新） ──
const COALESCE_DEBOUNCE_MS = 15_000;
const COALESCE_MAX_WAIT_MS = 60_000;

let coalesceTimer: number | null = null;
let coalesceFirstQueuedAt = 0;
let coalesceTarget: { android: boolean; root: string } | null = null;
let lifecycleFlushBound = false;

function flushCoalescedSyncNow(): void {
  if (coalesceTimer !== null) {
    window.clearTimeout(coalesceTimer);
    coalesceTimer = null;
  }
  coalesceFirstQueuedAt = 0;
  const target = coalesceTarget;
  if (!target || !target.root) return;
  const dirty = loadDirtyQueue(target.root);
  if (dirty.length === 0) return;
  const cfg = loadWebDavConfig(target.root);
  if (!cfg.autoSync || !cfg.connected || !isSyncConfigReady(cfg)) return;
  void startBackgroundWebDavSync({
    android: target.android,
    root: target.root,
    config: cfg,
    mode: "sync",
    silent: true,
    onSynced: () => {
      try {
        window.dispatchEvent(
          new CustomEvent("qingji-sync-completed", {
            detail: { root: target.root },
          }),
        );
      } catch {
        /* ignore */
      }
    },
  }).catch(() => {
    // 断网或限流失败时 dirtyQueue 仍保留在 localStorage，下次自动续传
  });
}

function bindLifecycleFlushOnce(): void {
  if (lifecycleFlushBound || typeof window === "undefined") return;
  lifecycleFlushBound = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushCoalescedSyncNow();
    }
  });
  window.addEventListener("pagehide", () => {
    flushCoalescedSyncNow();
  });
}

/**
 * 任意单文件保存成功时调用：
 * 1. 立即持久化记录到 dirtyQueue（零丢更新，重启不丢）；
 * 2. 若开启自动云同步，15 秒防抖合并推送（连续编辑最长 60 秒推送一次）。
 */
export function enqueueNoteSync(
  android: boolean,
  root: string,
  relPath: string,
): void {
  if (!root || !relPath) return;
  markSyncDirty(root, relPath);
  if (typeof window === "undefined") return;
  const cfg = loadWebDavConfig(root);
  if (!cfg.autoSync || !cfg.connected || !isSyncConfigReady(cfg)) return;

  bindLifecycleFlushOnce();
  coalesceTarget = { android, root };
  const now = Date.now();
  if (!coalesceFirstQueuedAt) coalesceFirstQueuedAt = now;

  const elapsed = now - coalesceFirstQueuedAt;
  const delay =
    elapsed >= COALESCE_MAX_WAIT_MS
      ? 100
      : Math.min(COALESCE_DEBOUNCE_MS, COALESCE_MAX_WAIT_MS - elapsed);

  if (coalesceTimer !== null) {
    window.clearTimeout(coalesceTimer);
  }
  coalesceTimer = window.setTimeout(() => {
    flushCoalescedSyncNow();
  }, delay);
}

let lastForegroundCheckAt = 0;
const FOREGROUND_CHECK_COOLDOWN_MS = 30_000;

/**
 * 切回前台 / 窗口重新聚焦时 0.2s 秒级预拉取（仅检查 .qingji-sync-index.json ETag，无变动返回 304）。
 */
export function scheduleForegroundSyncCheck(
  android: boolean,
  root: string,
  onSynced?: () => void,
): void {
  if (!root || inflightWebDav) return;
  const now = Date.now();
  if (now - lastForegroundCheckAt < FOREGROUND_CHECK_COOLDOWN_MS) return;
  const cfg = loadWebDavConfig(root);
  if (!cfg.autoSync || !cfg.connected || !isSyncConfigReady(cfg)) return;
  lastForegroundCheckAt = now;
  void startBackgroundWebDavSync({
    android,
    root,
    config: cfg,
    mode: "sync",
    silent: true,
    onSynced: () => onSynced?.(),
  }).catch(() => {
    /* 静默预检失败不打扰用户 */
  });
}
