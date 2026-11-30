import type { Editor } from "@tiptap/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Scissors, X } from "lucide-react";
import {
  TAPE_COLOR_META,
  TAPE_MODE_META,
  removeTapeRange,
  resolveTapeRangeAt,
  updateTapeRange,
  type TapeColor,
  type TapeMode,
} from "../extensions/MemoryTape";

type BubbleState = {
  from: number;
  to: number;
  mode: TapeMode;
  color: TapeColor;
  x: number;
  y: number;
};

type TapeQuickMenuProps = {
  editor: Editor | null;
  /** 关闭时不挂事件（例如只读预览） */
  enabled?: boolean;
};

const BUBBLE_WIDTH = 262;
const BUBBLE_HEIGHT = 196;

function clampPosition(x: number, y: number): { x: number; y: number } {
  const margin = 12;
  const maxX = Math.max(margin, window.innerWidth - BUBBLE_WIDTH - margin);
  const maxY = Math.max(margin, window.innerHeight - BUBBLE_HEIGHT - margin);
  return {
    x: Math.min(Math.max(margin, x), maxX),
    y: Math.min(Math.max(margin, y), maxY),
  };
}

/**
 * 胶带快捷气泡：桌面右键、手机长按打开。
 * 左键仍然只负责「一下秒切」，气泡只处理换色 / 换态 / 撕掉，避免打断心流。
 */
