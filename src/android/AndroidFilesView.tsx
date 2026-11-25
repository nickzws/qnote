import React from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  MessageSquare,
} from "lucide-react";
import { isDialogPath } from "../folderDirectory";
import { isSuijiPath } from "../suiji";
import type { Note } from "../types";

export function AndroidFilesView({
  folders,
  notes,
  expandedFolders,
  folderChildren,
  onToggleFolder,
  onOpenFolderDirectory,
  onOpenNote,
}: {
  folders: string[];
  notes: Note[];
  expandedFolders: Record<string, boolean>;
  folderChildren: Record<string, { folders: string[]; notes: Note[] }>;
  onToggleFolder: (folderPath: string) => void;
  onOpenFolderDirectory: (folderPath: string) => void;
  onOpenNote: (note: Note) => void;
}) {
  const renderLevel = (
    folderList: string[],
    noteList: Note[],
    depth: number,
    visited: Set<string> = new Set(),
  ): React.ReactNode => {
    const indentPx = 12 + depth * 16;
    const visibleFolders = folderList.filter((f) => !isSuijiPath(f));
    const visibleNotes = noteList.filter((n) => !isSuijiPath(n.path));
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
                (cf) => !nextVisited.has(cf) && !isSuijiPath(cf),
              )
            : [];
          const childNotes = childData
            ? childData.notes.filter((cn) => !isSuijiPath(cn.path))
            : [];
          const name = f.split("/").pop() || f;
          const dialog = isDialogPath(f);

          return (
            <React.Fragment key={f}>
              <div className="and-tree-folder-row">
                <button
                  type="button"
                  className="and-tree-folder-btn"
                  style={{ paddingLeft: indentPx }}
                  aria-expanded={isOpen}
                  onClick={() => onToggleFolder(f)}
                >
                  {isOpen ? (
                    <ChevronDown size={14} color="var(--faint)" />
                  ) : (
                    <ChevronRight size={14} color="var(--faint)" />
                  )}
                  <span className={"and-tree-badge " + (dialog ? "dialog" : "")}>
                    {dialog ? (
                      <MessageSquare size={15} />
                    ) : isOpen ? (
                      <FolderOpen size={15} />
                    ) : (
                      <Folder size={15} />
                    )}
                  </span>
                  <span className="tree-label">{name}</span>
                </button>
                <button
                  type="button"
                  className="and-tree-dir-chip"
                  onClick={() => onOpenFolderDirectory(f)}
                >
                  目录
                </button>
              </div>
              {isOpen &&
                childData &&
                (childFolders.length > 0 || childNotes.length > 0 ? (
                  renderLevel(childFolders, childNotes, depth + 1, nextVisited)
                ) : (
                  <div
                    className="and-tree-empty"
                    style={{ paddingLeft: indentPx + 28 }}
                  >
                    空文件夹
                  </div>
                ))}
            </React.Fragment>
          );
        })}
        {visibleNotes.map((n) => {
          const dialog = isDialogPath(n.path);
          return (
            <button
              key={n.path}
              type="button"
              className="and-tree-note-btn"
              style={{ paddingLeft: indentPx + (depth > 0 ? 22 : 6) }}
              onClick={() => onOpenNote(n)}
            >
              <span className="and-tree-note-left">
                {dialog ? (
                  <MessageSquare size={14} className="tree-dialog-icon" />
                ) : (
                  <FileText size={14} color="var(--faint)" />
                )}
                <span className="and-tree-note-name">{n.name}</span>
              </span>
            </button>
          );
        })}
      </>
    );
  };

  const rootFolders = folders.filter((f) => !isSuijiPath(f));
  const rootNotes = notes.filter((n) => !isSuijiPath(n.path));

  return (
    <div className="and-files-scroll">
      <header className="and-page-head">
        <div>
          <h1>我的笔记</h1>
          <p className="and-page-sub">点文件夹展开查看，点右侧「目录」快速总览</p>
        </div>
      </header>

      {rootFolders.length === 0 && rootNotes.length === 0 ? (
        <p className="hint">当前文件夹为空，点击右下角「+」开始记录。</p>
      ) : (
        <div className="and-tree-card">
          {renderLevel(rootFolders, rootNotes, 0)}
        </div>
      )}
    </div>
  );
}
