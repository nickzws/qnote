import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  ChevronDown,
  ChevronUp,
  FileText,
  Home as HomeIcon,
  MessageCircleQuestion,
  Plus,
  Sparkles,
  Star,
} from "lucide-react";
import { isDialogPath, sortDirectoryNotes } from "../folderDirectory";
import { isSuijiPath } from "../suiji";
import { listNotes } from "../storage";
import type { FavoriteEntry } from "../tags";
import type { SuijiTagLevel } from "../suiji";
import type { Note } from "../types";
import { toggleZoomOnDoubleClick } from "../windowZoom";
import { SidebarExpandButton } from "./SidebarExpandButton";
import { TagChip } from "./TagPicker";

type HomeChapter = {
  key: string;
  title: string;
  notes: Note[];
};

const zhCollator = new Intl.Collator("zh-Hans-CN", {
  numeric: true,
  sensitivity: "base",
});

export function groupNotesByChapter(
  notes: Note[],
  descending = false,
): HomeChapter[] {
  const sorted = sortDirectoryNotes(notes);
  const ordered = descending ? [...sorted].reverse() : sorted;
  const map = new Map<string, Note[]>();
  for (const note of ordered) {
    const topFolder = note.folder
      ? note.folder.split("/").filter(Boolean)[0] || "根目录"
      : "根目录";
    const list = map.get(topFolder);
    if (list) list.push(note);
    else map.set(topFolder, [note]);
  }
  const chapters: HomeChapter[] = Array.from(map.entries()).map(
    ([title, list]) => ({
      key: title,
      title,
      notes: list,
    }),
  );
  chapters.sort((a, b) => {
    if (a.title === "根目录" && b.title !== "根目录") return 1;
    if (b.title === "根目录" && a.title !== "根目录") return -1;
    const cmp = zhCollator.compare(a.title, b.title);
    return descending ? -cmp : cmp;
  });
  return chapters;
}

