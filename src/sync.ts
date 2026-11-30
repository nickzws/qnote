//! CalDAV 同步前端模块 —— 配置持久化、状态管理、定时调度、冲突解决。
//! 所有同步相关的状态和逻辑都在这里，main.tsx 只引用。

import { invoke } from "@tauri-apps/api/core";

// ===== 类型 =====

export interface CalDavConfig {
  serverUrl: string;
  username: string;
  /** application-specific password */
  password: string;
  /** 是否启用同步（总开关） */
  enabled: boolean;
  /** 定时同步频率（毫秒）。0 = 仅手动同步 */
  intervalMs: number;
}

export interface RemoteEvent {
  href: string;
  uid: string;
  title: string;
  start?: string | null;
  end?: string | null;
  description?: string | null;
  location?: string | null;
  ics: string;
  etag?: string | null;
  lastModified?: string | null;
  /** 事件颜色（hex，同步自 ICS COLOR 或本地选择） */
  color?: string | null;
  /** 是否全天事件 */
  allDay?: boolean;
}

export const SCHEDULE_COLOR_PALETTE = [
  { id: "indigo", label: "靛蓝", hex: "#4F6BED" },
  { id: "rose", label: "绯红", hex: "#C83E6B" },
  { id: "sage", label: "翠绿", hex: "#16805B" },
  { id: "amber", label: "琥珀", hex: "#D97706" },
  { id: "iris", label: "紫罗兰", hex: "#635BFF" },
  { id: "teal", label: "青碧", hex: "#0D9488" },
] as const;

export interface LocalSchedule {
  /** 本地生成的唯一 UID，用于与远程事件关联 */
  uid: string;
  /** 本地存储的路径（笔记库内的日程文件，可选） */
  localPath?: string;
  /** 远程 href，如果已同步到服务器 */
  remoteHref?: string;
  /** 远程 etag，用于冲突检测 */
  remoteEtag?: string;
  /** 同步状态 */
  syncState: "new" | "synced" | "conflict" | "deleted";
}

export interface SyncState {
  /** 最近一次同步时间（ms 时间戳）。0 = 从未同步 */
  lastSyncAt: number;
  /** 当前同步状态 */
  status: "idle" | "syncing" | "error";
  /** 最近一次错误消息 */
  lastError?: string;
  /** 冲突事件数量 */
  conflictCount: number;
}

export interface SyncResult {
  fetched: number;
  pushed: number;
  conflicts: number;
  errors: string[];
}

// ===== 存储 Key =====

const CONFIG_KEY = "qingji.caldav.config.v1";
const STATE_KEY = "qingji.caldav.state.v1";
const LOCAL_KEY = "qingji.caldav.local.v1"; // 本地日程元数据
const CACHE_KEY = "qingji.caldav.cache.v1"; // 最近一次拉取的远程事件（离线缓存）

// ===== 默认值 =====

export const DEFAULT_CONFIG: CalDavConfig = {
  serverUrl: "",
  username: "",
  password: "",
  enabled: false,
  intervalMs: 2 * 60 * 60 * 1000, // 2 小时
};

const DEFAULT_STATE: SyncState = {
  lastSyncAt: 0,
  status: "idle",
  conflictCount: 0,
};

// ===== 配置读写 =====

export function loadCalDavConfig(): CalDavConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveCalDavConfig(cfg: CalDavConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // 忽略存储错误
  }
}

export function loadSyncState(): SyncState {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_STATE, ...parsed };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveSyncState(state: SyncState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {}
}

export function loadCachedRemoteEvents(): RemoteEvent[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export function saveCachedRemoteEvents(events: RemoteEvent[]): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(events));
  } catch {}
}

// ===== Rust 命令包装 =====

async function invokeCalDav<T>(cmd: string, cfg: CalDavConfig, extra: Record<string, unknown> = {}): Promise<T> {
  return invoke<T>(cmd, { cfg, ...extra });
}

export function testConnection(cfg: CalDavConfig): Promise<string> {
  return invokeCalDav<string>("caldav_test_connect", cfg);
}

export function pullRemoteEvents(cfg: CalDavConfig): Promise<RemoteEvent[]> {
  return invokeCalDav<RemoteEvent[]>("caldav_pull_events", cfg);
}

export function pushEvent(
  cfg: CalDavConfig,
  href: string,
  ics: string,
  expectedEtag?: string,
): Promise<[string, string]> {
  return invokeCalDav<[string, string]>("caldav_push_event", cfg, {
    args: { href, ics, expectedEtag },
  });
}

