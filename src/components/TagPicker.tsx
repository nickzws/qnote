import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { Check, Plus, Star, Tag as TagIcon } from "lucide-react";
import type { SuijiTagLevel } from "../suiji";
import { MAX_GLOBAL_TAGS, resolveTagColor } from "../tags";

export function TagChip({
  tag,
  levels,
  pool,
  active = false,
  count,
  onClick,
  title,
}: {
  tag: string;
  levels?: Record<string, SuijiTagLevel>;
  pool?: readonly string[];
  active?: boolean;
  count?: number;
  onClick?: () => void;
  title?: string;
}) {
  const color = resolveTagColor(tag, levels, pool);
  const className = "qj-tag-chip" + (active ? " active" : "");
  const content = (
    <>
      <span className="qj-tag-chip-dot" data-tag-color={color} />
      <span className="qj-tag-chip-name">{tag}</span>
      {typeof count === "number" && count > 0 && (
        <em className="qj-tag-chip-count">{count}</em>
      )}
    </>
  );
  if (!onClick) {
    return (
      <span className={className} data-tag-color={color} title={title}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={className}
      data-tag-color={color}
      title={title || tag}
      onClick={onClick}
    >
      {content}
    </button>
  );
}

/** 文件标题旁的收藏星标 + 标签胶囊 + 标签入口。 */
export function NoteTagBar({
  tags,
  levels,
  pool,
  favorite,
  onToggleFavorite,
  onOpenTag,
  onOpenPicker,
}: {
  tags: string[];
  levels?: Record<string, SuijiTagLevel>;
  pool?: readonly string[];
  favorite: boolean;
  onToggleFavorite: () => void;
  onOpenTag: (tag: string) => void;
  onOpenPicker: (rect: DOMRect) => void;
}) {
  return (
    <div className="qj-doc-tagbar">
      <button
        type="button"
        className={"qj-doc-star" + (favorite ? " active" : "")}
        aria-label={favorite ? "取消收藏" : "收藏这篇笔记"}
        title={favorite ? "取消收藏" : "收藏"}
        onClick={onToggleFavorite}
      >
        <Star size={13} fill={favorite ? "currentColor" : "none"} />
      </button>
      {tags.map((tag) => (
        <TagChip
          key={tag}
          tag={tag}
          levels={levels}
          pool={pool}
          onClick={() => onOpenTag(tag)}
        />
      ))}
      <button
        type="button"
        className="qj-doc-tag-add"
        aria-label="编辑标签"
        title="编辑标签"
        onClick={(event: MouseEvent<HTMLButtonElement>) =>
          onOpenPicker(event.currentTarget.getBoundingClientRect())
        }
      >
        <TagIcon size={13} />
        {tags.length === 0 && <span>标签</span>}
      </button>
    </div>
  );
}

/** 轻量标签选择浮层：勾选已有标签或新建标签（全局最多 10 个）。 */
export function TagPicker({
  x,
  y,
  tags,
  selected,
  levels,
  title = "标签",
  onToggle,
  onCreate,
  onClose,
}: {
  x: number;
  y: number;
  tags: string[];
  selected: string[];
  levels?: Record<string, SuijiTagLevel>;
  title?: string;
  onToggle: (tag: string) => void;
  onCreate: (tag: string) => boolean;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const full = tags.length >= MAX_GLOBAL_TAGS;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // 打开后直接可输入，不必先手动点一下输入框。
    inputRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!panelRef.current) return;
      if (panelRef.current.contains(event.target as Node)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const width = 264;
  // 浮层真实高度由列表内容决定，挂载后实测一次，避免手算的 306px
  // 在短视口或间距调整后把底部推到屏幕外。
  const [panelHeight, setPanelHeight] = useState(306);
  useLayoutEffect(() => {
    const measured = panelRef.current?.getBoundingClientRect().height;
    if (measured && measured > 0) setPanelHeight(measured);
  }, []);
  const left = Math.max(8, Math.min(x, window.innerWidth - width - 12));
  const top = Math.max(8, Math.min(y, window.innerHeight - panelHeight - 12));

  const submit = () => {
    const clean = draft.trim();
    if (!clean) return;
    if (onCreate(clean)) setDraft("");
  };

  return (
    <div
      ref={panelRef}
      className="qj-tag-picker"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabIndex={-1}
      style={{ left, top, width }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="qj-tag-picker-head">
        <span>{title}</span>
        <span className={"qj-tag-picker-budget" + (full ? " full" : "")}>
          {tags.length} / {MAX_GLOBAL_TAGS}
        </span>
      </div>
      <div className="qj-tag-picker-list">
        {tags.length === 0 && (
          <p className="qj-tag-picker-empty">还没有标签，先创建一个吧。</p>
        )}
        {tags.map((tag) => {
          const active = selected.includes(tag);
          const color = resolveTagColor(tag, levels, tags);
          return (
            <button
              key={tag}
              type="button"
              className={"qj-tag-picker-item" + (active ? " active" : "")}
              data-tag-color={color}
              onClick={() => onToggle(tag)}
            >
              <span className="qj-tag-chip-dot" data-tag-color={color} />
              <span className="qj-tag-picker-name">{tag}</span>
              {active && <Check size={13} strokeWidth={2.6} />}
            </button>
          );
        })}
      </div>
      <div className="qj-tag-picker-create">
        <input
          ref={inputRef}
          value={draft}
          maxLength={24}
          placeholder={full ? `标签已满 ${MAX_GLOBAL_TAGS} 个` : "新建标签"}
          disabled={full}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button
          type="button"
          disabled={full || !draft.trim()}
          aria-label="创建标签"
          onClick={submit}
        >
          <Plus size={13} />
        </button>
      </div>
    </div>
  );
}
