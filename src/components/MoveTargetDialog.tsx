/**
 * 「移动到…」目标文件夹选择器。
 *
 * 文件树的移动只能拖拽，目录页需要一个显式的目标选择。
 * 目标列表用递归全库笔记反推（笔记的 folder 字段覆盖所有层级），
 * 这样能选到深层文件夹，而不是只有第一层。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Folder, FolderOpen, X } from "lucide-react";

export type MoveTargetKind = "note" | "folder";

type Props = {
  /** 当前笔记库根目录（仅用于展示） */
  rootName: string;
  /** 全库所有文件夹路径（含各层级） */
  folders: string[];
  /** 被移动的条目：用于禁用「移到自己内部」「原地不动」等非法目标 */
  moving:
    | { kind: MoveTargetKind; path: string; label: string }
    | { kind: "batch"; paths: string[]; label: string };
  busy?: boolean;
  error?: string;
  onConfirm: (targetFolder: string) => void;
  onClose: () => void;
};

function isForbiddenTarget(
  moving: Props["moving"],
  targetFolder: string,
): boolean {
  if (moving.kind === "batch") {
    // 批量：只要目标不是所有条目的当前父目录就允许（逐篇由后端判重名）
    return false;
  }
  const lastSlash = moving.path.lastIndexOf("/");
  const currentParent = lastSlash >= 0 ? moving.path.slice(0, lastSlash) : "";
  if (targetFolder === currentParent) return true;
  if (moving.kind === "folder") {
    // 文件夹不能移进自己或自己的子孙
    if (targetFolder === moving.path) return true;
    if (targetFolder.startsWith(`${moving.path}/`)) return true;
  }
  return false;
}

export function MoveTargetDialog({
  rootName,
  folders,
  moving,
  busy = false,
  error,
  onConfirm,
  onClose,
}: Props) {
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLUListElement | null>(null);

  const options = useMemo(() => {
    const all = ["", ...folders];
    const q = query.trim().toLowerCase();
    return all
      .filter((f) => !isForbiddenTarget(moving, f))
      .filter((f) => (q ? f.toLowerCase().includes(q) : true))
      .sort((a, b) => {
        // 根目录排最前，其余按层级再按名称
        if (a === "") return -1;
        if (b === "") return 1;
        const depthA = a.split("/").length;
        const depthB = b.split("/").length;
        if (depthA !== depthB) return depthA - depthB;
        return a.localeCompare(b, "zh-CN");
      });
  }, [folders, query, moving]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="settings qj-move-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="选择目标文件夹"
      >
        <div className="qj-move-dialog-head">
          <div>
            <h3>移动到…</h3>
            <p>
              正在移动 <strong>{moving.label}</strong>
              {moving.kind === "batch" ? `（共 ${moving.paths.length} 项）` : ""}
            </p>
          </div>
          <button
            type="button"
            className="qj-move-dialog-close"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <input
          type="search"
          className="qj-move-dialog-search"
          placeholder="筛选文件夹…"
          aria-label="筛选文件夹"
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
        />

        {error && (
          <p className="qj-dialog-error" role="alert">
            {error}
          </p>
        )}

        <ul className="qj-move-dialog-list" ref={listRef}>
          {options.length === 0 ? (
            <li className="qj-move-dialog-empty">
              {query.trim()
                ? `没有匹配「${query.trim()}」的文件夹`
                : "没有可移动的目标文件夹"}
            </li>
          ) : (
            options.map((folder) => (
              <li key={folder || "__root__"}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onConfirm(folder)}
                >
                  {folder === "" ? (
                    <FolderOpen size={15} />
                  ) : (
                    <Folder size={15} />
                  )}
                  <span className="qj-move-dialog-name">
                    {folder === "" ? `${rootName}（根目录）` : folder}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>

        <p className="qj-settings-note">
          目标文件夹里已有同名条目时会跳过那一项，不会覆盖。
        </p>
      </div>
    </div>
  );
}
