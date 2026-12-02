import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const TOOLBAR_CONTAINER_SELECTOR = [
  ".document-header",
  ".actions",
  ".qj-bubble-toolbar",
  ".qj-mark-quick-pill",
  ".qj-clip-sel-bar",
  ".qj-format-popover",
  ".qj-review-mask-popover",
  ".qj-tape-control-wrap",
  ".qj-suiji-format-bar",
  ".qj-mm-toolbar",
  ".qj-mm-mini-toolbar",
  ".qj-col-toolbar",
  ".qj-code-toolbar",
  ".qj-block-handle",
  ".note-search",
  ".qj-highlight-margin-head",
  ".brand",
  ".qj-primary-nav",
  ".qj-sidebar-mode-toggle",
  ".qj-sidebar-footer",
  ".qj-tabs-bar",
  ".qj-margin-notes-pane",
  ".qj-anno-toolbar",
  ".qj-qa-header",
  ".qj-table-menu",
  "[role='toolbar']",
].join(", ");

const INTERACTIVE_SELECTOR = [
  "[data-tooltip]",
  "button",
  "[role='button']",
  "[role='tab']",
  "select",
  "label.qj-color-custom",
  "label.qj-cp-custom-picker",
].join(", ");

const HOVER_DELAY_MS = 140;
const WARM_WINDOW_MS = 380;

type ActiveTooltip = {
  el: HTMLElement;
  text: string;
  rect: DOMRect;
};

function readTooltipText(el: HTMLElement): string {
  const dataTip = el.getAttribute("data-tooltip")?.trim();
  if (dataTip) return dataTip;
  const suspended = el.dataset.qjSuspendedTitle?.trim();
  if (suspended) return suspended;
  const nativeTitle = el.getAttribute("title")?.trim();
  if (nativeTitle) return nativeTitle;
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  return "";
}

function findTooltipTarget(rawTarget: EventTarget | null): HTMLElement | null {
  const node =
    rawTarget instanceof HTMLElement
      ? rawTarget
      : rawTarget instanceof Node
        ? rawTarget.parentElement
        : null;
  if (!node) return null;
  const el = node.closest<HTMLElement>(INTERACTIVE_SELECTOR);
  if (!el) return null;
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return null;
  const hasExplicitTip = el.hasAttribute("data-tooltip");
  if (!hasExplicitTip && !el.closest(TOOLBAR_CONTAINER_SELECTOR)) {
    return null;
  }
  const text = readTooltipText(el);
  if (!text) return null;
  return el;
}

/** 拆分「标题：说明」格式，便于 tooltip 分主标题与功能解释展示 */
export function splitTooltipCopy(raw: string): {
  title: string;
  description: string | null;
} {
  const idx = raw.indexOf("：");
  if (idx > 0 && idx < raw.length - 1) {
    return {
      title: raw.slice(0, idx).trim(),
      description: raw.slice(idx + 1).trim(),
    };
  }
  return { title: raw, description: null };
}

/**
 * 全局轻量工具栏悬停提示层：
 * 1) 替代 macOS WKWebView 原生 title 的慢延迟与拖拽区吞事件问题
 * 2) 自动在顶部或下方翻转避让视口边缘，不被 overflow 容器裁切
 * 3) 悬停期间暂存并移除原生 title，防止双层 tooltip 重叠
 */