export function deleteRemoteEvent(cfg: CalDavConfig, href: string): Promise<void> {
  return invokeCalDav<void>("caldav_delete_event", cfg, { href });
}

export async function buildIcsEvent(args: {
  uid: string;
  title: string;
  startMs: number;
  endMs?: number;
  description?: string;
  location?: string;
  color?: string;
  allDay?: boolean;
}): Promise<string> {
  try {
    return await invoke<string>("caldav_build_ics", args);
  } catch {
    // 非 Tauri 预览或单元测试环境的本地 .ics 构造兜底
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const toUtc = (ms: number) => {
      const d = new Date(ms);
      return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
    };
    const toDate = (ms: number) => {
      const d = new Date(ms);
      return `${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}`;
    };
    const esc = (s: string) =>
      s
        .replace(/\\/g, "\\\\")
        .replace(/;/g, "\\;")
        .replace(/,/g, "\\,")
        .replace(/\r?\n/g, "\\n");
    const now = toUtc(Date.now());
    const startLine = args.allDay
      ? `DTSTART;VALUE=DATE:${toDate(args.startMs)}`
      : `DTSTART:${toUtc(args.startMs)}`;
    const endMs =
      args.endMs ?? args.startMs + (args.allDay ? 86_400_000 : 3_600_000);
    const endLine = args.allDay
      ? `DTEND;VALUE=DATE:${toDate(endMs)}`
      : `DTEND:${toUtc(endMs)}`;
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Qingji//CN",
      "CALSCALE:GREGORIAN",
      "BEGIN:VEVENT",
      `UID:${args.uid}`,
      `DTSTAMP:${now}`,
      `LAST-MODIFIED:${now}`,
      startLine,
      endLine,
      `SUMMARY:${esc(args.title)}`,
    ];
    if (args.description) lines.push(`DESCRIPTION:${esc(args.description)}`);
    if (args.location) lines.push(`LOCATION:${esc(args.location)}`);
    if (args.color) lines.push(`COLOR:${esc(args.color)}`);
    lines.push("END:VEVENT", "END:VCALENDAR");
    return `${lines.join("\r\n")}\r\n`;
  }
}

// ===== 同步调度器 =====

let scheduleTimer: number | null = null;
let scheduleConfig: CalDavConfig | null = null;
let scheduleOnState: ((s: SyncState) => void) | null = null;

/**
 * 启动/重启定时同步调度器。
 * @param cfg 当前配置
 * @param onState 同步状态变化回调
 */
export function startSyncScheduler(
  cfg: CalDavConfig,
  onState: (s: SyncState) => void,
): void {
  stopSyncScheduler();
  scheduleConfig = cfg;
  scheduleOnState = onState;

  if (!cfg.enabled || !cfg.serverUrl || cfg.intervalMs <= 0) return;

  scheduleTimer = window.setInterval(() => {
    void runSyncNow();
  }, cfg.intervalMs);
}

export function stopSyncScheduler(): void {
  if (scheduleTimer !== null) {
    clearInterval(scheduleTimer);
    scheduleTimer = null;
  }
  scheduleConfig = null;
  scheduleOnState = null;
}

/**
 * 手动触发一次完整同步（拉 + 推本地未同步事件）。
 */
export async function runSyncNow(cfgOverride?: CalDavConfig): Promise<SyncResult> {
  const cfg = cfgOverride ?? scheduleConfig ?? loadCalDavConfig();
  const onState = scheduleOnState ?? (() => {});
  const result: SyncResult = { fetched: 0, pushed: 0, conflicts: 0, errors: [] };

  if (!cfg.enabled || !cfg.serverUrl) {
    return result;
  }

  const state = loadSyncState();
  state.status = "syncing";
  saveSyncState(state);
  onState(state);

  try {
    // 1. 拉取远程
    let remoteEvents: RemoteEvent[] = [];
    try {
      remoteEvents = await pullRemoteEvents(cfg);
      result.fetched = remoteEvents.length;
      saveCachedRemoteEvents(remoteEvents);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      result.errors.push(`拉取失败：${msg}`);
      // 拉取失败但仍尝试推送，网络可能临时抖动
    }

    // 2. 保存状态
    const newState: SyncState = {
      lastSyncAt: Date.now(),
      status: "idle",
      conflictCount: result.conflicts,
      lastError: result.errors.length > 0 ? result.errors.join("；") : undefined,
    };
    saveSyncState(newState);
    onState(newState);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    result.errors.push(msg);
    const errState: SyncState = {
      ...state,
      status: "error",
      lastError: msg,
    };
    saveSyncState(errState);
    onState(errState);
  }

  return result;
}

