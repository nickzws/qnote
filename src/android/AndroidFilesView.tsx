import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  FolderOpen,
  LayoutGrid,
  MessageCircleQuestion,
  Search,
  Sparkles,
  Tag,
} from "lucide-react";
import { isDialogPath } from "../folderDirectory";
import { isDailyNotesPath } from "../libraryViews";
import { isSuijiPath } from "../suiji";
import {
  loadRecentFiles,
  subscribeRecentFiles,
  type RecentFileEntry,
} from "../recentFiles";
import type { Note } from "../types";
import { SwipeDeleteRow } from "./SwipeDeleteRow";

export function AndroidFilesView({
  root = "",
  folders,
  notes,
  expandedFolders,
  folderChildren,
  showDailyNotesInFiles = false,
  onToggleFolder,
  onOpenFolderDirectory,
  onOpenNote,
  onDeleteNote,
  onDeleteFolder,
  onOpenSearch,
  onOpenTags,
}: {
  root?: string;
  folders: string[];
  notes: Note[];
  expandedFolders: Record<string, boolean>;
  folderChildren: Record<string, { folders: string[]; notes: Note[] }>;
  showDailyNotesInFiles?: boolean;
  onToggleFolder: (folderPath: string) => void;
  onOpenFolderDirectory: (folderPath: string) => void;
  onOpenNote: (note: Note) => void;
  onDeleteNote?: (note: Note) => void | Promise<void>;
  onDeleteFolder?: (folderPath: string) => void | Promise<void>;
  onOpenSearch?: () => void;
  onOpenTags?: () => void;
}) {
  const [recentOpen, setRecentOpen] = useState(false);
  const [recentFiles, setRecentFiles] = useState<RecentFileEntry[]>(() =>
    loadRecentFiles(root),
  );
  useEffect(() => {
    setRecentFiles(loadRecentFiles(root));
    return subscribeRecentFiles(() => {
      setRecentFiles(loadRecentFiles(root));
    });
  }, [root]);

  const isVisiblePath = (p: string) =>
    !isSuijiPath(p) && (showDailyNotesInFiles || !isDailyNotesPath(p));

  const rootFolders = useMemo(
    () => folders.filter((f) => isVisiblePath(f)),
    [folders, showDailyNotesInFiles],
  );
  const rootNotes = useMemo(
    () => notes.filter((n) => isVisiblePath(n.path) && n.format === "qingji"),
    [notes, showDailyNotesInFiles],
  );

  const stats = useMemo(() => {
    let totalNotes = rootNotes.length;
    for (const f of rootFolders) {
      const child = folderChildren[f];
      if (child) {
        totalNotes += child.notes.filter(
          (n) => isVisiblePath(n.path) && n.format === "qingji",
        ).length;
      }
    }
    return { folderCount: rootFolders.length, noteCount: totalNotes };
  }, [rootFolders, rootNotes, folderChildren, showDailyNotesInFiles]);

  const renderNoteRow = (n: Note, paddingLeft: number) => {
    const dialog = isDialogPath(n.path);
    const row = (
      <button
        type="button"
        className="and-tree-note-btn"
        style={{ paddingLeft }}
        onClick={() => onOpenNote(n)}
      >
        <span className="and-tree-note-left">
          <span
            className={"and-tree-note-icon" + (dialog ? " is-dialog" : "")}
          >
            {dialog ? <MessageCircleQuestion size={14} /> : <FileText size={14} />}
          </span>
          <span className="and-tree-note-info">
            <span className="and-tree-note-name">{n.name}</span>
            {dialog && <span className="and-tree-note-badge">问答</span>}
          </span>
        </span>
        <ChevronRight size={14} className="and-tree-note-arrow" />
      </button>
    );
    if (!onDeleteNote) return <React.Fragment key={n.path}>{row}</React.Fragment>;
    return (
      <SwipeDeleteRow
        key={n.path}
        itemLabel={n.name}
        onConfirmDelete={() => onDeleteNote(n)}
        className="and-tree-swipe-item"
      >
        {row}
      </SwipeDeleteRow>
    );
  };

  const renderLevel = (
    folderList: string[],
    noteList: Note[],
    depth: number,
    visited: Set<string> = new Set(),
  ): React.ReactNode => {
    const indentPx = 14 + depth * 18;
    const visibleFolders = folderList.filter((f) => isVisiblePath(f));
    const visibleNotes = noteList.filter(
      (n) => isVisiblePath(n.path) && n.format === "qingji",
    );
    return (
      <>
        {visibleFolders.map((f) => {
          if (visited.has(f)) return null;
          const isOpen = !!expandedFolders[f];
          const childData = folderChildren[f];
          const nextVisited = new Set(visited);
          nextVisited.add(f);
          const childFolders = childData
            ? childData.folders.filter(
                (cf) => !nextVisited.has(cf) && isVisiblePath(cf),
              )
            : [];
          const childNotes = childData
            ? childData.notes.filter(
                (cn) => isVisiblePath(cn.path) && cn.format === "qingji",
              )
            : [];
          const childCount = childFolders.length + childNotes.length;
          const isEmptyFolder = Boolean(childData) && childCount === 0;
          const name = f.split("/").pop() || f;
          const dialog = isDialogPath(f);

          const folderRow = (
            <div className="and-tree-folder-row">
              <button
                type="button"
                className="and-tree-folder-btn"
                style={{ paddingLeft: indentPx }}
                aria-expanded={isEmptyFolder ? undefined : isOpen}
                onClick={() => onToggleFolder(f)}
              >
                <span className="and-tree-chevron">
                  {!isEmptyFolder &&
                    (isOpen ? (
                      <ChevronDown size={14} color="var(--faint)" />
                    ) : (
                      <ChevronRight size={14} color="var(--faint)" />
                    ))}
                </span>
                <span
                  className={
                    "and-tree-badge " +
                    (dialog ? "dialog" : isOpen ? "open" : "")
                  }
                >
                  {dialog ? (
                    <MessageCircleQuestion size={15} />
                  ) : isOpen ? (
                    <FolderOpen size={15} />
                  ) : (
                    <Folder size={15} />
                  )}
                </span>
                <span className="tree-label">{name}</span>
                {childData && childCount > 0 && (
                  <span className="and-tree-count">{childCount}</span>
                )}
              </button>
              {!isEmptyFolder && (
                <button
                  type="button"
                  className="and-tree-dir-chip"
                  aria-label={`查看 ${name} 目录`}
                  onClick={() => onOpenFolderDirectory(f)}
                >
                  <LayoutGrid size={12} />
                  <span>目录</span>
                </button>
              )}
            </div>
          );

          return (
            <React.Fragment key={f}>
              {onDeleteFolder ? (
                <SwipeDeleteRow
                  itemLabel={
                    childCount > 0
                      ? `${name}（含 ${childCount} 项）`
                      : name
                  }
                  onConfirmDelete={() => onDeleteFolder(f)}
                  className="and-tree-swipe-item"
                >
                  {folderRow}
                </SwipeDeleteRow>
              ) : (
                folderRow
              )}
              {isOpen &&
                childData &&
                !isEmptyFolder &&
                renderLevel(childFolders, childNotes, depth + 1, nextVisited)}
            </React.Fragment>
          );
        })}
        {visibleNotes.map((n) =>
          renderNoteRow(n, indentPx + (depth > 0 ? 22 : 6)),
        )}
      </>
    );
  };

  return (
    <div className="and-files-scroll">
      <header className="and-files-header">
        <div className="and-files-title-group">
          <h1>文件</h1>
          <span className="and-files-subtitle">
            {stats.folderCount} 个文件夹 · {stats.noteCount} 篇笔记
          </span>
        </div>
        <div className="and-files-header-actions">
          {root && (
            <button
              type="button"
              className={"and-files-tag-pill" + (recentOpen ? " active" : "")}
              onClick={() => setRecentOpen((v) => !v)}
            >
              <Clock size={13} />
              <span>最近</span>
            </button>
          )}
          {onOpenTags && (
            <button
              type="button"
              className="and-files-tag-pill"
              onClick={onOpenTags}
            >
              <Tag size={13} />
              <span>标签</span>
            </button>
          )}
        </div>
      </header>

      {recentOpen && (
        <div className="and-recent-files-card" aria-label="最近改动的文件">
          <div className="and-recent-files-head">
            <span>最近改动</span>
            <span>{recentFiles.length}/20</span>
          </div>
          {recentFiles.length === 0 ? (
            <div className="and-recent-files-empty">暂无最近改动记录</div>
          ) : (
            <div className="and-recent-files-list">
              {recentFiles.map((item) => {
                const suiji = isSuijiPath(item.path);
                const dialog = isDialogPath(item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    className="and-tree-note-btn"
                    onClick={() => {
                      setRecentOpen(false);
                      onOpenNote({
                        path: item.path,
                        name: item.name,
                        folder: item.folder,
                        format: item.format,
                      });
                    }}
                  >
                    <span className="and-tree-note-left">
                      <span
                        className={
                          "and-tree-note-icon" + (dialog ? " is-dialog" : "")
                        }
                      >
                        {suiji ? (
                          <Sparkles size={14} />
                        ) : dialog ? (
                          <MessageCircleQuestion size={14} />
                        ) : (
                          <FileText size={14} />
                        )}
                      </span>
                      <span className="and-tree-note-info">
                        <span className="and-tree-note-name">{item.name}</span>
                      </span>
                    </span>
                    <ChevronRight size={14} className="and-tree-note-arrow" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {onOpenSearch && (
        <button
          type="button"
          className="and-files-search-trigger"
          aria-label="搜索笔记"
          onClick={onOpenSearch}
        >
          <Search size={15} />
          <span>搜索笔记或文件夹…</span>
        </button>
      )}

      {rootFolders.length === 0 && rootNotes.length === 0 ? (
        <div className="and-files-empty">
          <FolderOpen size={30} color="var(--faint)" />
          <p>当前文件夹为空，点击右下角「+」开始记录</p>
        </div>
      ) : (
        <div className="and-files-sections">
          {rootFolders.length > 0 && (
            <section className="and-files-section">
              <div className="and-files-section-label">文件夹</div>
              <div className="and-tree-card">
                {renderLevel(rootFolders, [], 0)}
              </div>
            </section>
          )}
          {rootNotes.length > 0 && (
            <section className="and-files-section">
              <div className="and-files-section-label">
                笔记 · 左滑可删除
              </div>
              <div className="and-tree-card">
                {rootNotes.map((n) => renderNoteRow(n, 14))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
