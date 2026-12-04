import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FileText,
  MapPin,
  Pencil,
  Plus,
  Sparkles,
  Sun,
} from "lucide-react";
import { SwipeDeleteRow } from "../android/SwipeDeleteRow";
import {
  deleteRemoteEvent,
  eventDateKey,
  eventDateSpan,
  eventOverlapsRange,
  expandEventDateKeys,
  formatEventTime,
  formatShortSpanLabel,
  getEventColor,
  loadCachedRemoteEvents,
  loadCalDavConfig,
  pullRemoteEvents,
  saveCachedRemoteEvents,
  type RemoteEvent,
} from "../sync";
import {
  ScheduleDialog,
  type ScheduleDialogResult,
} from "./ScheduleDialog";
import {
  DAILY_NOTES_FOLDER,
  extractDailyNoteDateKey,
  extractDailyNotePreview,
  extractNoteTasks,
  formatDailyNoteTarget,
  invalidateTaskIndex,
  mapWithLimit,
  toggleTaskInContent,
  type DailyNotePreviewLine,
  type DailyReportBlock,
  type LibraryTaskItem,
} from "../libraryViews";
import {
  computeHeatmapLevel,
  parseDateKey,
  type CalendarDayActivity,
} from "../calendarHeatmap";
import {
  loadAllSuijiDays,
  stripInlineSuijiTags,
  type SuijiDayGroup,
} from "../suiji";
import {
  advanceOrCompleteReviewItem,
  getDueReviewItemsForDate,
  loadReviewSchedule,
  type ReviewScheduleItem,
} from "../reviewSchedule";
import { listNotes, readNote, writeAndroidNote } from "../storage";
import {
  loadLocalEventsCache,
  loadSyncedCalendarEvents,
  saveSyncedCalendarEvents,
} from "../calendarEventsStore";
import { enqueueNoteSync } from "../syncStatus";
import { isTaskLibraryNote } from "../taskDates";
import type { Note } from "../types";
import { SidebarExpandButton } from "./SidebarExpandButton";

const WEEKDAY_NAMES = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

function suijiReportLine(content: string): string {
  for (const raw of content.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(?:#[^\s#]+(?:\s+|$))+$/.test(trimmed)) continue;
    const clean = stripInlineSuijiTags(
      trimmed.replace(/^[-*+]\s+\[[ xX]\]\s+/, "").replace(/^>\s*/, ""),
    );
    if (clean) return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
  }
  return "";
}

function relativeDayLabel(dateKey: string, todayKey: string): string {
  if (dateKey === todayKey) return "今天 · Daily Hub";
  const target = parseDateKey(dateKey);
  const today = parseDateKey(todayKey);
  const diffDays = Math.round(
    (target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000),
  );
  if (diffDays === -1) return "昨天 · Daily Hub";
  if (diffDays === 1) return "明天 · Daily Hub";
  if (diffDays < 0) return `${Math.abs(diffDays)} 天前 · Daily Hub`;
  return `${diffDays} 天后 · Daily Hub`;
}

function formatFullChineseDate(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  return `${dt.getFullYear()}年${dt.getMonth() + 1}月${dt.getDate()}日 ${WEEKDAY_NAMES[dt.getDay()]}`;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + deltaDays);
  return formatDailyNoteTarget(dt).dateKey;
}

function taskSourceLabel(task: LibraryTaskItem, dailyDateKey: string | null): string {
  if (dailyDateKey) return `${dailyDateKey}`;
  if (isTaskLibraryNote(task.note)) {
    return task.note.name === "Inbox" || task.note.name === "收件箱"
      ? "收件箱"
      : task.note.name;
  }
  return task.note.name;
}

function monthRangeKeys(dateKey: string): { startKey: string; endKey: string } {
  const dt = parseDateKey(dateKey);
  const y = dt.getFullYear();
  const m = dt.getMonth();
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const lastDay = new Date(y, m + 1, 0).getDate();
  return {
    startKey: `${y}-${pad2(m + 1)}-01`,
    endKey: `${y}-${pad2(m + 1)}-${pad2(lastDay)}`,
  };
}

type ScheduleRange = "day" | "3d" | "7d" | "month";
type MobileCalendarView = "day" | "week" | "month";

const MOBILE_CAL_VIEW_OPTIONS: { id: MobileCalendarView; label: string }[] = [
  { id: "day", label: "日" },
  { id: "week", label: "周" },
  { id: "month", label: "月" },
];

const SCHEDULE_RANGE_OPTIONS: { id: ScheduleRange; label: string }[] = [
  { id: "day", label: "当天" },
  { id: "3d", label: "近3天" },
  { id: "7d", label: "近7天" },
  { id: "month", label: "本月" },
];

type DailyNoteEntry = {
  note: Note;
  preview: DailyNotePreviewLine[];
};

