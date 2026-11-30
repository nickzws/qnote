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
  bodySearching: boolean;
  failed: boolean;
  scope: SearchScope;
  folderLabel: string;
  showScope: boolean;
  onScopeChange: (scope: SearchScope) => void;
  onQueryChange: (query: string) => void;
  onClose: () => void;
  onOpenNote: (note: Note) => void;
};

/**
 * 大小写折叠可能改变字符串长度（如 "İ" → "i̇"），直接用折叠后的
 * 索引去切原文会错位。这里保留一张「折叠位置 → 原文位置」的映射。
 */
function foldWithMap(value: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];
  for (let index = 0; index < value.length; index++) {
    const piece = value[index].toLocaleLowerCase();
    folded += piece;
    for (let offset = 0; offset < piece.length; offset++) map.push(index);
  }
  return { folded, map };
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const { folded: source, map } = foldWithMap(text);
  const needle = foldWithMap(q).folded;
  if (!needle) return <>{text}</>;
  const parts: ReactNode[] = [];
  let from = 0;
  let hit = source.indexOf(needle);
  while (hit >= 0) {
    const start = map[hit];
    const end = map[hit + needle.length - 1] + 1;
    if (start > from) parts.push(text.slice(from, start));
    parts.push(
      <mark key={`${hit}-${parts.length}`}>{text.slice(start, end)}</mark>,
    );
    from = end;
    hit = source.indexOf(needle, hit + needle.length);
  }
  if (from < text.length) parts.push(text.slice(from));
  return <>{parts}</>;
}

export function SearchOverlay({
  query,
  results,
  bodyMatches,
  loading,
  bodySearching,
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
  }, [query]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, flat.length - 1)));
  }, [flat.length]);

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
          } else if (event.key === "Tab") {
            // aria-modal="true" 的浮层里，Tab 不应逃到被遮罩挡住的背景控件。
            const items = Array.from(
              event.currentTarget.querySelectorAll<HTMLElement>(
                'button:not([disabled]), input, [tabindex]:not([tabindex="-1"])',
              ),
            );
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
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
            role="combobox"
            aria-label="搜索笔记与闪念"
            aria-expanded={flat.length > 0}
            aria-controls="qj-search-listbox"
            aria-autocomplete="list"
            aria-activedescendant={
              flat.length > 0 ? `qj-search-opt-${active}` : undefined
            }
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
          <kbd title="按 Esc 关闭搜索">退出</kbd>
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

        <div
          className="qj-search-results"
          ref={listRef}
          id="qj-search-listbox"
          role="listbox"
          aria-label="搜索结果"
        >
          {!hasQuery ? (
            <p className="qj-search-empty">
              输入关键词，搜索全部笔记与闪念的标题和正文。
            </p>
          ) : loading ? (
            <p className="qj-search-empty">正在搜索…</p>
          ) : failed ? (
            <p className="qj-search-empty">搜索失败，请检查笔记库访问权限。</p>
          ) : flat.length === 0 && bodySearching ? (
            <p className="qj-search-empty">正在检索正文…</p>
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
                        id={`qj-search-opt-${flatIndex}`}
                        role="option"
                        aria-selected={flatIndex === active}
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
            <span>
              {bodySearching ? "正在检索正文…" : `${flat.length} 个结果`}
            </span>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
