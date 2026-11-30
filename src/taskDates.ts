import type { Note } from "./types";

/** 任务库目录：只在任务页可见，不进入文件树与搜索。 */
export const TASK_FOLDER = "Tasks";

export type TaskDates = {
  startDate: string | null;
  dueDate: string | null;
};

const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** 任务日期可带可选时刻：YYYY-MM-DD 或 YYYY-MM-DD HH:mm */
const TASK_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/;
/** 只匹配任务行尾连续的日期记号，避免误伤正文里的日期。 */
const DATE_MARKER_RE =
  /\s+@(start|due)\s+(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)\s*$/;

/** 校验 YYYY-MM-DD 是否是真实存在的日期。 */
export function isValidDateKey(value: string): boolean {
  const match = DATE_KEY_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1000 || month < 1 || month > 12 || day < 1) return false;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= lastDay;
}

/** 校验任务日期：允许纯日期，或带 时:分。 */
export function isValidTaskDate(value: string): boolean {
  const match = TASK_DATE_RE.exec(value);
  if (!match) return false;
  if (!isValidDateKey(`${match[1]}-${match[2]}-${match[3]}`)) return false;
  if (match[4] === undefined) return true;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/** 取日期部分（去掉时刻），用于按天比较。 */
export function datePart(value: string | null | undefined): string {
  if (!value) return "";
  return value.slice(0, 10);
}

/** 取时刻部分（HH:mm）；纯日期返回空串。 */
export function timePart(value: string | null | undefined): string {
  if (!value || value.length <= 10) return "";
  return value.slice(11, 16);
}

/** 把「日期」与「时刻」拼成任务日期；时刻为空时只返回日期。 */
export function composeTaskDate(date: string, time: string): string {
  return time ? `${date} ${time}` : date;
}

/**
 * 从任务文本行尾剥离 `@start` / `@due` 记号，日期可带「HH:mm」。
 * 支持任意顺序与多余空格；非法日期原样保留在文本中。
 */
export function parseTaskDates(text: string): { text: string } & TaskDates {
  let rest = text;
  let startDate: string | null = null;
  let dueDate: string | null = null;
  while (true) {
    const match = DATE_MARKER_RE.exec(rest);
    if (!match) break;
    const key = match[2].replace("T", " ");
    if (!isValidTaskDate(key)) break;
    if (match[1] === "start") {
      if (!startDate) startDate = key;
    } else if (!dueDate) {
      dueDate = key;
    }
    rest = rest.slice(0, match.index);
  }
  return { text: rest.trimEnd(), startDate, dueDate };
}

/** 生成固定顺序的日期记号，含前导空格；无日期时返回空字符串。 */
export function formatTaskDates(dates: TaskDates): string {
  const parts: string[] = [];
  if (dates.startDate) parts.push(`@start ${dates.startDate}`);
  if (dates.dueDate) parts.push(`@due ${dates.dueDate}`);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

/** 本地时区的今天，格式 YYYY-MM-DD。 */
export function todayKey(now = new Date()): string {
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** 任务库按月文件：Tasks/YYYY-MM.md。 */
export function formatTaskMonthTarget(date = new Date()): {
  folder: string;
  name: string;
  path: string;
  monthKey: string;
} {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const monthKey = `${year}-${month}`;
  return {
    folder: TASK_FOLDER,
    name: monthKey,
    path: `${TASK_FOLDER}/${monthKey}.md`,
    monthKey,
  };
}

export function isTaskLibraryPath(path: string): boolean {
  return path === TASK_FOLDER || path.startsWith(`${TASK_FOLDER}/`);
}

export function isTaskLibraryNote(note: Note): boolean {
  return isTaskLibraryPath(note.path) || isTaskLibraryPath(note.folder);
}

function utcDayNumber(key: string): number {
  const match = DATE_KEY_RE.exec(key);
  if (!match) return Number.NaN;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) /
    86_400_000;
}

/** to - from 的整天差；无效日期返回 NaN。 */
export function daysBetween(from: string, to: string): number {
  return utcDayNumber(to) - utcDayNumber(from);
}

/** 逾期天数；当天与未来都返回 0。 */
export function overdueDays(
  dueDate: string | null,
  today: string,
): number {
  const due = datePart(dueDate);
  if (!due || due >= today) return 0;
  const diff = daysBetween(due, today);
  return Number.isFinite(diff) ? Math.max(0, diff) : 0;
}

export type TaskBucket =
  | "overdue"
  | "today"
  | "active"
  | "planned"
  | "undated";

/**
 * 任务归组：逾期 / 今天 / 进行中 / 计划中 / 无日期。
 * 日历待办任务用其 dateKey 作为截止日期；带时刻的日期按天比较。
 */
export function taskBucket(
  dates: TaskDates & { dateKey?: string | null },
  today: string,
): TaskBucket {
  const due = datePart(dates.dueDate ?? dates.dateKey ?? null) || null;
  const start = datePart(dates.startDate) || null;
  if (due && due < today) return "overdue";
  if (due === today || start === today) return "today";
  if (start && start < today && (!due || due > today)) return "active";
  if ((start && start > today) || (!start && due && due > today)) {
    return "planned";
  }
  return "undated";
}

function shortDate(key: string): string {
  const date = datePart(key);
  const match = DATE_KEY_RE.exec(date);
  if (!match) return key;
  return `${Number(match[2])}/${Number(match[3])}`;
}

/** 日期 + 可选时刻的短文案，如「11/27 18:30」。 */
function shortDateTime(key: string): string {
  const time = timePart(key);
  return time ? `${shortDate(key)} ${time}` : shortDate(key);
}

export type TaskDateChip = {
  text: string;
  tone: "normal" | "overdue" | "today";
};

/** 任务行尾日期 chip 的文案与色调。 */
export function taskDateChip(
  dates: TaskDates,
  today: string,
): TaskDateChip | null {
  const overdue = overdueDays(dates.dueDate, today);
  if (overdue > 0) return { text: `逾期 ${overdue} 天`, tone: "overdue" };
  const dueTime = timePart(dates.dueDate);
  const startTime = timePart(dates.startDate);
  if (datePart(dates.dueDate) === today) {
    return { text: dueTime ? `今天 ${dueTime}` : "今天截止", tone: "today" };
  }
  if (dates.startDate && dates.dueDate) {
    return {
      text: `${shortDate(dates.startDate)} – ${shortDateTime(dates.dueDate)}`,
      tone: "normal",
    };
  }
  if (datePart(dates.startDate) === today) {
    return {
      text: startTime ? `今天 ${startTime} 开始` : "今天开始",
      tone: "today",
    };
  }
  if (dates.dueDate) {
    return { text: `${shortDateTime(dates.dueDate)} 截止`, tone: "normal" };
  }
  if (dates.startDate) {
    return { text: `${shortDateTime(dates.startDate)} 开始`, tone: "normal" };
  }
  return null;
}
