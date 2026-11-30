import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  ChevronDown,
  Eye,
  EyeOff,
  Highlighter,
  Layers,
  Shuffle,
  Sparkles,
  Underline as UnderlineIcon,
} from "lucide-react";
import {
  convertHighlightsAndBoldToTape,
  countMemoryTapes,
  getUniformMemoryTapeMode,
  resetAllTapePeeks,
  setAllMemoryTapesMode,
  type TapeMode,
} from "../extensions/MemoryTape";
import {
  saveTapeSettings,
  useTapeSettings,
  type ReviewMaskMode,
} from "../tapeSettings";

type TapeToolbarProps = {
  editor: Editor | null;
  /** 当前文档/答案内的胶带数量 */
  count?: number;
  /** 当前文档高亮数量 */
  highlightCount?: number;
  /** 当前文档划线数量 */
  underlineCount?: number;
  /** 是否显示「智能挖空」 */
  showDig?: boolean;
  onChanged?: (nextCount: number) => void;
  className?: string;
};

const MASK_OPTIONS: ReadonlyArray<{
  mode: ReviewMaskMode;
  label: string;
}> = [
  { mode: "transparent", label: "全透明" },
  { mode: "cloze", label: "部分遮盖" },
  { mode: "cover", label: "全遮" },
];

/**
 * 统一复习遮盖总控：在一个克制的浮层里分别/一键控制
 * 记忆胶带、高亮、划线的「全透明 / 部分遮盖 / 全遮」三态。
 */
