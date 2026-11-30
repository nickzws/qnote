/**
 * 新建 / 编辑日程对话框。支持本地持久化与 CalDAV 双向同步（Mac / 手机日历）。
 */
import { useEffect, useState } from "react";
import { CalendarDays, CalendarPlus, Trash2, X } from "lucide-react";
import {
  buildIcsEvent,
  deleteRemoteEvent,
  eventDateSpan,
  getEventColor,
  isAllDayEvent,
  loadCalDavConfig,
  parseIcsDate,
  pushEvent,
  SCHEDULE_COLOR_PALETTE,
  type RemoteEvent,
} from "../sync";

export interface ScheduleInput {
  title: string;
  startMs: number;
  endMs: number;
  allDay?: boolean;
  color?: string;
  description?: string;
  location?: string;
}

export interface ScheduleDialogResult {
  action: "cancel" | "created" | "updated" | "deleted";
  event?: RemoteEvent;
  input?: ScheduleInput;
  pushResult?: { href: string; etag: string };
  error?: string;
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function toLocalDateInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function toLocalDateTimeInput(ms: number): string {
  const d = new Date(ms);
  return `${toLocalDateInput(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalDateTimeInput(s: string): number {
  const d = new Date(s);
  return isNaN(d.getTime()) ? Date.now() : d.getTime();
}

function nextDayKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(y || 1970, (m || 1) - 1, (d || 1) + 1);
  return toLocalDateInput(dt);
}

function dateKeyToUtcMs(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Date.UTC(y || 1970, (m || 1) - 1, d || 1, 0, 0, 0);
}

export function ScheduleDialog({
  defaultDateKey,
  initialEvent,
  editingEvent,
  onClose,
  onResult,
}: {
  defaultDateKey?: string;
  initialEvent?: RemoteEvent | null;
  editingEvent?: RemoteEvent | null;
  onClose: () => void;
  onResult?: (r: ScheduleDialogResult) => void;
}) {
  const activeEvent = initialEvent ?? editingEvent ?? null;
  const isEdit = Boolean(activeEvent);

  const initialAllDay = activeEvent ? isAllDayEvent(activeEvent) : false;

  const computeInitialDates = () => {
    if (activeEvent) {
      if (initialAllDay) {
        const span = eventDateSpan(activeEvent);
        const fallbackKey = defaultDateKey || toLocalDateInput(new Date());
        return {
          startDate: span?.startKey || fallbackKey,
          endDate: span?.endKey || span?.startKey || fallbackKey,
          startDT: `${span?.startKey || fallbackKey}T09:00`,
          endDT: `${span?.endKey || span?.startKey || fallbackKey}T10:00`,
        };
      }
      const start = parseIcsDate(activeEvent.start || "");
      const end = parseIcsDate(activeEvent.end || "");
      const startMs = start ? start.getTime() : Date.now();
      const endMs =
        end && end.getTime() > startMs ? end.getTime() : startMs + 3_600_000;
      const sDate = new Date(startMs);
      const eDate = new Date(endMs);
      return {
        startDate: toLocalDateInput(sDate),
        endDate: toLocalDateInput(eDate),
        startDT: toLocalDateTimeInput(startMs),
        endDT: toLocalDateTimeInput(endMs),
      };
    }

    let defaultStart: Date;
    if (defaultDateKey) {
      const [y, m, d] = defaultDateKey.split("-").map(Number);
      defaultStart = new Date(y, (m || 1) - 1, d || 1, 9, 0, 0);
    } else {
      const n = new Date();
      defaultStart = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 9, 0, 0);
    }
    const defaultEnd = new Date(defaultStart.getTime() + 3_600_000);
    return {
      startDate: toLocalDateInput(defaultStart),
      endDate: toLocalDateInput(defaultStart),
      startDT: toLocalDateTimeInput(defaultStart.getTime()),
      endDT: toLocalDateTimeInput(defaultEnd.getTime()),
    };
  };

  const initDates = computeInitialDates();

  const [title, setTitle] = useState(activeEvent?.title || "");
  const [allDay, setAllDay] = useState(initialAllDay);
  const [startDateInput, setStartDateInput] = useState(initDates.startDate);
  const [endDateInput, setEndDateInput] = useState(initDates.endDate);
  const [startInput, setStartInput] = useState(initDates.startDT);
  const [endInput, setEndInput] = useState(initDates.endDT);
  const [color, setColor] = useState(
    activeEvent ? getEventColor(activeEvent) : SCHEDULE_COLOR_PALETTE[0].hex,
  );
  const [colorManuallyPicked, setColorManuallyPicked] = useState(isEdit);
  const [description, setDescription] = useState(activeEvent?.description || "");
  const [location, setLocation] = useState(activeEvent?.location || "");
  const [submitting, setSubmitting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // 新建时若未手动选色，根据标题语义自动匹配颜色（如「生日」自动切换为绯红）
  useEffect(() => {
    if (colorManuallyPicked || !title.trim()) return;
    setColor(getEventColor({ uid: "", title, color: null }));
  }, [title, colorManuallyPicked]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const handleToggleAllDay = (checked: boolean) => {
    setAllDay(checked);
    if (checked) {
      const s = startInput.slice(0, 10) || startDateInput;
      const e = endInput.slice(0, 10) || s;
      setStartDateInput(s);
      setEndDateInput(e >= s ? e : s);
    } else {
      const s = startDateInput || toLocalDateInput(new Date());
      const e = endDateInput >= s ? endDateInput : s;
      const sTime = startInput.slice(11, 16) || "09:00";
      const eTime = endInput.slice(11, 16) || "10:00";
      setStartInput(`${s}T${sTime}`);
      setEndInput(`${e}T${eTime}`);
    }
  };

  const submit = async () => {
    if (!title.trim() || submitting) return;
    setSubmitting(true);

    let startMs: number;
    let endMs: number;
    let startStr: string;
    let endStr: string;

    if (allDay) {
      const sKey = startDateInput || toLocalDateInput(new Date());
      const eKey = endDateInput && endDateInput >= sKey ? endDateInput : sKey;
      const exclusiveEndKey = nextDayKey(eKey);
      startMs = dateKeyToUtcMs(sKey);
      endMs = dateKeyToUtcMs(exclusiveEndKey);
      startStr = sKey;
      endStr = exclusiveEndKey;
    } else {
      startMs = fromLocalDateTimeInput(startInput);
      const rawEndMs = fromLocalDateTimeInput(endInput);
      endMs = rawEndMs > startMs ? rawEndMs : startMs + 3_600_000;
      startStr = new Date(startMs).toISOString();
      endStr = new Date(endMs).toISOString();
    }

    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim() || undefined;
    const trimmedLoc = location.trim() || undefined;
    const input: ScheduleInput = {
      title: trimmedTitle,
      startMs,
      endMs,
      allDay,
      color,
      description: trimmedDesc,
      location: trimmedLoc,
    };

    try {
      const uid =
        activeEvent?.uid ||
        `qingji-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const ics = await buildIcsEvent({
        uid,
        title: trimmedTitle,
        startMs,
        endMs,
        description: trimmedDesc,
        location: trimmedLoc,
        color,
        allDay,
      });

      const cfg = loadCalDavConfig();
      let finalHref = activeEvent?.href || "";
      let finalEtag = activeEvent?.etag || null;
      let syncError: string | undefined;

      if (cfg.enabled && cfg.serverUrl) {
        const targetHref = activeEvent?.href || `${uid}.ics`;
        try {
          const [href, etag] = await pushEvent(
            cfg,
            targetHref,
            ics,
            activeEvent?.etag || undefined,
          );
          finalHref = href;
          finalEtag = etag || null;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (msg === "CONFLICT") {
            // 远端版本变化时，以当前编辑为准重试推送，确保双向同步不丢失修改
            try {
              const [href, etag] = await pushEvent(cfg, targetHref, ics);
              finalHref = href;
              finalEtag = etag || null;
            } catch (retryErr) {
              const retryMsg =
                retryErr instanceof Error ? retryErr.message : String(retryErr);
              syncError = `已保存本地修改，但同步到日历失败：${retryMsg}`;
            }
          } else {
            syncError = `已保存${isEdit ? "修改" : "日程"}，但同步到日历失败：${msg}`;
          }
        }
      }

      const event: RemoteEvent = {
        href: finalHref,
        uid,
        title: trimmedTitle,
        start: startStr,
        end: endStr,
        location: trimmedLoc || null,
        description: trimmedDesc || null,
        ics,
        etag: finalEtag,
        lastModified: new Date().toISOString(),
        color,
        allDay,
      };

      onResult?.({
        action: isEdit ? "updated" : "created",
        event,
        input,
        pushResult: finalHref
          ? { href: finalHref, etag: finalEtag || "" }
          : undefined,
        error: syncError,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!activeEvent || submitting) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSubmitting(true);
    let syncError: string | undefined;
    try {
      const cfg = loadCalDavConfig();
      if (cfg.enabled && cfg.serverUrl && activeEvent.href) {
        try {
          await deleteRemoteEvent(cfg, activeEvent.href);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          syncError = `已从本地删除，但同步删除远端日程失败：${msg}`;
        }
      }
      onResult?.({
        action: "deleted",
        event: activeEvent,
        error: syncError,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="qj-schedule-dialog-backdrop" onClick={onClose}>
      <div
        className="qj-schedule-dialog"
        role="dialog"
        aria-label={isEdit ? "编辑日程" : "新建日程"}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qj-schedule-dialog-head">
          <span
            className="qj-schedule-dialog-icon"
            style={{
              background: `color-mix(in oklab, ${color} 14%, transparent)`,
              color,
            }}
          >
            {isEdit ? <CalendarDays size={17} /> : <CalendarPlus size={18} />}
          </span>
          <h3>{isEdit ? "编辑日程" : "新建日程"}</h3>
          <button
            type="button"
            className="qj-schedule-dialog-close"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="qj-schedule-dialog-body">
          <label className="qj-schedule-field">
            <span>标题</span>
            <input
              autoFocus
              type="text"
              placeholder="比如：周会、面试、生日"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void submit()}
            />
          </label>

          <div className="qj-schedule-meta-bar">
            <div className="qj-schedule-colors" role="radiogroup" aria-label="日程颜色">
              {SCHEDULE_COLOR_PALETTE.map((swatch) => {
                const active = color.toLowerCase() === swatch.hex.toLowerCase();
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={swatch.label}
                    title={swatch.label}
                    className={"qj-schedule-color-dot" + (active ? " is-active" : "")}
                    style={{ background: swatch.hex }}
                    onClick={() => {
                      setColor(swatch.hex);
                      setColorManuallyPicked(true);
                    }}
                  />
                );
              })}
            </div>
            <label className="qj-schedule-allday-toggle">
              <input
                type="checkbox"
                checked={allDay}
                onChange={(e) => handleToggleAllDay(e.target.checked)}
              />
              <span>全天</span>
            </label>
          </div>

          <div className="qj-schedule-row">
            {allDay ? (
              <>
                <label className="qj-schedule-field">
                  <span>开始日期</span>
                  <input
                    type="date"
                    value={startDateInput}
                    onChange={(e) => {
                      const v = e.target.value;
                      setStartDateInput(v);
                      if (endDateInput < v) setEndDateInput(v);
                    }}
                  />
                </label>
                <label className="qj-schedule-field">
                  <span>结束日期</span>
                  <input
                    type="date"
                    min={startDateInput}
                    value={endDateInput}
                    onChange={(e) => setEndDateInput(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <label className="qj-schedule-field">
                  <span>开始</span>
                  <input
                    type="datetime-local"
                    value={startInput}
                    onChange={(e) => setStartInput(e.target.value)}
                  />
                </label>
                <label className="qj-schedule-field">
                  <span>结束</span>
                  <input
                    type="datetime-local"
                    value={endInput}
                    onChange={(e) => setEndInput(e.target.value)}
                  />
                </label>
              </>
            )}
          </div>

          <label className="qj-schedule-field">
            <span>地点（可选）</span>
            <input
              type="text"
              placeholder="会议室 / 线上链接"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>

          <label className="qj-schedule-field">
            <span>描述（可选）</span>
            <textarea
              rows={3}
              placeholder="议程、注意事项…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>

        <div className="qj-schedule-dialog-foot">
          {isEdit && (
            <button
              type="button"
              className={
                "qj-settings-btn qj-schedule-delete-btn" +
                (confirmDelete ? " is-confirm" : "")
              }
              disabled={submitting}
              onClick={() => void handleDelete()}
            >
              <Trash2 size={13} />
              <span>{confirmDelete ? "确认删除？" : "删除"}</span>
            </button>
          )}
          <div className="qj-schedule-foot-right">
            <button
              type="button"
              className="qj-settings-btn"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className="qj-settings-btn is-primary"
              disabled={!title.trim() || submitting}
              onClick={() => void submit()}
            >
              {submitting
                ? isEdit
                  ? "保存中…"
                  : "创建中…"
                : isEdit
                  ? "保存修改"
                  : "创建日程"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
