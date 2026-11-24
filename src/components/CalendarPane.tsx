import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarPlus,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  Flame,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import {
  extractDailyNoteDateKey,
  extractNoteTasks,
  formatDailyNoteTarget,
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

const WEEKDAY_NAMES = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

type SuijiCalendarTask = {
  id: string;
  text: string;
  checked: boolean;
  dateKey: string;
};

function extractSuijiTodoItems(group: SuijiDayGroup): SuijiCalendarTask[] {
  const result: SuijiCalendarTask[] = [];
  let idx = 0;
  for (const entry of group.entries) {
    for (const line of entry.content.split(/\r?\n/)) {
      const m = line.trim().match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
      if (m) {
        result.push({
          id: `suiji-task-${group.date}-${idx++}`,
          text: stripInlineSuijiTags(m[2]) || m[2].trim(),
          checked: m[1].toLowerCase() === "x",
          dateKey: group.date,
        });
      }
    }
  }
  return result;
}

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
  sidebarCollapsed,
  onToggleSidebar,
  onOpenNote,
  onOpenSuijiDate,
  onOpenOrCreateDaily,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenNote: (note: Note) => void;
  onOpenSuijiDate?: (dateKey: string) => void;
  onOpenOrCreateDaily: (date: Date, existing?: Note) => Promise<void>;
}) {
  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => formatDailyNoteTarget(today).dateKey, [today]);
  const [heatmapYear, setHeatmapYear] = useState(() => today.getFullYear());
  const [showNotes, setShowNotes] = useState(true);
  const [showSuiji, setShowSuiji] = useState(true);
  const [showTasks, setShowTasks] = useState(true);
  const [heatmapOpen, setHeatmapOpen] = useState(false);

  const [dailyMap, setDailyMap] = useState<Record<string, Note[]>>({});
  const [dailyTasks, setDailyTasks] = useState<
    Record<string, LibraryTaskItem[]>
  >({});
  const [suijiMap, setSuijiMap] = useState<Record<string, SuijiDayGroup>>({});
  const [suijiTaskMap, setSuijiTaskMap] = useState<
    Record<string, SuijiCalendarTask[]>
  >({});

  const [highlightedDate, setHighlightedDate] = useState<string | null>(null);
  const [backfillOpen, setBackfillOpen] = useState(false);
  const [backfillDate, setBackfillDate] = useState(todayKey);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  const streamRef = useRef<HTMLDivElement>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  // Load notes, tasks, and Suiji daily records
  useEffect(() => {
    let active = true;

    // 1. Load Suiji daily records (works in both Tauri and web preview)
    void loadAllSuijiDays(android, root)
      .then((groups) => {
        if (!active) return;
        const sMap: Record<string, SuijiDayGroup> = {};
        const stMap: Record<string, SuijiCalendarTask[]> = {};
        for (const g of groups) {
          if (g.entries.length > 0) {
            sMap[g.date] = g;
            const todos = extractSuijiTodoItems(g);
            if (todos.length > 0) stMap[g.date] = todos;
          }
        }
        setSuijiMap(sMap);
        setSuijiTaskMap(stMap);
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
        const map: Record<string, Note[]> = {};
        const matchedNotes: { key: string; note: Note }[] = [];
        for (const n of notes) {
          // Exclude Suiji files from plain daily notes (they are shown with Suiji logo)
          if (n.folder === "随记" || n.folder.startsWith("随记/")) continue;
          const key = extractDailyNoteDateKey(n);
          if (key) {
            if (!map[key]) map[key] = [];
            map[key].push(n);
            matchedNotes.push({ key, note: n });
          }
        }
        setDailyMap(map);

        const taskMap: Record<string, LibraryTaskItem[]> = {};
        await Promise.all(
          matchedNotes.map(async ({ key, note }) => {
            try {
              const d = await readNote(android, root, note.path);
              const items = extractNoteTasks(note, d.content);
              if (items.length > 0) {
                taskMap[key] = [...(taskMap[key] || []), ...items];
              }
            } catch {
              /* ignore */
            }
          }),
        );
        if (active) setDailyTasks(taskMap);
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
      ...Object.keys(suijiTaskMap),
    ]);
    const map: Record<string, CalendarDayActivity> = {};
    for (const dateKey of allKeys) {
      const noteCount = (dailyMap[dateKey] || []).length;
      const suijiCount = suijiMap[dateKey]?.entries.length || 0;
      const taskCount =
        (dailyTasks[dateKey] || []).length +
        (suijiTaskMap[dateKey] || []).length;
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
  }, [dailyMap, dailyTasks, suijiMap, suijiTaskMap]);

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

  const jumpToDate = (dateKey: string) => {
    const act = activityMap[dateKey];
    if (!act || act.totalCount <= 0) return;

    // Ensure the clicked date's category isn't hidden by active filters
    if (act.noteCount > 0 && !showNotes) setShowNotes(true);
    if (act.suijiCount > 0 && !showSuiji) setShowSuiji(true);
    if (act.taskCount > 0 && !showTasks) setShowTasks(true);

    if (window.innerWidth <= 960) setHeatmapOpen(false);
    setHighlightedDate(dateKey);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedDate(null);
    }, 2200);

    requestAnimationFrame(() => {
      const el = streamRef.current?.querySelector(
        `[data-cal-date="${CSS.escape(dateKey)}"]`,
      );
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  };

  const handleCreateForDate = async (date: Date) => {
    if (android || opening || !root) return;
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

  const libName = root ? root.split("/").pop() || "我的笔记" : "本地预览";

  return (
    <main className="workspace-card qj-cal-workspace">
      <div className="pen-top-nav">
        <div className="pen-nav-left">
          <button
            type="button"
            className="pen-sidebar-toggle"
            title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            onClick={onToggleSidebar}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={16} />
            ) : (
              <PanelLeftClose size={16} />
            )}
          </button>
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
                按日期回看笔记、随记与任务 · 自动隐藏空白日期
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
                  <span>随记</span>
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

              {!android && root && (
                <div className="qj-cal-backfill-wrap">
                  <button
                    type="button"
                    className={
                      "qj-cal-backfill-btn " + (backfillOpen ? "active" : "")
                    }
                    onClick={() => setBackfillOpen((v) => !v)}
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
                      <input
                        type="date"
                        max={todayKey}
                        value={backfillDate}
                        onChange={(e) => setBackfillDate(e.target.value)}
                      />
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
                    const suijiTasksForDay = showTasks
                      ? suijiTaskMap[dateKey] || []
                      : [];
                    const hasItems =
                      notesForDay.length > 0 ||
                      Boolean(suijiForDay) ||
                      noteTasksForDay.length > 0 ||
                      suijiTasksForDay.length > 0;
                    const dateLabel = `${date.getMonth() + 1}月${date.getDate()}日`;
                    const weekday = WEEKDAY_NAMES[date.getDay()];
                    const isHighlighted = highlightedDate === dateKey;
                    const suijiTags = suijiForDay
                      ? Array.from(
                          new Set(suijiForDay.entries.flatMap((e) => e.tags)),
                        ).slice(0, 4)
                      : [];

                    return (
                      <div
                        key={dateKey}
                        data-cal-date={dateKey}
                        className={
                          "pen-day-row " +
                          (isToday ? "is-today " : "") +
                          (isHighlighted ? "is-highlighted" : "")
                        }
                      >
                        <div className="pen-day-badge">
                          {isToday && (
                            <span className="pen-day-today-tag">今天</span>
                          )}
                          <strong>{dateLabel}</strong>
                          <small>{weekday}</small>
                        </div>

                        <div className="pen-day-content">
                          {hasItems ? (
                            <>
                              {notesForDay.map((n) => (
                                <button
                                  key={n.path}
                                  type="button"
                                  className="pen-day-note-card"
                                  onClick={() => onOpenNote(n)}
                                >
                                  <FileText size={15} />
                                  <span>{n.name}</span>
                                  <small>{n.folder || "Diary"}</small>
                                </button>
                              ))}

                              {suijiForDay && (
                                <button
                                  type="button"
                                  className="qj-cal-suiji-card"
                                  onClick={() => onOpenSuijiDate?.(dateKey)}
                                >
                                  <div className="qj-cal-suiji-top">
                                    <span className="qj-cal-suiji-brand">
                                      <span className="qj-suiji-dot" aria-hidden="true" />
                                      <strong>随记</strong>
                                      <span className="qj-cal-suiji-count">
                                        {suijiForDay.entries.length} 条
                                      </span>
                                    </span>
                                    <small>{suijiForDay.fileName}</small>
                                  </div>
                                  {getSuijiPreviewSnippet(suijiForDay) && (
                                    <p className="qj-cal-suiji-snippet">
                                      {getSuijiPreviewSnippet(suijiForDay)}
                                    </p>
                                  )}
                                  {suijiTags.length > 0 && (
                                    <div className="qj-cal-suiji-tags">
                                      {suijiTags.map((tag) => (
                                        <span
                                          key={tag}
                                          className="qj-suiji-tag-pill"
                                        >
                                          <span className="qj-suiji-tag-dot" />
                                          <span>{tag}</span>
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </button>
                              )}

                              {noteTasksForDay.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className={
                                    "pen-day-task-line " +
                                    (t.checked ? "done" : "")
                                  }
                                  onClick={() => onOpenNote(t.note)}
                                >
                                  <CheckSquare size={14} />
                                  <span>{t.text}</span>
                                </button>
                              ))}

                              {suijiTasksForDay.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  className={
                                    "pen-day-task-line " +
                                    (t.checked ? "done" : "")
                                  }
                                  onClick={() => onOpenSuijiDate?.(t.dateKey)}
                                >
                                  <CheckSquare size={14} />
                                  <span>{t.text}</span>
                                  <small className="qj-cal-task-src">随记</small>
                                </button>
                              ))}
                            </>
                          ) : (
                            <div className="pen-day-empty">
                              <span>今天还没有记录</span>
                              <div className="qj-cal-today-actions">
                                {!android && root && (
                                  <button
                                    type="button"
                                    className="pen-day-create-btn"
                                    disabled={opening}
                                    onClick={() => void handleCreateForDate(date)}
                                  >
                                    <Plus size={13} />
                                    <span>写今日笔记</span>
                                  </button>
                                )}
                                {onOpenSuijiDate && (
                                  <button
                                    type="button"
                                    className="pen-day-create-btn"
                                    onClick={() => onOpenSuijiDate(dateKey)}
                                  >
                                    <Sparkles size={13} />
                                    <span>记一条随记</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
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
