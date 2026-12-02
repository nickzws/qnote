import { useEffect, useRef, useState } from "react";
import {
  Clock,
  FileText,
  MessageCircleQuestion,
  Sparkles,
} from "lucide-react";
import {
  loadRecentFiles,
  subscribeRecentFiles,
  type RecentFileEntry,
} from "../recentFiles";
import { isDialogPath } from "../folderDirectory";
import { isSuijiPath } from "../suiji";

function formatRelativeTime(ts: number): string {
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 60_000) return "刚刚";
  const mins = Math.floor(diff / 60_000);
  if (mins < 60) return `${mins}分钟前`;
  const d = new Date(ts);
  const now = new Date();
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function RecentFilesPopover({
  root,
  activePath,
  disabled = false,
  onSelectFile,
}: {
  root: string;
  activePath?: string;
  disabled?: boolean;
  onSelectFile: (entry: RecentFileEntry) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RecentFileEntry[]>(() =>
    loadRecentFiles(root),
  );
  const anchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setItems(loadRecentFiles(root));
    return subscribeRecentFiles(() => {
      setItems(loadRecentFiles(root));
    });
  }, [root]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!root) return null;

  return (
    <div ref={anchorRef} className="qj-recent-files-anchor">
      <button
        type="button"
        className={"qj-recent-files-btn" + (open ? " active" : "")}
        disabled={disabled}
        title="最近改动的文件（最多 20 个）"
        aria-label="最近改动的文件"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Clock size={14} />
      </button>

      {open && (
        <div
          className="qj-recent-files-popover"
          role="dialog"
          aria-label="最近改动的文件"
        >
          <div className="qj-recent-files-head">
            <span className="qj-recent-files-title">
              <Clock size={12} />
              <span>最近改动</span>
            </span>
            <span className="qj-recent-files-count">{items.length}/20</span>
          </div>
          <div className="qj-recent-files-list">
            {items.length === 0 ? (
              <div className="qj-recent-files-empty">暂无最近改动记录</div>
            ) : (
              items.map((item) => {
                const isActive = item.path === activePath;
                const suiji = isSuijiPath(item.path);
                const dialog = isDialogPath(item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={
                      "qj-recent-files-item" + (isActive ? " active" : "")
                    }
                    title={item.path}
                    onClick={() => {
                      setOpen(false);
                      onSelectFile(item);
                    }}
                  >
                    <span className="qj-recent-files-icon">
                      {suiji ? (
                        <Sparkles size={14} className="tree-suiji-icon" />
                      ) : dialog ? (
                        <MessageCircleQuestion
                          size={14}
                          className="tree-dialog-icon"
                        />
                      ) : (
                        <FileText size={14} />
                      )}
                    </span>
                    <span className="qj-recent-files-meta">
                      <span className="qj-recent-files-name">{item.name}</span>
                      {item.folder && (
                        <span className="qj-recent-files-folder">
                          {item.folder}
                        </span>
                      )}
                    </span>
                    <span className="qj-recent-files-time">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