export function TapeToolbar({
  editor,
  count,
  highlightCount = 0,
  underlineCount = 0,
  showDig = true,
  onChanged,
  className,
}: TapeToolbarProps) {
  const tapeSettings = useTapeSettings();
  const [open, setOpen] = useState(false);
  const [, setEditorTick] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const onTx = () => setEditorTick((t) => (t + 1) % 100000);
    editor.on("transaction", onTx);
    return () => {
      editor.off("transaction", onTx);
    };
  }, [editor]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        (triggerRef.current && triggerRef.current.contains(target)) ||
        (popRef.current && popRef.current.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!editor || editor.isDestroyed) return null;
  const totalTapes =
    typeof count === "number" ? count : countMemoryTapes(editor);
  const hasAny =
    totalTapes > 0 || highlightCount > 0 || underlineCount > 0 || showDig;
  if (!hasAny) return null;

  const anyMaskActive =
    tapeSettings.highlightMask !== "transparent" ||
    tapeSettings.underlineMask !== "transparent";
  const activeTapeMode = getUniformMemoryTapeMode(editor);

  const runTapeMode = (mode: TapeMode) => {
    setAllMemoryTapesMode(editor, mode);
    setEditorTick((t) => (t + 1) % 100000);
    onChanged?.(countMemoryTapes(editor));
  };

  const resetAllPeeks = () => {
    resetAllTapePeeks(editor.view.dom as HTMLElement);
  };

  const applyAllMode = (mode: ReviewMaskMode) => {
    if (totalTapes > 0) runTapeMode(mode);
    saveTapeSettings({ highlightMask: mode, underlineMask: mode });
    resetAllPeeks();
  };

  const toggleOpen = () => {
    const next = !open;
    if (next && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const vw = window.innerWidth || 1024;
      const popW = 296;
      const preferredLeft = rect.right - popW;
      const left = Math.max(
        12,
        Math.min(preferredLeft < 12 ? rect.left : preferredLeft, vw - popW - 12),
      );
      setCoords({ top: Math.max(12, rect.bottom + 8), left });
    }
    setOpen(next);
  };

  return (
    <div
      className={"qj-tape-control-wrap" + (className ? ` ${className}` : "")}
    >
      <button
        ref={triggerRef}
        type="button"
        className={
          "qj-tape-trigger-btn" +
          (open ? " is-open" : "") +
          (anyMaskActive ? " is-mask-on" : "")
        }
        aria-expanded={open}
        title="复习遮盖：统一控制胶带、高亮、划线的全遮 / 部分遮盖 / 全透明"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleOpen}
      >
        <Layers size={13.5} />
        <span>遮盖</span>
        {totalTapes > 0 && <em className="qj-tape-count-pill">{totalTapes}</em>}
        <ChevronDown size={12} />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={popRef}
            className="qj-review-mask-popover"
            role="dialog"
            aria-label="复习遮盖设置"
            style={{ top: coords.top, left: coords.left }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div className="qj-review-mask-head">
              <span>复习遮盖</span>
              <div className="qj-review-mask-quick">
                <button
                  type="button"
                  title="胶带、高亮、划线一键全遮"
                  onClick={() => applyAllMode("cover")}
                >
                  <EyeOff size={12} />
                  <span>全遮</span>
                </button>
                <button
                  type="button"
                  title="胶带、高亮、划线一键部分遮盖"
                  onClick={() => applyAllMode("cloze")}
                >
                  <Shuffle size={12} />
                  <span>部分</span>
                </button>
                <button
                  type="button"
                  title="胶带、高亮、划线一键全透明"
                  onClick={() => applyAllMode("transparent")}
                >
                  <Eye size={12} />
                  <span>全透</span>
                </button>
              </div>
            </div>

            {/* 记忆胶布 / 胶带 */}
            <div className="qj-review-mask-row">
              <div className="qj-review-mask-label">
                <Layers size={13} />
                <span>记忆胶布</span>
                {totalTapes > 0 && <em>{totalTapes}</em>}
              </div>
              {totalTapes > 0 ? (
                <div className="qj-review-mask-seg">
                  <button
                    type="button"
                    className={activeTapeMode === "transparent" ? "active" : ""}
                    onClick={() => runTapeMode("transparent")}
                  >
                    全透明
                  </button>
                  <button
                    type="button"
                    className={activeTapeMode === "cloze" ? "active" : ""}
                    onClick={() => runTapeMode("cloze")}
                  >
                    部分遮盖
                  </button>
                  <button
                    type="button"
                    className={activeTapeMode === "cover" ? "active" : ""}
                    onClick={() => runTapeMode("cover")}
                  >
                    全遮
                  </button>
                </div>
              ) : (
                showDig && (
                  <button
                    type="button"
                    className="qj-review-mask-dig-btn"
                    onClick={() => {
                      convertHighlightsAndBoldToTape(editor, "cover");
                      onChanged?.(countMemoryTapes(editor));
                    }}
                  >
                    <Sparkles size={12} />
                    <span>把高亮/加粗贴上胶带</span>
                  </button>
                )
              )}
            </div>

            {/* 高亮文字 */}
            <div className="qj-review-mask-row">
              <div className="qj-review-mask-label">
                <Highlighter size={13} />
                <span>高亮文字</span>
                {highlightCount > 0 && <em>{highlightCount}</em>}
              </div>
              <div className="qj-review-mask-seg">
                {MASK_OPTIONS.map((opt) => (
                  <button
                    key={`hl-${opt.mode}`}
                    type="button"
                    className={
                      tapeSettings.highlightMask === opt.mode ? "active" : ""
                    }
                    onClick={() => {
                      saveTapeSettings({ highlightMask: opt.mode });
                      resetAllPeeks();
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 划线文字 */}
            <div className="qj-review-mask-row">
              <div className="qj-review-mask-label">
                <UnderlineIcon size={13} />
                <span>划线文字</span>
                {underlineCount > 0 && <em>{underlineCount}</em>}
              </div>
              <div className="qj-review-mask-seg">
                {MASK_OPTIONS.map((opt) => (
                  <button
                    key={`ul-${opt.mode}`}
                    type="button"
                    className={
                      tapeSettings.underlineMask === opt.mode ? "active" : ""
                    }
                    onClick={() => {
                      saveTapeSettings({ underlineMask: opt.mode });
                      resetAllPeeks();
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {showDig && totalTapes > 0 && (
              <div className="qj-review-mask-foot">
                <button
                  type="button"
                  className="qj-review-mask-dig-btn"
                  onClick={() => {
                    convertHighlightsAndBoldToTape(editor, "cover");
                    onChanged?.(countMemoryTapes(editor));
                  }}
                >
                  <Sparkles size={12} />
                  <span>智能挖空（高亮/加粗贴胶带）</span>
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
