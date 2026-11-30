import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  X,
} from "lucide-react";
import {
  buildYearHeatmapMonths,
  computeHeatmapLevel,
  formatHeatmapTooltip,
  parseDateKey,
  type CalendarDayActivity,
} from "../calendarHeatmap";
import {
  eventDateSpan,
  eventOverlapsRange,
  formatShortSpanLabel,
  getEventColor,
  type RemoteEvent,
} from "../sync";

const MINI_WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function formatTodayKey(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

function toDateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

type MiniCell = {
  dateKey: string;
  day: number;
  inMonth: boolean;
};

type WeekSpanSegment = {
  ev: RemoteEvent;
  startKey: string;
  startCol: number;
  endCol: number;
  startsBeforeWeek: boolean;
  endsAfterWeek: boolean;
  color: string;
};

function buildMonthGrid(year: number, month: number): MiniCell[] {
  const firstDay = new Date(year, month, 1);
  // Monday-first offset (0 = Mon ... 6 = Sun)
  const leading = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();

  const cells: MiniCell[] = [];
  const prevYear = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 11 : month - 1;
  for (let i = leading - 1; i >= 0; i--) {
    const day = prevMonthDays - i;
    cells.push({
      dateKey: toDateKey(prevYear, prevMonth, day),
      day,
      inMonth: false,
    });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      dateKey: toDateKey(year, month, day),
      day,
      inMonth: true,
    });
  }
  const nextYear = month === 11 ? year + 1 : year;
  const nextMonth = month === 11 ? 0 : month + 1;
  let nextDay = 1;
  while (cells.length % 7 !== 0 || cells.length < 35) {
    cells.push({
      dateKey: toDateKey(nextYear, nextMonth, nextDay),
      day: nextDay,
      inMonth: false,
    });
    nextDay++;
  }
  return cells;
}

/**
 * 为一周（7 天）内的跨天事件分配不重叠的连续横条轨道（最多 3 条，克制简约）。
 */
function buildWeekSpanLanes(
  week: MiniCell[],
  events: RemoteEvent[],
): WeekSpanSegment[][] {
  if (week.length !== 7) return [];
  const weekStart = week[0].dateKey;
  const weekEnd = week[6].dateKey;
  const colByDate = new Map<string, number>();
  week.forEach((cell, idx) => colByDate.set(cell.dateKey, idx));

  const segments: WeekSpanSegment[] = [];
  for (const ev of events) {
    const span = eventDateSpan(ev);
    if (!span || span.dayCount < 2) continue;
    if (span.startKey > weekEnd || span.endKey < weekStart) continue;

    const startsBeforeWeek = span.startKey < weekStart;
    const endsAfterWeek = span.endKey > weekEnd;
    const startCol = startsBeforeWeek ? 0 : (colByDate.get(span.startKey) ?? 0);
    const endCol = endsAfterWeek ? 6 : (colByDate.get(span.endKey) ?? 6);
    if (endCol < startCol) continue;

    segments.push({
      ev,
      startKey: span.startKey,
      startCol,
      endCol,
      startsBeforeWeek,
      endsAfterWeek,
      color: getEventColor(ev),
    });
  }

  // 更早开始、跨度更长的排在上方，贴近 macOS 日历视觉习惯
  segments.sort(
    (a, b) =>
      a.startCol - b.startCol ||
      b.endCol - b.startCol - (a.endCol - a.startCol),
  );

  const lanes: WeekSpanSegment[][] = [];
  for (const seg of segments) {
    let placed = false;
    for (const lane of lanes) {
      const last = lane[lane.length - 1];
      if (last.endCol < seg.startCol) {
        lane.push(seg);
        placed = true;
        break;
      }
    }
    if (!placed && lanes.length < 3) {
      lanes.push([seg]);
    }
  }
  return lanes;
}

/**
 * 日历左栏（第二列）：紧凑月历（含 macOS 日历风格连续多日横条 + 对齐色点）
 * + 年度热力图弹窗入口 + 本月日程概览。
 */
