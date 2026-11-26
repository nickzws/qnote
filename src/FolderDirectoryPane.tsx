import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  CornerDownLeft,
  FileDown,
  FolderOpen,
  Star,
} from "lucide-react";
import {
  buildDirectoryMarkdown,
  compareNaturalNames,
  extractNoteSummary,
  sortDirectoryNotes,
  type DirectoryEntry,
  type QAItem,
} from "./folderDirectory";
import { loadRecitationProgress } from "./recitation";
import { listDirectory, readNote } from "./storage";
import type { FavoriteEntry } from "./tags";
import type { Note } from "./types";
import { SidebarExpandButton } from "./components/SidebarExpandButton";
import { toggleZoomOnDoubleClick } from "./windowZoom";

type Props = {
  root: string;
  folder: string;
  folders: string[];
  notes: Note[];
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenFolder: (folderPath: string) => void;
  onOpenNote: (note: Note, targetHeading?: string) => void;
  onOpenInRightPane?: (note: Note) => void;
  onExportDirectory: (markdown: string) => Promise<string>;
  onStartRecitation: (items: QAItem[], startIndex?: number) => void;
  favorites?: FavoriteEntry[];
  onToggleFavorite?: (note: Note) => void;
};

function renderInlineHeadingMarkdown(text: string): React.ReactNode {
  const cleaned = text.replace(/^#{1,6}\s+/, "").trim();
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|~~([^~]+)~~)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(cleaned)) !== null) {
    if (match.index > lastIdx) {
      parts.push(cleaned.slice(lastIdx, match.index));
    }
    if (match[2] !== undefined) {
      parts.push(<strong key={key++}>{match[2]}</strong>);
    } else if (match[3] !== undefined) {
      parts.push(
        <code key={key++} className="dir-inline-code">
          {match[3]}
        </code>,
      );
    } else if (match[4] !== undefined) {
      parts.push(<em key={key++}>{match[4]}</em>);
    } else if (match[5] !== undefined) {
      parts.push(<del key={key++}>{match[5]}</del>);
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < cleaned.length) {
    parts.push(cleaned.slice(lastIdx));
  }
  return parts.length > 0 ? parts : cleaned;
}

