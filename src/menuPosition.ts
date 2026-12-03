export interface AdaptiveMenuPosition {
  left: number;
  top: number;
  maxHeight: number;
}

export function computeAdaptiveMenuPosition(params: {
  anchorX: number;
  anchorY: number;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
}): AdaptiveMenuPosition {
  const margin = params.margin ?? 8;
  const maxHeight = Math.max(120, params.viewportHeight - margin * 2);
  const effectiveHeight = Math.min(params.menuHeight, maxHeight);
  const maxWidth = Math.max(120, params.viewportWidth - margin * 2);
  const effectiveWidth = Math.min(params.menuWidth, maxWidth);

  let left = params.anchorX;
  if (left + effectiveWidth > params.viewportWidth - margin) {
    const flippedLeft = params.anchorX - effectiveWidth;
    left =
      flippedLeft >= margin
        ? flippedLeft
        : Math.max(margin, params.viewportWidth - effectiveWidth - margin);
  }
  left = Math.max(margin, left);

  let top = params.anchorY;
  if (top + effectiveHeight > params.viewportHeight - margin) {
    const flippedTop = params.anchorY - effectiveHeight;
    top =
      flippedTop >= margin
        ? flippedTop
        : Math.max(margin, params.viewportHeight - effectiveHeight - margin);
  }
  top = Math.max(margin, top);

  return { left, top, maxHeight };
}