export function CalendarTimeline({
  days,
  events = [],
  activeDate,
  onJump,
}: {
  days: CalendarDayActivity[];
  events?: RemoteEvent[];
  activeDate: string | null;
  onJump: (dateKey: string) => void;
}) {
  const [todayKey, setTodayKey] = useState(formatTodayKey);
  useEffect(() => {
    const refresh = () => setTodayKey(formatTodayKey());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const selectedDate = activeDate || todayKey;
  const [viewMonth, setViewMonth] = useState(() => {
    const dt = parseDateKey(selectedDate);
    return { year: dt.getFullYear(), month: dt.getMonth() };
  });
  const [heatmapOpen, setHeatmapOpen] = useState(false);
  const [heatmapYear, setHeatmapYear] = useState(() =>
    parseDateKey(selectedDate).getFullYear(),
  );

  // Sync displayed month when external selectedDate moves to another month
  useEffect(() => {
    if (!activeDate) return;
    const dt = parseDateKey(activeDate);
    setViewMonth((prev) =>
      prev.year === dt.getFullYear() && prev.month === dt.getMonth()
        ? prev
        : { year: dt.getFullYear(), month: dt.getMonth() },
    );
  }, [activeDate]);

  const activityByDate = useMemo(() => {
    const map = new Map<string, CalendarDayActivity>();
    for (const day of days) {
      map.set(day.dateKey, day);
    }
    return map;
  }, [days]);

  // 单日事件按日期聚合颜色点（跨天事件已由连续横条表达，避免重复杂乱）
  const singleDayDotColors = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const ev of events) {
      const span = eventDateSpan(ev);
      if (!span || span.dayCount >= 2) continue;
      const color = getEventColor(ev);
      const list = map.get(span.startKey) || [];
      if (!list.includes(color) && list.length < 3) {
        list.push(color);
        map.set(span.startKey, list);
      }
    }
    return map;
  }, [events]);

  const weeks = useMemo(() => {
    const cells = buildMonthGrid(viewMonth.year, viewMonth.month);
    const rows: MiniCell[][] = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7));
    }
    return rows;
  }, [viewMonth.year, viewMonth.month]);

  const weekSpanLanes = useMemo(
    () => weeks.map((week) => buildWeekSpanLanes(week, events)),
    [weeks, events],
  );

  const monthRange = useMemo(() => {
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const lastDay = new Date(viewMonth.year, viewMonth.month + 1, 0).getDate();
    return {
      startKey: `${viewMonth.year}-${pad2(viewMonth.month + 1)}-01`,
      endKey: `${viewMonth.year}-${pad2(viewMonth.month + 1)}-${pad2(lastDay)}`,
    };
  }, [viewMonth.year, viewMonth.month]);

  const monthlyEvents = useMemo(() => {
    return events
      .filter((ev) =>
        eventOverlapsRange(ev, monthRange.startKey, monthRange.endKey),
      )
      .sort((a, b) => (a.start || "").localeCompare(b.start || ""));
  }, [events, monthRange]);

  const activityRecord = useMemo(() => {
    const rec: Record<string, CalendarDayActivity> = {};
    for (const day of days) {
      rec[day.dateKey] = day;
    }
    return rec;
  }, [days]);

  const heatmapMonths = useMemo(
    () => (heatmapOpen ? buildYearHeatmapMonths(heatmapYear, activityRecord) : []),
    [heatmapOpen, heatmapYear, activityRecord],
  );

  const shiftMonth = (delta: number) => {
    setViewMonth((prev) => {
      const dt = new Date(prev.year, prev.month + delta, 1);
      return { year: dt.getFullYear(), month: dt.getMonth() };
    });
  };

  const jumpToday = () => {
    const dt = parseDateKey(todayKey);
    setViewMonth({ year: dt.getFullYear(), month: dt.getMonth() });
    onJump(todayKey);
  };

  return (
    <div className="qj-cal-side">
      <div className="qj-cal-mini-head">
        <span className="qj-cal-mini-title">
          {viewMonth.year}年 {viewMonth.month + 1}月
        </span>
        <div className="qj-cal-mini-actions">
          <button
            type="button"
            className="qj-cal-mini-today"
            onClick={jumpToday}
          >
            今天
          </button>
          <button
            type="button"
            className="qj-cal-mini-icon-btn"
            aria-label="上个月"
            title="上个月"
            onClick={() => shiftMonth(-1)}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="qj-cal-mini-icon-btn"
            aria-label="下个月"
            title="下个月"
            onClick={() => shiftMonth(1)}
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="qj-cal-mini-icon-btn"
            aria-label="年度热力图"
            title="年度热力图"
            onClick={() => {
              setHeatmapYear(viewMonth.year);
              setHeatmapOpen(true);
            }}
          >
            <Flame size={13} />
          </button>
        </div>
      </div>

      <div className="qj-cal-mini-weekdays" aria-hidden="true">
        {MINI_WEEKDAYS.map((wd) => (
          <span key={wd}>{wd}</span>
        ))}
      </div>

      <div className="qj-cal-mini-weeks" role="grid" aria-label="月历">
        {weeks.map((week, wIdx) => {
          const lanes = weekSpanLanes[wIdx] || [];
          return (
            <div key={week[0].dateKey} className="qj-cal-mini-week-block">
              <div className="qj-cal-mini-grid">
                {week.map((cell) => {
                  const isSelected = cell.dateKey === selectedDate;
                  const isToday = cell.dateKey === todayKey;
                  const activity = activityByDate.get(cell.dateKey);
                  const dotColors = singleDayDotColors.get(cell.dateKey) || [];
                  const hasActivity = Boolean(activity && activity.totalCount > 0);
                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      className={
                        "qj-cal-mini-day" +
                        (cell.inMonth ? "" : " is-outside") +
                        (isToday ? " is-today" : "") +
                        (isSelected ? " is-selected" : "")
                      }
                      aria-label={cell.dateKey}
                      aria-pressed={isSelected}
                      onClick={() => onJump(cell.dateKey)}
                    >
                      <span className="qj-cal-mini-day-num">{cell.day}</span>
                      <span className="qj-cal-mini-dots" aria-hidden="true">
                        {dotColors.length > 0 ? (
                          dotColors.map((hex) => (
                            <span
                              key={hex}
                              className="qj-cal-mini-dot is-colored"
                              style={{
                                background: isSelected
                                  ? "rgba(255, 255, 255, 0.92)"
                                  : hex,
                              }}
                            />
                          ))
                        ) : (
                          <span
                            className={
                              "qj-cal-mini-dot" +
                              (hasActivity ? " is-activity" : "")
                            }
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {lanes.length > 0 && (
                <div className="qj-cal-mini-week-spans">
                  {lanes.map((lane, lIdx) => (
                    <div key={lIdx} className="qj-cal-mini-span-lane">
                      {lane.map((seg) => (
                        <button
                          key={`${seg.ev.uid}-${seg.startCol}`}
                          type="button"
                          className={
                            "qj-cal-mini-span-bar" +
                            (seg.startsBeforeWeek ? " is-cont-left" : "") +
                            (seg.endsAfterWeek ? " is-cont-right" : "")
                          }
                          style={{
                            gridColumn: `${seg.startCol + 1} / ${seg.endCol + 2}`,
                            background: seg.color,
                          }}
                          title={seg.ev.title || "未命名日程"}
                          aria-label={`${seg.ev.title || "未命名日程"}（跨天日程）`}
                          onClick={() => onJump(seg.startKey)}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="qj-cal-side-divider" />

      <div className="qj-cal-month-overview">
        <div className="qj-cal-month-overview-head">
          <span>本月日程概览</span>
          <span className="qj-cal-month-overview-count">
            {monthlyEvents.length}
          </span>
        </div>
        <div className="qj-cal-month-overview-list">
          {monthlyEvents.length === 0 ? (
            <div className="qj-cal-month-overview-empty">本月暂无日程事件</div>
          ) : (
            monthlyEvents.map((ev) => {
              const span = eventDateSpan(ev);
              const dateKey = span?.startKey || "";
              const dateLabel = span ? formatShortSpanLabel(span) : "";
              const dotColor = getEventColor(ev);
              const isActive = Boolean(
                span &&
                  selectedDate >= span.startKey &&
                  selectedDate <= span.endKey,
              );
              return (
                <button
                  key={`${ev.uid}-${ev.start}`}
                  type="button"
                  className={
                    "qj-cal-overview-item" + (isActive ? " is-active" : "")
                  }
                  onClick={() => dateKey && onJump(dateKey)}
                >
                  <span
                    className="qj-cal-overview-dot"
                    style={{ background: dotColor }}
                    aria-hidden="true"
                  />
                  <span className="qj-cal-overview-title">
                    {ev.title || "未命名日程"}
                  </span>
                  <span className="qj-cal-overview-date">{dateLabel}</span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {heatmapOpen && (
        <div
          className="qj-cal-heatmap-backdrop"
          onClick={() => setHeatmapOpen(false)}
        >
          <div
            className="qj-cal-heatmap-modal"
            role="dialog"
            aria-label="年度热力图"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qj-cal-heatmap-modal-head">
              <div className="qj-cal-heatmap-modal-title">
                <Flame size={15} />
                <span>{heatmapYear} 年记录热力图</span>
              </div>
              <div className="qj-cal-heatmap-modal-nav">
                <button
                  type="button"
                  className="qj-cal-mini-icon-btn"
                  aria-label="上一年"
                  onClick={() => setHeatmapYear((y) => y - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="qj-cal-mini-today"
                  onClick={() => setHeatmapYear(new Date().getFullYear())}
                >
                  今年
                </button>
                <button
                  type="button"
                  className="qj-cal-mini-icon-btn"
                  aria-label="下一年"
                  onClick={() => setHeatmapYear((y) => y + 1)}
                >
                  <ChevronRight size={14} />
                </button>
                <button
                  type="button"
                  className="qj-cal-mini-icon-btn"
                  aria-label="关闭"
                  onClick={() => setHeatmapOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="qj-cal-heatmap-months">
              {heatmapMonths.map((month) => (
                <div key={month.month} className="qj-cal-heatmap-month">
                  <div className="qj-cal-heatmap-month-label">
                    {month.label}
                  </div>
                  <div className="qj-cal-heatmap-cells">
                    {month.cells.map((cell, i) => {
                      if (!cell) {
                        return (
                          <span
                            key={`pad-${i}`}
                            className="qj-cal-heatmap-cell is-empty"
                          />
                        );
                      }
                      const act = activityByDate.get(cell.dateKey) || cell.activity;
                      const level = computeHeatmapLevel(act.totalCount);
                      return (
                        <button
                          key={cell.dateKey}
                          type="button"
                          className={`qj-cal-heatmap-cell level-${level}`}
                          title={formatHeatmapTooltip(cell.dateKey, act)}
                          onClick={() => {
                            onJump(cell.dateKey);
                            setHeatmapOpen(false);
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
