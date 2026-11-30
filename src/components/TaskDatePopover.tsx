import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { buildMonthGrid } from "../libraryViews";
import {
  composeTaskDate,
  datePart,
  timePart,
  todayKey,
  type TaskDates,
} from "../taskDates";

type AnchorRect = Pick<DOMRect, "top" | "bottom" | "left">;

function monthOf(key: string, fallback: string): { year: number; month: number } {
  const source = key || fallback;
  return {
    year: Number(source.slice(0, 4)),
    month: Number(source.slice(5, 7)) - 1,
  };
}

function formatSlotValue(key: string | null, today: string): string {
  if (!key) return "未设置";
  const date = datePart(key);
  const time = timePart(key);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const todayYear = Number(today.slice(0, 4));
  const text = `${year === todayYear ? "" : `${year}年`}${month}月${day}日`;
  return time ? `${text} ${time}` : text;
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) =>
  String(i).padStart(2, "0"),
);

type Field = "start" | "due";

function fieldKey(field: Field): "startDate" | "dueDate" {
  return field === "start" ? "startDate" : "dueDate";
}

/**
 * 任务日期选择浮层：开始与截止两个槽位，自定义月历，
 * 不使用原生日期控件。选择后立即回调，点「完成」或外部关闭。
 */
export function TaskDatePopover({
  anchorRect,
  dates,
  onChange,
  onClose,
}: {
  anchorRect: AnchorRect;
  dates: TaskDates;
  onChange: (dates: TaskDates) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const today = useMemo(() => todayKey(), []);
  const [active, setActive] = useState<Field>("due");
  const [view, setView] = useState(() =>
    monthOf(dates.dueDate || dates.startDate || today, today),
  );
  const [panelHeight, setPanelHeight] = useState(356);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current) return;
      if (panelRef.current.contains(event.target as Node)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  useLayoutEffect(() => {
    const measured = panelRef.current?.getBoundingClientRect().height;
    if (measured && measured > 0) setPanelHeight(measured);
  }, []);

  const width = 284;
  const margin = 12;
  const left = Math.max(
    margin,
    Math.min(anchorRect.left, window.innerWidth - width - margin),
  );
  const below = anchorRect.bottom + 8;
  const top =
    below + panelHeight + margin <= window.innerHeight
      ? below
      : Math.max(margin, anchorRect.top - panelHeight - 8);

  const cells = useMemo(
    () => buildMonthGrid(view.year, view.month),
    [view.year, view.month],
  );
  const weekdays = ["一", "二", "三", "四", "五", "六", "日"];

  const selectField = (field: Field) => {
    setActive(field);
    const key = dates[fieldKey(field)];
    if (key) setView(monthOf(key, today));
  };

  const updateField = (field: Field, value: string | null) => {
    const next = { ...dates };
    if (field === "start") next.startDate = value;
    else next.dueDate = value;
    onChange(next);
  };

  // 换日期时保留已选时刻，避免选完时间再点日期就丢掉
  const withCurrentTime = (dateKey: string): string => {
    const current = dates[fieldKey(active)];
    return current ? composeTaskDate(dateKey, timePart(current)) : dateKey;
  };

  const pickDay = (dateKey: string) => {
    updateField(active, withCurrentTime(dateKey));
    setView(monthOf(dateKey, today));
  };

  const quickPick = (offset: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    const key = todayKey(date);
    updateField(active, withCurrentTime(key));
    setView(monthOf(key, today));
  };

  const activeValue = dates[fieldKey(active)];
  const activeTime = timePart(activeValue);
  const setActiveTime = (hour: string, minute: string) => {
    if (!activeValue) return;
    const key = datePart(activeValue);
    if (!hour) {
      updateField(active, key);
      return;
    }
    updateField(active, composeTaskDate(key, `${hour}:${minute}`));
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(view.year, view.month + delta, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  };

  const renderSlot = (field: Field, label: string) => {
    const value = dates[fieldKey(field)];
    return (
      <div
        className={
          "qj-task-date-slot" + (active === field ? " active" : "")
        }
        role="button"
        tabIndex={0}
        aria-pressed={active === field}
        onClick={() => selectField(field)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectField(field);
          }
        }}
      >
        <span className="qj-task-date-slot-label">{label}</span>
        <span
          className={
            "qj-task-date-slot-value" + (value ? "" : " is-empty")
          }
        >
          {formatSlotValue(value, today)}
        </span>
        {value && (
          <button
            type="button"
            className="qj-task-date-slot-clear"
            aria-label={`清除${label}日期`}
            title={`清除${label}日期`}
            onClick={(event) => {
              event.stopPropagation();
              updateField(field, null);
            }}
          >
            <X size={11} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div
      ref={panelRef}
      className="qj-task-date-popover"
      role="dialog"
      aria-modal="true"
      aria-label="设置任务日期"
      style={{ left, top, width }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="qj-task-date-slots">
        {renderSlot("start", "开始")}
        {renderSlot("due", "截止")}
      </div>

      <div
        className={
          "qj-task-date-time" + (activeValue ? "" : " is-disabled")
        }
      >
        <span className="qj-task-date-time-label">时间</span>
        <select
          aria-label={`${active === "start" ? "开始" : "截止"}小时`}
          value={activeTime ? activeTime.slice(0, 2) : ""}
          disabled={!activeValue}
          onChange={(event) =>
            setActiveTime(
              event.target.value,
              activeTime ? activeTime.slice(3, 5) : "00",
            )
          }
        >
          <option value="">全天</option>
          {HOURS.map((hour) => (
            <option key={hour} value={hour}>
              {hour}
            </option>
          ))}
        </select>
        <span className="qj-task-date-time-colon">:</span>
        <select
          aria-label={`${active === "start" ? "开始" : "截止"}分钟`}
          value={activeTime ? activeTime.slice(3, 5) : "00"}
          disabled={!activeTime}
          onChange={(event) =>
            setActiveTime(activeTime.slice(0, 2), event.target.value)
          }
        >
          {MINUTES.map((minute) => (
            <option key={minute} value={minute}>
              {minute}
            </option>
          ))}
        </select>
        <span className="qj-task-date-time-hint">
          {activeValue ? "可只设日期" : "先选日期"}
        </span>
      </div>

      <div className="qj-task-date-cal-head">
        <button
          type="button"
          className="qj-task-date-nav"
          aria-label="上个月"
          onClick={() => shiftMonth(-1)}
        >
          <ChevronLeft size={14} />
        </button>
        <span className="qj-task-date-cal-title">
          {view.year}年{view.month + 1}月
        </span>
        <button
          type="button"
          className="qj-task-date-nav"
          aria-label="下个月"
          onClick={() => shiftMonth(1)}
        >
          <ChevronRight size={14} />
        </button>
      </div>

      <div className="qj-task-date-weekdays" aria-hidden="true">
        {weekdays.map((day) => (
          <span key={day}>{day}</span>
        ))}
      </div>

      <div className="qj-task-date-grid">
        {cells.map((cell) => {
          const classes = ["qj-task-date-day"];
          const startDay = datePart(dates.startDate);
          const dueDay = datePart(dates.dueDate);
          if (!cell.inMonth) classes.push("is-outside");
          if (cell.dateKey === today) classes.push("is-today");
          if (cell.dateKey === startDay) classes.push("is-start");
          if (cell.dateKey === dueDay) classes.push("is-due");
          if (
            (active === "start" && cell.dateKey === startDay) ||
            (active === "due" && cell.dateKey === dueDay)
          ) {
            classes.push("is-selected");
          }
          return (
            <button
              key={cell.dateKey}
              type="button"
              className={classes.join(" ")}
              aria-label={cell.dateKey}
              aria-pressed={cell.dateKey === datePart(activeValue)}
              onClick={() => pickDay(cell.dateKey)}
            >
              {cell.date.getDate()}
            </button>
          );
        })}
      </div>

      <div className="qj-task-date-actions">
        <button type="button" onClick={() => quickPick(0)}>
          今天
        </button>
        <button type="button" onClick={() => quickPick(1)}>
          明天
        </button>
        <span className="qj-task-date-actions-fill" />
        <button
          type="button"
          className="qj-task-date-done"
          onClick={onClose}
        >
          完成
        </button>
      </div>
    </div>
  );
}
