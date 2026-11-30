import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type TipState = {
  text: string;
  top: number;
  left?: number;
  right?: number;
};

/**
 * 全局轻量悬浮完整内容预览卡片（与目录 qj-outline-hover-tip 同款视觉）：
 * 任何带有 `data-hover-full="完整文案"` 的树节点或目录项，在文字被截断（或带 `data-hover-always="1"`）时，
 * 鼠标移入即快速在侧边弹出完整内容卡片，并自动根据屏幕边缘左右/上下避让。
 */
export function GlobalHoverPreview() {
  const [tip, setTip] = useState<TipState | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const tipVisibleRef = useRef(false);
  tipVisibleRef.current = tip !== null;

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = () => {
      clearTimer();
      activeElRef.current = null;
      setTip(null);
    };

    const isTruncated = (el: HTMLElement): boolean => {
      if (el.getAttribute("data-hover-always") === "1") return true;
      const label =
        (el.querySelector(
          ".tree-label, .qj-outline-title-text, .qj-outline-hl-title, .qj-tab-label",
        ) as HTMLElement | null) || el;
      return label.scrollWidth > label.clientWidth + 1;
    };

    const computePos = (el: HTMLElement, text: string): TipState => {
      const rect = el.getBoundingClientRect();
      const cardMaxW = 340;
      const margin = 12;
      const spaceRight = window.innerWidth - rect.right - 8;
      const spaceLeft = rect.left - 8;
      const top = Math.max(
        margin,
        Math.min(window.innerHeight - 64, rect.top - 2),
      );
      // 右侧空间足够时向右弹出；否则（例如右侧答案目录）自动向左弹出
      if (spaceRight >= Math.min(cardMaxW, 220) || spaceRight >= spaceLeft) {
        const left = Math.min(
          rect.right + 8,
          Math.max(margin, window.innerWidth - cardMaxW - margin),
        );
        return { text, top, left };
      }
      const right = Math.max(margin, window.innerWidth - rect.left + 8);
      return { text, top, right };
    };

    const onMouseOver = (e: MouseEvent) => {
      const target =
        e.target instanceof Element
          ? (e.target.closest("[data-hover-full]") as HTMLElement | null)
          : null;
      if (!target) {
        if (activeElRef.current) hide();
        return;
      }
      if (target === activeElRef.current) return;
      const text = (target.getAttribute("data-hover-full") || "").trim();
      if (!text || !isTruncated(target)) {
        hide();
        return;
      }
      activeElRef.current = target;
      clearTimer();
      const delay = tipVisibleRef.current ? 0 : 120;
      if (delay === 0) {
        setTip(computePos(target, text));
      } else {
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          if (activeElRef.current === target && target.isConnected) {
            setTip(computePos(target, text));
          }
        }, delay);
      }
    };

    const onMouseOut = (e: MouseEvent) => {
      if (!activeElRef.current) return;
      const related =
        e.relatedTarget instanceof Element
          ? e.relatedTarget.closest("[data-hover-full]")
          : null;
      if (related !== activeElRef.current) {
        hide();
      }
    };

    document.addEventListener("mouseover", onMouseOver, true);
    document.addEventListener("mouseout", onMouseOut, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("mousedown", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      clearTimer();
      document.removeEventListener("mouseover", onMouseOver, true);
      document.removeEventListener("mouseout", onMouseOut, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("mousedown", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  if (!tip || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="qj-outline-hover-tip"
      role="tooltip"
      style={{
        top: tip.top,
        ...(tip.left !== undefined ? { left: tip.left } : {}),
        ...(tip.right !== undefined ? { right: tip.right } : {}),
      }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