export function ToolbarTooltipOverlay() {
  const [tooltip, setTooltip] = useState<ActiveTooltip | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );
  const tipRef = useRef<HTMLDivElement | null>(null);
  const hoveredElRef = useRef<HTMLElement | null>(null);
  const showTimerRef = useRef<number | null>(null);
  const warmUntilRef = useRef<number>(0);
  const visibleRef = useRef<boolean>(false);

  const restoreSuspendedTitle = (el: HTMLElement | null) => {
    if (!el) return;
    const saved = el.dataset.qjSuspendedTitle;
    if (saved !== undefined) {
      if (saved && !el.hasAttribute("title")) {
        el.setAttribute("title", saved);
      }
      delete el.dataset.qjSuspendedTitle;
    }
  };

  const suspendNativeTitle = (el: HTMLElement) => {
    if (el.hasAttribute("title")) {
      const val = el.getAttribute("title") || "";
      if (val) {
        el.dataset.qjSuspendedTitle = val;
      }
      el.removeAttribute("title");
    }
  };

  const clearShowTimer = () => {
    if (showTimerRef.current !== null) {
      window.clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
  };

  const hideNow = () => {
    clearShowTimer();
    if (hoveredElRef.current) {
      restoreSuspendedTitle(hoveredElRef.current);
      hoveredElRef.current = null;
    }
    if (visibleRef.current) {
      warmUntilRef.current = Date.now() + WARM_WINDOW_MS;
    }
    visibleRef.current = false;
    setTooltip(null);
    setCoords(null);
  };

  useEffect(() => {
    const onMouseOver = (event: MouseEvent) => {
      const target = findTooltipTarget(event.target);
      if (!target) {
        if (hoveredElRef.current) hideNow();
        return;
      }
      if (hoveredElRef.current === target) return;

      clearShowTimer();
      if (hoveredElRef.current) {
        restoreSuspendedTitle(hoveredElRef.current);
      }
      hoveredElRef.current = target;
      suspendNativeTitle(target);

      const show = () => {
        if (hoveredElRef.current !== target || !target.isConnected) return;
        const text = readTooltipText(target);
        if (!text) return;
        const rect = target.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        visibleRef.current = true;
        setCoords(null);
        setTooltip({ el: target, text, rect });
      };

      const isWarm = warmUntilRef.current > Date.now() || visibleRef.current;
      if (isWarm) {
        show();
      } else {
        showTimerRef.current = window.setTimeout(show, HOVER_DELAY_MS);
      }
    };

    const onMouseOut = (event: MouseEvent) => {
      const current = hoveredElRef.current;
      if (!current) return;
      const related = event.relatedTarget as Node | null;
      if (related && current.contains(related)) return;
      const nextTarget = findTooltipTarget(related);
      if (nextTarget === current) return;
      if (!nextTarget) {
        hideNow();
      }
    };

    const onDismiss = () => hideNow();

    document.addEventListener("mouseover", onMouseOver, true);
    document.addEventListener("mouseout", onMouseOut, true);
    window.addEventListener("pointerdown", onDismiss, true);
    window.addEventListener("keydown", onDismiss, true);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("blur", onDismiss);

    return () => {
      clearShowTimer();
      restoreSuspendedTitle(hoveredElRef.current);
      hoveredElRef.current = null;
      document.removeEventListener("mouseover", onMouseOver, true);
      document.removeEventListener("mouseout", onMouseOut, true);
      window.removeEventListener("pointerdown", onDismiss, true);
      window.removeEventListener("keydown", onDismiss, true);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("blur", onDismiss);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tooltip) {
      setCoords(null);
      return;
    }
    const tipEl = tipRef.current;
    const tipW = tipEl?.offsetWidth ?? 180;
    const tipH = tipEl?.offsetHeight ?? 36;
    const { rect } = tooltip;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const gap = 8;

    const placeBelow = rect.top - tipH - gap < 8;
    const rawTop = placeBelow ? rect.bottom + gap : rect.top - tipH - gap;
    const top = Math.max(8, Math.min(vh - tipH - 8, rawTop));

    const centerLeft = rect.left + rect.width / 2 - tipW / 2;
    const left = Math.max(10, Math.min(vw - tipW - 10, centerLeft));

    setCoords({ top, left });
  }, [tooltip]);

  if (!tooltip || typeof document === "undefined") return null;
  const { title, description } = splitTooltipCopy(tooltip.text);

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      className={
        "qj-toolbar-tooltip" +
        (description ? " has-desc" : "") +
        (coords ? " is-ready" : "")
      }
      style={
        coords
          ? { top: coords.top, left: coords.left }
          : { top: -9999, left: -9999 }
      }
    >
      <div className="qj-toolbar-tooltip-title">{title}</div>
      {description && (
        <div className="qj-toolbar-tooltip-desc">{description}</div>
      )}
    </div>,
    document.body,
  );
}
