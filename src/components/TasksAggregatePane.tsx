import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import {
  extractNoteTasks,
  toggleTaskInContent,
  type LibraryTaskItem,
} from "../libraryViews";
import { listNotes, readNote } from "../storage";
import type { Note } from "../types";

type TaskFilter = "all" | "todo" | "done";

export function TasksAggregatePane({
  root,
  android,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenNote,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenNote: (note: Note) => void;
}) {
  const [tasks, setTasks] = useState<LibraryTaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Record<string, boolean>
  >({});
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<TaskFilter>("all");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    const scan = async () => {
      try {
        const notes = await listNotes(android, root);
        const collected = await Promise.all(
          notes.map(async (note) => {
            try {
              const data = await readNote(android, root, note.path);
              return extractNoteTasks(note, data.content);
            } catch {
              return [] as LibraryTaskItem[];
            }
          }),
        );
        if (!active) return;
        setTasks(collected.flat());
        setLoading(false);
      } catch (e) {
        if (!active) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      }
    };

    void scan();
    return () => {
      active = false;
    };
  }, [root, android]);

  const handleToggle = async (item: LibraryTaskItem) => {
    if (android || togglingId) return;
    setTogglingId(item.id);
    setError("");
    try {
      const latest = await readNote(false, root, item.note.path);
      const updated = toggleTaskInContent(item.note, latest.content, item.index);
      if (updated === null) {
        throw new Error("未能在原文件中定位该待办项，请刷新后重试。");
      }
      await invoke<string>("save_note", {
        root,
        path: item.note.path,
        content: updated,
        expectedRevision: latest.revision,
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.id === item.id ? { ...t, checked: !t.checked } : t,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTogglingId(null);
    }
  };

  const stats = useMemo(() => {
    const total = tasks.length;
    const done = tasks.filter((t) => t.checked).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, todo: total - done, pct };
  }, [tasks]);

  const noteProgressMap = useMemo(() => {
    const map = new Map<string, { done: number; total: number; pct: number }>();
    for (const item of tasks) {
      const cur = map.get(item.note.path) || { done: 0, total: 0, pct: 0 };
      cur.total += 1;
      if (item.checked) cur.done += 1;
      cur.pct = cur.total > 0 ? Math.round((cur.done / cur.total) * 100) : 0;
      map.set(item.note.path, cur);
    }
    return map;
  }, [tasks]);

  const visible = useMemo(() => {
    if (filter === "todo") return tasks.filter((t) => !t.checked);
    if (filter === "done") return tasks.filter((t) => t.checked);
    return tasks;
  }, [tasks, filter]);

  const groups = useMemo(() => {
    const map = new Map<string, { note: Note; items: LibraryTaskItem[] }>();
    for (const item of visible) {
      const existing = map.get(item.note.path);
      if (existing) {
        existing.items.push(item);
      } else {
        map.set(item.note.path, { note: item.note, items: [item] });
      }
    }
    return Array.from(map.values());
  }, [visible]);

  const isMockRoot = !root || root.startsWith("mock://");
  const libName = isMockRoot ? "我的笔记" : root.split("/").pop() || "我的笔记";

  return (
    <main className="workspace-card">
      <div className="pen-top-nav">
        <div className="pen-nav-left">
          {sidebarCollapsed && (
            <button
              type="button"
              className="pen-sidebar-toggle"
              title="展开侧栏"
              aria-label="展开侧栏"
              onClick={onToggleSidebar}
            >
              <PanelLeftOpen size={16} />
            </button>
          )}
          <span className="pen-nav-title">待办</span>
        </div>
        <span className="pen-nav-lib">{libName} · 本地文件夹</span>
      </div>

      <div className="pen-page-body">
        <header className="pen-section-head">
          <div>
            <h1>待办</h1>
            <p className="dir-meta">来自笔记中的待办事项</p>
          </div>
          <div className="pen-seg-tabs" role="tablist" aria-label="待办筛选">
            <button
              type="button"
              className={filter === "all" ? "active" : ""}
              onClick={() => setFilter("all")}
            >
              全部{stats.total > 0 ? ` ${stats.total}` : ""}
            </button>
            <button
              type="button"
              className={filter === "todo" ? "active" : ""}
              onClick={() => setFilter("todo")}
            >
              未完成{stats.todo > 0 ? ` ${stats.todo}` : ""}
            </button>
            <button
              type="button"
              className={filter === "done" ? "active" : ""}
              onClick={() => setFilter("done")}
            >
              已完成{stats.done > 0 ? ` ${stats.done}` : ""}
            </button>
          </div>
        </header>

        {stats.total > 0 && (
          <div
            className={
              "qj-tasks-progress-card" +
              (stats.pct === 100 ? " is-complete" : "")
            }
          >
            <div className="qj-tasks-progress-head">
              <span className="qj-tasks-progress-title">全部待办进度</span>
              <span className="qj-tasks-progress-num">
                {stats.pct === 100
                  ? `✓ 全部完成 · ${stats.done} / ${stats.total}`
                  : `${stats.done} / ${stats.total} · ${stats.pct}%`}
              </span>
            </div>
            <div className="qj-tasks-progress-track">
              <div
                className="qj-tasks-progress-fill"
                style={{ width: `${stats.pct}%` }}
              />
            </div>
          </div>
        )}

        {error && <p className="error">{error}</p>}

        {loading && tasks.length === 0 ? (
          <p className="hint">正在汇聚笔记中的待办事项…</p>
        ) : groups.length === 0 ? (
          <p className="hint">
            {tasks.length === 0
              ? "暂无待办事项。在笔记中输入 / 插入「待办列表」或使用 - [ ] 即可自动汇聚。"
              : "当前筛选下没有待办事项。"}
          </p>
        ) : (
          <div className="pen-task-groups">
            {groups.map(({ note, items }) => {
              const collapsed = Boolean(collapsedGroups[note.path]);
              const noteProg = noteProgressMap.get(note.path);
              return (
                <section key={note.path} className="pen-task-group">
                  <div className="pen-task-group-head">
                    <button
                      type="button"
                      className="pen-task-group-toggle"
                      aria-label={collapsed ? "展开分组" : "收起分组"}
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [note.path]: !prev[note.path],
                        }))
                      }
                    >
                      {collapsed ? (
                        <ChevronRight size={15} />
                      ) : (
                        <ChevronDown size={15} />
                      )}
                    </button>
                    <FileText size={16} className="pen-task-group-icon" />
                    <button
                      type="button"
                      className="pen-task-group-title"
                      onClick={() => onOpenNote(note)}
                    >
                      {note.name}
                    </button>
                    {noteProg && (
                      <span
                        className={
                          "qj-note-task-ratio" +
                          (noteProg.pct === 100 ? " is-complete" : "")
                        }
                      >
                        {noteProg.done} / {noteProg.total}
                      </span>
                    )}
                    <span className="pen-task-group-folder">
                      {note.folder || "根目录"}
                    </span>
                  </div>
                  {noteProg && (
                    <div className="qj-note-task-bar">
                      <div
                        className="qj-note-task-bar-fill"
                        style={{ width: `${noteProg.pct}%` }}
                      />
                    </div>
                  )}
                  {!collapsed &&
                    items.map((item) => (
                      <div
                        key={item.id}
                        className={
                          "pen-task-item " + (item.checked ? "done" : "")
                        }
                      >
                        <button
                          type="button"
                          className={
                            "pen-checkbox " + (item.checked ? "checked" : "")
                          }
                          disabled={android || togglingId === item.id}
                          aria-label={
                            item.checked ? "标记为未完成" : "标记为已完成"
                          }
                          onClick={() => void handleToggle(item)}
                        >
                          {item.checked && <Check size={12} strokeWidth={3} />}
                        </button>
                        <button
                          type="button"
                          className="pen-task-content"
                          onClick={() => onOpenNote(item.note)}
                        >
                          <span className="pen-task-text">{item.text}</span>
                          <small className="pen-task-meta">
                            来自《{item.note.name}》
                          </small>
                        </button>
                      </div>
                    ))}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