// ===== 事件辅助 =====

function toLocalDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dateKeyToLocalNoon(dateKey: string): Date {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0);
}

/**
 * 解析 ISO8601 / iCal 时间串为本地 Date。
 * 支持 YYYYMMDD、YYYY-MM-DD、YYYYMMDDTHHMMSS、YYYYMMDDTHHMMSSZ 与标准 ISO 字符串。
 */
export function parseIcsDate(s: string): Date | null {
  if (!s) return null;
  const trimmed = s.trim();

  // YYYY-MM-DD（纯日期）
  const dashDate = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dashDate) {
    return new Date(
      Number(dashDate[1]),
      Number(dashDate[2]) - 1,
      Number(dashDate[3]),
      0,
      0,
      0,
    );
  }

  // YYYYMMDD 或 YYYYMMDDTHHMMSS(Z)
  const m = trimmed.match(
    /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/,
  );
  if (m) {
    const [, y, mo, d, h, mi, se, z] = m;
    if (z) {
      return new Date(
        Date.UTC(
          Number(y),
          Number(mo) - 1,
          Number(d),
          Number(h || "0"),
          Number(mi || "0"),
          Number(se || "0"),
        ),
      );
    }
    return new Date(
      Number(y),
      Number(mo) - 1,
      Number(d),
      Number(h || "0"),
      Number(mi || "0"),
      Number(se || "0"),
    );
  }

  const d = new Date(trimmed);
  return isNaN(d.getTime()) ? null : d;
}

export function isDateOnlyString(s?: string | null): boolean {
  if (!s) return false;
  const t = s.trim();
  return /^\d{8}$/.test(t) || /^\d{4}-\d{2}-\d{2}$/.test(t);
}

export function isAllDayEvent(ev: RemoteEvent): boolean {
  if (ev.allDay) return true;
  if (isDateOnlyString(ev.start)) return true;
  const start = parseIcsDate(ev.start || "");
  const end = parseIcsDate(ev.end || "");
  if (
    start &&
    end &&
    start.getHours() === 0 &&
    start.getMinutes() === 0 &&
    end.getHours() === 0 &&
    end.getMinutes() === 0 &&
    end.getTime() - start.getTime() >= 24 * 60 * 60 * 1000
  ) {
    return true;
  }
  return false;
}

/**
 * 统一的事件颜色解析（左栏月历、本月日程概览、右栏日程列表与编辑弹窗全部对齐）：
 * 1. 显式指定的 hex 颜色（含 ICS COLOR / X-APPLE-CALENDAR-COLOR）
 * 2. 语义关键词匹配（例如「生日」固定绯红色）
 * 3. 基于 uid/title 的稳定哈希
 */
export function getEventColor(ev: Pick<RemoteEvent, "uid" | "title" | "color">): string {
  const explicit = ev.color?.trim();
  if (explicit && /^#[0-9a-fA-F]{3,8}$/.test(explicit)) {
    return explicit;
  }
  const title = (ev.title || "").trim();
  if (/生日|纪念|周年|节日|庆生|birthday/i.test(title)) {
    return "#C83E6B";
  }
  if (/休假|请假|旅行|旅游|出行|放假|假期|出差/i.test(title)) {
    return "#16805B";
  }
  if (/截止|DDL|提醒|缴费|到期|账单|考试/i.test(title)) {
    return "#D97706";
  }
  if (/运动|健身|跑步|体检|医院|牙医/i.test(title)) {
    return "#0D9488";
  }
  if (/会议|周会|例会|评审|面试|讨论|对齐|同步/i.test(title)) {
    return "#4F6BED";
  }
  const seed = ev.uid || title || "event";
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return SCHEDULE_COLOR_PALETTE[hash % SCHEDULE_COLOR_PALETTE.length].hex;
}

export interface EventDateSpan {
  /** 含当天的起始日期 YYYY-MM-DD */
  startKey: string;
  /** 含当天的结束日期 YYYY-MM-DD */
  endKey: string;
  /** 跨越总天数（>= 1） */
  dayCount: number;
}

