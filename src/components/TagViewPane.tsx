import { useEffect, useMemo, useState } from "react";
import { Check, FileText, Loader2, MessageSquare, Sparkles, Star, Tag, Trash2 } from "lucide-react";
import { loadLibraryTasks, type LibraryTaskItem } from "../libraryViews";
import { listNotes } from "../storage";
import { loadAllSuijiDays, type SuijiDayGroup, type SuijiTagLevel } from "../suiji";
import { MAX_GLOBAL_TAGS, normalizeTagName, type FavoriteEntry } from "../tags";
import type { Note } from "../types";
import { toggleZoomOnDoubleClick } from "../windowZoom";
import { SidebarExpandButton } from "./SidebarExpandButton";
import { TagChip } from "./TagPicker";

type TagCounts = { files: number; suiji: number; tasks: number };

const NO_DAYS: SuijiDayGroup[] = [];

export function TagViewPane({
  root,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  poolTags,
  tagLevels,
  fileTags,
  favorites,
  focusTag,
  initialSuijiDays = NO_DAYS,
  onOpenNote,
  onOpenSuiji,
  onCreateTag,
  onRemoveTag,
  onToggleFavorite,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  poolTags: string[];
  tagLevels: Record<string, SuijiTagLevel>;
  fileTags: Record<string, string[]>;
  favorites: FavoriteEntry[];
  focusTag?: string | null;
  /** 已加载的闪念数据，命中时避免重复读盘 */
  initialSuijiDays?: SuijiDayGroup[];
  onOpenNote: (note: Note) => void;
  onOpenSuiji: (tag: string, date: string) => void;
  onCreateTag: (tag: string) => boolean;
  onRemoveTag: (tag: string) => void;
  onToggleFavorite: (note: Note) => void;
}) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [suijiDays, setSuijiDays] = useState<SuijiDayGroup[]>(initialSuijiDays);
  const [tasks, setTasks] = useState<LibraryTaskItem[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(true);
  const [loadingTasks, setLoadingTasks] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);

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

  useEffect(() => {
    if (initialSuijiDays.length > 0) {
      setSuijiDays(initialSuijiDays);
      return;
    }
    let active = true;
    void loadAllSuijiDays(android, root)
      .then((days) => {
        if (active) setSuijiDays(days);
      })
      .catch(() => {
        if (active) setSuijiDays([]);
      });
    return () => {
      active = false;
    };
  }, [root, android, initialSuijiDays]);

  useEffect(() => {
    let active = true;
    setLoadingTasks(true);
    void loadLibraryTasks(android, root)
      .then((items) => {
        if (!active) return;
        setTasks(items);
        setLoadingTasks(false);
      })
      .catch(() => {
        if (!active) return;
        setTasks([]);
        setLoadingTasks(false);
      });
    return () => {
      active = false;
    };
  }, [root, android]);

  const favoritePaths = useMemo(
    () => new Set(favorites.map((item) => item.path)),
    [favorites],
  );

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
    suijiDays.forEach((day) => day.entries.forEach((entry) => entry.tags.forEach(add)));
    tasks.forEach((item) => item.tags.forEach(add));
    return list;
  }, [poolTags, fileTags, suijiDays, tasks]);

  const counts = useMemo(() => {
    const map = new Map<string, TagCounts>();
    const bump = (tag: string, key: keyof TagCounts) => {
      const current = map.get(tag) || { files: 0, suiji: 0, tasks: 0 };
      current[key] += 1;
      map.set(tag, current);
    };
    for (const tags of Object.values(fileTags)) {
      tags.forEach((tag) => bump(tag, "files"));
    }
    for (const day of suijiDays) {
      for (const entry of day.entries) {
        entry.tags.forEach((tag) => bump(tag, "suiji"));
      }
    }
    for (const item of tasks) {
      item.tags.forEach((tag) => bump(tag, "tasks"));
    }
    return map;
  }, [fileTags, suijiDays, tasks]);

  const activeTag =
    selected && allTags.includes(selected) ? selected : allTags[0] || null;

  useEffect(() => {
    setConfirmRemove(false);
  }, [activeTag]);

  const taggedFiles = useMemo(() => {
    if (!activeTag) return [];
    return notes.filter((note) => fileTags[note.path]?.includes(activeTag));
  }, [notes, fileTags, activeTag]);

  const taggedSuiji = useMemo(() => {
    if (!activeTag) return [];
    const list: { date: string; time: string; content: string }[] = [];
    for (const day of suijiDays) {
      for (const entry of day.entries) {
        if (entry.tags.includes(activeTag)) {
          list.push({ date: entry.date, time: entry.time, content: entry.content });
        }
      }
    }
    return list.sort((a, b) =>
      b.date === a.date
        ? b.time.localeCompare(a.time)
        : b.date.localeCompare(a.date),
    );
  }, [suijiDays, activeTag]);

  const taggedTasks = useMemo(() => {
    if (!activeTag) return [];
    return tasks.filter((item) => item.tags.includes(activeTag));
  }, [tasks, activeTag]);

  const libName = root.split("/").pop() || "我的笔记";
  const full = poolTags.length >= MAX_GLOBAL_TAGS;

  const submitTag = () => {
    const clean = normalizeTagName(draft);
    if (!clean) return;
    if (onCreateTag(clean)) {
      setDraft("");
      setSelected(clean);
    }
  };

  const totalForTag = activeTag ? counts.get(activeTag) : undefined;
  const totalCount = totalForTag
    ? totalForTag.files + totalForTag.suiji + totalForTag.tasks
    : 0;

  return (
    <main className="workspace-card qj-tag-view">
      <div
        className="pen-top-nav"
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="pen-nav-left">
          {sidebarCollapsed && onToggleSidebar && (
            <SidebarExpandButton onClick={onToggleSidebar} />
          )}
          <Tag size={15} className="pen-nav-icon" />
          <span className="pen-nav-title">标签</span>
        </div>
        <span className="pen-nav-lib">
          {libName} · 标签池 {poolTags.length} / {MAX_GLOBAL_TAGS}
        </span>
      </div>

      <div className="pen-page-body qj-tv-body">
        <header className="pen-section-head qj-tv-head">
          <div>
            <h1>标签</h1>
            <p className="dir-meta">
              一处的标签，聚合文件、闪念与任务
              {allTags.length > poolTags.length
                ? ` · 共 ${allTags.length} 个（含历史内联标签）`
                : ""}
              {activeTag ? ` · 当前「${activeTag}」共 ${totalCount} 条` : ""}
            </p>
          </div>
          <div className="qj-tv-create">
            <input
              value={draft}
              maxLength={24}
              placeholder={full ? `标签已满 ${MAX_GLOBAL_TAGS} 个` : "新建标签"}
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

        <div className="qj-tv-cloud" role="list" aria-label="全部标签">
          {allTags.length === 0 && !loadingNotes ? (
            <p className="hint">
              还没有标签。在文件标题旁点击「标签」，或在闪念里输入 #标签 后会显示在这里。
            </p>
          ) : (
            allTags.map((tag) => {
              const stat = counts.get(tag);
              const count = stat ? stat.files + stat.suiji + stat.tasks : 0;
              return (
                <TagChip
                  key={tag}
                  tag={tag}
                  levels={tagLevels}
                  pool={poolTags}
                  active={tag === activeTag}
                  count={count}
                  onClick={() => setSelected(tag)}
                />
              );
            })
          )}
        </div>

        {activeTag && (
          <>
            <div className="qj-tv-active">
              <div className="qj-tv-active-title">
                <TagChip tag={activeTag} levels={tagLevels} pool={poolTags} />
                <span className="qj-tv-active-count">{totalCount} 条关联内容</span>
              </div>
              {poolTags.includes(activeTag) && (
                <button
                  type="button"
                  className={"qj-tv-remove" + (confirmRemove ? " confirm" : "")}
                  onClick={() => {
                    if (!confirmRemove) {
                      setConfirmRemove(true);
                      window.setTimeout(() => setConfirmRemove(false), 2600);
                      return;
                    }
                    onRemoveTag(activeTag);
                    setConfirmRemove(false);
                    setSelected(null);
                  }}
                >
                  <Trash2 size={12} />
                  {confirmRemove ? "确认移除" : "移除标签"}
                </button>
              )}
            </div>

            <section className="qj-tv-section" aria-label="文件">
              <div className="qj-tv-section-head">
                <span className="qj-tv-section-title">
                  <FileText size={14} /> 文件
                </span>
                <span className="qj-tv-section-count">{taggedFiles.length}</span>
              </div>
              {taggedFiles.length === 0 ? (
                <p className="qj-tv-empty">没有带此标签的文件</p>
              ) : (
                <div className="qj-tv-list">
                  {taggedFiles.map((note) => {
                    return (
                      <div key={note.path} className="qj-tv-row">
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
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="qj-tv-section" aria-label="闪念">
              <div className="qj-tv-section-head">
                <span className="qj-tv-section-title">
                  <Sparkles size={14} /> 闪念
                </span>
                <span className="qj-tv-section-count">{taggedSuiji.length}</span>
              </div>
              {taggedSuiji.length === 0 ? (
                <p className="qj-tv-empty">没有带此标签的闪念</p>
              ) : (
                <div className="qj-tv-list">
                  {taggedSuiji.slice(0, 50).map((entry, index) => (
                    <button
                      key={`${entry.date}-${entry.time}-${index}`}
                      type="button"
                      className="qj-tv-row qj-tv-row-button"
                      onClick={() => onOpenSuiji(activeTag, entry.date)}
                    >
                      <MessageSquare size={14} className="qj-tv-row-icon" />
                      <span className="qj-tv-row-name qj-tv-snippet">
                        {entry.content
                          .replace(/^#+\s*/gm, "")
                          .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
                          .replace(/\s+/g, " ")
                          .trim()
                          .slice(0, 56) || "（空）"}
                      </span>
                      <span className="qj-tv-row-time">
                        {entry.date.slice(5)} {entry.time}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="qj-tv-section" aria-label="任务">
              <div className="qj-tv-section-head">
                <span className="qj-tv-section-title">
                  <Check size={14} /> 任务
                </span>
                <span className="qj-tv-section-count">
                  {loadingTasks ? <Loader2 size={12} className="qj-spin" /> : taggedTasks.length}
                </span>
              </div>
              {loadingTasks ? (
                <p className="qj-tv-empty">正在扫描任务标签…</p>
              ) : taggedTasks.length === 0 ? (
                <p className="qj-tv-empty">没有带此标签的任务</p>
              ) : (
                <div className="qj-tv-list">
                  {taggedTasks.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={
                        "qj-tv-row qj-tv-row-button" + (item.checked ? " done" : "")
                      }
                      onClick={() => onOpenNote(item.note)}
                    >
                      <span
                        className={
                          "qj-tv-task-dot" + (item.checked ? " checked" : "")
                        }
                      >
                        {item.checked && <Check size={9} strokeWidth={3} />}
                      </span>
                      <span className="qj-tv-row-name">{item.text}</span>
                      <span className="qj-tv-row-time">《{item.note.name}》</span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
