import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  ChevronDown,
  Eraser,
  Eye,
  EyeOff,
  FilePlus2,
  Highlighter,
  Layers,
  Shuffle,
  Sparkles,
  Trash2,
  Underline as UnderlineIcon,
} from "lucide-react";
import type { ReviewMarkScope } from "../reviewDigest";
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
  onDigest?: (scope: ReviewMarkScope) => void;
  onClearMarks?: (scope: ReviewMarkScope) => void;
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
  onDigest,
  onClearMarks,
  className,
}: TapeToolbarProps) {
  const tapeSettings = useTapeSettings();
  const [open, setOpen] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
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
    if (next) setConfirmClearAll(false);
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
                    title="胶带全透明：暂时显示所有记忆胶带下的原文"
                    className={activeTapeMode === "transparent" ? "active" : ""}
                    onClick={() => runTapeMode("transparent")}
                  >
                    全透明
                  </button>
                  <button
                    type="button"
                    title="胶带部分遮盖：隐藏部分关键词以便填空回忆"
                    className={activeTapeMode === "cloze" ? "active" : ""}
                    onClick={() => runTapeMode("cloze")}
                  >
                    部分遮盖
                  </button>
                  <button
                    type="button"
                    title="胶带全遮：完全遮盖胶带文字，点击或悬停可偷看"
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
                    title="智能挖空：把全文中的高亮与加粗文字一键贴上遮盖胶带"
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
                    title={
                      opt.mode === "transparent"
                        ? "高亮正常显示：不遮盖高亮文字内容"
                        : opt.mode === "cloze"
                          ? "高亮部分遮盖：隐藏部分高亮关键词用于自测"
                          : "高亮全遮：完全遮住所有高亮文字内容"
                    }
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
                    title={
                      opt.mode === "transparent"
                        ? "划线正常显示：不遮盖划线文字内容"
                        : opt.mode === "cloze"
                          ? "划线部分遮盖：隐藏部分划线关键词用于自测"
                          : "划线全遮：完全遮住所有划线文字内容"
                    }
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
                  title="智能挖空：将未贴胶带的高亮/加粗文字一并转为遮盖胶带"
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

            {(onDigest || onClearMarks) && (
              <div className="qj-review-digest-section">
                {onDigest && (
                  <>
                    <div className="qj-review-digest-title">
                      <FilePlus2 size={12} />
                      <span>提炼成独立笔记（按原文顺序）</span>
                    </div>
                    <div className="qj-review-digest-grid">
                      <button
                        type="button"
                        disabled={highlightCount === 0}
                        title="合并高亮：把本文所有高亮片段按顺序提取成新笔记"
                        onClick={() => {
                          setOpen(false);
                          onDigest("highlight");
                        }}
                      >
                        合并高亮
                      </button>
                      <button
                        type="button"
                        disabled={underlineCount === 0}
                        title="合并划线：把本文所有下划线片段按顺序提取成新笔记"
                        onClick={() => {
                          setOpen(false);
                          onDigest("underline");
                        }}
                      >
                        合并划线
                      </button>
                      <button
                        type="button"
                        disabled={totalTapes === 0}
                        title="合并胶布：把本文所有记忆胶带挖空片段提取成新笔记"
                        onClick={() => {
                          setOpen(false);
                          onDigest("tape");
                        }}
                      >
                        合并胶布
                      </button>
                      <button
                        type="button"
                        className="is-accent"
                        disabled={
                          highlightCount === 0 &&
                          underlineCount === 0 &&
                          totalTapes === 0
                        }
                        title="三合一成文：按原文顺序把高亮、划线和胶带全部合并成一篇精华笔记"
                        onClick={() => {
                          setOpen(false);
                          onDigest("all");
                        }}
                      >
                        三合一成文
                      </button>
                    </div>
                  </>
                )}

                {onClearMarks && (
                  <>
                    <div
                      className="qj-review-digest-title"
                      style={{ marginTop: 8 }}
                    >
                      <Eraser size={12} />
                      <span>批量清理标记（支持 ⌘Z 撤回）</span>
                    </div>
                    <div className="qj-review-digest-grid">
                      <button
                        type="button"
                        disabled={highlightCount === 0}
                        title="清高亮：移除本页所有高亮背景标记（可 ⌘Z 撤销）"
                        onClick={() => {
                          onClearMarks("highlight");
                          setOpen(false);
                        }}
                      >
                        清高亮
                      </button>
                      <button
                        type="button"
                        disabled={underlineCount === 0}
                        title="清划线：移除本页所有下划线标注（可 ⌘Z 撤销）"
                        onClick={() => {
                          onClearMarks("underline");
                          setOpen(false);
                        }}
                      >
                        清划线
                      </button>
                      <button
                        type="button"
                        disabled={totalTapes === 0}
                        title="清胶布：撕掉本页所有记忆胶带（可 ⌘Z 撤销）"
                        onClick={() => {
                          onClearMarks("tape");
                          setOpen(false);
                        }}
                      >
                        清胶布
                      </button>
                      {!confirmClearAll ? (
                        <button
                          type="button"
                          className="is-danger"
                          disabled={
                            highlightCount === 0 &&
                            underlineCount === 0 &&
                            totalTapes === 0
                          }
                          title="全部清空：一次性清除高亮、划线与胶带所有复习标记"
                          onClick={() => setConfirmClearAll(true)}
                        >
                          <Trash2 size={11} />
                          全部清空
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="is-danger is-confirm"
                          onClick={() => {
                            onClearMarks("all");
                            setConfirmClearAll(false);
                            setOpen(false);
                          }}
                        >
                          确认清空?
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
