import { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Square,
  ExternalLink,
} from "lucide-react";
import { listNotes, readNote } from "../storage";
import { extractNoteTasks } from "../libraryViews";
import type { EditorDocBridge } from "../EditorPane";
import type { Note } from "../types";

type TaskFilter = "all" | "open" | "done";

type NoteTaskSummary = {
  note: Note;
  done: number;
  total: number;
};

export function SidebarTaskOverview({
  root,
  android,
  selected,
  docBridge,
  query,
  disabled,
  onOpenNote,
  onOpenFullTasksView,
}: {
  root: string;
  android: boolean;
  selected: Note | null;
  docBridge: EditorDocBridge | null;
  query: string;
  disabled: boolean;
  onOpenNote: (note: Note) => void;
  onOpenFullTasksView: () => void;
}) {
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [activeDocExpanded, setActiveDocExpanded] = useState(true);
  const [expandedSectionPos, setExpandedSectionPos] = useState<number | null>(
    null,
  );
  const [otherNotes, setOtherNotes] = useState<NoteTaskSummary[]>([]);
  const [loading, setLoading] = useState(false);

  // Scan library notes for task counts
  useEffect(() => {
    if (!root) {
      setOtherNotes([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const allNotes = await listNotes(android, root);
        const results: NoteTaskSummary[] = [];
        await Promise.all(
          allNotes.slice(0, 120).map(async (n) => {
            if (selected && n.path === selected.path) return;
            try {
              const d = await readNote(android, root, n.path);
              const items = extractNoteTasks(n, d.content);
              if (items.length > 0) {
                const done = items.filter((t) => t.checked).length;
                results.push({ note: n, done, total: items.length });
              }
            } catch {
              // Skip unreadable notes
            }
          }),
        );
        if (!cancelled) {
          results.sort((a, b) => {
            const aOpen = a.total - a.done;
            const bOpen = b.total - b.done;
            if (aOpen !== bOpen) return bOpen - aOpen;
            return a.note.name.localeCompare(b.note.name, "zh-CN");
          });
          setOtherNotes(results);
        }
      } catch {
        if (!cancelled) setOtherNotes([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, android, selected?.path]);

  // Active document live stats from docBridge
  const activeDocTasks = docBridge?.tasks || [];
  const activeDocDone = activeDocTasks.filter((t) => t.checked).length;
  const activeDocTotal = activeDocTasks.length;
  const activeDocPct =
    activeDocTotal > 0 ? Math.round((activeDocDone / activeDocTotal) * 100) : 0;

  const activeSections = useMemo(() => {
    const secs = (docBridge?.sectionTasks || []).filter((s) => s.total > 0);
    return secs;
  }, [docBridge?.sectionTasks]);

  // Default-expand the first incomplete section
  useEffect(() => {
    if (expandedSectionPos !== null) return;
    const firstIncomplete = activeSections.find((s) => s.done < s.total);
    if (firstIncomplete) {
      setExpandedSectionPos(firstIncomplete.headingPos);
    } else if (activeSections.length > 0) {
      setExpandedSectionPos(activeSections[0].headingPos);
    }
  }, [activeSections, expandedSectionPos]);

  const otherDone = otherNotes.reduce((acc, n) => acc + n.done, 0);
  const otherTotal = otherNotes.reduce((acc, n) => acc + n.total, 0);
  const globalDone = activeDocDone + otherDone;
  const globalTotal = activeDocTotal + otherTotal;
  const globalOpen = globalTotal - globalDone;
  const globalPct =
    globalTotal > 0 ? Math.round((globalDone / globalTotal) * 100) : 0;

  const q = query.trim().toLowerCase();

  const filteredOtherNotes = useMemo(() => {
    return otherNotes.filter((item) => {
      if (q && !item.note.name.toLowerCase().includes(q)) return false;
      if (filter === "open") return item.done < item.total;
      if (filter === "done") return item.done > 0 && item.done === item.total;
      return true;
    });
  }, [otherNotes, filter, q]);

  const filterTasks = <T extends { checked: boolean; text: string }>(
    list: T[],
  ) =>
    list.filter((t) => {
      if (q && !t.text.toLowerCase().includes(q)) return false;
      if (filter === "open") return !t.checked;
      if (filter === "done") return t.checked;
      return true;
    });

  return (
    <div className="qj-sidebar-tasks" aria-label="任务缩影与进度">
      {/* Global Todo Progress Card */}
      <div className="qj-st-card qj-st-global">
        <div className="qj-st-head">
          <span className="qj-st-title">全部任务进度</span>
          <span className="qj-st-stat">
            {globalDone} / {globalTotal} · {globalPct}%
          </span>
        </div>
        <div className="qj-micro-bar">
          <div
            className="qj-micro-bar-fill"
            style={{ width: `${globalPct}%` }}
          />
        </div>
        <div className="qj-st-filters" role="group" aria-label="任务状态筛选">
          <button
            type="button"
            className={filter === "all" ? "active" : ""}
            onClick={() => setFilter("all")}
          >
            全部
          </button>
          <button
            type="button"
            className={filter === "open" ? "active" : ""}
            onClick={() => setFilter("open")}
          >
            未完成 {globalOpen}
          </button>
          <button
            type="button"
            className={filter === "done" ? "active" : ""}
            onClick={() => setFilter("done")}
          >
            已完成 {globalDone}
          </button>
        </div>
      </div>

      {/* Active Document Section Progress Breakdown */}
      {selected && docBridge && activeDocTotal > 0 && (
        <div className="qj-st-card qj-st-active-doc">
          <button
            type="button"
            className="qj-st-doc-head"
            onClick={() => setActiveDocExpanded((v) => !v)}
          >
            <span className="qj-st-doc-left">
              {activeDocExpanded ? (
                <ChevronDown size={13} />
              ) : (
                <ChevronRight size={13} />
              )}
              <span className="qj-st-doc-name">{selected.name}</span>
            </span>
            <span className="qj-st-stat">
              {activeDocDone} / {activeDocTotal}
            </span>
          </button>
          <div className="qj-micro-bar">
            <div
              className="qj-micro-bar-fill"
              style={{ width: `${activeDocPct}%` }}
            />
          </div>
          {activeDocExpanded && (
            <>
              <div className="qj-st-divider" />
              {activeSections.length > 0 ? (
                <div className="qj-st-sections">
                  {activeSections.map((sec) => {
                    const secPct =
                      sec.total > 0
                        ? Math.round((sec.done / sec.total) * 100)
                        : 0;
                    const secComplete = sec.total > 0 && sec.done >= sec.total;
                    const isExpanded = expandedSectionPos === sec.headingPos;
                    const visibleTasks = filterTasks(sec.tasks);
                    if (
                      filter === "open" &&
                      secComplete &&
                      visibleTasks.length === 0
                    ) {
                      return null;
                    }
                    if (filter === "done" && sec.done === 0) {
                      return null;
                    }
                    return (
                      <div
                        key={sec.headingPos}
                        className={
                          "qj-st-section " + (isExpanded ? "active" : "")
                        }
                      >
                        <button
                          type="button"
                          className="qj-st-section-head"
                          onClick={() => {
                            setExpandedSectionPos(
                              isExpanded ? null : sec.headingPos,
                            );
                            docBridge.jumpToPos(sec.headingPos);
                          }}
                        >
                          <span className="qj-st-section-name">
                            {sec.headingTitle}
                          </span>
                          <span
                            className={
                              "qj-st-section-ratio " +
                              (secComplete ? "done" : "")
                            }
                          >
                            {sec.done}/{sec.total}
                            {secComplete && <Check size={11} />}
                          </span>
                        </button>
                        <div
                          className={
                            "qj-micro-bar " + (secComplete ? "complete" : "")
                          }
                        >
                          <div
                            className="qj-micro-bar-fill"
                            style={{ width: `${secPct}%` }}
                          />
                        </div>
                        {isExpanded && visibleTasks.length > 0 && (
                          <div className="qj-st-quick-tasks">
                            {visibleTasks.map((t) => (
                              <button
                                key={t.pos}
                                type="button"
                                className={
                                  "qj-st-quick-task " +
                                  (t.checked ? "done" : "")
                                }
                                disabled={!docBridge.editable}
                                onClick={() => docBridge.toggleTask(t.pos)}
                              >
                                {t.checked ? (
                                  <CheckSquare size={12} />
                                ) : (
                                  <Square size={12} />
                                )}
                                <span>{t.text || "空任务项"}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="qj-st-quick-tasks">
                  {filterTasks(activeDocTasks).map((t) => (
                    <button
                      key={t.pos}
                      type="button"
                      className={
                        "qj-st-quick-task " + (t.checked ? "done" : "")
                      }
                      disabled={!docBridge.editable}
                      onClick={() => docBridge.toggleTask(t.pos)}
                    >
                      {t.checked ? (
                        <CheckSquare size={12} />
                      ) : (
                        <Square size={12} />
                      )}
                      <span>{t.text || "空任务项"}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Other Notes with Tasks */}
      {filteredOtherNotes.length > 0 && (
        <div className="qj-st-other-list">
          {filteredOtherNotes.map((item) => {
            const pct =
              item.total > 0 ? Math.round((item.done / item.total) * 100) : 0;
            const complete = item.total > 0 && item.done >= item.total;
            return (
              <button
                key={item.note.path}
                type="button"
                className="qj-st-note-card"
                disabled={disabled}
                onClick={() => onOpenNote(item.note)}
              >
                <div className="qj-st-note-row">
                  <span className="qj-st-note-left">
                    <ChevronRight size={12} />
                    <span className="qj-st-note-name">{item.note.name}</span>
                  </span>
                  <span
                    className={
                      "qj-st-section-ratio " + (complete ? "done" : "")
                    }
                  >
                    {item.done} / {item.total}
                    {complete && <Check size={11} />}
                  </span>
                </div>
                <div className={"qj-micro-bar " + (complete ? "complete" : "")}>
                  <div
                    className="qj-micro-bar-fill"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {!loading && globalTotal === 0 && (
        <p className="search-message">笔记库暂无任务项</p>
      )}

      <button
        type="button"
        className="qj-st-open-full"
        disabled={disabled}
        onClick={onOpenFullTasksView}
      >
        <ExternalLink size={12} />
        <span>打开全部任务汇聚视图</span>
      </button>
    </div>
  );
}
