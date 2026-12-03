import { useEffect, useRef, useState } from "react";
import {
  ArrowDownAZ,
  ArrowUpAZ,
  ChevronUp,
  ClockArrowDown,
  ClockArrowUp,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  Inbox,
  MessageCircleQuestion,
  Pin,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";

export type RecentRootEntry = {
  path: string;
  pinned?: boolean;
  lastUsed: number;
};

export type FileSortMode = "name-asc" | "name-desc" | "mtime-desc" | "mtime-asc";

const RECENT_ROOTS_KEY = "qingji.recent-roots.v1";
const FILE_SORT_KEY = "qingji.file-sort.v1";

export function loadRecentRoots(): RecentRootEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_ROOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentRootEntry =>
        Boolean(item) &&
        typeof item.path === "string" &&
        item.path.trim().length > 0,
    );
  } catch {
    return [];
  }
}

export function saveRecentRoots(entries: RecentRootEntry[]): void {
  try {
    localStorage.setItem(RECENT_ROOTS_KEY, JSON.stringify(entries.slice(0, 16)));
  } catch {
    // Ignore storage errors
  }
}

export function recordRecentRoot(path: string): RecentRootEntry[] {
  const trimmed = path.trim();
  if (!trimmed) return loadRecentRoots();
  const prev = loadRecentRoots();
  const existing = prev.find((e) => e.path === trimmed);
  const updated: RecentRootEntry = {
    path: trimmed,
    pinned: existing?.pinned ?? false,
    lastUsed: Date.now(),
  };
  const rest = prev.filter((e) => e.path !== trimmed);
  const next = [updated, ...rest].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return (b.lastUsed || 0) - (a.lastUsed || 0);
  });
  saveRecentRoots(next);
  return next;
}

export function loadFileSortMode(): FileSortMode {
  try {
    const raw = localStorage.getItem(FILE_SORT_KEY);
    if (
      raw === "name-asc" ||
      raw === "name-desc" ||
      raw === "mtime-desc" ||
      raw === "mtime-asc"
    ) {
      return raw;
    }
  } catch {
    // Ignore storage errors
  }
  return "name-asc";
}