export function CalendarPane({
  root,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenNote,
  onOpenSuijiDate,
  onOpenOrCreateDaily,
  onQuickCreateTask,
  onGenerateDailyReport,
  onOpenOrCreateMeetingNote,
  eventNoteMap = {},
  onActivityChange,
  onEventsChange,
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
  onGenerateDailyReport?: (
    dateKey: string,
    blocks: DailyReportBlock[],
  ) => void | Promise<void>;
  onOpenOrCreateMeetingNote?: (
    event: RemoteEvent,
    dateKey: string,
  ) => void | Promise<void>;
  eventNoteMap?: Record<string, string>;
  onActivityChange?: (days: CalendarDayActivity[]) => void;
  onEventsChange?: (events: RemoteEvent[]) => void;
  onActiveDateChange?: (dateKey: string | null) => void;
  externalJump?: { dateKey: string; seq: number } | null;
}) {
  const todayKey = useMemo(() => formatDailyNoteTarget(new Date()).dateKey, []);
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [loading, setLoading] = useState(true);
  const [allNotes, setAllNotes] = useState<Note[]>([]);
  const [dailyNotesByDate, setDailyNotesByDate] = useState<
    Map<string, DailyNoteEntry>
  >(() => new Map());
  const [tasksByDate, setTasksByDate] = useState<
    Map<string, LibraryTaskItem[]>
  >(() => new Map());
  const [suijiByDate, setSuijiByDate] = useState<Map<string, SuijiDayGroup>>(
    () => new Map(),
  );
  const [remoteEvents, setRemoteEvents] = useState<RemoteEvent[]>(() =>
    loadCachedRemoteEvents(),
  );
  const [localEvents, setLocalEvents] = useState<RemoteEvent[]>(() =>
    loadLocalEventsCache(root),
  );
  const syncedDeletedRef = useRef<Record<string, number>>({});
  const [reviewItems, setReviewItems] = useState<ReviewScheduleItem[]>(() =>
    loadReviewSchedule(root),
  );
  useEffect(() => {
    setReviewItems(loadReviewSchedule(root));
    const onChange = () => setReviewItems(loadReviewSchedule(root));
    window.addEventListener("qingji:review-schedule-change", onChange);
    return () =>
      window.removeEventListener("qingji:review-schedule-change", onChange);
  }, [root]);
  const dayReviewItems = useMemo(
    () => getDueReviewItemsForDate(reviewItems, selectedDate, todayKey),
    [reviewItems, selectedDate, todayKey],
  );
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<RemoteEvent | null>(null);
  const [scheduleRange, setScheduleRange] = useState<ScheduleRange>("day");
  const [scheduleError, setScheduleError] = useState("");
  const [togglingTaskId, setTogglingTaskId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [mobileCalView, setMobileCalView] = useState<MobileCalendarView>("month");
  const [mobileCalCollapsed, setMobileCalCollapsed] = useState(false);
  const mobileCalTouchRef = useRef<{ y: number; x: number } | null>(null);

  const switchMobileCalView = useCallback((view: MobileCalendarView) => {
    setMobileCalView(view);
    if (view === "day") {
      setMobileCalCollapsed(true);
      setScheduleRange("day");
    } else if (view === "week") {
      setMobileCalCollapsed(true);
      setScheduleRange("7d");
    } else {
      setMobileCalCollapsed(false);
      setScheduleRange("day");
    }
  }, []);

  useEffect(() => {
    if (!android) return;
    const win = window as unknown as {
      __qnoteCalendarCloseOverlay?: () => boolean;
    };
    win.__qnoteCalendarCloseOverlay = () => {
      if (scheduleOpen) {
        setScheduleOpen(false);
        setEditingEvent(null);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__qnoteCalendarCloseOverlay;
    };
  }, [android, scheduleOpen]);
  const [mobileMonth, setMobileMonth] = useState<{ year: number; month: number }>(
    () => {
      const d = parseDateKey(todayKey);
      return { year: d.getFullYear(), month: d.getMonth() };
    },
  );

  // 收起月历时展示当前选中日期所在的「单周条」（周一至周日）
  const mobileWeekCells = useMemo(() => {
    const selected = parseDateKey(selectedDate);
    const offsetFromMon = (selected.getDay() + 6) % 7;
    const monday = new Date(selected);
    monday.setDate(selected.getDate() - offsetFromMon);
    const pad2 = (n: number) => String(n).padStart(2, "0");
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return {
        day: d.getDate(),
        dateKey: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
      };
    });
  }, [selectedDate]);

  // 选中日期跨月时同步移动端月历视图
  useEffect(() => {
    const d = parseDateKey(selectedDate);
    setMobileMonth((prev) =>
      prev.year === d.getFullYear() && prev.month === d.getMonth()
        ? prev
        : { year: d.getFullYear(), month: d.getMonth() },
    );
  }, [selectedDate]);

  const activeDateSet = useMemo(() => {
    const keys = new Set<string>();
    dailyNotesByDate.forEach((_, k) => keys.add(k));
    tasksByDate.forEach((_, k) => keys.add(k));
    suijiByDate.forEach((_, k) => keys.add(k));
    remoteEvents.forEach((ev) => {
      expandEventDateKeys(ev).forEach((k) => keys.add(k));
    });
    localEvents.forEach((ev) => {
      expandEventDateKeys(ev).forEach((k) => keys.add(k));
    });
    return keys;
  }, [dailyNotesByDate, tasksByDate, suijiByDate, remoteEvents, localEvents]);

  const mobileCalendarCells = useMemo(() => {
    const { year, month } = mobileMonth;
    const firstDay = new Date(year, month, 1);
    // 周一为第一列（0 = 周一, 6 = 周日）
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: (null | { day: number; dateKey: string })[] = [];
    for (let i = 0; i < startOffset; i++) cells.push(null);
    const pad2 = (n: number) => String(n).padStart(2, "0");
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        dateKey: `${year}-${pad2(month + 1)}-${pad2(d)}`,
      });
    }
    return cells;
  }, [mobileMonth]);

  const shiftMobileMonth = (delta: number) => {
    setMobileMonth((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  // Sync external date selection from left sidebar mini-calendar
  useEffect(() => {
    if (!externalJump?.dateKey) return;
    setSelectedDate(externalJump.dateKey);
  }, [externalJump?.dateKey, externalJump?.seq]);

  // Notify left sidebar whenever selectedDate changes
  useEffect(() => {
    onActiveDateChange?.(selectedDate);
  }, [selectedDate, onActiveDateChange]);

  // Reload synced calendar events when library root or sync state changes
  useEffect(() => {
    let cancelled = false;
    setLocalEvents(loadLocalEventsCache(root));
    void loadSyncedCalendarEvents(android, root).then((doc) => {
      if (cancelled) return;
      syncedDeletedRef.current = doc.deleted;
      setLocalEvents(doc.events);
    });
    return () => {
      cancelled = true;
    };
  }, [root, android, reloadTick]);

  // Refresh calendar hub after WebDAV/S3 sync completes
  useEffect(() => {
    const onSyncCompleted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ root?: string }>).detail;
      if (detail?.root && detail.root !== root) return;
      setReloadTick((t) => t + 1);
    };
    window.addEventListener("qingji-sync-completed", onSyncCompleted);
    return () => {
      window.removeEventListener("qingji-sync-completed", onSyncCompleted);
    };
  }, [root]);

  // Load notes, daily note previews, tasks, and Suiji entries
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const [notes, suijiGroups] = await Promise.all([
          listNotes(android, root).catch(() => [] as Note[]),
          loadAllSuijiDays(android, root).catch(() => [] as SuijiDayGroup[]),
        ]);
        if (cancelled) return;
        setAllNotes(notes);

        const suijiMap = new Map<string, SuijiDayGroup>();
        for (const group of suijiGroups) {
          if (group.entries.length > 0) suijiMap.set(group.date, group);
        }
        setSuijiByDate(suijiMap);

        const dailyMap = new Map<string, DailyNoteEntry>();
        const taskMap = new Map<string, LibraryTaskItem[]>();
        const addTask = (dateKey: string, task: LibraryTaskItem) => {
          const list = taskMap.get(dateKey) || [];
          list.push(task);
          taskMap.set(dateKey, list);
        };

        await mapWithLimit(notes, 6, async (note) => {
          const dailyKey = extractDailyNoteDateKey(note);
          try {
            const data = await readNote(android, root, note.path);
            if (cancelled) return;
            if (dailyKey) {
              // Prefer 每日笔记/ over legacy folders if duplicates exist
              const existing = dailyMap.get(dailyKey);
              if (
                !existing ||
                note.folder === DAILY_NOTES_FOLDER
              ) {
                dailyMap.set(dailyKey, {
                  note,
                  preview: extractDailyNotePreview(data.content, note.format, 6),
                });
              }
            }
            const tasks = extractNoteTasks(note, data.content);
            for (const task of tasks) {
              const dueDay = task.dueDate?.slice(0, 10);
              const startDay = task.startDate?.slice(0, 10);
              if (dueDay) {
                addTask(dueDay, task);
              } else if (startDay) {
                addTask(startDay, task);
              } else if (dailyKey) {
                addTask(dailyKey, { ...task, source: "diary", dateKey: dailyKey });
              }
            }
          } catch {
            // Skip unreadable notes
          }
        });

        if (cancelled) return;
        setDailyNotesByDate(dailyMap);
        setTasksByDate(taskMap);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, android, reloadTick]);

  // Pull CalDAV remote events if configured
  useEffect(() => {
    const cfg = loadCalDavConfig();
    if (!cfg || !cfg.enabled) return;
    let cancelled = false;
    void pullRemoteEvents(cfg)
      .then((list) => {
        if (!cancelled) setRemoteEvents(list);
      })
      .catch(() => {
        // Keep cached remote events
      });
    return () => {
      cancelled = true;
    };
  }, [root]);

  const allEvents = useMemo(() => {
    const byUid = new Map<string, RemoteEvent>();
    for (const ev of remoteEvents) byUid.set(ev.uid, ev);
    for (const ev of localEvents) byUid.set(ev.uid, ev);
    return Array.from(byUid.values()).sort((a, b) =>
      (a.start || "").localeCompare(b.start || ""),
    );
  }, [remoteEvents, localEvents]);

  useEffect(() => {
    onEventsChange?.(allEvents);
  }, [allEvents, onEventsChange]);

  // Report per-day activity statistics to left sidebar mini-calendar & year heatmap
  useEffect(() => {
    if (!onActivityChange) return;
    const keys = new Set<string>();
    dailyNotesByDate.forEach((_, k) => keys.add(k));
    tasksByDate.forEach((_, k) => keys.add(k));
    suijiByDate.forEach((_, k) => keys.add(k));
    const scheduleCountByDate = new Map<string, number>();
    allEvents.forEach((ev) => {
      for (const k of expandEventDateKeys(ev)) {
        keys.add(k);
        scheduleCountByDate.set(k, (scheduleCountByDate.get(k) || 0) + 1);
      }
    });

    const days: CalendarDayActivity[] = [];
    for (const dateKey of keys) {
      const noteCount = dailyNotesByDate.has(dateKey) ? 1 : 0;
      const taskCount = tasksByDate.get(dateKey)?.length ?? 0;
      const suijiCount = suijiByDate.get(dateKey)?.entries.length ?? 0;
      const scheduleCount = scheduleCountByDate.get(dateKey) ?? 0;
      const totalCount = noteCount + taskCount + suijiCount + scheduleCount;
      if (totalCount > 0) {
        days.push({
          dateKey,
          noteCount,
          taskCount,
          suijiCount,
          scheduleCount,
          totalCount,
          level: computeHeatmapLevel(totalCount),
        });
      }
    }
    onActivityChange(days);
  }, [dailyNotesByDate, tasksByDate, suijiByDate, allEvents, onActivityChange]);

  const scheduleWindow = useMemo(() => {
    if (scheduleRange === "day") {
      return { startKey: selectedDate, endKey: selectedDate };
    }
    if (scheduleRange === "3d") {
      return { startKey: selectedDate, endKey: shiftDateKey(selectedDate, 2) };
    }
    if (scheduleRange === "7d") {
      return { startKey: selectedDate, endKey: shiftDateKey(selectedDate, 6) };
    }
    return monthRangeKeys(selectedDate);
  }, [scheduleRange, selectedDate]);

  const visibleEvents = useMemo(
    () =>
      allEvents.filter((ev) =>
        eventOverlapsRange(ev, scheduleWindow.startKey, scheduleWindow.endKey),
      ),
    [allEvents, scheduleWindow],
  );

  const dayTasks = useMemo(
    () => tasksByDate.get(selectedDate) || [],
    [tasksByDate, selectedDate],
  );

  const dayDailyNote = dailyNotesByDate.get(selectedDate);
  const daySuiji = suijiByDate.get(selectedDate);

  const persistLocalEvents = useCallback(
    (nextLocal: RemoteEvent[]) => {
      setLocalEvents(nextLocal);
      void saveSyncedCalendarEvents(android, root, {
        format: "qingji-calendar-events",
        version: 1,
        events: nextLocal,
        deleted: syncedDeletedRef.current,
      }).catch(() => {});
    },
    [android, root],
  );

  const handleDeleteEvent = (uid: string) => {
    const target = allEvents.find((ev) => ev.uid === uid);
    syncedDeletedRef.current = {
      ...syncedDeletedRef.current,
      [uid]: Date.now(),
    };
    const nextLocal = localEvents.filter((ev) => ev.uid !== uid);
    persistLocalEvents(nextLocal);
    const nextRemote = remoteEvents.filter((ev) => ev.uid !== uid);
    if (nextRemote.length !== remoteEvents.length) {
      setRemoteEvents(nextRemote);
      saveCachedRemoteEvents(nextRemote);
    }
    const cfg = loadCalDavConfig();
    if (cfg.enabled && cfg.serverUrl && target?.href) {
      void deleteRemoteEvent(cfg, target.href).catch(() => {});
    }
  };

  const handleScheduleResult = (result: ScheduleDialogResult) => {
    setScheduleOpen(false);
    setEditingEvent(null);
    setScheduleError(result.error || "");

    if (result.action === "cancel" || !result.event) return;
    const ev = result.event;

    if (result.action === "deleted") {
      syncedDeletedRef.current = {
        ...syncedDeletedRef.current,
        [ev.uid]: Date.now(),
      };
      const nextLocal = localEvents.filter((item) => item.uid !== ev.uid);
      persistLocalEvents(nextLocal);
      const nextRemote = remoteEvents.filter((item) => item.uid !== ev.uid);
      if (nextRemote.length !== remoteEvents.length) {
        setRemoteEvents(nextRemote);
        saveCachedRemoteEvents(nextRemote);
      }
      return;
    }

    if (result.action === "updated") {
      if (syncedDeletedRef.current[ev.uid]) {
        const nextDeleted = { ...syncedDeletedRef.current };
        delete nextDeleted[ev.uid];
        syncedDeletedRef.current = nextDeleted;
      }
      const hasLocal = localEvents.some((item) => item.uid === ev.uid);
      const hasRemote = remoteEvents.some((item) => item.uid === ev.uid);
      if (hasLocal || !hasRemote || result.error) {
        const nextLocal = hasLocal
          ? localEvents.map((item) => (item.uid === ev.uid ? ev : item))
          : [...localEvents, ev];
        persistLocalEvents(nextLocal);
      }
      if (hasRemote || ev.href) {
        const nextRemote = hasRemote
          ? remoteEvents.map((item) => (item.uid === ev.uid ? ev : item))
          : [...remoteEvents, ev];
        setRemoteEvents(nextRemote);
        saveCachedRemoteEvents(nextRemote);
      }
      const nextDateKey = eventDateKey(ev);
      if (nextDateKey) setSelectedDate(nextDateKey);
      return;
    }

    if (result.action === "created") {
      if (syncedDeletedRef.current[ev.uid]) {
        const nextDeleted = { ...syncedDeletedRef.current };
        delete nextDeleted[ev.uid];
        syncedDeletedRef.current = nextDeleted;
      }
      const nextLocal = [...localEvents, ev];
      persistLocalEvents(nextLocal);
      if (ev.href) {
        const nextRemote = [
          ...remoteEvents.filter((item) => item.uid !== ev.uid),
          ev,
        ];
        setRemoteEvents(nextRemote);
        saveCachedRemoteEvents(nextRemote);
      }
      const dateKey = eventDateKey(ev);
      if (dateKey) setSelectedDate(dateKey);
    }
  };

  const handleToggleTask = useCallback(
    async (task: LibraryTaskItem) => {
      if (togglingTaskId === task.id) return;
      setTogglingTaskId(task.id);
      try {
        const data = await readNote(android, root, task.note.path);
        const updated = toggleTaskInContent(task.note, data.content, task.index);
        if (updated === null) return;
        let nextRevision = data.revision;
        if (android) {
          await writeAndroidNote(root, task.note.path, updated);
        } else {
          nextRevision = await invoke<string>("save_note", {
            root,
            path: task.note.path,
            content: updated,
            expectedRevision: data.revision,
          });
        }
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("qingji:local-note-saved", {
              detail: {
                root,
                path: task.note.path,
                content: updated,
                revision: nextRevision,
              },
            }),
          );
        }
        invalidateTaskIndex();
        enqueueNoteSync(android, root, task.note.path);
        setReloadTick((t) => t + 1);
      } catch {
        // Ignore transient write errors
      } finally {
        setTogglingTaskId(null);
      }
    },
    [android, root, togglingTaskId],
  );

  const handleOpenDaily = () => {
    void onOpenOrCreateDaily(parseDateKey(selectedDate), dayDailyNote?.note);
  };

  const handleSummarizeSuijiToDaily = () => {
    if (!onGenerateDailyReport || !daySuiji?.entries.length) return;
    const items = daySuiji.entries
      .map((entry) => suijiReportLine(entry.content))
      .filter(Boolean);
    if (items.length === 0) return;
    void onGenerateDailyReport(selectedDate, [
      { heading: "当日闪念汇总", items },
    ]);
  };

  const [tasksExpanded, setTasksExpanded] = useState(false);
  useEffect(() => {
    setTasksExpanded(false);
  }, [selectedDate]);
  const MAX_VISIBLE_DAY_TASKS = 5;
  const visibleDayTasks = tasksExpanded
    ? dayTasks
    : dayTasks.slice(0, MAX_VISIBLE_DAY_TASKS);
  const hiddenDayTaskCount = Math.max(
    0,
    dayTasks.length - visibleDayTasks.length,
  );

  return (
    <div className={"qj-daily-hub" + (android ? " is-android" : "")}>
      {android ? (
        <div
          className={
            "and-cal-top-card" +
            (mobileCalView !== "month" || mobileCalCollapsed ? " is-collapsed" : "")
          }
          data-no-swipe="true"
          onTouchStart={(e) => {
            if (e.touches.length !== 1) return;
            mobileCalTouchRef.current = {
              x: e.touches[0].clientX,
              y: e.touches[0].clientY,
            };
          }}
          onTouchEnd={(e) => {
            const start = mobileCalTouchRef.current;
            mobileCalTouchRef.current = null;
            if (!start || e.changedTouches.length !== 1) return;
            const dy = e.changedTouches[0].clientY - start.y;
            const dx = e.changedTouches[0].clientX - start.x;
            if (Math.abs(dy) > 28 && Math.abs(dy) > Math.abs(dx) * 1.2) {
              if (dy < 0 && mobileCalView === "month") {
                switchMobileCalView("week");
              } else if (dy > 0 && mobileCalView !== "month") {
                switchMobileCalView("month");
              }
            }
          }}
        >
          <div className="and-cal-month-bar">
            <div className="and-cal-title-cluster">
              <button
                type="button"
                className="and-cal-nav-btn"
                aria-label={
                  mobileCalView === "day"
                    ? "前一天"
                    : mobileCalView === "week"
                      ? "上一周"
                      : "上个月"
                }
                onClick={() =>
                  mobileCalView === "day"
                    ? setSelectedDate((d) => shiftDateKey(d, -1))
                    : mobileCalView === "week"
                      ? setSelectedDate((d) => shiftDateKey(d, -7))
                      : shiftMobileMonth(-1)
                }
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                className="and-cal-month-title-btn"
                onClick={() =>
                  switchMobileCalView(
                    mobileCalView === "month" ? "week" : "month",
                  )
                }
              >
                <strong>
                  {mobileMonth.year}年{mobileMonth.month + 1}月
                </strong>
                {mobileCalView === "month" ? (
                  <ChevronUp size={14} />
                ) : (
                  <ChevronDown size={14} />
                )}
              </button>
              <button
                type="button"
                className="and-cal-nav-btn"
                aria-label={
                  mobileCalView === "day"
                    ? "后一天"
                    : mobileCalView === "week"
                      ? "下一周"
                      : "下个月"
                }
                onClick={() =>
                  mobileCalView === "day"
                    ? setSelectedDate((d) => shiftDateKey(d, 1))
                    : mobileCalView === "week"
                      ? setSelectedDate((d) => shiftDateKey(d, 7))
                      : shiftMobileMonth(1)
                }
              >
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="and-cal-month-right">
              {selectedDate !== todayKey && (
                <button
                  type="button"
                  className="and-cal-today-btn"
                  onClick={() => setSelectedDate(todayKey)}
                >
                  今
                </button>
              )}
              <div
                className="and-cal-view-seg"
                role="tablist"
                aria-label="日历视图切换"
              >
                {MOBILE_CAL_VIEW_OPTIONS.map((opt) => {
                  const active = mobileCalView === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={"and-cal-view-seg-btn" + (active ? " is-active" : "")}
                      onClick={() => switchMobileCalView(opt.id)}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {mobileCalView === "day" ? (
            <div className="and-cal-day-stepper">
              <span className="and-cal-day-stepper-date">
                {formatFullChineseDate(selectedDate)}
              </span>
              {selectedDate === todayKey && (
                <span className="and-cal-today-badge">今天</span>
              )}
            </div>
          ) : (
            <div className="and-cal-grid-wrap">
              <div className="and-cal-weekdays">
                {["一", "二", "三", "四", "五", "六", "日"].map((w) => (
                  <span key={w} className="and-cal-weekday">
                    {w}
                  </span>
                ))}
              </div>
              <div className="and-cal-days-grid">
                {(mobileCalView === "week"
                  ? mobileWeekCells
                  : mobileCalendarCells
                ).map((cell, idx) => {
                  if (!cell) {
                    return (
                      <span
                        key={`sp-${idx}`}
                        className="and-cal-day-spacer"
                      />
                    );
                  }
                  const isToday = cell.dateKey === todayKey;
                  const isSelected = cell.dateKey === selectedDate;
                  const hasSchedule = allEvents.some((ev) =>
                    expandEventDateKeys(ev).includes(cell.dateKey),
                  );
                  const hasTask = (tasksByDate.get(cell.dateKey)?.length ?? 0) > 0;
                  const hasDaily =
                    dailyNotesByDate.has(cell.dateKey) ||
                    (suijiByDate.get(cell.dateKey)?.entries.length ?? 0) > 0;
                  const hasRecord = activeDateSet.has(cell.dateKey);
                  return (
                    <button
                      key={cell.dateKey}
                      type="button"
                      className={
                        "and-cal-day-cell" +
                        (isToday ? " is-today" : "") +
                        (isSelected ? " is-selected" : "") +
                        (hasRecord ? " has-record" : "")
                      }
                      aria-label={cell.dateKey}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedDate(cell.dateKey)}
                    >
                      <span className="and-cal-day-num">{cell.day}</span>
                      {hasRecord && (
                        <span className="and-cal-day-dots" aria-hidden="true">
                          {hasSchedule && <i className="dot-schedule" />}
                          {hasTask && <i className="dot-task" />}
                          {hasDaily && <i className="dot-daily" />}
                          {!hasSchedule && !hasTask && !hasDaily && (
                            <i className="dot-daily" />
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {mobileCalView !== "day" && (
            <button
              type="button"
              className="and-cal-handle-bar"
              aria-label={mobileCalView === "month" ? "切换周视图" : "展开月视图"}
              onClick={() =>
                switchMobileCalView(mobileCalView === "month" ? "week" : "month")
              }
            >
              <span />
            </button>
          )}
        </div>
      ) : (
        sidebarCollapsed && (
          <div className="qj-daily-hub-mobile-bar">
            {onToggleSidebar && (
              <SidebarExpandButton onClick={onToggleSidebar} />
            )}
            <div className="qj-daily-hub-date-stepper">
              <button
                type="button"
                className="qj-cal-mini-icon-btn"
                aria-label="前一天"
                onClick={() => setSelectedDate((d) => shiftDateKey(d, -1))}
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="qj-cal-mini-today"
                onClick={() => setSelectedDate(todayKey)}
              >
                今天
              </button>
              <button
                type="button"
                className="qj-cal-mini-icon-btn"
                aria-label="后一天"
                onClick={() => setSelectedDate((d) => shiftDateKey(d, 1))}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )
      )}

      <div
        className="qj-daily-hub-inner"
        onScroll={
          android
            ? (e) => {
                const top = e.currentTarget.scrollTop;
                if (top > 28 && mobileCalView === "month") {
                  switchMobileCalView("week");
                }
              }
            : undefined
        }
      >
        <header className="qj-daily-hub-header">
          <div className="qj-daily-hub-title-group">
            <div className="qj-daily-hub-eyebrow">
              <CalendarDays size={13} />
              <span>{relativeDayLabel(selectedDate, todayKey)}</span>
            </div>
            <h1 className="qj-daily-hub-date">
              {formatFullChineseDate(selectedDate)}
            </h1>
          </div>
          <div className="qj-daily-hub-actions">
            <button
              type="button"
              className="qj-hub-btn-secondary"
              onClick={() => {
                setScheduleError("");
                setScheduleOpen(true);
              }}
            >
              <Plus size={14} />
              <span>新建日程</span>
            </button>
            <button
              type="button"
              className="qj-hub-btn-primary"
              onClick={handleOpenDaily}
            >
              <FileText size={14} />
              <span>
                {dayDailyNote ? "打开完整每日笔记" : "创建每日笔记"}
              </span>
            </button>
          </div>
        </header>

        {scheduleError && (
          <div className="qj-hub-notice">{scheduleError}</div>
        )}

        {/* Card 1: 日程事件 */}
        <section className="qj-hub-card" aria-label="日程事件">
          <div className="qj-hub-card-head">
            <span className="qj-hub-card-title">
              日程事件 ({visibleEvents.length})
            </span>
            <div
              className="qj-hub-range-tabs"
              role="tablist"
              aria-label="日程时间范围"
            >
              {SCHEDULE_RANGE_OPTIONS.map((opt) => {
                const active = scheduleRange === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={"qj-hub-range-tab" + (active ? " is-active" : "")}
                    onClick={() => setScheduleRange(opt.id)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
          {visibleEvents.length === 0 ? (
            <div className="qj-hub-empty">
              <span>
                {scheduleRange === "day"
                  ? "这一天暂无日程安排"
                  : "当前时间范围内暂无日程安排"}
              </span>
              <button
                type="button"
                className="qj-hub-inline-link"
                onClick={() => {
                  setEditingEvent(null);
                  setScheduleError("");
                  setScheduleOpen(true);
                }}
              >
                <CalendarPlus size={13} />
                添加日程
              </button>
            </div>
          ) : (
            <div className="qj-hub-event-list">
              {visibleEvents.map((ev) => {
                const color = getEventColor(ev);
                const span = eventDateSpan(ev);
                const isMultiDay = Boolean(span && span.dayCount > 1);
                const timeText = formatEventTime(
                  ev,
                  scheduleRange === "day" ? selectedDate : undefined,
                );
                const showDateChip =
                  scheduleRange !== "day" && span && !isMultiDay;
                const eventRow = (
                  <div
                    className={
                      "qj-hub-event-row is-editable" +
                      (isMultiDay ? " is-multiday" : "")
                    }
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setScheduleError("");
                      setEditingEvent(ev);
                      setScheduleOpen(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setScheduleError("");
                        setEditingEvent(ev);
                        setScheduleOpen(true);
                      }
                    }}
                  >
                    <div
                      className="qj-hub-event-accent"
                      style={{ background: color }}
                      aria-hidden="true"
                    />
                    <div className="qj-hub-event-body">
                      <div className="qj-hub-event-title-row">
                        <span className="qj-hub-event-title">
                          {ev.title || "未命名日程"}
                        </span>
                        {isMultiDay && span && (
                          <span
                            className="qj-hub-event-span-pill"
                            style={{
                              color,
                              background: `color-mix(in oklab, ${color} 12%, transparent)`,
                            }}
                          >
                            {formatShortSpanLabel(span)}
                          </span>
                        )}
                        {showDateChip && span && (
                          <span className="qj-hub-event-date-chip">
                            {span.startKey === todayKey
                              ? "今天"
                              : formatShortSpanLabel(span)}
                          </span>
                        )}
                      </div>
                      <div className="qj-hub-event-meta">
                        <span className="qj-hub-event-meta-item">
                          <Clock size={12} />
                          {timeText}
                        </span>
                        {ev.location && (
                          <span className="qj-hub-event-meta-item">
                            <MapPin size={12} />
                            {ev.location}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="qj-hub-event-edit-btn"
                      aria-label={`编辑日程 ${ev.title || "未命名日程"}`}
                      title="编辑日程"
                      onClick={(e) => {
                        e.stopPropagation();
                        setScheduleError("");
                        setEditingEvent(ev);
                        setScheduleOpen(true);
                      }}
                    >
                      <Pencil size={13} />
                    </button>
                  </div>
                );
                return (
                  <SwipeDeleteRow
                    key={`${ev.uid}-${ev.start}`}
                    enabled={android}
                    itemLabel={ev.title || "未命名日程"}
                    onConfirmDelete={() => handleDeleteEvent(ev.uid)}
                  >
                    {eventRow}
                  </SwipeDeleteRow>
                );
              })}
            </div>
          )}
        </section>

        {/* Card 2: 当日任务 */}
        <section className="qj-hub-card" aria-label="当日任务">
          <div className="qj-hub-card-head">
            <span className="qj-hub-card-title">
              当日任务 ({dayTasks.length})
            </span>
            {onQuickCreateTask && (
              <button
                type="button"
                className="qj-hub-card-action"
                onClick={() => void onQuickCreateTask(selectedDate)}
              >
                <Plus size={13} />
                <span>添加任务</span>
              </button>
            )}
          </div>
          {loading && dayTasks.length === 0 ? (
            <div className="qj-hub-empty">正在读取当日任务…</div>
          ) : dayTasks.length === 0 ? (
            <div className="qj-hub-empty">这一天暂无任务</div>
          ) : (
            <div className="qj-hub-task-list">
              {visibleDayTasks.map((task) => {
                const dailyKey = extractDailyNoteDateKey(task.note);
                const sourceText = taskSourceLabel(task, dailyKey);
                return (
                  <div
                    key={task.id}
                    className={
                      "qj-hub-task-row" + (task.checked ? " is-checked" : "")
                    }
                  >
                    <button
                      type="button"
                      className={
                        "qj-hub-checkbox" + (task.checked ? " is-checked" : "")
                      }
                      aria-label={task.checked ? "取消完成" : "标记完成"}
                      aria-pressed={task.checked}
                      disabled={togglingTaskId === task.id}
                      onClick={() => void handleToggleTask(task)}
                    >
                      {task.checked && <Check size={11} strokeWidth={2.8} />}
                    </button>
                    <span className="qj-hub-task-text">{task.text}</span>
                    <button
                      type="button"
                      className={
                        "qj-hub-source-pill" + (dailyKey ? " is-daily" : "")
                      }
                      title={`打开来源：${task.note.path}`}
                      onClick={() => onOpenNote(task.note)}
                    >
                      {dailyKey && <Sun size={11} />}
                      <span>{sourceText}</span>
                    </button>
                  </div>
                );
              })}
              {dayTasks.length > MAX_VISIBLE_DAY_TASKS && (
                <button
                  type="button"
                  className="qj-hub-more-btn"
                  aria-expanded={tasksExpanded}
                  onClick={() => setTasksExpanded((v) => !v)}
                >
                  <span>
                    {tasksExpanded
                      ? "收起多余任务"
                      : `展开其余 ${hiddenDayTaskCount} 条任务`}
                  </span>
                  <ChevronRight
                    size={14}
                    className={
                      "qj-hub-more-arrow" + (tasksExpanded ? " is-open" : "")
                    }
                  />
                </button>
              )}
            </div>
          )}
        </section>

        {/* Card 3: 每日笔记预览卡 */}
        <section
          className="qj-hub-daily-card"
          aria-label="每日笔记"
          onClick={handleOpenDaily}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handleOpenDaily();
            }
          }}
        >
          <div className="qj-hub-daily-card-head">
            <div className="qj-hub-daily-card-title">
              <Sun size={15} className="qj-hub-daily-sun" />
              <span>每日笔记 · {selectedDate}</span>
            </div>
            <span className="qj-hub-daily-enter">
              <span>{dayDailyNote ? "进入编辑" : "立即创建"}</span>
              <ArrowRight size={13} />
            </span>
          </div>
          <div className="qj-hub-daily-card-body">
            {dayDailyNote && dayDailyNote.preview.length > 0 ? (
              <div className="qj-hub-daily-preview">
                {dayDailyNote.preview.map((line, i) => {
                  if (line.kind === "heading") {
                    return (
                      <div key={i} className="qj-hub-daily-preview-heading">
                        {line.text}
                      </div>
                    );
                  }
                  if (line.kind === "task") {
                    return (
                      <div
                        key={i}
                        className={
                          "qj-hub-daily-preview-task" +
                          (line.checked ? " is-checked" : "")
                        }
                      >
                        <span
                          className={
                            "qj-hub-daily-preview-box" +
                            (line.checked ? " is-checked" : "")
                          }
                          aria-hidden="true"
                        >
                          {line.checked && <Check size={9} strokeWidth={3} />}
                        </span>
                        <span>{line.text}</span>
                      </div>
                    );
                  }
                  return (
                    <div key={i} className="qj-hub-daily-preview-text">
                      {line.text}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="qj-hub-daily-empty">
                {dayDailyNote
                  ? "每日笔记已创建，点击进入编辑今日聚焦与复盘…"
                  : "这一天还没有每日笔记，点击自动生成「今日聚焦 · Top 3」模板并开始记录。"}
              </div>
            )}
          </div>
        </section>

        {/* Card 4: 当日待复习（背诵模式标记「再巩固」的错题回炉） */}
        {dayReviewItems.length > 0 && (
          <section className="qj-hub-card qj-hub-review-card" aria-label="今日待复习">
            <div className="qj-hub-card-head">
              <span className="qj-hub-card-title">
                <Sparkles size={13} />
                <span>待复习问答 ({dayReviewItems.length})</span>
              </span>
            </div>
            <div className="qj-hub-review-list">
              {dayReviewItems.map((rev) => {
                const targetNote = allNotes.find((n) => n.path === rev.notePath);
                return (
                  <div key={rev.id} className="qj-hub-review-row">
                    <button
                      type="button"
                      className="qj-hub-review-main"
                      onClick={() => {
                        if (targetNote) onOpenNote(targetNote);
                      }}
                    >
                      <span className="qj-hub-review-q">{rev.question}</span>
                      <small className="qj-hub-review-meta">
                        {rev.noteName} · 间隔 {rev.intervalDays} 天
                      </small>
                    </button>
                    <button
                      type="button"
                      className="qj-hub-review-done-btn"
                      title="标记本次已掌握并延长复习间隔"
                      onClick={() => {
                        setReviewItems(
                          advanceOrCompleteReviewItem(root, rev.id),
                        );
                      }}
                    >
                      <Check size={12} />
                      <span>已掌握</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Card 5: 当日闪念（按需显示：仅当天有闪念时出现） */}
        {daySuiji && daySuiji.entries.length > 0 && (
          <section className="qj-hub-card qj-hub-suiji-card" aria-label="当日闪念">
            <div className="qj-hub-card-head">
              <span className="qj-hub-card-title">
                <Sparkles size={13} />
                <span>当日闪念 ({daySuiji.entries.length})</span>
              </span>
              <div className="qj-hub-suiji-actions">
                {onGenerateDailyReport && (
                  <button
                    type="button"
                    className="qj-hub-card-action"
                    onClick={handleSummarizeSuijiToDaily}
                  >
                    <span>汇总进每日笔记</span>
                  </button>
                )}
                {onOpenSuijiDate && (
                  <button
                    type="button"
                    className="qj-hub-card-action"
                    onClick={() => onOpenSuijiDate(selectedDate)}
                  >
                    <span>查看闪念</span>
                    <ArrowRight size={12} />
                  </button>
                )}
              </div>
            </div>
            <div className="qj-hub-suiji-list">
              {daySuiji.entries.slice(0, 5).map((entry) => (
                <div key={entry.id} className="qj-hub-suiji-item">
                  <span className="qj-hub-suiji-time">{entry.time}</span>
                  <span className="qj-hub-suiji-text">
                    {suijiReportLine(entry.content) || entry.content.trim()}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {android && (
        <button
          type="button"
          className="and-fab"
          aria-label="新建日程"
          title="新建日程"
          onClick={() => {
            setScheduleError("");
            setEditingEvent(null);
            setScheduleOpen(true);
          }}
        >
          <Plus size={22} />
        </button>
      )}

      {scheduleOpen && (
        <ScheduleDialog
          defaultDateKey={selectedDate}
          initialEvent={editingEvent}
          onClose={() => {
            setScheduleOpen(false);
            setEditingEvent(null);
          }}
          onResult={handleScheduleResult}
        />
      )}
    </div>
  );
}
