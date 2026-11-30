/**
 * 轻量化错题回炉 / 间隔复习计划（1天 → 3天 → 7天 → 14天），
 * 将背诵模式中标记「需复习」的问答自动接入日历页「今日待复习」卡片。
 */

export type ReviewScheduleItem = {
  id: string;
  notePath: string;
  noteName: string;
  folder: string;
  question: string;
  /** 下次建议复习日期 YYYY-MM-DD */
  dueDate: string;
  /** 当前复习间隔天数 */
  intervalDays: number;
  reviewCount: number;
  updatedAt: number;
};

const STORAGE_PREFIX = "qingji.review-schedule.v1:";

function storageKey(root: string): string {
  return `${STORAGE_PREFIX}${root || "default"}`;
}

function formatDateKey(d: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function addDaysKey(base: Date, days: number): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return formatDateKey(d);
}

export function loadReviewSchedule(root: string): ReviewScheduleItem[] {
  try {
    const raw = localStorage.getItem(storageKey(root));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ReviewScheduleItem[]) : [];
  } catch {
    return [];
  }
}

export function saveReviewSchedule(
  root: string,
  items: ReviewScheduleItem[],
): void {
  try {
    localStorage.setItem(storageKey(root), JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("qingji:review-schedule-change"));
  }
}

/** 标记某道题「需复习」：重置为 1 天后回炉（今天记不住 → 明天优先出现在日历待复习）。 */
export function scheduleItemForReview(
  root: string,
  params: {
    id: string;
    notePath: string;
    noteName: string;
    folder: string;
    question: string;
  },
  now = new Date(),
): ReviewScheduleItem[] {
  const list = loadReviewSchedule(root);
  const existing = list.find((i) => i.id === params.id);
  const nextItem: ReviewScheduleItem = {
    ...params,
    dueDate: addDaysKey(now, 1),
    intervalDays: 1,
    reviewCount: (existing?.reviewCount || 0) + 1,
    updatedAt: now.getTime(),
  };
  const next = [nextItem, ...list.filter((i) => i.id !== params.id)];
  saveReviewSchedule(root, next);
  return next;
}

/** 标记某道题「已掌握」：若已在复习计划中则拉长间隔（1→3→7→14→毕业移除）。 */
export function advanceOrCompleteReviewItem(
  root: string,
  id: string,
  now = new Date(),
): ReviewScheduleItem[] {
  const list = loadReviewSchedule(root);
  const existing = list.find((i) => i.id === id);
  if (!existing) return list;
  const nextInterval =
    existing.intervalDays < 3
      ? 3
      : existing.intervalDays < 7
        ? 7
        : existing.intervalDays < 14
          ? 14
          : 0;
  const next =
    nextInterval === 0
      ? list.filter((i) => i.id !== id)
      : list.map((item) =>
          item.id === id
            ? {
                ...item,
                intervalDays: nextInterval,
                dueDate: addDaysKey(now, nextInterval),
                updatedAt: now.getTime(),
              }
            : item,
        );
  saveReviewSchedule(root, next);
  return next;
}

/** 获取指定日期（及之前逾期未复习）的待复习题目。 */
export function getDueReviewItemsForDate(
  items: ReviewScheduleItem[],
  dateKey: string,
  todayKey: string,
): ReviewScheduleItem[] {
  return items.filter((item) => {
    if (dateKey === todayKey) {
      return item.dueDate <= dateKey;
    }
    return item.dueDate === dateKey;
  });
}
