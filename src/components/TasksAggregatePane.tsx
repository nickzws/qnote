import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { SwipeDeleteRow } from "../android/SwipeDeleteRow";
import {
  invalidateTaskIndex,
  loadLibraryTasks,
  toggleTaskInContent,
  type LibraryTaskItem,
} from "../libraryViews";
import { readNote, writeAndroidNote } from "../storage";
import {
  createTask,
  deleteTask,
  restoreTask,
  updateTaskDates,
  updateTaskText,
} from "../taskLibrary";
import {
  datePart,
  daysBetween,
  taskBucket,
  taskDateChip,
  timePart,
  todayKey,
  type TaskBucket,
  type TaskDates,
} from "../taskDates";
import type { Note } from "../types";
import { SidebarExpandButton } from "./SidebarExpandButton";
import { TaskDatePopover } from "./TaskDatePopover";

/** 日历待办按天分组时的日期标题，跨年时带上年份 */
function formatDiaryDateLabel(key: string, today: string): string {
  if (!key) return "未标注日期";
  if (key === today) return "今天";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return key;
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  return `${sameYear ? "" : `${m[1]}年`}${Number(m[2])}月${Number(m[3])}日`;
}

const GROUP_ORDER: TaskBucket[] = [
  "undated",
  "overdue",
  "today",
  "active",
  "planned",
];

const GROUP_LABELS: Record<TaskBucket, string> = {
  overdue: "已逾期",
  today: "今天",
  active: "进行中",
  planned: "计划中",
  undated: "未分类",
};

type TaskGroup = {
  key: string;
  label: string;
  isOverdue?: boolean;
  items: LibraryTaskItem[];
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function itemDueKey(item: LibraryTaskItem): string {
  return item.dueDate ?? item.dateKey ?? "";
}

/** 新建框里的日期胶囊：今天 / 明天 / 11/30（带时刻就附在后面） */
function draftDateLabel(dates: TaskDates, today: string): string {
  const due = dates.dueDate ?? dates.startDate;
  if (!due) return "";
  const day = datePart(due);
  const time = timePart(due);
  const diff = daysBetween(today, day);
  const base =
    diff === 0
      ? "今天"
      : diff === 1
        ? "明天"
        : `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
  return time ? `${base} ${time}` : base;
}

function itemSortKey(key: TaskBucket | "source", item: LibraryTaskItem): string {
  if (key === "planned") return item.startDate ?? "";
  return item.dueDate ?? item.startDate ?? item.dateKey ?? "";
}

function sortItemsByOrder(
  key: TaskBucket | "source",
  items: LibraryTaskItem[],
  order: "desc" | "asc",
): LibraryTaskItem[] {
  return [...items].sort((a, b) => {
    const ka = itemSortKey(key, a);
    const kb = itemSortKey(key, b);
    if (ka && !kb) return -1;
    if (!ka && kb) return 1;
    if (ka && kb && ka !== kb) {
      return order === "desc" ? kb.localeCompare(ka) : ka.localeCompare(kb);
    }
    if (a.note.path === b.note.path && a.index !== b.index) {
      return order === "desc" ? b.index - a.index : a.index - b.index;
    }
    return order === "desc"
      ? b.note.name.localeCompare(a.note.name, "zh-CN") || b.index - a.index
      : a.note.name.localeCompare(b.note.name, "zh-CN") || a.index - b.index;
  });
}

const tasksMemoryCache = new Map<string, LibraryTaskItem[]>();
const TASKS_DISK_CACHE_PREFIX = "qingji.tasks-cache.v1:";

function loadCachedTasks(cacheKey: string): LibraryTaskItem[] | null {
  const mem = tasksMemoryCache.get(cacheKey);
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(`${TASKS_DISK_CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      tasksMemoryCache.set(cacheKey, parsed as LibraryTaskItem[]);
      return parsed as LibraryTaskItem[];
    }
  } catch {
    /* ignore */
  }
  return null;
}

