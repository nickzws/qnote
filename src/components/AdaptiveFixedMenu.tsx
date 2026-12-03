import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { computeAdaptiveMenuPosition } from "../menuPosition";

export function AdaptiveFixedMenu({
  anchorX,
  anchorY,
  className,
  ariaLabel,
  children,
}: {
  anchorX: number;
  anchorY: number;
  className: string;
  ariaLabel: string;
  children: ReactNode;
}) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    maxHeight: number;
  }>(() => ({
    left: Math.max(8, anchorX),
    top: Math.max(8, anchorY),
    maxHeight:
      typeof window !== "undefined"
        ? Math.max(120, window.innerHeight - 16)
        : 600,
  }));

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      const next = computeAdaptiveMenuPosition({
        anchorX,
        anchorY,
        menuWidth: rect.width || el.offsetWidth || 180,
        menuHeight: Math.max(el.scrollHeight, rect.height || el.offsetHeight || 180),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      setPos((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.maxHeight === next.maxHeight
          ? prev
          : next,
      );
    };

    update();
    window.addEventListener("resize", update);
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => {
      window.removeEventListener("resize", update);
      ro?.disconnect();
    };
  }, [anchorX, anchorY]);

  return (
    <div
      ref={menuRef}
      className={className}
      role="menu"
      aria-label={ariaLabel}
      style={{
        left: pos.left,
        top: pos.top,
        maxHeight: pos.maxHeight,
        overflowY: "auto",
      }}
    >
      {children}
    </div>
  );
}