export function saveFileSortMode(mode: FileSortMode): void {
  try {
    localStorage.setItem(FILE_SORT_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

function folderDisplayName(fullPath: string): string {
  const normalized = fullPath.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || normalized || "选择目录";
}

export function LibraryFooterPopover({
  root,
  disabled = false,
  recentRoots,
  sortMode,
  onChangeSortMode,
  onNewNote,
  onNewQaNote,
  onOpenQADropbox,
  onImport,
  onNewFolder,
  onSearch,
  onRevealInFinder,
  onOpenFolder,
  onRefresh,
  onSelectRecentRoot,
  onTogglePinRecentRoot,
  onRemoveRecentRoot,
}: {
  root: string;
  disabled?: boolean;
  recentRoots: RecentRootEntry[];
  sortMode: FileSortMode;
  onChangeSortMode: (mode: FileSortMode) => void;
  onNewNote: () => void;
  onNewQaNote: () => void;
  onOpenQADropbox?: () => void;
  onImport?: () => void;
  onNewFolder: () => void;
  onSearch: () => void;
  onRevealInFinder: () => void;
  onOpenFolder: () => void;
  onRefresh: () => void;
  onSelectRecentRoot: (path: string) => void;
  onTogglePinRecentRoot: (path: string) => void;
  onRemoveRecentRoot: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const runAndClose = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  const currentLabel = root ? folderDisplayName(root) : "未选择目录";

  return (
    <div className="qj-lib-popover-wrap" ref={wrapRef}>
      <button
        type="button"
        className={"qj-lib-trigger" + (open ? " is-open" : "")}
        title={root ? `当前笔记库：${root}` : "打开或切换笔记库目录"}
        aria-label="目录与文件操作"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Folder size={14} className="qj-lib-trigger-icon" />
        <span className="qj-lib-trigger-name">{currentLabel}</span>
        <ChevronUp
          size={13}
          className={"qj-lib-trigger-caret" + (open ? " is-open" : "")}
        />
      </button>

      {open && (
        <div
          className="qj-lib-popover"
          role="dialog"
          aria-label="文件与目录操作"
        >
          <div className="qj-lib-popover-head">
            <span className="qj-lib-popover-section-title">操作</span>
            <button
              type="button"
              className="qj-lib-popover-close"
              aria-label="关闭菜单"
              onClick={() => setOpen(false)}
            >
              <X size={13} />
            </button>
          </div>

          <div className="qj-lib-popover-actions">
            <button
              type="button"
              className="qj-lib-action-item"
              disabled={disabled || !root}
              onClick={() => runAndClose(onNewNote)}
            >
              <FilePlus size={14} />
              <span>新建文件</span>
            </button>
            <button
              type="button"
              className="qj-lib-action-item"
              disabled={disabled || !root}
              onClick={() => runAndClose(onNewFolder)}
            >
              <FolderPlus size={14} />
              <span>新建文件夹</span>
            </button>
            <button
              type="button"
              className="qj-lib-action-item"
              disabled={disabled || !root}
              onClick={() => runAndClose(onNewQaNote)}
            >
              <MessageCircleQuestion size={14} className="tree-dialog-icon" />
              <span>新建问答笔记</span>
            </button>
            {onOpenQADropbox && (
              <button
                type="button"
                className="qj-lib-action-item"
                disabled={disabled || !root}
                onClick={() => runAndClose(onOpenQADropbox)}
              >
                <Inbox size={14} />
                <span>问答投递箱</span>
              </button>
            )}
            {onImport && (
              <button
                type="button"
                className="qj-lib-action-item"
                disabled={disabled || !root}
                onClick={() => runAndClose(onImport)}
              >
                <Upload size={14} />
                <span>导入笔记…</span>
              </button>
            )}
            <button
              type="button"
              className="qj-lib-action-item"
              disabled={!root}
              onClick={() => runAndClose(onSearch)}
            >
              <Search size={14} />
              <span>搜索</span>
            </button>
            <button
              type="button"
              className="qj-lib-action-item"
              disabled={!root}
              onClick={() => runAndClose(onRevealInFinder)}
            >
              <FolderOpen size={14} />
              <span>在 Finder 中显示</span>
            </button>
            <button
              type="button"
              className="qj-lib-action-item"
              onClick={() => runAndClose(onOpenFolder)}
            >
              <Folder size={14} />
              <span>打开文件夹…</span>
            </button>
            <button
              type="button"
              className="qj-lib-action-item"
              disabled={!root}
              onClick={() => runAndClose(onRefresh)}
            >
              <RefreshCw size={14} />
              <span>刷新</span>
            </button>
          </div>

          <div className="qj-lib-popover-divider" />

          <div className="qj-lib-sort-row">
            <span className="qj-lib-popover-section-title">排序</span>
            <div className="qj-lib-sort-btns" role="group" aria-label="排序方式">
              <button
                type="button"
                className={
                  "qj-lib-sort-btn" + (sortMode === "name-asc" ? " is-active" : "")
                }
                title="按名称升序 (A → Z)"
                aria-label="按名称升序"
                aria-pressed={sortMode === "name-asc"}
                onClick={() => onChangeSortMode("name-asc")}
              >
                <ArrowDownAZ size={14} />
              </button>
              <button
                type="button"
                className={
                  "qj-lib-sort-btn" + (sortMode === "name-desc" ? " is-active" : "")
                }
                title="按名称降序 (Z → A)"
                aria-label="按名称降序"
                aria-pressed={sortMode === "name-desc"}
                onClick={() => onChangeSortMode("name-desc")}
              >
                <ArrowUpAZ size={14} />
              </button>
              <button
                type="button"
                className={
                  "qj-lib-sort-btn" + (sortMode === "mtime-desc" ? " is-active" : "")
                }
                title="按修改时间从新到旧"
                aria-label="按修改时间降序"
                aria-pressed={sortMode === "mtime-desc"}
                onClick={() => onChangeSortMode("mtime-desc")}
              >
                <ClockArrowDown size={14} />
              </button>
              <button
                type="button"
                className={
                  "qj-lib-sort-btn" + (sortMode === "mtime-asc" ? " is-active" : "")
                }
                title="按修改时间从旧到新"
                aria-label="按修改时间升序"
                aria-pressed={sortMode === "mtime-asc"}
                onClick={() => onChangeSortMode("mtime-asc")}
              >
                <ClockArrowUp size={14} />
              </button>
            </div>
          </div>

          <div className="qj-lib-popover-divider" />

          <div className="qj-lib-recent-section">
            <div className="qj-lib-popover-section-title">最近使用的目录</div>
            {recentRoots.length === 0 ? (
              <div className="qj-lib-recent-empty">暂无最近目录</div>
            ) : (
              <div className="qj-lib-recent-list">
                {recentRoots.map((entry) => {
                  const isCurrent = entry.path === root;
                  const name = folderDisplayName(entry.path);
                  return (
                    <div
                      key={entry.path}
                      className={
                        "qj-lib-recent-item" + (isCurrent ? " is-current" : "")
                      }
                    >
                      <button
                        type="button"
                        className="qj-lib-recent-main"
                        title={entry.path}
                        onClick={() =>
                          runAndClose(() => onSelectRecentRoot(entry.path))
                        }
                      >
                        <Folder size={14} />
                        <span className="qj-lib-recent-name">{name}</span>
                      </button>
                      <div className="qj-lib-recent-tools">
                        <button
                          type="button"
                          className={
                            "qj-lib-recent-tool" +
                            (entry.pinned ? " is-pinned" : "")
                          }
                          title={entry.pinned ? "取消置顶" : "置顶目录"}
                          aria-label={entry.pinned ? "取消置顶" : "置顶目录"}
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePinRecentRoot(entry.path);
                          }}
                        >
                          <Pin size={12} />
                        </button>
                        {!isCurrent && (
                          <button
                            type="button"
                            className="qj-lib-recent-tool is-danger"
                            title="从最近记录移除"
                            aria-label="从最近记录移除"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveRecentRoot(entry.path);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                      {isCurrent && (
                        <span
                          className="qj-lib-recent-dot"
                          aria-label="当前目录"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
