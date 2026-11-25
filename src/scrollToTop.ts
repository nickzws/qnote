/**
 * Find the nearest vertically scrollable ancestor container for an element.
 */
export function findScrollContainer(el: Element): HTMLElement | null {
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

/**
 * Scroll `el` so its top edge sits at the top of its nearest scroll container
 * (with a small breathing `offset` in pixels). Works consistently on both
 * desktop and mobile WebViews.
 */
export function scrollElementToTop(el: Element | null, offset = 16): void {
  if (!el) return;
  const container = findScrollContainer(el);
  if (container) {
    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const targetTop = Math.max(
      0,
      container.scrollTop + (elRect.top - containerRect.top) - offset,
    );
    if (typeof container.scrollTo === "function") {
      container.scrollTo({ top: targetTop, behavior: "smooth" });
    } else {
      container.scrollTop = targetTop;
    }
  } else if (typeof el.scrollIntoView === "function") {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
