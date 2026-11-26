import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarPlus,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  Flame,
  Sparkles,
  X,
} from "lucide-react";
import {
  extractDailyNoteDateKey,
  extractMonthlyDiaryMonthKey,
  extractMonthlyDiarySectionTasks,
  extractNoteTasks,
  formatDailyNoteTarget,
  parseMonthlyDiarySections,
  type LibraryTaskItem,
} from "../libraryViews";
import {
  buildYearHeatmapMonths,
  collectVisibleCalendarDates,
  computeHeatmapLevel,
  formatHeatmapTooltip,
  parseDateKey,
  type CalendarDayActivity,
} from "../calendarHeatmap";
import {
  loadAllSuijiDays,
  stripInlineSuijiTags,
  type SuijiDayGroup,
} from "../suiji";
import { listNotes, readNote } from "../storage";
import type { Note } from "../types";
import { SidebarExpandButton } from "./SidebarExpandButton";
import { toggleZoomOnDoubleClick } from "../windowZoom";

const WEEKDAY_NAMES = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

const MINI_WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

type CalendarDayNote = {
  note: Note;
  heading?: string;
};

type CalendarTaskItem = LibraryTaskItem & {
  heading?: string;
};

function getSuijiPreviewSnippet(group: SuijiDayGroup): string {
  const first = group.entries[0];
  if (!first) return "";
  for (const line of first.content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(?:#[^\s#]+(?:\s+|$))+$/.test(trimmed)) continue;
    const clean = stripInlineSuijiTags(
      trimmed
        .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
        .replace(/^>\s*/, ""),
    );
    if (clean) return clean.length > 72 ? `${clean.slice(0, 72)}…` : clean;
  }
  return "";
}

export function CalendarPane({
  root,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenNote,
  onOpenSuijiDate,
  onOpenOrCreateDaily,
  onQuickCreateTask,
  onActivityChange,
  onActiveDateChange,
  externalJump,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenNote: (note: Note, targetHeading?: string) => void;
  onOpenSuijiDate?: (dateKey: string) => void;
  onOpenOrCreateDaily: (date: Date, existing?: Note) => Promise<void>;
  onQuickCreateTask?: (dateKey: string) => void | Promise<void>;
  /** 把按天的活动统计上报给左侧时间轴 */
  onActivityChange?: (days: CalendarDayActivity[]) => void;
  /** 上报当前滚动到的日期，用于时间轴高亮 */
  onActiveDateChange?: (dateKey: string | null) => void;
  /** 时间轴点击后触发的定位请求 */
  externalJump?: { dateKey: string; seq: number } | null;
}) {
  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => formatDailyNoteTarget(today).dateKey, [today]);
  const [heatmapYear, setHeatmapYear] = useState(() => today.getFullYear());
  const [showNotes, setShowNotes] = useState(true);
  const [showSuiji, setShowSuiji] = useState(true);
  const [showTasks, setShowTasks] = useState(true);
  const [heatmapOpen, setHeatmapOpen] = useState(false);

  const [dailyMap, setDailyMap] = useState<Record<string, CalendarDayNote[]>>(
    {},
  );
  const [dailyTasks, setDailyTasks] = useState<
    Record<string, CalendarTaskItem[]>
  >({});
  const [suijiMap, setSuijiMap] = useState<Record<string, SuijiDayGroup>>({});

  const [highlightedDate, setHighlightedDate] = useState<string | null>(null);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [backfillDate, setBackfillDate] = useState(todayKey);
  const [backfillMonth, setBackfillMonth] = useState(() => {
    const d = parseDateKey(todayKey);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [mobileMonth, setMobileMonth] = useState(() => ({
    year: today.getFullYear(),
    month: today.getMonth() + 1,
  }));
  const [mobileSelectedKey, setMobileSelectedKey] = useState(todayKey);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  const streamRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // 程序化跳转期间暂停滚动联动，避免时间轴高亮在平滑滚动中来回跳
  const spySuppressRef = useRef(0);
  // 主动点选日期后锁定滚动联动，直到用户自己滚动为止
  const spyLockedRef = useRef(false);
  // 联动最近上报的日期，避免主动点选后被去重逻辑挡住
  const spyCurrentRef = useRef<string | null>(null);

  // Load notes, tasks, and Suiji daily records
  useEffect(() => {
    let active = true;

    // 1. Load Suiji daily records (works in both Tauri and web preview)
    void loadAllSuijiDays(android, root)
      .then((groups) => {
        if (!active) return;
        const sMap: Record<string, SuijiDayGroup> = {};
        for (const g of groups) {
          if (g.entries.length > 0) {
            sMap[g.date] = g;
          }
        }
        setSuijiMap(sMap);
      })
      .catch(() => {});

    // 2. Load daily notes & tasks from library (if root is selected)
    if (!root) {
      setDailyMap({});
      setDailyTasks({});
      return () => {
        active = false;
      };
    }

    void listNotes(android, root)
      .then(async (notes) => {
        if (!active) return;
        const map: Record<string, CalendarDayNote[]> = {};
        const legacyDailyNotes: { key: string; note: Note }[] = [];
        const monthlyNotes: Note[] = [];
        for (const n of notes) {
          // Exclude Suiji files from plain daily notes (they are shown with Suiji logo)
          if (n.folder === "随记" || n.folder.startsWith("随记/")) continue;

          // Per-day Diary notes keep their explicit YYYY-MM-DD filename date
          const dailyKey = extractDailyNoteDateKey(n);
          if (dailyKey) {
            legacyDailyNotes.push({ key: dailyKey, note: n });
            continue;
          }

          // Monthly Diary files are split into one virtual entry per day heading
          if (extractMonthlyDiaryMonthKey(n)) {
            monthlyNotes.push(n);
            continue;
          }

          // Otherwise group normal notes by their file modified date
          const modifiedKey =
            typeof n.modifiedMs === "number" && n.modifiedMs > 0
              ? formatDailyNoteTarget(new Date(n.modifiedMs)).dateKey
              : null;
          if (modifiedKey) {
            if (!map[modifiedKey]) map[modifiedKey] = [];
            map[modifiedKey].push({ note: n });
          }
        }

        const taskMap: Record<string, CalendarTaskItem[]> = {};

        // 2a. Expand monthly Diary files into per-day sections
        await Promise.all(
          monthlyNotes.map(async (monthly) => {
            try {
              const d = await readNote(android, root, monthly.path);
              const sections = parseMonthlyDiarySections(d.content);
              for (const section of sections) {
                if (!map[section.dateKey]) map[section.dateKey] = [];
                map[section.dateKey].push({
                  note: {
                    path: monthly.path,
                    name: section.dateKey,
                    folder: monthly.folder,
                    format: "md",
                  },
                  heading: section.dateKey,
                });
              }

              const sectionTasks = extractMonthlyDiarySectionTasks(
                monthly,
                d.content,
              );
              for (const [dateKey, items] of Object.entries(sectionTasks)) {
                const virtualNote: Note = {
                  path: monthly.path,
                  name: dateKey,
                  folder: monthly.folder,
                  format: "md",
                };
                taskMap[dateKey] = [
                  ...(taskMap[dateKey] || []),
                  ...items.map((item) => ({
                    ...item,
                    note: virtualNote,
                    heading: dateKey,
                  })),
                ];
              }
            } catch {
              /* ignore */
            }
          }),
        );

        // 2b. Legacy per-day Diary notes yield to the monthly section for the
        // same date, so a day never shows two identical diary cards.
        // Only Diary notes contribute tasks here: tasks written inside normal
        // note files belong to the 任务 page and are intentionally excluded.
        for (const legacy of legacyDailyNotes) {
          const hasMonthlySection = (map[legacy.key] || []).some(
            (entry) => entry.heading,
          );
          if (hasMonthlySection) continue;
          if (!map[legacy.key]) map[legacy.key] = [];
          map[legacy.key].push({ note: legacy.note });
          try {
            const d = await readNote(android, root, legacy.note.path);
            const items = extractNoteTasks(legacy.note, d.content);
            if (items.length > 0) {
              taskMap[legacy.key] = [...(taskMap[legacy.key] || []), ...items];
            }
          } catch {
            /* ignore */
          }
        }

        if (active) {
          setDailyMap(map);
          setDailyTasks(taskMap);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [root, android]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Build activity map across all dates (for heatmap & active-day filtering)
  const activityMap = useMemo(() => {
    const allKeys = new Set<string>([
      ...Object.keys(dailyMap),
      ...Object.keys(dailyTasks),
      ...Object.keys(suijiMap),
    ]);
    const map: Record<string, CalendarDayActivity> = {};
    for (const dateKey of allKeys) {
      const noteCount = (dailyMap[dateKey] || []).length;
      const suijiCount = suijiMap[dateKey]?.entries.length || 0;
      const taskCount = (dailyTasks[dateKey] || []).length;
      const totalCount = noteCount + suijiCount + taskCount;
      if (totalCount > 0) {
        map[dateKey] = {
          dateKey,
          noteCount,
          suijiCount,
          taskCount,
          totalCount,
          level: computeHeatmapLevel(totalCount),
        };
      }
    }
    return map;
  }, [dailyMap, dailyTasks, suijiMap]);

  // 上报给左侧时间轴：按天倒序，并保证「今天」始终有一个锚点
  useEffect(() => {
    if (!onActivityChange) return;
    const list = Object.values(activityMap).sort((a, b) =>
      b.dateKey.localeCompare(a.dateKey),
    );
    if (!list.some((day) => day.dateKey === todayKey)) {
      list.unshift({
        dateKey: todayKey,
        noteCount: 0,
        suijiCount: 0,
        taskCount: 0,
        totalCount: 0,
        level: 0,
      });
    }
    onActivityChange(list);
  }, [activityMap, todayKey, onActivityChange]);

  // Visible dates in the main stream: ONLY days with matching content + Today
  const visibleDateKeys = useMemo(() => {
    const activeKeys: string[] = [];
    for (const [dateKey, act] of Object.entries(activityMap)) {
      const hasVisible =
        (showNotes && act.noteCount > 0) ||
        (showSuiji && act.suijiCount > 0) ||
        (showTasks && act.taskCount > 0);
      if (hasVisible) activeKeys.push(dateKey);
    }
    return collectVisibleCalendarDates(activeKeys, todayKey);
  }, [activityMap, showNotes, showSuiji, showTasks, todayKey]);

  // 滚动联动：把视口中线附近的日期回传给左侧时间轴
  useEffect(() => {
    const container = streamRef.current;
    if (!container || !onActiveDateChange) return;
    const rows = Array.from(
      container.querySelectorAll<HTMLElement>("[data-cal-date]"),
    );
    if (rows.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (spyLockedRef.current || Date.now() < spySuppressRef.current) return;
        const hit = entries.find((entry) => entry.isIntersecting);
        if (!hit) return;
        const key = (hit.target as HTMLElement).dataset.calDate || null;
        if (key && key !== spyCurrentRef.current) {
          spyCurrentRef.current = key;
          onActiveDateChange(key);
        }
      },
      { root: container, rootMargin: "-45% 0px -45% 0px", threshold: 0 },
    );
    rows.forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [visibleDateKeys, onActiveDateChange]);

  // 用户主动滚动/按键后恢复滚动联动
  useEffect(() => {
    const container = streamRef.current;
    if (!container) return;
    const release = () => {
      spyLockedRef.current = false;
    };
    container.addEventListener("wheel", release, { passive: true });
    container.addEventListener("touchstart", release, { passive: true });
    window.addEventListener("keydown", release);
    return () => {
      container.removeEventListener("wheel", release);
      container.removeEventListener("touchstart", release);
      window.removeEventListener("keydown", release);
    };
  }, []);

  // Group visible dates by YYYY-MM month header for clean visual rhythm
  const monthSections = useMemo(() => {
    const groups: {
      monthKey: string;
      label: string;
      dates: { date: Date; dateKey: string; isToday: boolean }[];
    }[] = [];
    let currentKey = "";
    for (const dateKey of visibleDateKeys) {
      const date = parseDateKey(dateKey);
      const monthKey = dateKey.slice(0, 7);
      if (monthKey !== currentKey) {
        currentKey = monthKey;
        groups.push({
          monthKey,
          label: `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`,
          dates: [],
        });
      }
      groups[groups.length - 1].dates.push({
        date,
        dateKey,
        isToday: dateKey === todayKey,
      });
    }
    return groups;
  }, [visibleDateKeys, todayKey]);

  // Build 12 monthly heatmap blocks only when heatmap is opened
  const yearHeatmapMonths = useMemo(
    () => (heatmapOpen ? buildYearHeatmapMonths(heatmapYear, activityMap) : []),
    [heatmapOpen, heatmapYear, activityMap],
  );

  const yearStats = useMemo(() => {
    let activeDays = 0;
    let totalItems = 0;
    const prefix = `${heatmapYear}-`;
    for (const [k, act] of Object.entries(activityMap)) {
      if (k.startsWith(prefix)) {
        activeDays += 1;
        totalItems += act.totalCount;
      }
    }
    return { activeDays, totalItems };
  }, [heatmapYear, activityMap]);

  // 主动选中某天：同步左侧时间轴高亮，并让滚动联动让路
  const activateDate = (dateKey: string, scroll: boolean) => {
    const act = activityMap[dateKey];
    // 「今天」即使没有记录也保留一个锚点，方便从时间轴定位
    if (!act || act.totalCount <= 0) {
      if (dateKey !== todayKey) return;
    }

    // Ensure the clicked date's category isn't hidden by active filters
    if (act) {
      if (act.noteCount > 0 && !showNotes) setShowNotes(true);
      if (act.suijiCount > 0 && !showSuiji) setShowSuiji(true);
      if (act.taskCount > 0 && !showTasks) setShowTasks(true);
    }

    if (window.innerWidth <= 960) setHeatmapOpen(false);
    spySuppressRef.current = Date.now() + 900;
    spyLockedRef.current = true;
    spyCurrentRef.current = dateKey;
    onActiveDateChange?.(dateKey);
    setHighlightedDate(dateKey);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedDate(null);
    }, 2200);

    if (!scroll) return;
    requestAnimationFrame(() => {
      const el = streamRef.current?.querySelector(
        `[data-cal-date="${CSS.escape(dateKey)}"]`,
      );
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      } else if (window.innerWidth <= 960) {
        setMobileSelectedKey(dateKey);
      }
    });
  };

  const jumpToDate = (dateKey: string) => activateDate(dateKey, true);

  const jumpRef = useRef(jumpToDate);
  jumpRef.current = jumpToDate;
  useEffect(() => {
    if (!externalJump) return;
    jumpRef.current(externalJump.dateKey);
  }, [externalJump]);

  const handleCreateForDate = async (date: Date) => {
    if (opening || !root) return;
    setOpening(true);
    setError("");
    try {
      await onOpenOrCreateDaily(date, undefined);
      setBackfillOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setOpening(false);
    }
  };

  const isMockRoot = !root || root.startsWith("mock://");
  const libName = isMockRoot ? "我的笔记" : root.split("/").pop() || "我的笔记";

  // 补记日期用的小日历（周一为一周起点）
  const backfillLeading =
    (new Date(backfillMonth.year, backfillMonth.month, 1).getDay() + 6) % 7;
  const backfillDaysInMonth = new Date(
    backfillMonth.year,
    backfillMonth.month + 1,
    0,
  ).getDate();
  const backfillCells: Array<{ day: number; dateKey: string } | null> = [];
  for (let i = 0; i < backfillLeading; i++) backfillCells.push(null);
  for (let day = 1; day <= backfillDaysInMonth; day++) {
    backfillCells.push({
      day,
      dateKey: toDateKey(backfillMonth.year, backfillMonth.month, day),
    });
  }
  const backfillAtCurrentMonth =
    backfillMonth.year === today.getFullYear() &&
    backfillMonth.month === today.getMonth();

  // Dedicated mobile stacked calendar view (desktop layout below remains untouched)
  if (android) {
    const { year: mYear, month: mMonth } = mobileMonth;
    const firstDayOfMonth = new Date(mYear, mMonth - 1, 1);
    const leadingBlanks = (firstDayOfMonth.getDay() + 6) % 7; // Monday-first
    const daysInMonth = new Date(mYear, mMonth, 0).getDate();
    const monthCells: Array<{ day: number; dateKey: string } | null> = [];
    for (let i = 0; i < leadingBlanks; i++) monthCells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(mMonth).padStart(2, "0");
      const dd = String(d).padStart(2, "0");
      monthCells.push({ day: d, dateKey: `${mYear}-${mm}-${dd}` });
    }

    const selectedDateObj = parseDateKey(mobileSelectedKey);
    const selectedIsToday = mobileSelectedKey === todayKey;
    const selectedNotes = dailyMap[mobileSelectedKey] || [];
    const selectedSuiji = suijiMap[mobileSelectedKey];
    const selectedNoteTasks = dailyTasks[mobileSelectedKey] || [];
    const selectedTotal =
      selectedNotes.length +
      (selectedSuiji ? selectedSuiji.entries.length : 0) +
      selectedNoteTasks.length;
    const selectedDateLabel = `${selectedDateObj.getMonth() + 1}月${selectedDateObj.getDate()}日`;
    const selectedWeekday = WEEKDAY_NAMES[selectedDateObj.getDay()];
    const selectedSuijiTags = selectedSuiji
      ? Array.from(
          new Set(selectedSuiji.entries.flatMap((e) => e.tags)),
        ).slice(0, 4)
      : [];

    const shiftMobileMonth = (delta: number) => {
      const d = new Date(mYear, mMonth - 1 + delta, 1);
      setMobileMonth({ year: d.getFullYear(), month: d.getMonth() + 1 });
    };

    const goMobileToday = () => {
      setMobileMonth({
        year: today.getFullYear(),
        month: today.getMonth() + 1,
      });
      setMobileSelectedKey(todayKey);
    };

    const isCurrentMonth =
      mYear === today.getFullYear() && mMonth === today.getMonth() + 1;

    return (
      <main className="and-cal-workspace" aria-label="移动端日历">
        <div className="and-cal-scroll">
          {/* 1. Month Title Bar */}
          <div className="and-cal-month-bar">
            <button
              type="button"
              className="and-cal-nav-btn"
              aria-label="上个月"
              onClick={() => shiftMobileMonth(-1)}
            >
              <ChevronLeft size={18} />
            </button>
            <div className="and-cal-month-title">
              <strong>
                {mYear}年 {mMonth}月
              </strong>
            </div>
            <div className="and-cal-month-right">
              {(!isCurrentMonth || !selectedIsToday) && (
                <button
                  type="button"
                  className="and-cal-today-btn"
                  onClick={goMobileToday}
                >
                  今天
                </button>
              )}
              <button
                type="button"
                className="and-cal-nav-btn"
                aria-label="下个月"
                onClick={() => shiftMobileMonth(1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>

          {/* 2. 7-Column Month Grid (min 40x40 per cell) */}
          <section className="and-cal-grid-card" aria-label="月历网格">
            <div className="and-cal-weekdays" aria-hidden="true">
              {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
                <span key={w} className="and-cal-weekday">
                  {w}
                </span>
              ))}
            </div>
            <div className="and-cal-days-grid">
              {monthCells.map((cell, idx) => {
                if (!cell) {
                  return (
                    <span
                      key={`blank-${idx}`}
                      className="and-cal-day-spacer"
                      aria-hidden="true"
                    />
                  );
                }
                const act = activityMap[cell.dateKey];
                const hasRecord = Boolean(act && act.totalCount > 0);
                const isTodayCell = cell.dateKey === todayKey;
                const isSelected = cell.dateKey === mobileSelectedKey;
                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    className={
                      "and-cal-day-cell" +
                      (hasRecord ? " has-record" : "") +
                      (isTodayCell ? " is-today" : "") +
                      (isSelected ? " is-selected" : "")
                    }
                    aria-pressed={isSelected}
                    aria-label={`${cell.dateKey}${isTodayCell ? " 今天" : ""}${hasRecord ? `，${act.totalCount}条记录` : ""}`}
                    onClick={() => setMobileSelectedKey(cell.dateKey)}
                  >
                    <span className="and-cal-day-num">{cell.day}</span>
                    {hasRecord && <span className="and-cal-day-dot" />}
                  </button>
                );
              })}
            </div>
          </section>

          {error && <p className="and-error-banner">{error}</p>}

          {/* 3. Selected Day Records Panel */}
          <section className="and-cal-day-panel" aria-label="当日记录">
            <div className="and-cal-day-head">
              <div className="and-cal-day-heading">
                <strong>{selectedDateLabel}</strong>
                <span>{selectedWeekday}</span>
                {selectedIsToday && (
                  <span className="and-cal-today-chip">今天</span>
                )}
              </div>
              <span className="and-cal-day-count">
                {selectedTotal > 0 ? `${selectedTotal} 条记录` : "暂无记录"}
              </span>
            </div>

            {/* Horizontal 3-button Quick Actions Row */}
            <div
              className="and-cal-actions-row"
              role="group"
              aria-label="当日快捷操作"
            >
              {root && (
                <button
                  type="button"
                  className="and-cal-action-btn note"
                  disabled={opening}
                  onClick={() => void handleCreateForDate(selectedDateObj)}
                >
                  <FileText size={14} />
                  <span>记笔记</span>
                </button>
              )}
              {onOpenSuijiDate && (
                <button
                  type="button"
                  className="and-cal-action-btn suiji"
                  onClick={() => onOpenSuijiDate(mobileSelectedKey)}
                >
                  <Sparkles size={14} />
                  <span>记闪念</span>
                </button>
              )}
              {(onQuickCreateTask || onOpenSuijiDate) && (
                <button
                  type="button"
                  className="and-cal-action-btn task"
                  onClick={() =>
                    onQuickCreateTask
                      ? onQuickCreateTask(mobileSelectedKey)
                      : onOpenSuijiDate?.(mobileSelectedKey)
                  }
                >
                  <CheckSquare size={14} />
                  <span>建任务</span>
                </button>
              )}
            </div>

            {/* Records List */}
            {selectedTotal > 0 ? (
              <div className="and-cal-records">
                {selectedNotes.length > 0 && (
                  <div className="and-cal-group">
                    <div className="and-cal-group-label">
                      笔记（{selectedNotes.length}）
                    </div>
                    <div className="and-cal-note-list">
                      {selectedNotes.map((entry) => {
                        const n = entry.note;
                        return (
                          <button
                            key={`${n.path}#${entry.heading || n.name}`}
                            type="button"
                            className="and-cal-note-item"
                            onClick={() => onOpenNote(n, entry.heading)}
                          >
                            <FileText size={15} className="and-cal-item-icon" />
                            <div className="and-cal-item-text">
                              <span className="and-cal-item-title">{n.name}</span>
                              <span className="and-cal-item-sub">
                                {n.folder || "根目录"} ·{" "}
                                {n.format === "md" ? "Markdown" : "轻记"}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedSuiji && (
                  <div className="and-cal-group">
                    <div className="and-cal-group-label">
                      闪念（{selectedSuiji.entries.length} 条）
                    </div>
                    <button
                      type="button"
                      className="and-cal-suiji-card"
                      onClick={() => onOpenSuijiDate?.(mobileSelectedKey)}
                    >
                      <div className="and-cal-suiji-meta">
                        <span className="and-cal-suiji-badge">
                          <Sparkles size={13} />
                          <span>闪念</span>
                        </span>
                        <span className="and-cal-suiji-file">
                          {selectedSuiji.entries.length} 条
                        </span>
                      </div>
                      {getSuijiPreviewSnippet(selectedSuiji) && (
                        <p className="and-cal-suiji-snippet">
                          {getSuijiPreviewSnippet(selectedSuiji)}
                        </p>
                      )}
                      {selectedSuijiTags.length > 0 && (
                        <div className="and-cal-suiji-tags">
                          {selectedSuijiTags.map((tag) => (
                            <span key={tag} className="and-cal-suiji-tag">
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  </div>
                )}

                {selectedNoteTasks.length > 0 && (
                  <div className="and-cal-group">
                    <div className="and-cal-group-label">
                      任务（{selectedNoteTasks.length}）
                    </div>
                    <div className="and-cal-task-list">
                      {selectedNoteTasks.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          className={
                            "and-cal-task-item" + (t.checked ? " done" : "")
                          }
                          onClick={() => onOpenNote(t.note, t.heading)}
                        >
                          <CheckSquare size={15} className="and-cal-item-icon" />
                          <span className="and-cal-task-text">{t.text}</span>
                          <span className="and-cal-task-src">任务</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="and-cal-empty-day">
                这一天还没有记录，点击上方按钮快速开始。
              </div>
            )}
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="workspace-card qj-cal-workspace">
      <div
        className="pen-top-nav"
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="pen-nav-left">
          {sidebarCollapsed && onToggleSidebar && (
            <SidebarExpandButton onClick={onToggleSidebar} />
          )}
          <span className="pen-nav-title">日历</span>
        </div>
        <div className="qj-cal-top-right">
          <button
            type="button"
            className={
              "qj-cal-heatmap-mobile-btn " + (heatmapOpen ? "active" : "")
            }
            aria-expanded={heatmapOpen}
            onClick={() => setHeatmapOpen((v) => !v)}
          >
            <Flame size={14} />
            <span>{heatmapOpen ? "隐藏热力图" : "年度热力图"}</span>
          </button>
          <span className="pen-nav-lib">{libName}</span>
        </div>
      </div>

      <div className={"qj-cal-body " + (heatmapOpen ? "with-heatmap" : "")}>
        {/* Left/Center Main Calendar Timeline Stream */}
        <div ref={streamRef} className="qj-cal-main">
          <header className="pen-section-head qj-cal-header">
            <div>
              <h1>日历</h1>
              <p className="dir-meta">
                按日期回看笔记、闪念与任务 · 自动隐藏空白日期
              </p>
            </div>
            <div className="qj-cal-controls">
              <div className="pen-filter-pills" role="group" aria-label="类型筛选">
                <button
                  type="button"
                  className={"pen-pill-toggle " + (showNotes ? "active" : "")}
                  onClick={() => setShowNotes((v) => !v)}
                >
                  <FileText size={13} />
                  <span>笔记</span>
                </button>
                <button
                  type="button"
                  className={"pen-pill-toggle " + (showSuiji ? "active" : "")}
                  onClick={() => setShowSuiji((v) => !v)}
                >
                  <Sparkles size={13} />
                  <span>闪念</span>
                </button>
                <button
                  type="button"
                  className={"pen-pill-toggle " + (showTasks ? "active" : "")}
                  onClick={() => setShowTasks((v) => !v)}
                >
                  <CheckSquare size={13} />
                  <span>任务</span>
                </button>
              </div>

              {root && (
                <div className="qj-cal-backfill-wrap">
                  <button
                    type="button"
                    className={
                      "qj-cal-backfill-btn " + (backfillOpen ? "active" : "")
                    }
                    onClick={() => {
                      const next = !backfillOpen;
                      if (next) {
                        const d = parseDateKey(backfillDate);
                        setBackfillMonth({
                          year: d.getFullYear(),
                          month: d.getMonth(),
                        });
                      }
                      setBackfillOpen(next);
                    }}
                  >
                    <CalendarPlus size={13} />
                    <span>补记日期</span>
                  </button>
                  {backfillOpen && (
                    <div
                      className="qj-cal-backfill-popover"
                      role="dialog"
                      aria-label="补记过去日期的日记"
                    >
                      <div className="qj-cal-backfill-head">
                        <span>补记某天的日记</span>
                        <button
                          type="button"
                          aria-label="关闭"
                          onClick={() => setBackfillOpen(false)}
                        >
                          <X size={13} />
                        </button>
                      </div>
                      <div className="qj-cal-mini">
                        <div className="qj-cal-mini-head">
                          <button
                            type="button"
                            aria-label="上个月"
                            onClick={() =>
                              setBackfillMonth(({ year, month }) => {
                                const d = new Date(year, month - 1, 1);
                                return {
                                  year: d.getFullYear(),
                                  month: d.getMonth(),
                                };
                              })
                            }
                          >
                            <ChevronLeft size={13} />
                          </button>
                          <span>
                            {backfillMonth.year} 年 {backfillMonth.month + 1} 月
                          </span>
                          <button
                            type="button"
                            aria-label="下个月"
                            disabled={backfillAtCurrentMonth}
                            onClick={() =>
                              setBackfillMonth(({ year, month }) => {
                                const d = new Date(year, month + 1, 1);
                                return {
                                  year: d.getFullYear(),
                                  month: d.getMonth(),
                                };
                              })
                            }
                          >
                            <ChevronRight size={13} />
                          </button>
                        </div>
                        <div className="qj-cal-mini-week">
                          {MINI_WEEKDAYS.map((label) => (
                            <span key={label}>{label}</span>
                          ))}
                        </div>
                        <div className="qj-cal-mini-grid">
                          {backfillCells.map((cell, index) =>
                            cell ? (
                              <button
                                key={cell.dateKey}
                                type="button"
                                className={
                                  "qj-cal-mini-day" +
                                  (cell.dateKey === backfillDate
                                    ? " is-selected"
                                    : "") +
                                  (cell.dateKey === todayKey ? " is-today" : "")
                                }
                                disabled={cell.dateKey > todayKey}
                                onClick={() => setBackfillDate(cell.dateKey)}
                              >
                                {cell.day}
                              </button>
                            ) : (
                              <span
                                key={`blank-${index}`}
                                className="qj-cal-mini-blank"
                              />
                            ),
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="qj-cal-backfill-submit"
                        disabled={!backfillDate || opening}
                        onClick={() =>
                          void handleCreateForDate(parseDateKey(backfillDate))
                        }
                      >
                        {opening ? "正在打开…" : "打开 / 创建日记"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </header>

          {error && <p className="error">{error}</p>}

          <div className="qj-cal-months-stream">
            {monthSections.map((section) => (
              <section key={section.monthKey} className="qj-cal-month-section">
                <div className="qj-cal-month-heading">
                  <span>{section.label}</span>
                  <small>{section.dates.length} 天有记录</small>
                </div>

                <div className="pen-timeline">
                  {section.dates.map(({ date, dateKey, isToday }) => {
                    const notesForDay = showNotes ? dailyMap[dateKey] || [] : [];
                    const suijiForDay = showSuiji ? suijiMap[dateKey] : undefined;
                    const noteTasksForDay = showTasks
                      ? dailyTasks[dateKey] || []
                      : [];
                    const suijiCount = suijiForDay
                      ? suijiForDay.entries.length
                      : 0;
                    // 点击「笔记」优先进入当天日记小节，其次第一篇笔记
                    const noteTarget =
                      notesForDay.find((entry) => entry.heading) ||
                      notesForDay[0];
                    const taskTarget = noteTasksForDay[0];
                    const dateLabel = `${date.getMonth() + 1}月${date.getDate()}日`;
                    const weekday = WEEKDAY_NAMES[date.getDay()];
                    const isHighlighted = highlightedDate === dateKey;

                    return (
                      <div
                        key={dateKey}
                        data-cal-date={dateKey}
                        className={
                          "pen-day-row " +
                          (isToday ? "is-today " : "") +
                          (isHighlighted ? "is-highlighted" : "")
                        }
                        onClick={(event) => {
                          const target = event.target as HTMLElement;
                          if (
                            target.closest(
                              "button, a, input, textarea, select",
                            )
                          ) {
                            return;
                          }
                          activateDate(dateKey, false);
                        }}
                      >
                        <div className="pen-day-badge">
                          <div className="pen-day-badge-head">
                            <strong>{dateLabel}</strong>
                            <small>{weekday}</small>
                            {isToday && (
                              <span className="pen-day-today-tag">今天</span>
                            )}
                          </div>
                          <div
                            className="pen-day-actions"
                            role="group"
                            aria-label={`${dateLabel}快捷记录`}
                          >
                            {root && (
                              <button
                                type="button"
                                className="pen-day-action"
                                title="记笔记"
                                aria-label={`${dateLabel} 记笔记`}
                                disabled={opening}
                                onClick={() => void handleCreateForDate(date)}
                              >
                                <FileText size={13} />
                                <span>笔记</span>
                              </button>
                            )}
                            {onOpenSuijiDate && (
                              <button
                                type="button"
                                className="pen-day-action"
                                title="记闪念"
                                aria-label={`${dateLabel} 记闪念`}
                                onClick={() => onOpenSuijiDate(dateKey)}
                              >
                                <Sparkles size={13} />
                                <span>闪念</span>
                              </button>
                            )}
                            {(onQuickCreateTask || onOpenSuijiDate) && (
                              <button
                                type="button"
                                className="pen-day-action"
                                title="建任务"
                                aria-label={`${dateLabel} 建任务`}
                                onClick={() =>
                                  onQuickCreateTask
                                    ? onQuickCreateTask(dateKey)
                                    : onOpenSuijiDate?.(dateKey)
                                }
                              >
                                <CheckSquare size={13} />
                                <span>任务</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="pen-day-content">
                          <button
                            type="button"
                            className="pen-day-tile"
                            disabled={notesForDay.length === 0}
                            aria-label={`${dateLabel} 笔记 ${notesForDay.length} 篇`}
                            onClick={() => {
                              if (noteTarget) {
                                onOpenNote(noteTarget.note, noteTarget.heading);
                              }
                            }}
                          >
                            <span className="pen-day-tile-icon">
                              <FileText size={16} />
                            </span>
                            <span className="pen-day-tile-text">
                              <span className="pen-day-tile-label">笔记</span>
                              <span className="pen-day-tile-sub">
                                {notesForDay.length} 篇
                              </span>
                            </span>
                            <ChevronRight
                              size={14}
                              className="pen-day-tile-arrow"
                            />
                          </button>

                          <button
                            type="button"
                            className="pen-day-tile"
                            disabled={!suijiForDay}
                            aria-label={`${dateLabel} 闪念 ${suijiCount} 条`}
                            onClick={() => onOpenSuijiDate?.(dateKey)}
                          >
                            <span className="pen-day-tile-icon">
                              <Sparkles size={16} />
                            </span>
                            <span className="pen-day-tile-text">
                              <span className="pen-day-tile-label">闪念</span>
                              <span className="pen-day-tile-sub">
                                {suijiCount} 条
                              </span>
                            </span>
                            <ChevronRight
                              size={14}
                              className="pen-day-tile-arrow"
                            />
                          </button>

                          <button
                            type="button"
                            className="pen-day-tile"
                            disabled={noteTasksForDay.length === 0}
                            aria-label={`${dateLabel} 任务 ${noteTasksForDay.length} 项`}
                            onClick={() => {
                              if (taskTarget) {
                                onOpenNote(taskTarget.note, taskTarget.heading);
                              }
                            }}
                          >
                            <span className="pen-day-tile-icon">
                              <CheckSquare size={16} />
                            </span>
                            <span className="pen-day-tile-text">
                              <span className="pen-day-tile-label">任务</span>
                              <span className="pen-day-tile-sub">
                                {noteTasksForDay.length} 项
                              </span>
                            </span>
                            <ChevronRight
                              size={14}
                              className="pen-day-tile-arrow"
                            />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>

        {/* Right Sticky Annual Monthly-Block Heatmap Rail (hidden by default) */}
        {heatmapOpen && (
        <aside
          className="qj-cal-heatmap-rail mobile-open"
          aria-label="年度热力图"
        >
          <div className="qj-hm-header">
            <div className="qj-hm-title">
              <strong>年度记录</strong>
              <span className="qj-hm-summary">
                活跃 {yearStats.activeDays} 天 · {yearStats.totalItems} 条
              </span>
            </div>
            <div className="qj-hm-year-nav">
              <button
                type="button"
                aria-label="上一年"
                onClick={() => setHeatmapYear((y) => y - 1)}
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="qj-hm-year-label"
                title="回到今年"
                onClick={() => setHeatmapYear(today.getFullYear())}
              >
                {heatmapYear}
              </button>
              <button
                type="button"
                aria-label="下一年"
                disabled={heatmapYear >= today.getFullYear()}
                onClick={() => setHeatmapYear((y) => y + 1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="qj-hm-months-grid">
            {yearHeatmapMonths.map((monthBlock) => (
              <div key={monthBlock.month} className="qj-hm-month-card">
                <div className="qj-hm-month-head">
                  <span>{monthBlock.label}</span>
                  {monthBlock.activeDaysCount > 0 && (
                    <small>{monthBlock.activeDaysCount}天</small>
                  )}
                </div>
                <div className="qj-hm-days-grid">
                  {monthBlock.cells.map((cell, idx) => {
                    if (!cell) {
                      return (
                        <span
                          key={`empty-${idx}`}
                          className="qj-hm-cell spacer"
                          aria-hidden="true"
                        />
                      );
                    }
                    const hasContent = cell.activity.totalCount > 0;
                    const tooltip = formatHeatmapTooltip(
                      cell.dateKey,
                      cell.activity,
                    );
                    const isTodayCell = cell.dateKey === todayKey;
                    const isActiveTarget = highlightedDate === cell.dateKey;
                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        disabled={!hasContent}
                        title={tooltip}
                        aria-label={tooltip}
                        className={
                          `qj-hm-cell level-${cell.activity.level}` +
                          (hasContent ? " clickable" : "") +
                          (isTodayCell ? " is-today" : "") +
                          (isActiveTarget ? " is-selected" : "")
                        }
                        onClick={() => {
                          if (hasContent) jumpToDate(cell.dateKey);
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="qj-hm-footer">
            <div className="qj-hm-legend">
              <span>少</span>
              <span className="qj-hm-cell level-0" />
              <span className="qj-hm-cell level-1" />
              <span className="qj-hm-cell level-2" />
              <span className="qj-hm-cell level-3" />
              <span className="qj-hm-cell level-4" />
              <span>多</span>
            </div>
            <span className="qj-hm-hint">点击有记录的日期快速跳转</span>
          </div>
        </aside>
        )}
      </div>
    </main>
  );
}