export function FolderDirectoryPane({
  root,
  folder,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenFolder,
  onOpenNote,
  onOpenInRightPane,
  onExportDirectory,
  onStartRecitation,
  favorites = [],
  onToggleFavorite,
}: Props) {
  // Strictly load ONLY 1st-level folders and 1st-level notes of the current `folder` (#14/#15)
  const [levelFolders, setLevelFolders] = useState<string[]>([]);
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [descending, setDescending] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);
  const [exportHint, setExportHint] = useState("");
  const [loadError, setLoadError] = useState("");

  const rootName = useMemo(
    () => root.split("/").filter(Boolean).pop() || "我的笔记",
    [root],
  );

  const favoritePathSet = useMemo(
    () => new Set(favorites.map((item) => item.path)),
    [favorites],
  );

  const folderTitle = useMemo(() => {
    if (folder) return folder.split("/").filter(Boolean).pop() || folder;
    return rootName;
  }, [folder, rootName]);

  const breadcrumbs = useMemo(() => {
    const parts = folder ? folder.split("/").filter(Boolean) : [];
    const list: { label: string; path: string }[] = [
      { label: rootName, path: "" },
    ];
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      list.push({ label: part, path: acc });
    }
    return list;
  }, [folder, rootName]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setExportHint("");
    setLoadError("");

    const loadCurrentLevel = async () => {
      try {
        const listing = await listDirectory(android, root, folder);
        if (!active) return;

        // Only 1st-level subfolders (do NOT eagerly recurse into 2nd-level folders)
        const directFolders = listing.folders.filter(
          (f) => (f.split("/").pop() || "").toLowerCase() !== "assets",
        );
        setLevelFolders(directFolders);

        // Only 1st-level notes in the current folder
        const sorted = sortDirectoryNotes(listing.notes);
        const noteResults = await Promise.all(
          sorted.map(async (note) => {
            try {
              const data = await readNote(android, root, note.path);
              return extractNoteSummary(note, data.content);
            } catch (e) {
              return {
                note,
                headings: [],
                qaItems: [],
                error: e instanceof Error ? e.message : String(e),
              } satisfies DirectoryEntry;
            }
          }),
        );
        if (!active) return;
        setEntries(noteResults);
        setLoading(false);
        setExpanded({});
      } catch (e) {
        if (!active) return;
        setLoadError(e instanceof Error ? e.message : String(e));
        setLevelFolders([]);
        setEntries([]);
        setLoading(false);
      }
    };

    void loadCurrentLevel();
    return () => {
      active = false;
    };
  }, [root, folder, android]);

  const sortedFolders = useMemo(() => {
    const list = [...levelFolders].sort((a, b) =>
      compareNaturalNames(a.split("/").pop() || a, b.split("/").pop() || b),
    );
    return descending ? list.reverse() : list;
  }, [levelFolders, descending]);

  const visibleEntries = useMemo(
    () => (descending ? [...entries].reverse() : entries),
    [entries, descending],
  );

  const allQAItems = useMemo(
    () => visibleEntries.flatMap((e) => e.qaItems),
    [visibleEntries],
  );

  const mdCount = useMemo(
    () => visibleEntries.filter((e) => e.note.format === "md").length,
    [visibleEntries],
  );

  const progress = useMemo(
    () => loadRecitationProgress(root, folder),
    [root, folder, entries.length],
  );

  const masteredSet = useMemo(
    () => new Set(progress.masteredIds),
    [progress.masteredIds],
  );

  const masteredCount = useMemo(
    () => allQAItems.filter((i) => masteredSet.has(i.id)).length,
    [allQAItems, masteredSet],
  );

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportHint("");
    try {
      const md = buildDirectoryMarkdown(folderTitle, visibleEntries);
      const target = await onExportDirectory(md);
      setExportHint(`已导出 ${target}`);
    } catch (e) {
      setExportHint(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  const MAX_BATCH_EXPAND = 8;
  const anyExpanded = useMemo(
    () => visibleEntries.some((e) => Boolean(expanded[e.note.path])),
    [visibleEntries, expanded],
  );
  const handleToggleExpandAll = () => {
    if (anyExpanded) {
      setExpanded({});
      setExportHint("");
      return;
    }
    const next: Record<string, boolean> = {};
    const limit = Math.min(visibleEntries.length, MAX_BATCH_EXPAND);
    for (let i = 0; i < limit; i++) {
      next[visibleEntries[i].note.path] = true;
    }
    setExpanded(next);
    if (visibleEntries.length > MAX_BATCH_EXPAND) {
      setExportHint(
        `为保证流畅，已展开前 ${MAX_BATCH_EXPAND} 篇（共 ${visibleEntries.length} 篇）`,
      );
    } else {
      setExportHint("");
    }
  };

  const parentFolder = folder ? folder.split("/").slice(0, -1).join("/") : null;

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
          {parentFolder !== null && (
            <button
              type="button"
              className="pen-sidebar-toggle"
              title="返回上一级文件夹"
              aria-label="返回上一级文件夹"
              onClick={() => onOpenFolder(parentFolder)}
            >
              <ChevronLeft size={15} />
            </button>
          )}
          <nav className="dir-breadcrumbs" aria-label="文件夹路径">
            {breadcrumbs.map((bc, idx) => (
              <span key={bc.path || "root"} className="dir-crumb-item">
                {idx > 0 && <span className="dir-crumb-sep">/</span>}
                <button
                  type="button"
                  className={
                    "dir-crumb-btn " +
                    (idx === breadcrumbs.length - 1 ? "current" : "")
                  }
                  onClick={() => onOpenFolder(bc.path)}
                >
                  {bc.label}
                </button>
              </span>
            ))}
          </nav>
        </div>
        <div className="actions">
          {exportHint && <span className="dir-toast">{exportHint}</span>}
          {visibleEntries.length > 0 && (
            <button
              type="button"
              onClick={handleToggleExpandAll}
              title={
                anyExpanded
                  ? "收起全部小节目录"
                  : visibleEntries.length > MAX_BATCH_EXPAND
                    ? `一键展开前 ${MAX_BATCH_EXPAND} 篇目录`
                    : "一键展开全部目录"
              }
            >
              {anyExpanded ? (
                <>
                  <ChevronsDownUp size={13} />
                  <span>全部收起</span>
                </>
              ) : (
                <>
                  <ChevronsUpDown size={13} />
                  <span>一键展开</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setDescending((v) => !v)}
            title="切换排序方向"
          >
            <ArrowDownUp size={13} />
            {descending ? "自然倒序" : "自然排序"}
          </button>
          {!android && (
            <button
              type="button"
              disabled={exporting || visibleEntries.length === 0}
              onClick={() => void handleExport()}
            >
              <FileDown size={13} />
              {exporting ? "正在导出…" : "导出 MD 目录"}
            </button>
          )}
          {allQAItems.length > 0 && (
            <button
              type="button"
              className="accent-btn"
              onClick={() => onStartRecitation(allQAItems, 0)}
              title={`共 ${allQAItems.length} 个知识点`}
            >
              <BookOpen size={13} />
              背诵模式 ({allQAItems.length})
            </button>
          )}
        </div>
      </div>

      <div className="dir-page">
        <header className="dir-header">
          <div className="dir-eyebrow">当前层级目录</div>
          <h1>{folderTitle}</h1>
          <p className="dir-meta">
            仅展示当前层
            {sortedFolders.length > 0
              ? ` · ${sortedFolders.length} 个子文件夹`
              : ""}
            {` · ${visibleEntries.length} 篇笔记`}
            {mdCount > 0 ? `（含 ${mdCount} 篇 .md）` : ""}
            {allQAItems.length > 0
              ? ` · ${allQAItems.length} 个知识点 · 已掌握 ${masteredCount}`
              : ""}
          </p>
        </header>

        {loadError && <p className="error">{loadError}</p>}

        {loading &&
        visibleEntries.length === 0 &&
        sortedFolders.length === 0 ? (
          <p className="hint">正在读取当前文件夹目录…</p>
        ) : visibleEntries.length === 0 && sortedFolders.length === 0 ? (
          <p className="hint">
            当前文件夹还没有笔记或子文件夹，点击左侧「+」新建第一篇笔记。
          </p>
        ) : (
          <div className="dir-list">
            {sortedFolders.length > 0 && (
              <div className="dir-subfolders">
                {sortedFolders.map((fPath) => {
                  const name = fPath.split("/").pop() || fPath;
                  return (
                    <button
                      key={fPath}
                      type="button"
                      className="dir-folder-card"
                      onClick={() => onOpenFolder(fPath)}
                    >
                      <FolderOpen size={17} className="dir-folder-icon" />
                      <span className="dir-folder-name">{name}</span>
                      <span className="dir-card-stats">点击进入下一级</span>
                      <ChevronRight size={15} className="dir-folder-arrow" />
                    </button>
                  );
                })}
              </div>
            )}

            {visibleEntries.map((entry, idx) => {
              const isOpen = Boolean(expanded[entry.note.path]);
              const num = String(idx + 1).padStart(2, "0");
              const entryMastered = entry.qaItems.filter((q) =>
                masteredSet.has(q.id),
              ).length;
              return (
                <section
                  key={entry.note.path}
                  className={`dir-card ${isOpen ? "expanded" : ""}`}
                >
                  <div className="dir-card-head">
                    <button
                      type="button"
                      className="dir-card-title-btn"
                      onClick={() => onOpenNote(entry.note)}
                    >
                      <span className="dir-card-index">{num}</span>
                      <span className="dir-card-title">{entry.note.name}</span>
                      {entry.note.format === "md" && (
                        <span className="format-pill">.md</span>
                      )}
                    </button>
                    <div className="dir-card-right">
                      <span className="dir-card-stats">
                        {entry.headings.length} 个小节
                        {entry.qaItems.length > 0
                          ? ` · ${entry.qaItems.length} 个知识点`
                          : ""}
                      </span>
                      {entry.qaItems.length > 0 && (
                        <span className="dir-mastered-pill">
                          已掌握 {entryMastered}
                        </span>
                      )}
                      {onToggleFavorite && (
                        <button
                          type="button"
                          className={
                            "dir-card-toggle dir-fav-toggle" +
                            (favoritePathSet.has(entry.note.path)
                              ? " active"
                              : "")
                          }
                          title={
                            favoritePathSet.has(entry.note.path)
                              ? "取消收藏"
                              : "收藏"
                          }
                          aria-label={
                            favoritePathSet.has(entry.note.path)
                              ? "取消收藏"
                              : "收藏"
                          }
                          onClick={() => onToggleFavorite(entry.note)}
                        >
                          <Star
                            size={14}
                            fill={
                              favoritePathSet.has(entry.note.path)
                                ? "currentColor"
                                : "none"
                            }
                          />
                        </button>
                      )}
                      {onOpenInRightPane && (
                        <button
                          type="button"
                          className="dir-card-toggle"
                          title="在右侧边栏打开"
                          aria-label={`在右侧边栏打开 ${entry.note.name}`}
                          onClick={() => onOpenInRightPane(entry.note)}
                        >
                          <Columns2 size={14} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="dir-card-toggle"
                        aria-label={isOpen ? "收起小节" : "展开小节"}
                        onClick={() =>
                          setExpanded((prev) => ({
                            ...prev,
                            [entry.note.path]: !prev[entry.note.path],
                          }))
                        }
                      >
                        {isOpen ? (
                          <ChevronUp size={16} />
                        ) : (
                          <ChevronDown size={16} />
                        )}
                      </button>
                    </div>
                  </div>
                  {isOpen && (
                    <div className="dir-headings">
                      <div className="dir-sub-label">本章目录</div>
                      {entry.headings.length === 0 ? (
                        <div className="dir-empty-headings">
                          暂无文内标题，点击上方标题打开正文
                        </div>
                      ) : (
                        entry.headings.map((h, hIdx) => (
                          <button
                            key={`${entry.note.path}-h-${hIdx}`}
                            type="button"
                            className={`dir-heading-item level-${h.level}`}
                            onClick={() => onOpenNote(entry.note, h.text)}
                          >
                            <span
                              className={`dir-heading-bullet level-${h.level}`}
                              aria-hidden="true"
                            />
                            <span>{renderInlineHeadingMarkdown(h.text)}</span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        <footer className="dir-footer">
          <div>
            {allQAItems.length > 0 &&
              progress.lastIndex > 0 &&
              progress.lastIndex < allQAItems.length && (
                <button
                  type="button"
                  className="dir-resume-btn"
                  onClick={() =>
                    onStartRecitation(allQAItems, progress.lastIndex)
                  }
                >
                  <CornerDownLeft size={14} />
                  从上次位置继续 · {progress.lastNoteName || "第"} 第{" "}
                  {progress.lastIndex + 1} 题
                </button>
              )}
          </div>
          <span>按当前层实时读取 · 点击子文件夹进入下一级</span>
        </footer>
      </div>
    </main>
  );
}
