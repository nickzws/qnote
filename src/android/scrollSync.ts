import { useEffect, useRef } from "react";

/** 停止滚动多久算一次「上下滑动」结束 */
export const SCROLL_SYNC_IDLE_MS = 520;
/** 两次滑动触发之间的最小间隔，避免惯性滚动连续回调 */
export const SCROLL_SYNC_MIN_INTERVAL_MS = 1200;

/**
 * 只认纵向滚动：横向滑代码块 / 表格不触发；纵向位移至少 2px。
 * 返回 false 时说明这次滚动不需要同步。
 */
export function isVerticalScroll(
  prevTop: number,
  prevLeft: number,
  nextTop: number,
  nextLeft: number,
): boolean {
  const dy = Math.abs(nextTop - prevTop);
  const dx = Math.abs(nextLeft - prevLeft);
  return dy >= 2 && dy > dx;
}

type Options = {
  enabled: boolean;
  /** 一次纵向滑动停下来后触发（已做节流） */
  onScrollEnd: () => void;
  idleMs?: number;
  minIntervalMs?: number;
};

/**
 * 手机端全局纵向滑动监听：
 * - 在 document 捕获阶段监听所有滚动容器（scroll 不冒泡，但捕获阶段能拿到）；
 * - 滚动停止 idleMs 后回调一次；
 * - 横向滚动、程序化首帧定位不触发。
 */
export function useAndroidScrollSync({
  enabled,
  onScrollEnd,
  idleMs = SCROLL_SYNC_IDLE_MS,
  minIntervalMs = SCROLL_SYNC_MIN_INTERVAL_MS,
}: Options): void {
  const onScrollEndRef = useRef(onScrollEnd);
  onScrollEndRef.current = onScrollEnd;

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;

    let idleTimer: number | null = null;
    let lastFiredAt = 0;
    const lastPos = new WeakMap<Element, { top: number; left: number }>();

    const fire = () => {
      idleTimer = null;
      const now = Date.now();
      if (now - lastFiredAt < minIntervalMs) return;
      lastFiredAt = now;
      onScrollEndRef.current();
    };

    const schedule = () => {
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(fire, idleMs);
    };

    const handleScroll = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        // document / window 级滚动没有可比较的坐标，直接按一次手势处理
        schedule();
        return;
      }
      const top = target.scrollTop ?? 0;
      const left = target.scrollLeft ?? 0;
      const prev = lastPos.get(target);
      lastPos.set(target, { top, left });
      if (!prev) return;
      if (isVerticalScroll(prev.top, prev.left, top, left)) schedule();
    };

    document.addEventListener("scroll", handleScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      document.removeEventListener("scroll", handleScroll, {
        capture: true,
      } as EventListenerOptions);
      if (idleTimer !== null) window.clearTimeout(idleTimer);
    };
  }, [enabled, idleMs, minIntervalMs]);
}
