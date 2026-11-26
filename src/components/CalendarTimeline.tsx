import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronRight } from "lucide-react";
import { parseDateKey, type CalendarDayActivity } from "../calendarHeatmap";

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatTodayKey(): string {
  const now = new Date();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${m}-${d}`;
}

type MonthGroup = {
  monthKey: string;
  label: string;
  activeDays: number;
  total: number;
  days: CalendarDayActivity[];
};

/** 日历页左侧时间轴：只列出有记录的日期，点击定位，滚动联动高亮。 */
export function CalendarTimeline({
  days,
  activeDate,
  onJump,
}: {
  days: CalendarDayActivity[];
  activeDate: string | null;
  onJump: (dateKey: string) => void;
}) {
  const todayKey = useMemo(formatTodayKey, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const months = useMemo<MonthGroup[]>(() => {
    const sorted = [...days].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
    const groups: MonthGroup[] = [];
    let current: MonthGroup | null = null;
    for (const day of sorted) {
      const monthKey = day.dateKey.slice(0, 7);
      if (!current || current.monthKey !== monthKey) {
        const date = parseDateKey(`${monthKey}-01`);
        current = {
          monthKey,
          label: `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`,
          activeDays: 0,
          total: 0,
          days: [],
        };
        groups.push(current);
      }
      current.days.push(day);
      current.activeDays += 1;
      current.total += day.totalCount;
    }
    return groups;
  }, [days]);

  const totalDays = months.reduce((sum, m) => sum + m.activeDays, 0);
  const totalItems = months.reduce((sum, m) => sum + m.total, 0);

  // 当前可视日期所在的月份自动展开，并把该日期滚入视野
  useEffect(() => {
    if (!activeDate) return;
    const monthKey = activeDate.slice(0, 7);
    setCollapsed((prev) =>
      prev[monthKey] === false ? prev : { ...prev, [monthKey]: false },
    );
    const frame = requestAnimationFrame(() => {
      const el = scrollRef.current?.querySelector(
        `[data-tl-date="${CSS.escape(activeDate)}"]`,
      );
      el?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeDate]);

  const isCollapsed = (monthKey: string, index: number) =>
    collapsed[monthKey] ?? index > 0;

  return (
    <div className="qj-cal-tl">
      <div className="qj-cal-tl-head">
        <span className="qj-cal-tl-title">
          <CalendarDays size={13} />
          时间轴
        </span>
        <button
          type="button"
          className="qj-cal-tl-today-btn"
          onClick={() => onJump(todayKey)}
        >
          今天
        </button>
      </div>
      <div className="qj-cal-tl-meta">
        {months.length === 0
          ? "暂无记录"
          : `${totalDays} 天有记录 · ${totalItems} 条内容`}
      </div>
      <div ref={scrollRef} className="qj-cal-tl-scroll">
        {months.map((month, index) => {
          const collapsedNow = isCollapsed(month.monthKey, index);
          return (
            <section key={month.monthKey} className="qj-cal-tl-month">
              <button
                type="button"
                className="qj-cal-tl-month-head"
                aria-expanded={!collapsedNow}
                onClick={() =>
                  setCollapsed((prev) => ({
                    ...prev,
                    [month.monthKey]: !collapsedNow,
                  }))
                }
              >
                {collapsedNow ? (
                  <ChevronRight size={12} />
                ) : (
                  <ChevronDown size={12} />
                )}
                <span className="qj-cal-tl-month-label">{month.label}</span>
                <span className="qj-cal-tl-month-count">
                  {month.activeDays} 天
                </span>
              </button>
              {!collapsedNow && (
                <div className="qj-cal-tl-days">
                  {month.days.map((day) => {
                    const date = parseDateKey(day.dateKey);
                    const isToday = day.dateKey === todayKey;
                    const isActive = day.dateKey === activeDate;
                    return (
                      <button
                        key={day.dateKey}
                        type="button"
                        data-tl-date={day.dateKey}
                        className={
                          "qj-cal-tl-day" +
                          (isActive ? " active" : "") +
                          (isToday ? " today" : "")
                        }
                        onClick={() => onJump(day.dateKey)}
                      >
                        <span className="qj-cal-tl-dot" aria-hidden="true" />
                        <span className="qj-cal-tl-daynum">
                          {date.getDate()}日
                        </span>
                        <span className="qj-cal-tl-week">
                          {WEEKDAYS[date.getDay()]}
                        </span>
                        {isToday && (
                          <span className="qj-cal-tl-badge">今天</span>
                        )}
                        <span className="qj-cal-tl-counts">
                          {day.noteCount > 0 && (
                            <em className="note" title={`${day.noteCount} 篇笔记`}>
                              笔 {day.noteCount}
                            </em>
                          )}
                          {day.suijiCount > 0 && (
                            <em
                              className="suiji"
                              title={`${day.suijiCount} 条闪念`}
                            >
                              闪 {day.suijiCount}
                            </em>
                          )}
                          {day.taskCount > 0 && (
                            <em
                              className="task"
                              title={`${day.taskCount} 项任务`}
                            >
                              任 {day.taskCount}
                            </em>
                          )}
                          {day.totalCount === 0 && (
                            <em className="empty">无记录</em>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
