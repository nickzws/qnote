import { useState } from "react";
import { computeClozeMask } from "../extensions/MemoryTape";
import { nextTapePeek, type TapePeekState } from "../extensions/MemoryTape";
import type { ReviewMaskMode, TapeClickCycle } from "../tapeSettings";

/**
 * 统一的复习遮盖文本组件：
 * 在「仅看高亮 / 仅看划线 / 仅看胶布」及右侧「对照」视图中复用，
 * 严格遵循「全透明 / 部分遮盖 / 全遮」与单击偷看（两态 / 三阶）配置。
 */
export function MaskedReviewText({
  text,
  maskMode,
  clickCycle = "toggle",
  seed = 7,
  className,
}: {
  text: string;
  maskMode: ReviewMaskMode;
  clickCycle?: TapeClickCycle;
  seed?: number;
  className?: string;
}) {
  const [peek, setPeek] = useState<TapePeekState>("");

  if (maskMode === "transparent") {
    return <span className={className}>{text}</span>;
  }

  const effectiveMode: ReviewMaskMode =
    peek === "full"
      ? "transparent"
      : peek === "cloze"
        ? "cloze"
        : maskMode;

  const togglePeek = (e: React.MouseEvent) => {
    e.stopPropagation();
    setPeek((prev) => nextTapePeek(prev, clickCycle));
  };

  if (effectiveMode === "cover") {
    return (
      <span
        className={
          "qj-masked-review-text is-cover" + (className ? ` ${className}` : "")
        }
        title="点击偷看原文"
        onClick={togglePeek}
      >
        {text}
      </span>
    );
  }

  if (effectiveMode === "cloze") {
    const chars = Array.from(text);
    const mask = computeClozeMask(text, seed);
    return (
      <span
        className={
          "qj-masked-review-text is-cloze" + (className ? ` ${className}` : "")
        }
        title="点击偷看完整原文"
        onClick={togglePeek}
      >
        {chars.map((ch, idx) =>
          mask[idx] ? (
            <span key={idx} className="qj-cloze-hide">
              {ch}
            </span>
          ) : (
            ch
          ),
        )}
      </span>
    );
  }

  return (
    <span
      className={
        "qj-masked-review-text is-peek-full" +
        (className ? ` ${className}` : "")
      }
      title="再次点击重新遮盖"
      onClick={togglePeek}
    >
      {text}
    </span>
  );
}
