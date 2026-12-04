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
  isRemoteNotFoundError,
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
  /** 本地脏队列变化版本号：每次标记/清理待同步文件时递增，驱动状态点实时刷新 */
  dirtyVersion: number;
  /** 若因防限流冷却而自动排队等待，记录预计自动执行的时间戳（ms） */
  scheduledSyncAt: number | null;
}

const listeners = new Set<() => void>();
let seq = 1;
let snapshot: GlobalSyncSnapshot = {
  activeTask: null,
  toast: null,
  lastCompletedAt: 0,
  unreadBadge: false,
  dirtyVersion: 0,
  scheduledSyncAt: null,
};

let inflightWebDav: Promise<WebDavSyncResult> | null = null;
let inflightCalDav: Promise<CalDavSyncResult> | null = null;

// ── 坚果云防限流统一节流器（所有手动/自动 WebDAV 同步入口共享） ──
const MIN_SYNC_INTERVAL_MS = 15_000;
const BURST_WINDOW_MS = 60_000;
const MAX_BURST_SYNCS = 3;

let lastWebDavAttemptAt = 0;
const recentWebDavTimestamps: number[] = [];
let deferredSyncTimer: number | null = null;
let deferredSyncParams: {
  android: boolean;
  root: string;
  config: WebDavSyncConfig;
  mode?: SyncMode;
  silent?: boolean;
  onSynced?: (res: WebDavSyncResult) => void;
} | null = null;
let pendingFollowUpParams: {
  android: boolean;
  root: string;
  config: WebDavSyncConfig;
  mode?: SyncMode;
  silent?: boolean;
  onSynced?: (res: WebDavSyncResult) => void;
} | null = null;

function getNextWebDavAllowedAt(now = Date.now()): number {
  while (
    recentWebDavTimestamps.length > 0 &&
    now - recentWebDavTimestamps[0] >= BURST_WINDOW_MS
  ) {
    recentWebDavTimestamps.shift();
  }
  const intervalUnlock =
    lastWebDavAttemptAt > 0 ? lastWebDavAttemptAt + MIN_SYNC_INTERVAL_MS : 0;
  const burstUnlock =
    recentWebDavTimestamps.length >= MAX_BURST_SYNCS
      ? recentWebDavTimestamps[0] + BURST_WINDOW_MS
      : 0;
  return Math.max(now, intervalUnlock, burstUnlock);
}

function clearDeferredSync(): void {
  if (deferredSyncTimer !== null && typeof window !== "undefined") {
    window.clearTimeout(deferredSyncTimer);
  }
  deferredSyncTimer = null;
  deferredSyncParams = null;
  if (snapshot.scheduledSyncAt !== null) {
    emit({ scheduledSyncAt: null });
  }
}

export function resetSyncRateLimitState(): void {
  lastWebDavAttemptAt = 0;
  recentWebDavTimestamps.length = 0;
  pendingFollowUpParams = null;
  clearDeferredSync();
}

if (typeof window !== "undefined") {
  window.addEventListener("qingji-dirty-changed", () => {
    emit({ dirtyVersion: snapshot.dirtyVersion + 1 });
  });
}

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
  /** true 时强制跳过云端单文件索引，走全量目录扫描以自愈索引不一致 */
  forceFullScan?: boolean;
  onSynced?: (res: WebDavSyncResult) => void;
}): Promise<WebDavSyncResult> {
  if (inflightWebDav) return inflightWebDav;

  const {
    android,
    root,
    config,
    mode = "sync",
    silent = false,
    forceFullScan = false,
    onSynced,
  } = params;

  clearDeferredSync();
  const attemptAt = Date.now();
  lastWebDavAttemptAt = attemptAt;
  recentWebDavTimestamps.push(attemptAt);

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
      title: "QNote",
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
    forceFullScan,
    fastDelta: !forceFullScan && silent && mode === "sync",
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
      const doneTitle = webDavDoneTitle(mode, res.conflicts);
      // 仅在手动触发同步或出现需要处理的冲突时才弹浮层/系统通知；后台静默同步零打扰
      const shouldNotify = !silent || res.conflicts > 0;

      emit({
        activeTask: snapshot.activeTask?.id === taskId ? null : snapshot.activeTask,
        lastCompletedAt: res.at,
        unreadBadge: res.conflicts > 0 ? true : snapshot.unreadBadge,
        ...(shouldNotify
          ? {
              toast: {
                id: ++seq,
                channel: "webdav",
                kind: res.conflicts > 0 ? "warn" : "ok",
                title: doneTitle,
                detail: res.summary,
                createdAt: Date.now(),
                durationMs: res.conflicts > 0 ? 5200 : 3200,
              },
            }
          : {}),
      });

      if (android && shouldNotify) {
        void sendAndroidSystemNotification({
          title: `QNote · ${doneTitle}`,
          body: res.summary,
          ongoing: false,
        });
      }

      if (res.downloaded > 0 || res.conflicts > 0 || res.deleted > 0) {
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
                  deleted: res.deleted,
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
      const isAuthErr = msg.includes("鉴权") || msg.includes("401") || msg.includes("403") || msg.includes("密码");
      const isNotFoundErr = isRemoteNotFoundError(err);
      emit({
        activeTask: snapshot.activeTask?.id === taskId ? null : snapshot.activeTask,
        ...(!silent || isAuthErr
          ? {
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
                    forceFullScan: isNotFoundErr || mode === "sync",
                    onSynced,
                  });
                },
              },
            }
          : {}),
      });
      if (android && (!silent || isAuthErr)) {
        void sendAndroidSystemNotification({
          title: mode === "upload" ? "QNote · 云备份失败" : "QNote · 云同步失败",
          body: msg,
          ongoing: false,
        });
      }
      throw err;
    })
    .finally(() => {
      inflightWebDav = null;
      const followUp = pendingFollowUpParams;
      pendingFollowUpParams = null;
      if (followUp && typeof window !== "undefined") {
        // 若同步期间又有新修改或用户手动点击，按防限流规则自动排入下一轮
        window.setTimeout(() => {
          void requestSmartWebDavSync(followUp).catch(() => {
            /* ignore */
          });
        }, 50);
      }
    });

  inflightWebDav = promise;
  return promise;
}

