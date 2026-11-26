import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FileText, Search, Sparkles, X } from "lucide-react";
import type { FullTextMatch } from "../fullTextSearch";
import { isSuijiPath } from "../suiji";
import type { Note } from "../types";

export type SearchScope = "all" | "folder";

type Props = {
  query: string;
  results: Note[];
  bodyMatches: Record<string, FullTextMatch>;
  loading: boolean;
  failed: boolean;
  scope: SearchScope;
  folderLabel: string;
  showScope: boolean;
  onScopeChange: (scope: SearchScope) => void;
  onQueryChange: (query: string) => void;
  onClose: () => void;
  onOpenNote: (note: Note) => void;
};

function Highlighted({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const source = text.toLocaleLowerCase();
  const needle = q.toLocaleLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  let hit = source.indexOf(needle);
  while (hit >= 0) {
    if (hit > from) parts.push(text.slice(from, hit));
    parts.push(
      <mark key={`${hit}-${parts.length}`}>
        {text.slice(hit, hit + q.length)}
      </mark>,
    );
    from = hit + q.length;
    hit = source.indexOf(needle, from);
  }
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

export function SearchOverlay({
  query,
  results,
  bodyMatches,
  loading,
  failed,
  scope,
  folderLabel,
  showScope,
  onScopeChange,
  onQueryChange,
  onClose,
  onOpenNote,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  const groups = useMemo(() => {
    const notes: Note[] = [];
    const suiji: Note[] = [];
    for (const note of results) {
      if (isSuijiPath(note.path)) suiji.push(note);
      else notes.push(note);
    }
    return [
      { key: "notes", label: "笔记", items: notes },
      { key: "suiji", label: "闪念", items: suiji },
    ].filter((group) => group.items.length > 0);
  }, [results]);

  const flat = useMemo(
    () => groups.flatMap((group) => group.items),
    [groups],
  );

  useEffect(() => {
    setActive(0);
  }, [query, results]);

  useEffect(() => {
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previous && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [onClose]);

  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-search-index="${active}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const openActive = () => {
    const note = flat[active];
    if (note) onOpenNote(note);
  };

  const hasQuery = query.trim().length > 0;

  const overlay = (
    <div className="qj-search-backdrop" onMouseDown={onClose}>
      <div
        className="qj-search-panel"
        role="dialog"
        aria-modal="true"
        aria-label="搜索笔记与闪念"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) =>
              Math.min(index + 1, Math.max(0, flat.length - 1)),
            );
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter") {
            // 输入框里回车打开当前项；按钮上的回车交给按钮自己
            if (!(event.target instanceof HTMLInputElement)) return;
            event.preventDefault();
            openActive();
          }
        }}
      >
        <div className="qj-search-head">
          <Search size={16} />
          <input
            ref={inputRef}
            className="qj-search-input"
            value={query}
            placeholder="搜索笔记标题或正文，也支持闪念"
            aria-label="搜索笔记与闪念"
            onChange={(event) => onQueryChange(event.target.value)}
          />
          {hasQuery && (
            <button
              type="button"
              className="qj-search-clear"
              title="清空"
              aria-label="清空搜索"
              onClick={() => {
                onQueryChange("");
                inputRef.current?.focus();
              }}
            >
              <X size={14} />
            </button>
          )}
          <kbd>esc</kbd>
        </div>

        {showScope && (
          <div className="qj-search-scope" role="group" aria-label="搜索范围">
            <button
              type="button"
              className={scope === "all" ? "active" : ""}
              aria-pressed={scope === "all"}
              onClick={() => {
                onScopeChange("all");
                inputRef.current?.focus();
              }}
            >
              全部
            </button>
            <button
              type="button"
              className={scope === "folder" ? "active" : ""}
              aria-pressed={scope === "folder"}
              onClick={() => {
                onScopeChange("folder");
                inputRef.current?.focus();
              }}
            >
              仅当前文件夹 · {folderLabel}
            </button>
          </div>
        )}

        <div className="qj-search-results" ref={listRef}>
          {!hasQuery ? (
            <p className="qj-search-empty">
              输入关键词，搜索全部笔记与闪念的标题和正文。
            </p>
          ) : loading ? (
            <p className="qj-search-empty">正在搜索…</p>
          ) : failed ? (
            <p className="qj-search-empty">搜索失败，请检查笔记库访问权限。</p>
          ) : flat.length === 0 ? (
            <p className="qj-search-empty">没有找到相关笔记</p>
          ) : (
            groups.map((group) => {
              const offset = flat.indexOf(group.items[0]);
              return (
                <div key={group.key} className="qj-search-group">
                  <div className="qj-search-group-label">
                    {group.label}
                    <em>{group.items.length}</em>
                  </div>
                  {group.items.map((note, index) => {
                    const flatIndex = offset + index;
                    const snippet = bodyMatches[note.path]?.snippet;
                    return (
                      <button
                        key={note.path}
                        type="button"
                        data-search-index={flatIndex}
                        className={
                          "qj-search-result" +
                          (flatIndex === active ? " active" : "")
                        }
                        onMouseEnter={() => setActive(flatIndex)}
                        onClick={() => onOpenNote(note)}
                      >
                        <span className="qj-search-result-icon">
                          {isSuijiPath(note.path) ? (
                            <Sparkles size={14} />
                          ) : (
                            <FileText size={14} />
                          )}
                        </span>
                        <span className="qj-search-result-main">
                          <span className="qj-search-result-title">
                            <Highlighted text={note.name} query={query} />
                          </span>
                          <span className="qj-search-result-sub">
                            {snippet ? (
                              <Highlighted text={snippet} query={query} />
                            ) : (
                              note.folder || "笔记库"
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className="qj-search-foot">
          <span>↑↓ 选择 · ↵ 打开 · esc 关闭</span>
          {hasQuery && !loading && !failed && (
            <span>{flat.length} 个结果</span>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
