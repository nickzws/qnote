/**
 * Find the nearest vertically scrollable ancestor container for an element.
 */
function findScrollContainer(el: Element): HTMLElement | null {
  let cur = el.parentElement;
  while (cur) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    const isScrollableStyle = overflowY === "auto" || overflowY === "scroll";
    if (
      isScrollableStyle &&
      (cur.classList.contains("paper-workspace") ||
        cur.classList.contains("recite-main") ||
        cur.classList.contains("and-pane-host") ||
        cur.scrollHeight > cur.clientHeight)
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

const activeAnimations = new WeakMap<HTMLElement, () => void>();

/**
 * Smoothly animates `container.scrollTop` to `targetTop` with a gentle cubic
 * ease-out curve. Immediately yields control if the user touches or wheels.
 */
function animateScrollTop(
  container: HTMLElement,
  targetTop: number,
  durationMs: number,
): void {
  const prevCancel = activeAnimations.get(container);
  if (prevCancel) prevCancel();

  const startTop = container.scrollTop;
  const delta = targetTop - startTop;
  if (Math.abs(delta) < 1) return;

  let rafId = 0;
  let cancelled = false;
  const startTime = performance.now();

  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    container.removeEventListener("wheel", cleanup);
    container.removeEventListener("touchstart", cleanup);
    container.removeEventListener("pointerdown", cleanup);
    if (activeAnimations.get(container) === cleanup) {
      activeAnimations.delete(container);
    }
  };

  activeAnimations.set(container, cleanup);
  container.addEventListener("wheel", cleanup, { passive: true, once: true });
  container.addEventListener("touchstart", cleanup, { passive: true, once: true });
  container.addEventListener("pointerdown", cleanup, { passive: true, once: true });

  const step = (now: number) => {
    if (cancelled) return;
    const elapsed = now - startTime;
    const t = Math.min(1, elapsed / durationMs);
    // Gentle ease-out cubic: starts smoothly and settles slowly without a sudden jerk
    const eased = 1 - Math.pow(1 - t, 3);
    container.scrollTop = startTop + delta * eased;
    if (t < 1) {
      rafId = requestAnimationFrame(step);
    } else {
      cleanup();
    }
  };

  rafId = requestAnimationFrame(step);
}

/**
 * Scroll `el` so its top edge sits at the top of its nearest scroll container
 * (with a small breathing `offset` in pixels). Works consistently on both
 * desktop and mobile WebViews.
 *
 * Pass `durationMs` (e.g. `540`) for a slower, user-interruptible gentle snap.
 */
export function scrollElementToTop(
  el: Element | null,
  offset = 16,
  durationMs?: number,
): void {
  if (!el) return;
  const container = findScrollContainer(el);
  if (container) {
    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const targetTop = Math.max(
      0,
      container.scrollTop + (elRect.top - containerRect.top) - offset,
    );
    if (durationMs && durationMs > 0) {
      animateScrollTop(container, targetTop, durationMs);
    } else if (typeof container.scrollTo === "function") {
      container.scrollTo({ top: targetTop, behavior: "smooth" });
    } else {
      container.scrollTop = targetTop;
    }
  } else if (typeof el.scrollIntoView === "function") {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