export interface SmartSyncResponse {
  status: "started" | "running" | "deferred";
  waitMs?: number;
  scheduledAt?: number;
  result?: WebDavSyncResult;
}

/**
 * 智能触发 WebDAV 双向同步（防坚果云短时间频繁请求限流）：
 * - 若当前已有同步在进行，标记后续跟进（有新改动时完成后自动续同步）；
 * - 若距离上次请求已满足最小间隔与窗口配额，立即发起同步；
 * - 若处于冷却期，不丢弃请求也不直接打云端，而是自动排队并在冷却结束后自行发起同步。
 */
export async function requestSmartWebDavSync(params: {
  android: boolean;
  root: string;
  config: WebDavSyncConfig;
  mode?: SyncMode;
  silent?: boolean;
  onSynced?: (res: WebDavSyncResult) => void;
}): Promise<SmartSyncResponse> {
  if (inflightWebDav) {
    if (!params.silent || loadDirtyQueue(params.root).length > 0) {
      pendingFollowUpParams = params;
    }
    return { status: "running" };
  }

  const now = Date.now();
  const allowedAt = getNextWebDavAllowedAt(now);

  if (allowedAt <= now) {
    const result = await startBackgroundWebDavSync(params);
    return { status: "started", result };
  }

  const waitMs = Math.max(200, allowedAt - now);
  deferredSyncParams = params;

  if (deferredSyncTimer === null && typeof window !== "undefined") {
    emit({ scheduledSyncAt: allowedAt });
    deferredSyncTimer = window.setTimeout(() => {
      const nextParams = deferredSyncParams;
      deferredSyncTimer = null;
      deferredSyncParams = null;
      emit({ scheduledSyncAt: null });
      if (!nextParams) return;
      void startBackgroundWebDavSync(nextParams).catch(() => {
        /* 失败时 dirtyQueue 仍保留，状态点保持黄色并弹出错误提示 */
      });
    }, waitMs);
  }

  return { status: "deferred", waitMs, scheduledAt: allowedAt };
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
      const shouldNotify = !silent || hasErr;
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
          title: `QNote · ${title}`,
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
        ...(!silent
          ? {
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
            }
          : {}),
      });
      throw err;
    })
    .finally(() => {
      inflightCalDav = null;
    });

  inflightCalDav = promise;
  return promise;
}

// ── 单文件保存防抖合并推送队列（5s 防抖 / 最长 30s 必推一次，兼顾实时性与坚果云 503 防护） ──
const COALESCE_DEBOUNCE_MS = 5_000;
const COALESCE_MAX_WAIT_MS = 30_000;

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
  const now = Date.now();
  const allowedAt = getNextWebDavAllowedAt(now);
  if (allowedAt > now) {
    coalesceTimer = window.setTimeout(() => {
      flushCoalescedSyncNow();
    }, allowedAt - now);
    return;
  }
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
  window.addEventListener("blur", () => {
    flushCoalescedSyncNow();
  });
  window.addEventListener("pagehide", () => {
    flushCoalescedSyncNow();
  });
}

/**
 * 立即冲刷待同步的脏队列（用于切换笔记、关闭标签页等时机，确保修改第一时间上云）。
 */
export function flushPendingNoteSync(): void {
  flushCoalescedSyncNow();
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
const FOREGROUND_CHECK_COOLDOWN_MS = 4_000;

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
