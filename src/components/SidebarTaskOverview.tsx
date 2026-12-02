import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Square,
  ExternalLink,
} from "lucide-react";
import { listNotes, readNote } from "../storage";
import {
  extractDailyNoteDateKey,
  extractNoteTasks,
  mapWithLimit,
  type LibraryTaskItem,
} from "../libraryViews";
import { isTaskLibraryNote } from "../taskDates";
import type { EditorDocBridge } from "../EditorPane";
import type { Note } from "../types";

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
  onSelectTask,
}: {
  root: string;
  android: boolean;
  selected: Note | null;
  docBridge: EditorDocBridge | null;
  query: string;
  disabled: boolean;
  onOpenNote: (note: Note) => void;
  onOpenFullTasksView: () => void;
  onSelectTask?: (item: LibraryTaskItem) => void;
}) {
  const [activeDocExpanded, setActiveDocExpanded] = useState(true);
  const [unarchivedExpanded, setUnarchivedExpanded] = useState(true);
  const [globalExpanded, setGlobalExpanded] = useState(true);
  const [expandedSectionPos, setExpandedSectionPos] = useState<number | null>(
    null,
  );
  const [otherNotes, setOtherNotes] = useState<NoteTaskSummary[]>([]);
  const [unarchivedTasks, setUnarchivedTasks] = useState<LibraryTaskItem[]>([]);
  const [showAllOtherNotes, setShowAllOtherNotes] = useState(false);
  const [loading, setLoading] = useState(false);

  // Scan library notes for task counts (including unarchived Tasks/ library tasks)
  useEffect(() => {
    if (!root) {
      setOtherNotes([]);
      setUnarchivedTasks([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const allNotes = await listNotes(android, root, {
          includeTaskFiles: true,
        });
        const nextUnarchived: LibraryTaskItem[] = [];
        const summaries = await mapWithLimit(allNotes, 6, async (n) => {
          if (selected && n.path === selected.path) return null;
          // 日历每日笔记任务只在日历与「任务」页展示，不进入侧栏缩影
          if (extractDailyNoteDateKey(n)) {
            return null;
          }
          try {
            const d = await readNote(android, root, n.path);
            const items = extractNoteTasks(n, d.content);
            if (items.length === 0) return null;
            if (isTaskLibraryNote(n)) {
              for (const it of items) {
                nextUnarchived.push({ ...it, source: "tasklib" });
              }
              return null;
            }
            return {
              note: n,
              done: items.filter((t) => t.checked).length,
              total: items.length,
            };
          } catch {
            return null;
          }
        });
        const results: NoteTaskSummary[] = summaries.flatMap((item) =>
          item ? [item] : [],
        );
        if (!cancelled) {
          results.sort((a, b) => {
            const aOpen = a.total - a.done;
            const bOpen = b.total - b.done;
            if (aOpen !== bOpen) return bOpen - aOpen;
            return a.note.name.localeCompare(b.note.name, "zh-CN");
          });
          setOtherNotes(results);
          setUnarchivedTasks(nextUnarchived);
        }
      } catch {
        if (!cancelled) {
          setOtherNotes([]);
          setUnarchivedTasks([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, android, selected?.path]);

  // Active document live stats from docBridge (only uncompleted tasks)
  const activeDocTasks = docBridge?.tasks || [];
  const activeDocDone = activeDocTasks.filter((t) => t.checked).length;
  const activeDocTotal = activeDocTasks.length;
  const activeDocOpen = activeDocTotal - activeDocDone;

  const activeSections = useMemo(() => {
    return (docBridge?.sectionTasks || []).filter((s) => s.done < s.total);
  }, [docBridge?.sectionTasks]);

  // Default-expand the first incomplete section
  useEffect(() => {
    if (expandedSectionPos !== null) return;
    if (activeSections.length > 0) {
      setExpandedSectionPos(activeSections[0].headingPos);
    }
  }, [activeSections, expandedSectionPos]);

  const otherDone = otherNotes.reduce((acc, n) => acc + n.done, 0);
  const otherTotal = otherNotes.reduce((acc, n) => acc + n.total, 0);
  const unarchivedDone = unarchivedTasks.filter((t) => t.checked).length;
  const unarchivedTotal = unarchivedTasks.length;
  const unarchivedOpen = unarchivedTotal - unarchivedDone;
  const globalDone = activeDocDone + otherDone + unarchivedDone;
  const globalTotal = activeDocTotal + otherTotal + unarchivedTotal;
  const globalOpen = globalTotal - globalDone;

  const q = query.trim().toLowerCase();

  const filteredOtherNotes = useMemo(() => {
    return otherNotes.filter((item) => {
      if (q && !item.note.name.toLowerCase().includes(q)) return false;
      return item.done < item.total;
    });
  }, [otherNotes, q]);

  const filterTasks = <T extends { checked: boolean; text: string }>(
    list: T[],
  ) =>
    list.filter(
      (t) => !t.checked && (!q || t.text.toLowerCase().includes(q)),
    );

  return (
    <div className="qj-sidebar-tasks" aria-label="未完成任务概览">
      {/* Global Open Todo Summary Card */}
      {globalOpen > 0 && (
        <div className="qj-st-card qj-st-global">
          <button
            type="button"
            className="qj-st-head qj-st-head-toggle"
            onClick={() => setGlobalExpanded((v) => !v)}
          >
            <span className="qj-st-title">
              {globalExpanded ? (
                <ChevronDown size={12} />
              ) : (
                <ChevronRight size={12} />
              )}
              任务
            </span>
            <span className="qj-st-open-count">{globalOpen}</span>
          </button>
          {globalExpanded && (
            <div className="qj-st-filters" role="group" aria-label="任务状态">
              <span className="qj-st-global-stat">
                只显示未完成任务
              </span>
            </div>
          )}
        </div>
      )}

      {/* Active Document Open Tasks Breakdown */}
      {selected && docBridge && activeDocOpen > 0 && (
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
            <span className="qj-st-doc-progress">
              <span className="qj-st-stat">{activeDocOpen}</span>
            </span>
          </button>
          {activeDocExpanded && (
            <>
              <div className="qj-st-divider" />
              {activeSections.length > 0 ? (
                <div className="qj-st-sections">
                  {activeSections.map((sec) => {
                    const isExpanded = expandedSectionPos === sec.headingPos;
                    const visibleTasks = filterTasks(sec.tasks);
                    if (visibleTasks.length === 0) return null;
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
                          <span className="qj-st-section-right">
                            <span className="qj-st-section-ratio">
                              {visibleTasks.length}
                            </span>
                          </span>
                        </button>
                        {isExpanded && (
                          <div className="qj-st-quick-tasks">
                            {visibleTasks.map((t) => (
                              <button
                                key={t.pos}
                                type="button"
                                className="qj-st-quick-task"
                                disabled={!docBridge.editable}
                                onClick={() => docBridge.toggleTask(t.pos)}
                              >
                                <Square size={12} />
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
                      className="qj-st-quick-task"
                      disabled={!docBridge.editable}
                      onClick={() => docBridge.toggleTask(t.pos)}
                    >
                      <Square size={12} />
                      <span>{t.text || "空任务项"}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Unarchived Tasks (independent tasks not belonging to any document) */}
      {unarchivedOpen > 0 && (() => {
        const visibleUnarchived = filterTasks(unarchivedTasks);
        if (visibleUnarchived.length === 0) return null;
        const previewItems = visibleUnarchived.slice(0, 10);
        const hiddenCount = visibleUnarchived.length - previewItems.length;
        return (
          <div className="qj-st-card qj-st-active-doc">
            <button
              type="button"
              className="qj-st-doc-head"
              onClick={() => setUnarchivedExpanded((v) => !v)}
            >
              <span className="qj-st-doc-left">
                {unarchivedExpanded ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )}
                <span className="qj-st-doc-name">未归档</span>
              </span>
              <span className="qj-st-doc-progress">
                <span className="qj-st-stat">{visibleUnarchived.length}</span>
              </span>
            </button>
            {unarchivedExpanded && (
              <>
                <div className="qj-st-divider" />
                <div className="qj-st-quick-tasks">
                  {previewItems.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="qj-st-quick-task"
                      disabled={disabled}
                      title="跳转到该任务"
                      onClick={() =>
                        onSelectTask ? onSelectTask(t) : onOpenFullTasksView()
                      }
                    >
                      <Square size={12} />
                      <span>{t.text || "空任务项"}</span>
                    </button>
                  ))}
                  {hiddenCount > 0 && (
                    <button
                      type="button"
                      className="qj-st-more-link"
                      disabled={disabled}
                      onClick={onOpenFullTasksView}
                    >
                      还有 {hiddenCount} 条未归档任务…
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        );
      })()}

      {/* Other Notes with Uncompleted Tasks */}
      {filteredOtherNotes.length > 0 && (() => {
        const visibleOther = showAllOtherNotes
          ? filteredOtherNotes
          : filteredOtherNotes.slice(0, 10);
        const remainingNotes = filteredOtherNotes.length - visibleOther.length;
        return (
          <div className="qj-st-other-list">
            {visibleOther.map((item) => {
              const openCount = item.total - item.done;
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
                    <span className="qj-st-note-right">
                      <span className="qj-st-section-ratio">{openCount}</span>
                    </span>
                  </div>
                </button>
              );
            })}
            {filteredOtherNotes.length > 10 && (
              <button
                type="button"
                className="qj-st-more-link"
                onClick={() => setShowAllOtherNotes((v) => !v)}
              >
                {remainingNotes > 0
                  ? `展开其余 ${remainingNotes} 个文档`
                  : "收起部分文档"}
              </button>
            )}
          </div>
        );
      })()}

      {!loading && globalOpen === 0 && (
        <p className="search-message">
          {globalTotal === 0 ? "笔记库暂无任务项" : "没有未完成任务"}
        </p>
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
