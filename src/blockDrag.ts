export type BlockRect = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
};

export type DropCalculation = {
  dropIndex: number;
  indicatorTop: number;
  indicatorLeft: number;
  indicatorWidth: number;
  isNoOp: boolean;
};

/**
 * Given sibling block rects in viewport coordinates, compute the target drop
 * slot and the exact gap-centered indicator coordinates relative to containerRect.
 */
export function computeBlockDropTarget(
  rects: readonly BlockRect[],
  containerRect: Pick<BlockRect, "top" | "left" | "width">,
  clientY: number,
  fromIndex: number,
): DropCalculation | null {
  const count = rects.length;
  if (count === 0) return null;

  let dropIndex = count;
  for (let i = 0; i < count; i++) {
    const rect = rects[i];
    const mid = rect.top + rect.height / 2;
    if (clientY < mid) {
      dropIndex = i;
      break;
    }
  }

  let indicatorTop: number;
  if (dropIndex === 0) {
    indicatorTop = rects[0].top - containerRect.top - 4;
  } else if (dropIndex >= count) {
    indicatorTop = rects[count - 1].bottom - containerRect.top + 4;
  } else {
    const prevBottom = rects[dropIndex - 1].bottom;
    const nextTop = rects[dropIndex].top;
    indicatorTop = (prevBottom + nextTop) / 2 - containerRect.top;
  }

  // Align horizontally with the reference sibling (important for indented list items)
  const refRect = rects[Math.min(dropIndex, count - 1)];
  const indicatorLeft = refRect.left - containerRect.left;
  const indicatorWidth = Math.max(40, refRect.width);

  const isNoOp = dropIndex === fromIndex || dropIndex === fromIndex + 1;

  return {
    dropIndex,
    indicatorTop,
    indicatorLeft,
    indicatorWidth,
    isNoOp,
  };
}

/**
 * Convert a raw drop slot index (0..count) into the final destination index
 * expected by `moveBlockByIndex` / `moveListItemByIndex`.
 */
export function resolveTargetIndex(
  fromIndex: number,
  dropIndex: number,
): number {
  return dropIndex > fromIndex ? dropIndex - 1 : dropIndex;
}

/**
 * Compute smooth vertical auto-scroll delta (px per frame) when the pointer
 * enters the top or bottom edge zone of the scroll container.
 */
export function computeAutoScrollDelta(
  clientY: number,
  viewportTop: number,
  viewportBottom: number,
  edgeZone = 68,
  maxSpeed = 16,
): number {
  if (viewportBottom <= viewportTop || edgeZone <= 0) return 0;

  const distFromTop = clientY - viewportTop;
  if (distFromTop < edgeZone) {
    const ratio = Math.max(0, Math.min(1, 1 - distFromTop / edgeZone));
    return -Math.max(2, Math.round(maxSpeed * ratio * ratio));
  }

  const distFromBottom = viewportBottom - clientY;
  if (distFromBottom < edgeZone) {
    const ratio = Math.max(0, Math.min(1, 1 - distFromBottom / edgeZone));
    return Math.max(2, Math.round(maxSpeed * ratio * ratio));
  }

  return 0;
}