export function HomePane({
  root,
  android,
  sidebarCollapsed = false,
  showSuijiInFiles = false,
  onToggleSidebar,
  onOpenNote,
  onCreateNote,
  onToggleFavorite,
  favorites = [],
  fileTags = {},
  tagLevels = {},
}: {
  root: string;
  android: boolean;
  sidebarCollapsed?: boolean;
  showSuijiInFiles?: boolean;
  onToggleSidebar?: () => void;
  onOpenNote: (note: Note) => void;
  onCreateNote: () => void;
  onToggleFavorite?: (note: Note) => void;
  favorites?: FavoriteEntry[];
  fileTags?: Record<string, string[]>;
  tagLevels?: Record<string, SuijiTagLevel>;
}) {
  const [allNotes, setAllNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [descending, setDescending] = useState(false);
  const [collapsedChapters, setCollapsedChapters] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void listNotes(android, root)
      .then((items) => {
        if (!active) return;
        setAllNotes(
          showSuijiInFiles ? items : items.filter((n) => !isSuijiPath(n.path)),
        );
        setLoading(false);
      })
      .catch((e) => {
        if (!active) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [root, android, showSuijiInFiles]);

  const chapters = useMemo(
    () => groupNotesByChapter(allNotes, descending),
    [allNotes, descending],
  );
  const favoritePaths = useMemo(
    () => new Set(favorites.map((item) => item.path)),
    [favorites],
  );

  const libName = root.split("/").pop() || "我的笔记";

  return (
    <main className="workspace-card">
      <div
        className="pen-top-nav"
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="pen-nav-left">
          {sidebarCollapsed && onToggleSidebar && (
            <SidebarExpandButton onClick={onToggleSidebar} />
          )}
          <HomeIcon size={15} className="pen-nav-icon" />
          <span className="pen-nav-title">首页</span>
        </div>
        <span className="pen-nav-lib">{libName} · 本地文件夹</span>
      </div>

      <div className="pen-page-body home-dir-body">
        <div className="home-dir-container">
          <header className="home-dir-header">
            <div className="home-dir-title-group">
              <span className="home-dir-eyebrow">{libName} · 全部目录</span>
              <h1>所有笔记</h1>
              <p className="dir-meta">
                {chapters.length} 个文件夹 · {allNotes.length} 篇笔记
              </p>
            </div>
            <div className="home-dir-actions">
              <button
                type="button"
                className="pen-sort-btn"
                onClick={() => setDescending((v) => !v)}
              >
                <ArrowDownUp size={13} />
                <span>{descending ? "自然倒序" : "自然排序"}</span>
              </button>
              {!android && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={onCreateNote}
                >
                  <Plus size={15} />
                  新建笔记
                </button>
              )}
            </div>
          </header>

          {error && <p className="error">{error}</p>}

          {loading && allNotes.length === 0 ? (
            <p className="hint">正在读取笔记库…</p>
          ) : chapters.length === 0 ? (
            <p className="hint">暂无笔记，点击右上角「新建笔记」开始记录。</p>
          ) : (
            <div className="home-chapter-list">
              {chapters.map((chapter, idx) => {
                const isCollapsed = !!collapsedChapters[chapter.key];
                const num = String(idx + 1).padStart(2, "0");
                return (
                  <section
                    key={chapter.key}
                    className="home-chapter-card"
                    aria-label={chapter.title}
                  >
                    <button
                      type="button"
                      className="home-chapter-head"
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsedChapters((prev) => ({
                          ...prev,
                          [chapter.key]: !prev[chapter.key],
                        }))
                      }
                    >
                      <span className="home-chapter-left">
                        <span className="home-chapter-num">{num}</span>
                        <strong className="home-chapter-title">
                          {chapter.title}
                        </strong>
                      </span>
                      <span className="home-chapter-right">
                        <span className="home-chapter-stat">
                          {chapter.notes.length} 篇笔记
                        </span>
                        {isCollapsed ? (
                          <ChevronDown size={14} className="home-chapter-chev" />
                        ) : (
                          <ChevronUp size={14} className="home-chapter-chev" />
                        )}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <>
                        <div className="home-chapter-divider" />
                        <div className="home-chapter-items">
                          {chapter.notes.map((note) => {
                            const subFolder =
                              note.folder && note.folder.includes("/")
                                ? note.folder.split("/").slice(1).join(" / ")
                                : "";
                            const isFav = favoritePaths.has(note.path);
                            return (
                              <div
                                key={note.path}
                                className="home-chapter-row"
                                role="button"
                                tabIndex={0}
                                onClick={() => onOpenNote(note)}
                                onKeyDown={(event) => {
                                  if (event.key === "Enter" || event.key === " ") {
                                    event.preventDefault();
                                    onOpenNote(note);
                                  }
                                }}
                              >
                                <span className="home-chapter-row-left">
                                  {onToggleFavorite && (
                                    <button
                                      type="button"
                                      className={
                                        "qj-home-row-star" +
                                        (isFav ? " active" : "")
                                      }
                                      aria-label={
                                        isFav
                                          ? `取消收藏 ${note.name}`
                                          : `收藏 ${note.name}`
                                      }
                                      title={isFav ? "取消收藏" : "收藏"}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onToggleFavorite(note);
                                      }}
                                      onKeyDown={(event) =>
                                        event.stopPropagation()
                                      }
                                    >
                                      <Star
                                        size={13}
                                        fill={isFav ? "currentColor" : "none"}
                                      />
                                    </button>
                                  )}
                                  {isSuijiPath(note.path) ? (
                                    <Sparkles
                                      size={14}
                                      className="home-chapter-row-icon tree-suiji-icon"
                                    />
                                  ) : isDialogPath(note.path) ? (
                                    <MessageCircleQuestion
                                      size={14}
                                      className="home-chapter-row-icon tree-dialog-icon"
                                    />
                                  ) : (
                                    <FileText
                                      size={14}
                                      className="home-chapter-row-icon"
                                    />
                                  )}
                                  <span className="home-chapter-row-name">
                                    {note.name}
                                  </span>
                                  {note.format === "md" && (
                                    <span className="home-chapter-ext">
                                      .md
                                    </span>
                                  )}
                                  {(fileTags[note.path] || [])
                                    .slice(0, 2)
                                    .map((tag) => (
                                      <TagChip
                                        key={tag}
                                        tag={tag}
                                        levels={tagLevels}
                                      />
                                    ))}
                                </span>
                                {subFolder && (
                                  <span className="home-chapter-subpath">
                                    {subFolder}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
