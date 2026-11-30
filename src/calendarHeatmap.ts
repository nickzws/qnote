export type CalendarDayActivity = {
  dateKey: string; // YYYY-MM-DD
  noteCount: number;
  suijiCount: number;
  taskCount: number;
  scheduleCount: number;
  totalCount: number;
  level: 0 | 1 | 2 | 3 | 4;
};

export type HeatmapMonthCell = {
  dateKey: string;
  day: number;
  activity: CalendarDayActivity;
};

export type HeatmapMonthBlock = {
  year: number;
  month: number; // 0-indexed (0..11)
  label: string; // "1月".."12月"
  activeDaysCount: number;
  cells: (HeatmapMonthCell | null)[];
};

export function computeHeatmapLevel(total: number): 0 | 1 | 2 | 3 | 4 {
  if (total <= 0) return 0;
  if (total === 1) return 1;
  if (total <= 3) return 2;
  if (total <= 6) return 3;
  return 4;
}

function formatDateKey(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

export function parseDateKey(dateKey: string): Date {
  const [yStr, mStr, dStr] = dateKey.split("-");
  return new Date(Number(yStr) || 2026, (Number(mStr) || 1) - 1, Number(dStr) || 1);
}

/**
 * Builds 12 monthly mini-grid blocks (Monday-first) for the given year.
 * Each day carries its aggregated activity counts and 0..4 intensity level.
 */
export function buildYearHeatmapMonths(
  year: number,
  activityMap: Record<string, CalendarDayActivity> = {},
): HeatmapMonthBlock[] {
  const blocks: HeatmapMonthBlock[] = [];

  for (let month = 0; month < 12; month++) {
    const first = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    // Monday = 0 ... Sunday = 6
    const startOffset = (first.getDay() + 6) % 7;
    const cells: (HeatmapMonthCell | null)[] = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push(null);
    }

    let activeDaysCount = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const dateKey = formatDateKey(year, month, day);
      const existing = activityMap[dateKey];
      const activity: CalendarDayActivity = existing || {
        dateKey,
        noteCount: 0,
        suijiCount: 0,
        taskCount: 0,
        scheduleCount: 0,
        totalCount: 0,
        level: 0,
      };
      if (activity.totalCount > 0) activeDaysCount += 1;
      cells.push({ dateKey, day, activity });
    }

    blocks.push({
      year,
      month,
      label: `${month + 1}月`,
      activeDaysCount,
      cells,
    });
  }

  return blocks;
}

export function formatHeatmapTooltip(
  dateKey: string,
  activity: CalendarDayActivity,
): string {
  const [y, m, d] = dateKey.split("-");
  const dateLabel = `${Number(y)}年${Number(m)}月${Number(d)}日`;
  if (activity.totalCount <= 0) {
    return `${dateLabel} · 无记录`;
  }
  const parts: string[] = [];
  if (activity.noteCount > 0) parts.push(`${activity.noteCount} 篇笔记`);
  if (activity.suijiCount > 0) parts.push(`${activity.suijiCount} 条闪念`);
  if (activity.taskCount > 0) parts.push(`${activity.taskCount} 项任务`);
  if (activity.scheduleCount > 0) parts.push(`${activity.scheduleCount} 条日程`);
  return `${dateLabel} · ${parts.join(" · ")}`;
}

/**
 * Returns only dates with actual content plus `todayKey` (never empty past days),
 * sorted in reverse chronological order (newest first).
 */
export function collectVisibleCalendarDates(
  activeDateKeys: Iterable<string>,
  todayKey: string,
): string[] {
  const set = new Set<string>(activeDateKeys);
  set.add(todayKey);
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}