export function TapeQuickMenu({ editor, enabled = true }: TapeQuickMenuProps) {
  const [bubble, setBubble] = useState<BubbleState | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const longPressRef = useRef<{
    timer: number;
    x: number;
    y: number;
    target: HTMLElement;
  } | null>(null);
  const suppressClickRef = useRef<HTMLElement | null>(null);

  const close = useCallback(() => setBubble(null), []);

  const openAt = useCallback(
    (target: HTMLElement, clientX: number, clientY: number) => {
      if (!editor || editor.isDestroyed) return;
      let pos: number | null = null;
      try {
        pos = editor.view.posAtDOM(target, 0);
      } catch {
        pos = null;
      }
      if (pos == null) {
        const coords = editor.view.posAtCoords({
          left: clientX,
          top: clientY,
        });
        pos = coords?.pos ?? null;
      }
      if (pos == null) return;
      const range = resolveTapeRangeAt(editor, pos);
      if (!range) return;
      const mode = (range.attrs.mode as TapeMode) || "cover";
      const color = (range.attrs.color as TapeColor) || "cream";
      const position = clampPosition(clientX, clientY);
      setBubble({
        from: range.from,
        to: range.to,
        mode,
        color,
        x: position.x,
        y: position.y,
      });
    },
    [editor],
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed || !enabled) return;
    let dom: HTMLElement | null = null;
    let cancelled = false;
    let raf = 0;
    let dispose: (() => void) | null = null;

    const onContextMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const tape = target?.closest<HTMLElement>("[data-memory-tape]");
      if (!tape) return;
      event.preventDefault();
      event.stopPropagation();
      openAt(tape, event.clientX, event.clientY);
    };

    const clearLongPress = () => {
      if (longPressRef.current) {
        window.clearTimeout(longPressRef.current.timer);
        longPressRef.current = null;
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      const target = event.target as HTMLElement | null;
      const tape = target?.closest<HTMLElement>("[data-memory-tape]");
      if (!tape) return;
      clearLongPress();
      const { clientX, clientY } = event;
      const timer = window.setTimeout(() => {
        suppressClickRef.current = tape;
        openAt(tape, clientX, clientY);
        longPressRef.current = null;
      }, 480);
      longPressRef.current = { timer, x: clientX, y: clientY, target: tape };
    };

    const onPointerMove = (event: PointerEvent) => {
      const current = longPressRef.current;
      if (!current) return;
      if (
        Math.abs(event.clientX - current.x) > 8 ||
        Math.abs(event.clientY - current.y) > 8
      ) {
        clearLongPress();
      }
    };

    const onClickCapture = (event: MouseEvent) => {
      const tape = suppressClickRef.current;
      if (!tape) return;
      const target = event.target;
      if (target instanceof Node && tape.contains(target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      suppressClickRef.current = null;
    };

    const attach = () => {
      if (cancelled) return;
      try {
        dom = editor.view.dom as HTMLElement;
      } catch {
        dom = null;
      }
      // 编辑器 view 还没挂载时等下一帧再试，避免整篇笔记被错误边界接住
      if (!dom) {
        raf = requestAnimationFrame(attach);
        return;
      }
      const target = dom;
      target.addEventListener("contextmenu", onContextMenu);
      target.addEventListener("pointerdown", onPointerDown);
      target.addEventListener("pointermove", onPointerMove);
      target.addEventListener("pointerup", clearLongPress);
      target.addEventListener("pointercancel", clearLongPress);
      target.addEventListener("click", onClickCapture, true);
      dispose = () => {
        clearLongPress();
        target.removeEventListener("contextmenu", onContextMenu);
        target.removeEventListener("pointerdown", onPointerDown);
        target.removeEventListener("pointermove", onPointerMove);
        target.removeEventListener("pointerup", clearLongPress);
        target.removeEventListener("pointercancel", clearLongPress);
        target.removeEventListener("click", onClickCapture, true);
      };
    };
    attach();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      dispose?.();
    };
  }, [editor, enabled, openAt]);

  useEffect(() => {
    if (!bubble) return;
    const onDown = (event: MouseEvent) => {
      if (bubbleRef.current?.contains(event.target as Node)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onScroll = () => close();
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [bubble, close]);

  if (!bubble || typeof document === "undefined") return null;

  const patch = (next: { color?: TapeColor; mode?: TapeMode }) => {
    updateTapeRange(editor, bubble.from, bubble.to, next);
    setBubble({ ...bubble, ...next });
  };

  return createPortal(
    <div
      ref={bubbleRef}
      className="qj-tape-quick"
      style={{ left: bubble.x, top: bubble.y }}
      role="dialog"
      aria-label="胶带快捷设置"
    >
      <div className="qj-tape-quick-head">
        <span className="qj-tape-quick-title">记忆胶带</span>
        <button
          type="button"
          className="qj-tape-quick-close"
          aria-label="关闭"
          onClick={close}
        >
          <X size={13} />
        </button>
      </div>

      <div className="qj-tape-quick-colors" role="group" aria-label="胶带配色">
        {TAPE_COLOR_META.map((item) => (
          <button
            key={item.color}
            type="button"
            className={
              "qj-tape-quick-color" +
              (bubble.color === item.color ? " active" : "")
            }
            style={{ ["--tape-swatch" as string]: item.swatch }}
            title={`${item.label} · ${item.desc}`}
            aria-label={item.label}
            aria-pressed={bubble.color === item.color}
            onClick={() => patch({ color: item.color })}
          >
            <span className="qj-tape-quick-color-dot" />
          </button>
        ))}
        <span className="qj-tape-quick-color-label">
          {TAPE_COLOR_META.find((item) => item.color === bubble.color)?.label}
        </span>
      </div>

      <div className="qj-tape-quick-modes" role="group" aria-label="胶带状态">
        {TAPE_MODE_META.map((item) => (
          <button
            key={item.mode}
            type="button"
            className={
              "qj-tape-quick-mode" +
              (bubble.mode === item.mode ? " active" : "")
            }
            title={item.desc}
            aria-pressed={bubble.mode === item.mode}
            onClick={() => patch({ mode: item.mode })}
          >
            <span className={`qj-tape-dot is-${item.mode}`} />
            <span>{item.shortLabel}</span>
          </button>
        ))}
      </div>

      <button
        type="button"
        className="qj-tape-quick-remove"
        onClick={() => {
          removeTapeRange(editor, bubble.from, bubble.to);
          close();
        }}
      >
        <Scissors size={13} />
        <span>撕掉胶带</span>
      </button>

      <p className="qj-tape-quick-hint">左键单击切换 · 右键/长按调出此面板</p>
    </div>,
    document.body,
  );
}