function saveCachedTasks(cacheKey: string, items: LibraryTaskItem[]): void {
  tasksMemoryCache.set(cacheKey, items);
  try {
    localStorage.setItem(
      `${TASKS_DISK_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify(items),
    );
  } catch {
    /* ignore */
  }
}

export function TasksAggregatePane({
  root,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenNote,
  composerSignal,
  focusedTask,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenNote: (note: Note, targetHeading?: string) => void;
  /** ⌘N 触发：数值自增时把焦点放到新建输入框 */
  composerSignal?: number;
  /** 从侧边栏「未归档」点击任务时自动定位展开并高亮 */
  focusedTask?: { id: string; seq: number } | null;
}) {
  const cacheKey = `${android ? "and" : "mac"}:${root}`;
  const [tasks, setTasks] = useState<LibraryTaskItem[]>(
    () => loadCachedTasks(cacheKey) ?? [],
  );
  const [loading, setLoading] = useState(
    () => loadCachedTasks(cacheKey) === null,
  );
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [groupBy, setGroupBy] = useState<"date" | "source">("date");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);
  // 新建任务后临时置顶，保证立刻可见
  const [pinnedTaskId, setPinnedTaskId] = useState<string | null>(null);
  const [expandedGroupLimits, setExpandedGroupLimits] = useState<
    Record<string, boolean>
  >({});
  const [error, setError] = useState("");
  // 完成后先保留一小段时间做淡出，再从列表移除
  const [recentlyCompleted, setRecentlyCompleted] = useState<
    Record<string, boolean>
  >({});
  const [undoTask, setUndoTask] = useState<{ id: string; text: string } | null>(
    null,
  );
  const removeTimers = useRef<Record<string, number>>({});
  const undoTimer = useRef<number | undefined>(undefined);

  const [draft, setDraft] = useState("");
  const [draftDates, setDraftDates] = useState<TaskDates>({
    startDate: null,
    dueDate: null,
  });
  const [dateMenuOpen, setDateMenuOpen] = useState(false);
  const [draftDateEditor, setDraftDateEditor] = useState<DOMRect | null>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);
  const [creating, setCreating] = useState(false);
  const composerRef = useRef<HTMLInputElement>(null);
  const [mobileComposerOpen, setMobileComposerOpen] = useState(false);
  const [mobileSheetVvStyle, setMobileSheetVvStyle] = useState<{
    height?: string;
    top?: string;
  }>({});

  useEffect(() => {
    if (!android || !mobileComposerOpen) {
      setMobileSheetVvStyle({});
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      setMobileSheetVvStyle({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`,
      });
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [android, mobileComposerOpen]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const cancelEditRef = useRef(false);

  const [dateEditor, setDateEditor] = useState<{
    itemId: string;
    rect: DOMRect;
  } | null>(null);

  const [deletedTask, setDeletedTask] = useState<LibraryTaskItem | null>(null);
  const deleteUndoTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!android) return;
    const win = window as unknown as {
      __qnoteTasksCloseOverlay?: () => boolean;
    };
    win.__qnoteTasksCloseOverlay = () => {
      if (dateEditor) {
        setDateEditor(null);
        return true;
      }
      if (dateMenuOpen) {
        setDateMenuOpen(false);
        return true;
      }
      if (mobileComposerOpen) {
        setMobileComposerOpen(false);
        return true;
      }
      if (editingId) {
        cancelEditRef.current = true;
        setEditingId(null);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__qnoteTasksCloseOverlay;
    };
  }, [android, dateEditor, dateMenuOpen, mobileComposerOpen, editingId]);

  const today = useMemo(() => todayKey(), []);

  const reload = useCallback(
    async (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      setError("");
      try {
        const items = await loadLibraryTasks(android, root);
        setTasks(items);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        if (showLoading) setLoading(false);
      }
    },
    [root, android],
  );

  useEffect(() => {
    let active = true;
    const cached = loadCachedTasks(cacheKey);
    if (cached) {
      setTasks(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError("");
    void loadLibraryTasks(android, root)
      .then((items) => {
        if (!active) return;
        setTasks(items);
        saveCachedTasks(cacheKey, items);
        setLoading(false);
      })
      .catch((e) => {
        if (!active) return;
        setError(errorMessage(e));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [root, android, cacheKey]);

  useEffect(() => {
    if (!loading) {
      saveCachedTasks(cacheKey, tasks);
    }
  }, [cacheKey, tasks, loading]);

  useEffect(
    () => () => {
      for (const timer of Object.values(removeTimers.current)) {
        window.clearTimeout(timer);
      }
      if (undoTimer.current) window.clearTimeout(undoTimer.current);
      if (deleteUndoTimer.current) window.clearTimeout(deleteUndoTimer.current);
    },
    [],
  );

  const clearUndo = () => {
    if (undoTimer.current) {
      window.clearTimeout(undoTimer.current);
      undoTimer.current = undefined;
    }
    setUndoTask(null);
  };

  const clearDeleteUndo = () => {
    if (deleteUndoTimer.current) {
      window.clearTimeout(deleteUndoTimer.current);
      deleteUndoTimer.current = undefined;
    }
    setDeletedTask(null);
  };

  const scheduleRemoval = (id: string) => {
    setRecentlyCompleted((prev) => ({ ...prev, [id]: true }));
    if (removeTimers.current[id]) window.clearTimeout(removeTimers.current[id]);
    removeTimers.current[id] = window.setTimeout(() => {
      delete removeTimers.current[id];
      setRecentlyCompleted((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }, 340);
  };

  const showUndo = (item: LibraryTaskItem) => {
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setUndoTask({ id: item.id, text: item.text });
    undoTimer.current = window.setTimeout(() => {
      undoTimer.current = undefined;
      setUndoTask(null);
    }, 5000);
  };

  const handleToggle = async (item: LibraryTaskItem) => {
    if (togglingId) return;
    setTogglingId(item.id);
    setError("");
    try {
      const latest = await readNote(android, root, item.note.path);
      const updated = toggleTaskInContent(item.note, latest.content, item.index);
      if (updated === null) {
        throw new Error("未能在原文件中定位该任务项，请刷新后重试。");
      }
      let savedRevision = latest.revision;
      if (android) {
        const res = await writeAndroidNote(root, item.note.path, updated);
        savedRevision = res.revision;
      } else {
        savedRevision = await invoke<string>("save_note", {
          root,
          path: item.note.path,
          content: updated,
          expectedRevision: latest.revision,
        });
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("qingji:local-note-saved", {
            detail: {
              root,
              path: item.note.path,
              content: updated,
              revision: savedRevision,
            },
          }),
        );
      }
      invalidateTaskIndex(root);
      const nextChecked = !item.checked;
      setTasks((prev) =>
        prev.map((t) =>
          t.id === item.id ? { ...t, checked: nextChecked } : t,
        ),
      );
      if (nextChecked) {
        scheduleRemoval(item.id);
        showUndo(item);
      } else {
        if (removeTimers.current[item.id]) {
          window.clearTimeout(removeTimers.current[item.id]);
          delete removeTimers.current[item.id];
        }
        setRecentlyCompleted((prev) => {
          if (!prev[item.id]) return prev;
          const next = { ...prev };
          delete next[item.id];
          return next;
        });
        if (undoTask?.id === item.id) clearUndo();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setTogglingId(null);
    }
  };

  const handleUndo = () => {
    if (!undoTask) return;
    const item = tasks.find((t) => t.id === undoTask.id);
    clearUndo();
    if (!item) return;
    void handleToggle(item);
  };

  // 新建任务后把它钉在所属分组首位并高亮，避免在长列表里找不到
  const pinnedTimer = useRef<number | undefined>(undefined);
  const revealHighlightTimer = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      if (pinnedTimer.current) window.clearTimeout(pinnedTimer.current);
      if (revealHighlightTimer.current) {
        window.clearTimeout(revealHighlightTimer.current);
      }
    },
    [],
  );

  const revealTask = useCallback(
    (item: LibraryTaskItem) => {
      const bucket = taskBucket(
        {
          startDate: item.startDate ?? null,
          dueDate: item.dueDate ?? null,
          dateKey: item.dateKey ?? null,
        },
        today,
      );
      const groupKey =
        groupBy === "source"
          ? item.source === "tasklib" || !item.note?.path
            ? "source:unarchived"
            : item.source === "diary"
              ? "source:diary"
              : `doc:${item.note.path}`
          : bucket;
      setCollapsedGroups((prev) =>
        prev[groupKey] ? { ...prev, [groupKey]: false } : prev,
      );
      setExpandedGroupLimits((prev) =>
        prev[groupKey] ? prev : { ...prev, [groupKey]: true },
      );
      setPinnedTaskId(item.id);
      setHighlightedTaskId(item.id);
      if (pinnedTimer.current) window.clearTimeout(pinnedTimer.current);
      if (revealHighlightTimer.current) {
        window.clearTimeout(revealHighlightTimer.current);
      }
      pinnedTimer.current = window.setTimeout(
        () => setPinnedTaskId(null),
        4000,
      );
      revealHighlightTimer.current = window.setTimeout(
        () => setHighlightedTaskId((cur) => (cur === item.id ? null : cur)),
        2600,
      );
      // 等分组展开、手机端新建弹层收起后再滚动定位
      window.setTimeout(() => {
        const row = document.querySelector<HTMLElement>(
          `[data-task-id="${item.id}"]`,
        );
        row?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      }, android ? 280 : 60);
    },
    [android, groupBy, today],
  );

  const handleCreate = async () => {
    const text = draft.trim();
    if (!text || creating) return;
    setCreating(true);
    setError("");
    try {
      const created = await createTask(android, root, text, draftDates);
      setTasks((prev) => [created, ...prev]);
      setDraft("");
      setDraftDates({ startDate: null, dueDate: null });
      revealTask(created);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setCreating(false);
      composerRef.current?.focus();
    }
  };

  // 新建任务时的快捷日期：今天 / 明天 / 一周后
  const pickQuickDate = (offsetDays: number) => {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);
    const key = todayKey(date);
    setDraftDates((prev) => ({ ...prev, dueDate: key }));
    setDateMenuOpen(false);
    composerRef.current?.focus();
  };

  const openDraftDateEditor = () => {
    const rect = dateBtnRef.current?.getBoundingClientRect();
    setDateMenuOpen(false);
    if (rect) setDraftDateEditor(rect);
  };

  const draftChip = taskDateChip(draftDates, today);
  const draftDue = draftDates.dueDate ?? draftDates.startDate;
  const draftTone =
    draftDue && datePart(draftDue) < today
      ? " is-overdue"
      : draftDue && datePart(draftDue) === today
        ? " is-today"
        : "";

  // 每个分类默认只显示 10 条，超出的部分折叠起来，点击后按需展开
  const INITIAL_TASK_BATCH = 10;

  // ⌘N：把焦点放到「新建任务」，并且只响应真正的自增（挂载时不抢焦点）
  const lastComposerSignal = useRef(composerSignal ?? 0);
  useEffect(() => {
    if (composerSignal === undefined) return;
    if (composerSignal === lastComposerSignal.current) return;
    lastComposerSignal.current = composerSignal;
    composerRef.current?.focus();
  }, [composerSignal]);

  useEffect(() => {
    if (!dateMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".qj-task-date-quick")) return;
      if (target?.closest(".qj-task-composer-date")) return;
      setDateMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDateMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [dateMenuOpen]);

  const beginEdit = (item: LibraryTaskItem) => {
    if (item.source !== "tasklib") return;
    setEditingId(item.id);
    setEditDraft(item.text);
  };

  const commitEdit = async (item: LibraryTaskItem) => {
    const text = editDraft.trim();
    setEditingId(null);
    if (!text || text === item.text) return;
    const previous = item.text;
    setTasks((prev) =>
      prev.map((t) => (t.id === item.id ? { ...t, text } : t)),
    );
    try {
      await updateTaskText(android, root, item, text);
    } catch (e) {
      setTasks((prev) =>
        prev.map((t) => (t.id === item.id ? { ...t, text: previous } : t)),
      );
      setError(errorMessage(e));
    }
  };

  const openDateEditor = (
    item: LibraryTaskItem,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    setDateEditor({
      itemId: item.id,
      rect: event.currentTarget.getBoundingClientRect(),
    });
  };

  const dateEditorItem = dateEditor
    ? tasks.find((task) => task.id === dateEditor.itemId)
    : undefined;

  const handleDatesChange = async (dates: TaskDates) => {
    if (!dateEditorItem) return;
    const item = dateEditorItem;
    const previous: TaskDates = {
      startDate: item.startDate ?? null,
      dueDate: item.dueDate ?? null,
    };
    setTasks((prev) =>
      prev.map((task) =>
        task.id === item.id ? { ...task, ...dates } : task,
      ),
    );
    try {
      await updateTaskDates(android, root, item, dates);
    } catch (e) {
      setTasks((prev) =>
        prev.map((task) =>
          task.id === item.id ? { ...task, ...previous } : task,
        ),
      );
      setError(errorMessage(e));
    }
  };

  const handleDelete = async (item: LibraryTaskItem) => {
    setError("");
    try {
      await deleteTask(android, root, item);
      setTasks((prev) => prev.filter((task) => task.id !== item.id));
      if (deleteUndoTimer.current) {
        window.clearTimeout(deleteUndoTimer.current);
      }
      setDeletedTask(item);
      deleteUndoTimer.current = window.setTimeout(() => {
        deleteUndoTimer.current = undefined;
        setDeletedTask(null);
      }, 5000);
      // 删除会改变后续任务的索引，重新加载保证写回定位正确。
      void reload(false);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const handleDeleteUndo = async () => {
    const item = deletedTask;
    clearDeleteUndo();
    if (!item) return;
    try {
      const restored = await restoreTask(android, root, item);
      setTasks((prev) => [...prev, restored]);
      void reload(false);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const visibleTasks = useMemo(
    () => tasks.filter((t) => !t.checked || recentlyCompleted[t.id]),
    [tasks, recentlyCompleted],
  );

  const stats = useMemo(() => {
    const total = tasks.length;
    const done = tasks.filter((t) => t.checked).length;
    return { total, done, todo: total - done };
  }, [tasks]);

  const groups = useMemo(() => {
    // 新建任务在 4 秒内固定在该分组首位
    const pinFirst = (list: TaskGroup[]) => {
      if (!pinnedTaskId) return list;
      for (const group of list) {
        const idx = group.items.findIndex((item) => item.id === pinnedTaskId);
        if (idx > 0) {
          group.items = [
            group.items[idx],
            ...group.items.slice(0, idx),
            ...group.items.slice(idx + 1),
          ];
          break;
        }
      }
      return list;
    };
    if (groupBy === "source") {
      const unarchived: LibraryTaskItem[] = [];
      const diary: LibraryTaskItem[] = [];
      const byDoc = new Map<string, { label: string; items: LibraryTaskItem[] }>();
      for (const item of visibleTasks) {
        if (item.source === "tasklib" || !item.note?.path) {
          unarchived.push(item);
        } else if (item.source === "diary") {
          diary.push(item);
        } else {
          const docKey = `doc:${item.note.path}`;
          const existing = byDoc.get(docKey);
          if (existing) existing.items.push(item);
          else byDoc.set(docKey, { label: item.note.name, items: [item] });
        }
      }
      const result: TaskGroup[] = [];
      if (unarchived.length > 0) {
        result.push({
          key: "source:unarchived",
          label: "未归档",
          items: sortItemsByOrder("source", unarchived, sortOrder),
        });
      }
      if (diary.length > 0) {
        result.push({
          key: "source:diary",
          label: "日历日记",
          items: sortItemsByOrder("source", diary, sortOrder),
        });
      }
      const docGroups = Array.from(byDoc.entries()).sort((a, b) =>
        a[1].label.localeCompare(b[1].label, "zh-CN"),
      );
      for (const [key, val] of docGroups) {
        result.push({
          key,
          label: val.label,
          items: sortItemsByOrder("source", val.items, sortOrder),
        });
      }
      return pinFirst(result);
    }

    const buckets = new Map<TaskBucket, LibraryTaskItem[]>();
    for (const item of visibleTasks) {
      const key = taskBucket(
        {
          startDate: item.startDate ?? null,
          dueDate: item.dueDate ?? null,
          dateKey: item.dateKey ?? null,
        },
        today,
      );
      const list = buckets.get(key);
      if (list) list.push(item);
      else buckets.set(key, [item]);
    }
    const result: TaskGroup[] = [];
    for (const key of GROUP_ORDER) {
      const items = buckets.get(key);
      if (!items || items.length === 0) continue;
      result.push({
        key,
        label: GROUP_LABELS[key],
        isOverdue: key === "overdue",
        items: sortItemsByOrder(key, items, sortOrder),
      });
    }
    return pinFirst(result);
  }, [visibleTasks, today, groupBy, sortOrder, pinnedTaskId]);

  // 侧边栏点击「未归档」某条任务后，自动定位到所属分组并滚入视野高亮
  const lastFocusedSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusedTask || focusedTask.seq === lastFocusedSeqRef.current) return;
    const targetGroup = groups.find((g) =>
      g.items.some((item) => item.id === focusedTask.id),
    );
    if (!targetGroup) return;
    lastFocusedSeqRef.current = focusedTask.seq;
    setCollapsedGroups((prev) =>
      prev[targetGroup.key] ? { ...prev, [targetGroup.key]: false } : prev,
    );
    const idx = targetGroup.items.findIndex((i) => i.id === focusedTask.id);
    if (idx >= INITIAL_TASK_BATCH) {
      setExpandedGroupLimits((prev) =>
        prev[targetGroup.key] ? prev : { ...prev, [targetGroup.key]: true },
      );
    }
    setHighlightedTaskId(focusedTask.id);
    const timer = window.setTimeout(() => {
      setHighlightedTaskId((cur) => (cur === focusedTask.id ? null : cur));
    }, 2200);
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const rows = document.querySelectorAll<HTMLElement>("[data-task-id]");
        for (const row of Array.from(rows)) {
          if (row.getAttribute("data-task-id") === focusedTask.id) {
            row.scrollIntoView?.({ behavior: "smooth", block: "center" });
            break;
          }
        }
      });
    });
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [focusedTask, groups]);

  const hasVisible = groups.length > 0;

  const renderTaskRow = (item: LibraryTaskItem) => {
    const displayDates: TaskDates = {
      startDate: item.startDate ?? null,
      dueDate: item.dueDate ?? item.dateKey ?? null,
    };
    const chip = taskDateChip(displayDates, today);
    const editing = editingId === item.id;
    const sourceLabel =
      item.source === "diary"
        ? `来自日历 · ${formatDiaryDateLabel(item.dateKey || "", today)}`
        : item.source === "note"
          ? `来自《${item.note.name}》`
          : "未归档";
    return (
      <div
        key={item.id}
        data-task-id={item.id}
        className={
          "qj-task-row" +
          (item.checked ? " is-done" : "") +
          (recentlyCompleted[item.id] ? " is-vanishing" : "") +
          (highlightedTaskId === item.id ? " is-jump-highlight" : "")
        }
      >
        <button
          type="button"
          className={"pen-checkbox " + (item.checked ? "checked" : "")}
          disabled={togglingId === item.id}
          aria-label={item.checked ? "标记为未完成" : "标记为已完成"}
          onClick={() => void handleToggle(item)}
        >
          {item.checked && <Check size={12} strokeWidth={3} />}
        </button>

        <div className="qj-task-row-body">
          <div className="qj-task-row-line">
            {editing ? (
              <input
                className="qj-task-edit-input"
                value={editDraft}
                autoFocus
                onChange={(event) => setEditDraft(event.target.value)}
                onBlur={() => {
                  if (cancelEditRef.current) {
                    cancelEditRef.current = false;
                    return;
                  }
                  void commitEdit(item);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    cancelEditRef.current = true;
                    setEditingId(null);
                    event.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="qj-task-row-text"
                onClick={() =>
                  item.source === "tasklib"
                    ? beginEdit(item)
                    : onOpenNote(
                        item.note,
                        item.source === "diary" ? item.dateKey : undefined,
                      )
                }
                title={
                  item.source === "tasklib"
                    ? "点击修改任务"
                    : "打开来源笔记"
                }
              >
                {item.text}
              </button>
            )}

            {chip ? (
              <button
                type="button"
                className={
                  "qj-task-date-chip is-" +
                  chip.tone +
                  (item.source === "diary" && !item.dueDate
                    ? " is-inherited"
                    : "")
                }
                aria-label={`任务日期：${chip.text}，点击修改`}
                title="修改开始与截止日期"
                onClick={(event) => openDateEditor(item, event)}
              >
                {chip.text}
              </button>
            ) : (
              <button
                type="button"
                className="qj-task-date-add"
                aria-label="设置任务日期"
                onClick={(event) => openDateEditor(item, event)}
              >
                日期
              </button>
            )}
          </div>

          {sourceLabel && <span className="qj-task-row-source">{sourceLabel}</span>}
        </div>

        {item.source === "tasklib" && !android && (
          <button
            type="button"
            className="qj-task-row-delete"
            aria-label="删除任务"
            title="删除任务"
            onClick={() => void handleDelete(item)}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
    );
  };

  return (
    <main className="workspace-card">
      <div className="pen-page-body">
        {android ? (
          <header className="and-tasks-header">
            <div className="and-tasks-title-group">
              <h1>任务</h1>
              <span className="and-tasks-subtitle">未完成 {stats.todo} 项</span>
            </div>
            <div className="and-tasks-controls">
              <button
                type="button"
                className="qj-task-sort-btn"
                title={
                  sortOrder === "desc"
                    ? "当前时间从新到旧，点击切换为从旧到新"
                    : "当前时间从旧到新，点击切换为从新到旧"
                }
                onClick={() =>
                  setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))
                }
              >
                <ArrowUpDown size={12} />
                <span>{sortOrder === "desc" ? "新→旧" : "旧→新"}</span>
              </button>
              <div className="qj-task-groupby" role="group" aria-label="任务分组方式">
                <button
                  type="button"
                  className={
                    "qj-task-groupby-btn" +
                    (groupBy === "date" ? " is-active active" : "")
                  }
                  onClick={() => setGroupBy("date")}
                >
                  按时间
                </button>
                <button
                  type="button"
                  className={
                    "qj-task-groupby-btn" +
                    (groupBy === "source" ? " is-active active" : "")
                  }
                  onClick={() => setGroupBy("source")}
                >
                  按来源
                </button>
              </div>
            </div>
          </header>
        ) : (
          <header className="pen-section-head">
            <div className="qj-title-row">
              {sidebarCollapsed && onToggleSidebar && (
                <SidebarExpandButton onClick={onToggleSidebar} />
              )}
              <p className="dir-meta">
                默认每类显示前 10 条 · 独立任务归入「未归档」 · ⌘N 新建
              </p>
            </div>
            <div className="qj-task-head-right">
              <button
                type="button"
                className="qj-task-sort-btn"
                title={
                  sortOrder === "desc"
                    ? "当前时间从新到旧，点击切换为从旧到新"
                    : "当前时间从旧到新，点击切换为从新到旧"
                }
                onClick={() =>
                  setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))
                }
              >
                <ArrowUpDown size={13} />
                <span>{sortOrder === "desc" ? "新→旧" : "旧→新"}</span>
              </button>
              <div className="qj-task-groupby" role="group" aria-label="任务分组方式">
                <button
                  type="button"
                  className={
                    "qj-task-groupby-btn" +
                    (groupBy === "date" ? " is-active active" : "")
                  }
                  onClick={() => setGroupBy("date")}
                >
                  按时间
                </button>
                <button
                  type="button"
                  className={
                    "qj-task-groupby-btn" +
                    (groupBy === "source" ? " is-active active" : "")
                  }
                  onClick={() => setGroupBy("source")}
                >
                  按来源
                </button>
              </div>
              <span className="qj-task-open-count">未完成 {stats.todo}</span>
            </div>
          </header>
        )}

        {error && <p className="error">{error}</p>}

        {!android && (
        <div className="qj-task-composer">
          <button
            type="button"
            ref={dateBtnRef}
            className={
              "qj-task-composer-date" + (draftChip ? " has-date" : "")
            }
            aria-label="设置任务日期"
            aria-haspopup="menu"
            aria-expanded={dateMenuOpen}
            title="设置任务日期"
            onClick={() => setDateMenuOpen((v) => !v)}
          >
            <CalendarDays size={15} />
          </button>
          {draftChip && (
            <span className={"qj-task-draft-date" + draftTone}>
              {draftDateLabel(draftDates, today)}
              <button
                type="button"
                aria-label="清除任务日期"
                title="清除日期"
                onClick={() => setDraftDates({ startDate: null, dueDate: null })}
              >
                <X size={11} />
              </button>
            </span>
          )}
          <input
            ref={composerRef}
            value={draft}
            disabled={!root || creating}
            placeholder={creating ? "正在保存…" : "新建任务，回车保存"}
            aria-label="新建任务"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void handleCreate();
              } else if (event.key === "Escape") {
                setDraft("");
                setDraftDates({ startDate: null, dueDate: null });
              }
            }}
          />
          {dateMenuOpen && (
            <div className="qj-task-date-quick" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => pickQuickDate(0)}
              >
                今天
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => pickQuickDate(1)}
              >
                明天
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => pickQuickDate(7)}
              >
                一周后
              </button>
              <div className="qj-task-date-quick-sep" role="separator" />
              <button type="button" role="menuitem" onClick={openDraftDateEditor}>
                更多…
              </button>
            </div>
          )}
        </div>
        )}

        {loading && tasks.length === 0 ? (
          <p className="hint">正在汇聚任务事项…</p>
        ) : (
          <>
            {groups.map((group) => {
              const collapsed = Boolean(collapsedGroups[group.key]);
              return (
                <section
                  key={group.key}
                  className={
                    "qj-task-group" +
                    (group.key === "overdue" ? " is-overdue" : "")
                  }
                >
                  <div className="qj-task-group-head">
                    <button
                      type="button"
                      className="qj-task-group-toggle"
                      aria-expanded={!collapsed}
                      aria-label={collapsed ? "展开分组" : "收起分组"}
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [group.key]: !prev[group.key],
                        }))
                      }
                    >
                      {collapsed ? (
                        <ChevronRight size={14} />
                      ) : (
                        <ChevronDown size={14} />
                      )}
                    </button>
                    {group.key === "overdue" && (
                      <span className="qj-task-group-dot" aria-hidden="true" />
                    )}
                    <span className="qj-task-group-title">{group.label}</span>
                    <span className="qj-task-group-count">
                      {group.items.length}
                    </span>
                  </div>
                  {!collapsed && (() => {
                    const isExpandedAll = Boolean(expandedGroupLimits[group.key]);
                    const visibleItems = isExpandedAll
                      ? group.items
                      : group.items.slice(0, INITIAL_TASK_BATCH);
                    const remaining = group.items.length - visibleItems.length;
                    return (
                      <>
                        {visibleItems.map((item) =>
                          android && item.source === "tasklib" ? (
                            <SwipeDeleteRow
                              key={item.id}
                              itemLabel={item.text}
                              onConfirmDelete={() => handleDelete(item)}
                            >
                              {renderTaskRow(item)}
                            </SwipeDeleteRow>
                          ) : (
                            renderTaskRow(item)
                          ),
                        )}
                        {group.items.length > INITIAL_TASK_BATCH && (
                          <button
                            type="button"
                            className="qj-task-load-more"
                            onClick={() =>
                              setExpandedGroupLimits((prev) => ({
                                ...prev,
                                [group.key]: !prev[group.key],
                              }))
                            }
                          >
                            <span>
                              {remaining > 0
                                ? `展开其余 ${remaining} 条`
                                : `收起（仅显示前 ${INITIAL_TASK_BATCH} 条）`}
                            </span>
                            {remaining > 0 ? (
                              <ChevronDown size={13} />
                            ) : (
                              <ChevronRight size={13} />
                            )}
                          </button>
                        )}
                      </>
                    );
                  })()}
                </section>
              );
            })}

            {!hasVisible && (
              <div className="qj-task-empty">
                <p className="hint">
                  {tasks.length === 0
                    ? android
                      ? "还没有任务，点击右下角「+」新建一个。"
                      : "还没有任务。在上方输入框新建一个，或在笔记里用任务清单记录。"
                    : "没有未完成任务。"}
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {(undoTask || deletedTask) && (
        <div className="qj-task-toasts">
          {undoTask && (
            <div className="qj-task-undo" role="status">
              <Check size={13} />
              <span className="qj-task-undo-text" title={undoTask.text}>
                已完成「{undoTask.text}」
              </span>
              <button type="button" onClick={handleUndo}>
                <Undo2 size={12} />
                <span>撤销</span>
              </button>
            </div>
          )}
          {deletedTask && (
            <div className="qj-task-undo" role="status">
              <Trash2 size={13} />
              <span className="qj-task-undo-text" title={deletedTask.text}>
                已删除「{deletedTask.text}」
              </span>
              <button type="button" onClick={() => void handleDeleteUndo()}>
                <Undo2 size={12} />
                <span>撤销</span>
              </button>
            </div>
          )}
        </div>
      )}

      {dateEditor && dateEditorItem && (
        <TaskDatePopover
          anchorRect={dateEditor.rect}
          dates={{
            startDate: dateEditorItem.startDate ?? null,
            dueDate: dateEditorItem.dueDate ?? null,
          }}
          onChange={(dates) => void handleDatesChange(dates)}
          onClose={() => setDateEditor(null)}
        />
      )}

      {android && (
        <>
          <button
            type="button"
            className="and-fab"
            aria-label="新建任务"
            title="新建任务"
            disabled={!root}
            onClick={() => {
              setDraft("");
              setDraftDates({ startDate: null, dueDate: null });
              setMobileComposerOpen(true);
            }}
          >
            <Plus size={22} />
          </button>

          {mobileComposerOpen && (
            <div
              className="and-sheet-backdrop"
              style={mobileSheetVvStyle}
              role="dialog"
              aria-modal="true"
              aria-label="新建任务"
              onClick={() => setMobileComposerOpen(false)}
            >
              <div
                className="and-sheet and-task-create-sheet"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="and-sheet-handle">
                  <span />
                </div>
                <div className="and-sheet-head">
                  <strong>新建任务</strong>
                  <button
                    type="button"
                    className="and-sheet-cancel"
                    onClick={() => setMobileComposerOpen(false)}
                  >
                    取消
                  </button>
                </div>
                <div className="and-task-sheet-body">
                  <input
                    ref={composerRef}
                    autoFocus
                    className="and-task-sheet-input"
                    value={draft}
                    disabled={creating}
                    placeholder="准备做什么？"
                    aria-label="任务内容"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleCreate().then(() => {
                          setMobileComposerOpen(false);
                        });
                      }
                    }}
                  />
                  <div className="and-task-sheet-dates">
                    {[
                      { label: "今天", offset: 0 },
                      { label: "明天", offset: 1 },
                      { label: "一周后", offset: 7 },
                    ].map(({ label, offset }) => {
                      const targetDate = new Date();
                      targetDate.setDate(targetDate.getDate() + offset);
                      const key = todayKey(targetDate);
                      const active = draftDates.dueDate === key;
                      return (
                        <button
                          key={label}
                          type="button"
                          className={
                            "and-task-date-pill" + (active ? " active" : "")
                          }
                          onClick={() =>
                            setDraftDates((prev) => ({
                              ...prev,
                              dueDate: prev.dueDate === key ? null : key,
                            }))
                          }
                        >
                          <CalendarDays size={12} />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                    {draftDates.dueDate && (
                      <button
                        type="button"
                        className="and-task-date-pill is-clear"
                        onClick={() =>
                          setDraftDates({ startDate: null, dueDate: null })
                        }
                      >
                        <X size={12} />
                        <span>不设日期</span>
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="and-sheet-submit"
                    disabled={!draft.trim() || creating}
                    onClick={() => {
                      void handleCreate().then(() => {
                        setMobileComposerOpen(false);
                      });
                    }}
                  >
                    {creating ? "保存中…" : "添加任务"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {draftDateEditor && (
        <TaskDatePopover
          anchorRect={draftDateEditor}
          dates={draftDates}
          onChange={(dates) => setDraftDates(dates)}
          onClose={() => setDraftDateEditor(null)}
        />
      )}
    </main>
  );
}
