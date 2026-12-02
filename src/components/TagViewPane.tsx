import { useEffect, useMemo, useRef, useState } from "react";
import { CheckSquare, FileText, Square, Trash2, X } from "lucide-react";
import { listNotes } from "../storage";
import { trashCopy } from "../platformTerms";
import { MAX_GLOBAL_TAGS, normalizeTagName } from "../tags";
import type { Note } from "../types";
import { SidebarExpandButton } from "./SidebarExpandButton";
import { TagChip } from "./TagPicker";

export function TagViewPane({
  root,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  poolTags,
  fileTags,
  focusTag,
  onOpenNote,
  onCreateTag,
  onRemoveTag,
  onRemoveTagFromNotes,
  onDeleteNotes,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  poolTags: string[];
  fileTags: Record<string, string[]>;
  focusTag?: string | null;
  onOpenNote: (note: Note) => void;
  onCreateTag: (tag: string) => boolean;
  onRemoveTag: (tag: string) => void;
  onRemoveTagFromNotes?: (paths: string[], tag: string) => void;
  onDeleteNotes?: (notes: Note[]) => Promise<void>;
}) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(new Set());
  const [confirmRemoveTag, setConfirmRemoveTag] = useState(false);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [confirmSingleDelete, setConfirmSingleDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  const clearConfirmTimer = () => {
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (focusTag) setSelected(focusTag);
  }, [focusTag]);

  useEffect(() => {
    let active = true;
    setLoadingNotes(true);
    setError("");
    void listNotes(android, root)
      .then((items) => {
        if (!active) return;
        setNotes(items);
        setLoadingNotes(false);
      })
      .catch((e) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoadingNotes(false);
      });
    return () => {
      active = false;
    };
  }, [root, android]);

  const allTags = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    const add = (tag: string) => {
      if (!tag || seen.has(tag)) return;
      seen.add(tag);
      list.push(tag);
    };
    poolTags.forEach(add);
    Object.values(fileTags).forEach((tags) => tags.forEach(add));
    return list;
  }, [poolTags, fileTags]);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    const existingPaths = new Set(notes.map((n) => n.path));
    for (const [path, tags] of Object.entries(fileTags)) {
      if (notes.length > 0 && !existingPaths.has(path)) continue;
      for (const tag of tags) {
        map.set(tag, (map.get(tag) || 0) + 1);
      }
    }
    return map;
  }, [fileTags, notes]);

  const activeTag =
    selected && allTags.includes(selected) ? selected : allTags[0] || null;

  useEffect(() => {
    clearConfirmTimer();
    setConfirmRemoveTag(false);
    setConfirmBatchDelete(false);
    setConfirmSingleDelete(null);
    setCheckedPaths(new Set());
  }, [activeTag]);

  useEffect(() => () => clearConfirmTimer(), []);

  const taggedFiles = useMemo(() => {
    if (!activeTag) return [];
    return notes.filter((note) => fileTags[note.path]?.includes(activeTag));
  }, [notes, fileTags, activeTag]);

  // 列表变动时清理已不存在的勾选路径
  useEffect(() => {
    setCheckedPaths((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(taggedFiles.map((n) => n.path));
      const next = new Set(Array.from(prev).filter((p) => valid.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [taggedFiles]);

  const full = poolTags.length >= MAX_GLOBAL_TAGS;
  const allChecked =
    taggedFiles.length > 0 && checkedPaths.size === taggedFiles.length;
  const selectedNotes = useMemo(
    () => taggedFiles.filter((n) => checkedPaths.has(n.path)),
    [taggedFiles, checkedPaths],
  );

  const submitTag = () => {
    const clean = normalizeTagName(draft);
    if (!clean) return;
    if (onCreateTag(clean)) {
      setDraft("");
      setSelected(clean);
    }
  };

  const toggleCheck = (path: string) => {
    setConfirmBatchDelete(false);
    setCheckedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleCheckAll = () => {
    setConfirmBatchDelete(false);
    if (allChecked) {
      setCheckedPaths(new Set());
    } else {
      setCheckedPaths(new Set(taggedFiles.map((n) => n.path)));
    }
  };

  const handleDeleteList = async (targets: Note[]) => {
    if (!onDeleteNotes || targets.length === 0 || deleting) return;
    setDeleting(true);
    setError("");
    try {
      await onDeleteNotes(targets);
      const removed = new Set(targets.map((n) => n.path));
      setNotes((prev) => prev.filter((n) => !removed.has(n.path)));
      setCheckedPaths((prev) => {
        const next = new Set(prev);
        removed.forEach((p) => next.delete(p));
        return next;
      });
      setConfirmBatchDelete(false);
      setConfirmSingleDelete(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(false);
    }
  };

  const totalCount = activeTag ? taggedFiles.length : 0;

  return (
    <main className="workspace-card qj-tag-view">
      <div className="pen-page-body qj-tv-body">
        <header className="pen-section-head qj-tv-head">
          <div className="qj-title-row">
            {sidebarCollapsed && onToggleSidebar && (
              <SidebarExpandButton onClick={onToggleSidebar} />
            )}
          </div>
          <div className="qj-tv-create">
            <input
              value={draft}
              maxLength={24}
              placeholder={
                full
                  ? `标签已满 ${MAX_GLOBAL_TAGS} 个`
                  : "新建文件标签"
              }
              disabled={full}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  submitTag();
                }
              }}
            />
            <button type="button" disabled={full || !draft.trim()} onClick={submitTag}>
              新建
            </button>
          </div>
        </header>

        {error && <p className="error">{error}</p>}

        <div className="qj-tv-cloud" role="list" aria-label="全部文件标签">
          {allTags.length === 0 && !loadingNotes ? (
            <p className="hint">
              {android
                ? "还没有标签。在上方输入名称新建一个，再到笔记里用「标签」标记。"
                : "还没有文件标签。在笔记标题旁点击「标签」，或在右上角新建一个（如「临时文件」）。"}
            </p>
          ) : (
            allTags.map((tag) => (
              <TagChip
                key={tag}
                tag={tag}
                pool={poolTags}
                active={tag === activeTag}
                count={counts.get(tag) || 0}
                onClick={() => setSelected(tag)}
              />
            ))
          )}
        </div>

        {activeTag && (
          <>
            <div className="qj-tv-active">
              <div className="qj-tv-active-title">
                <TagChip tag={activeTag} pool={poolTags} />
                <span className="qj-tv-active-count">{totalCount} 个文件</span>
              </div>
              <div className="qj-tv-active-ops">
                {checkedPaths.size > 0 ? (
                  <>
                    <span className="qj-tv-selected-hint">
                      已选 {checkedPaths.size} 个
                    </span>
                    {onRemoveTagFromNotes && (
                      <button
                        type="button"
                        className="qj-tv-action"
                        disabled={deleting}
                        onClick={() => {
                          onRemoveTagFromNotes(Array.from(checkedPaths), activeTag);
                          setCheckedPaths(new Set());
                        }}
                      >
                        <X size={12} />
                        移出标签
                      </button>
                    )}
                    {!android && onDeleteNotes && (
                      <button
                        type="button"
                        className={
                          "qj-tv-remove" + (confirmBatchDelete ? " confirm" : "")
                        }
                        disabled={deleting}
                        onClick={() => {
                          if (!confirmBatchDelete) {
                            setConfirmBatchDelete(true);
                            clearConfirmTimer();
                            confirmTimerRef.current = window.setTimeout(() => {
                              setConfirmBatchDelete(false);
                              confirmTimerRef.current = null;
                            }, 3200);
                            return;
                          }
                          clearConfirmTimer();
                          void handleDeleteList(selectedNotes);
                        }}
                      >
                        <Trash2 size={12} />
                        {confirmBatchDelete
                          ? `确认删除 ${selectedNotes.length} 个`
                          : "删除文件"}
                      </button>
                    )}
                  </>
                ) : (
                  poolTags.includes(activeTag) && (
                    <button
                      type="button"
                      className={
                        "qj-tv-remove" + (confirmRemoveTag ? " confirm" : "")
                      }
                      onClick={() => {
                        if (!confirmRemoveTag) {
                          setConfirmRemoveTag(true);
                          clearConfirmTimer();
                          confirmTimerRef.current = window.setTimeout(() => {
                            setConfirmRemoveTag(false);
                            confirmTimerRef.current = null;
                          }, 2600);
                          return;
                        }
                        clearConfirmTimer();
                        onRemoveTag(activeTag);
                        setConfirmRemoveTag(false);
                        setSelected(null);
                      }}
                    >
                      <Trash2 size={12} />
                      {confirmRemoveTag ? "确认移除标签" : "移除标签"}
                    </button>
                  )
                )}
              </div>
            </div>

            <section className="qj-tv-section" aria-label="文件">
              <div className="qj-tv-section-head">
                <div className="qj-tv-section-left">
                  {taggedFiles.length > 0 && (
                    <button
                      type="button"
                      className={
                        "qj-tv-check" + (allChecked ? " checked" : "")
                      }
                      aria-label={allChecked ? "取消全选" : "全选当前标签下的文件"}
                      onClick={toggleCheckAll}
                    >
                      {allChecked ? (
                        <CheckSquare size={14} />
                      ) : (
                        <Square size={14} />
                      )}
                    </button>
                  )}
                  <span className="qj-tv-section-title">
                    <FileText size={14} /> 文件
                  </span>
                </div>
                <span className="qj-tv-section-count">{taggedFiles.length}</span>
              </div>
              {loadingNotes ? (
                <p className="qj-tv-empty">正在读取文件列表…</p>
              ) : taggedFiles.length === 0 ? (
                <p className="qj-tv-empty">没有带此标签的文件</p>
              ) : (
                <div className="qj-tv-list">
                  {taggedFiles.map((note) => {
                    const checked = checkedPaths.has(note.path);
                    const confirmingDelete = confirmSingleDelete === note.path;
                    return (
                      <div
                        key={note.path}
                        className={"qj-tv-row" + (checked ? " is-checked" : "")}
                      >
                        <button
                          type="button"
                          className={"qj-tv-check" + (checked ? " checked" : "")}
                          aria-label={checked ? `取消选择 ${note.name}` : `选择 ${note.name}`}
                          onClick={() => toggleCheck(note.path)}
                        >
                          {checked ? (
                            <CheckSquare size={14} />
                          ) : (
                            <Square size={14} />
                          )}
                        </button>
                        <button
                          type="button"
                          className="qj-tv-row-main"
                          onClick={() => onOpenNote(note)}
                        >
                          <FileText size={14} className="qj-tv-row-icon" />
                          <span className="qj-tv-row-name">{note.name}</span>
                          <span className="qj-tv-row-meta">
                            {note.folder || "根目录"}
                          </span>
                        </button>
                        <div className="qj-tv-row-actions">
                          {onRemoveTagFromNotes && (
                            <button
                              type="button"
                              className="qj-tv-row-act"
                              title={`从「${activeTag}」移出`}
                              aria-label={`从「${activeTag}」移出 ${note.name}`}
                              disabled={deleting}
                              onClick={() =>
                                onRemoveTagFromNotes([note.path], activeTag)
                              }
                            >
                              <X size={13} />
                            </button>
                          )}
                          {!android && onDeleteNotes && (
                            <button
                              type="button"
                              className={
                                "qj-tv-row-act danger" +
                                (confirmingDelete ? " confirm" : "")
                              }
                              title={
                                confirmingDelete
                                  ? `再次点击${trashCopy().menu}`
                                  : trashCopy().menu
                              }
                              aria-label={
                                confirmingDelete
                                  ? `确认删除 ${note.name}`
                                  : `删除 ${note.name}`
                              }
                              disabled={deleting}
                              onClick={() => {
                                if (!confirmingDelete) {
                                  setConfirmSingleDelete(note.path);
                                  clearConfirmTimer();
                                  confirmTimerRef.current = window.setTimeout(() => {
                                    setConfirmSingleDelete(null);
                                    confirmTimerRef.current = null;
                                  }, 2600);
                                  return;
                                }
                                clearConfirmTimer();
                                void handleDeleteList([note]);
                              }}
                            >
                              <Trash2 size={12} />
                              {confirmingDelete && <span>确认删除</span>}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