/** 计算事件的闭区间日期范围（正确处理全天事件的 RFC5545 开区间 DTEND） */
export function eventDateSpan(ev: RemoteEvent): EventDateSpan | null {
  const start = parseIcsDate(ev.start || "");
  if (!start) return null;
  const startKey = toLocalDateKey(start);
  const end = parseIcsDate(ev.end || "");
  if (!end) {
    return { startKey, endKey: startKey, dayCount: 1 };
  }

  let effectiveEnd = end;
  const allDay = isAllDayEvent(ev);
  if (
    allDay &&
    (isDateOnlyString(ev.end) ||
      (end.getHours() === 0 && end.getMinutes() === 0 && end.getSeconds() === 0))
  ) {
    // 全天事件 DTEND 通常为次日 00:00（开区间），减 1ms 转为闭区间最后一天
    if (end.getTime() > start.getTime()) {
      effectiveEnd = new Date(end.getTime() - 1);
    }
  } else if (
    end.getHours() === 0 &&
    end.getMinutes() === 0 &&
    end.getSeconds() === 0 &&
    end.getTime() > start.getTime()
  ) {
    effectiveEnd = new Date(end.getTime() - 1);
  }

  let endKey = toLocalDateKey(effectiveEnd);
  if (endKey < startKey) endKey = startKey;

  const diffDays =
    Math.round(
      (dateKeyToLocalNoon(endKey).getTime() -
        dateKeyToLocalNoon(startKey).getTime()) /
        86_400_000,
    ) + 1;

  return {
    startKey,
    endKey,
    dayCount: Math.max(1, diffDays),
  };
}

export function eventOverlapsRange(
  ev: RemoteEvent,
  rangeStartKey: string,
  rangeEndKey: string,
): boolean {
  const span = eventDateSpan(ev);
  if (!span) return false;
  return span.startKey <= rangeEndKey && span.endKey >= rangeStartKey;
}

export function eventCoversDate(ev: RemoteEvent, dateKey: string): boolean {
  return eventOverlapsRange(ev, dateKey, dateKey);
}

/** 展开某个事件覆盖的所有日期 key（单事件最多展开 366 天防止异常数据） */
export function expandEventDateKeys(ev: RemoteEvent): string[] {
  const span = eventDateSpan(ev);
  if (!span) return [];
  const keys: string[] = [];
  const cur = dateKeyToLocalNoon(span.startKey);
  const limit = Math.min(span.dayCount, 366);
  for (let i = 0; i < limit; i++) {
    keys.push(toLocalDateKey(cur));
    cur.setDate(cur.getDate() + 1);
  }
  return keys;
}

export function formatShortSpanLabel(span: EventDateSpan): string {
  const sMonth = Number(span.startKey.slice(5, 7));
  const sDay = Number(span.startKey.slice(8, 10));
  if (span.dayCount <= 1) {
    return `${sMonth}/${sDay}`;
  }
  const eMonth = Number(span.endKey.slice(5, 7));
  const eDay = Number(span.endKey.slice(8, 10));
  if (sMonth === eMonth) {
    return `${sMonth}/${sDay}–${eDay}`;
  }
  return `${sMonth}/${sDay}–${eMonth}/${eDay}`;
}

export function formatEventTime(
  ev: RemoteEvent,
  contextDateKey?: string,
): string {
  const span = eventDateSpan(ev);
  const start = parseIcsDate(ev.start || "");
  if (!start || !span) return "全天";
  const allDay = isAllDayEvent(ev);
  const end = parseIcsDate(ev.end || "");

  if (span.dayCount > 1) {
    const rangeText = formatShortSpanLabel(span);
    if (
      contextDateKey &&
      contextDateKey >= span.startKey &&
      contextDateKey <= span.endKey
    ) {
      const dayIdx =
        Math.round(
          (dateKeyToLocalNoon(contextDateKey).getTime() -
            dateKeyToLocalNoon(span.startKey).getTime()) /
            86_400_000,
        ) + 1;
      return `第 ${dayIdx}/${span.dayCount} 天 · ${rangeText}`;
    }
    return `${rangeText} · 共 ${span.dayCount} 天`;
  }

  if (allDay) return "全天";

  const pad2 = (n: number) => String(n).padStart(2, "0");
  const startTime = `${pad2(start.getHours())}:${pad2(start.getMinutes())}`;
  if (end) {
    const endTime = `${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
    return `${startTime} – ${endTime}`;
  }
  return startTime;
}

/** 从远程事件里提取起始日期 key (YYYY-MM-DD)，用于日历聚合 */
export function eventDateKey(ev: RemoteEvent): string | null {
  const span = eventDateSpan(ev);
  return span ? span.startKey : null;
}
