import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CornerDownLeft,
  FileDown,
  FolderOpen,
  Hash,
  PanelLeftClose,
  PanelLeftOpen,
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
import type { Note } from "./types";

type Props = {
  root: string;
  folder: string;
  folders: string[];
  notes: Note[];
  android: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenFolder: (folderPath: string) => void;
  onOpenNote: (note: Note, targetHeading?: string) => void;
  onExportDirectory: (markdown: string) => Promise<string>;
  onStartRecitation: (items: QAItem[], startIndex?: number) => void;
};

type SubfolderSummary = {
  path: string;
  name: string;
  noteCount: number;
  subfolderCount: number;
};

export function FolderDirectoryPane({
  root,
  folder,
  folders,
  notes,
  android,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenFolder,
  onOpenNote,
  onExportDirectory,
  onStartRecitation,
}: Props) {
  const [entries, setEntries] = useState<DirectoryEntry[]>([]);
  const [subfolders, setSubfolders] = useState<SubfolderSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [descending, setDescending] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);
  const [exportHint, setExportHint] = useState("");

  const folderTitle = useMemo(() => {
    if (folder) return folder.split("/").pop() || folder;
    return root.split("/").pop() || "我的笔记";
  }, [root, folder]);

  const sortedFolders = useMemo(() => {
    const filtered = folders.filter(
      (f) => (f.split("/").pop() || "").toLowerCase() !== "assets",
    );
    const list = [...filtered].sort((a, b) =>
      compareNaturalNames(a.split("/").pop() || a, b.split("/").pop() || b),
    );
    return descending ? list.reverse() : list;
  }, [folders, descending]);

  const sortedNotes = useMemo(() => {
    const list = sortDirectoryNotes(notes);
    return descending ? list.reverse() : list;
  }, [notes, descending]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setExportHint("");

    const loadAll = async () => {
      const [noteResults, folderResults] = await Promise.all([
        Promise.all(
          sortedNotes.map(async (note) => {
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
        ),
        Promise.all(
          sortedFolders.map(async (fPath) => {
            const name = fPath.split("/").pop() || fPath;
            try {
              const listing = await listDirectory(android, root, fPath);
              return {
                path: fPath,
                name,
                noteCount: listing.notes.length,
                subfolderCount: listing.folders.filter(
                  (sf) => (sf.split("/").pop() || "").toLowerCase() !== "assets",
                ).length,
              } satisfies SubfolderSummary;
            } catch {
              return {
                path: fPath,
                name,
                noteCount: 0,
                subfolderCount: 0,
              } satisfies SubfolderSummary;
            }
          }),
        ),
      ]);

      if (!active) return;
      setEntries(noteResults);
      setSubfolders(folderResults);
      setLoading(false);
      if (noteResults.length > 0) {
        setExpanded({ [noteResults[0].note.path]: true });
      } else {
        setExpanded({});
      }
    };

    void loadAll();
    return () => {
      active = false;
    };
  }, [root, folder, android, sortedNotes, sortedFolders]);

  const allQAItems = useMemo(
    () => entries.flatMap((e) => e.qaItems),
    [entries],
  );

  const mdCount = useMemo(
    () => entries.filter((e) => e.note.format === "md").length,
    [entries],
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
      const md = buildDirectoryMarkdown(folderTitle, entries);
      const target = await onExportDirectory(md);
      setExportHint(`已导出 ${target}`);
    } catch (e) {
      setExportHint(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  const parentFolder = folder ? folder.split("/").slice(0, -1).join("/") : null;

  return (
    <main className="workspace-card">
      <div className="pen-top-nav">
        <div className="pen-nav-left">
          <button
            type="button"
            className="pen-sidebar-toggle"
            title={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            aria-label={sidebarCollapsed ? "展开侧栏" : "收起侧栏"}
            onClick={onToggleSidebar}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={16} />
            ) : (
              <PanelLeftClose size={16} />
            )}
          </button>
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
          <span className="pen-nav-title">
            {root.split("/").pop() || "我的笔记"}
            {folder ? ` / ${folder}` : " / 目录"}
          </span>
        </div>
        <div className="actions">
          {exportHint && <span className="dir-toast">{exportHint}</span>}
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
              disabled={exporting || entries.length === 0}
              onClick={() => void handleExport()}
            >
              <FileDown size={13} />
              {exporting ? "正在导出…" : "导出 MD 目录"}
            </button>
          )}
          <button
            type="button"
            className="accent-btn"
            disabled={allQAItems.length === 0}
            onClick={() => onStartRecitation(allQAItems, 0)}
            title={
              allQAItems.length === 0
                ? "当前文件夹暂无问答块（在笔记中插入问答块或使用 问：/答： 格式即可开启背诵）"
                : `共 ${allQAItems.length} 个知识点`
            }
          >
            <BookOpen size={13} />
            背诵模式{allQAItems.length > 0 ? ` (${allQAItems.length})` : ""}
          </button>
        </div>
      </div>

      <div className="dir-page">
        <header className="dir-header">
          <div className="dir-eyebrow">文件夹自动目录</div>
          <h1>{folderTitle}</h1>
          <p className="dir-meta">
            自动目录
            {subfolders.length > 0 ? ` · ${subfolders.length} 个子文件夹` : ""}
            {` · ${entries.length} 篇笔记`}
            {mdCount > 0 ? `（含 ${mdCount} 篇 .md）` : ""}
            {allQAItems.length > 0
              ? ` · ${allQAItems.length} 个知识点 · 已掌握 ${masteredCount}`
              : ""}
          </p>
        </header>

        {loading && entries.length === 0 && subfolders.length === 0 ? (
          <p className="hint">正在读取当前文件夹目录…</p>
        ) : entries.length === 0 && subfolders.length === 0 ? (
          <p className="hint">
            当前文件夹还没有笔记或子文件夹，点击左侧「+」新建第一篇笔记。
          </p>
        ) : (
          <div className="dir-list">
            {subfolders.length > 0 && (
              <div className="dir-subfolders">
                {subfolders.map((sf) => (
                  <button
                    key={sf.path}
                    type="button"
                    className="dir-folder-card"
                    onClick={() => onOpenFolder(sf.path)}
                  >
                    <FolderOpen size={17} className="dir-folder-icon" />
                    <span className="dir-folder-name">{sf.name}</span>
                    <span className="dir-card-stats">
                      {sf.noteCount} 篇笔记
                      {sf.subfolderCount > 0
                        ? ` · ${sf.subfolderCount} 个子目录`
                        : ""}
                    </span>
                    <ChevronRight size={15} className="dir-folder-arrow" />
                  </button>
                ))}
              </div>
            )}

            {entries.map((entry, idx) => {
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
                            <Hash size={12} />
                            <span>{h.text}</span>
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
          <span>自动读取当前文件夹生成 · 不修改原文件</span>
        </footer>
      </div>
    </main>
  );
}
