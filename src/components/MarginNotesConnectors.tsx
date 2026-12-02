import { useEffect, useState } from "react";
import type { RefObject } from "react";
import {
  ANNOTATION_COLORS,
  type AnnotationColor,
  type OrderedAnnotationAnchor,
} from "../annotations";

type ConnectorLine = {
  id: string;
  path: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  color: string;
  emphasized: boolean;
  dimmed: boolean;
};

const COLOR_HEX: Record<AnnotationColor, string> = ANNOTATION_COLORS.reduce(
  (acc, item) => {
    acc[item.id] = item.hex;
    return acc;
  },
  {} as Record<AnnotationColor, string>,
);

/**
 * 标准模式 SVG 引线层：
 * - 单层只读覆盖层，pointer-events: none，不拦截正文与卡片交互
 * - 仅在 standard 模式且右侧备注栏打开时挂载；通过 rAF + ResizeObserver 节流更新
 */
export function MarginNotesConnectors({
  containerRef,
  anchors,
  activeId,
  hoveredId,
}: {
  containerRef: RefObject<HTMLElement | null>;
  anchors: OrderedAnnotationAnchor[];
  activeId: string | null;
  hoveredId: string | null;
}) {
  const [lines, setLines] = useState<ConnectorLine[]>([]);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  // 默认不显示关联线；仅在鼠标悬停（正文或备注卡片）时显示细虚线
  const focusId = hoveredId;

  useEffect(() => {
    const host = containerRef.current;
    // 按需单条连线：仅在悬停或选中某条备注时绘制对应那一条，彻底告别多线交错的蜘蛛网
    if (!host || anchors.length === 0 || !focusId) {
      setLines([]);
      return;
    }

    let rafId = 0;

    const compute = () => {
      rafId = 0;
      const hostRect = host.getBoundingClientRect();
      const scrollLeft = host.scrollLeft;
      const scrollTop = host.scrollTop;
      const w = host.scrollWidth;
      const h = host.scrollHeight;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));

      const next: ConnectorLine[] = [];
      for (const anchor of anchors) {
        if (anchor.id !== focusId) continue;
        const card = host.querySelector<HTMLElement>(
          `[data-annotation-card-id="${anchor.id}"]`,
        );
        if (!card) continue;

        let targetEl = host.querySelector<HTMLElement>(
          `[data-block-annotation-id="${anchor.id}"]`,
        );
        if (!targetEl) {
          const inlineNodes = host.querySelectorAll<HTMLElement>(
            `[data-annotation-id="${anchor.id}"]`,
          );
          if (inlineNodes.length > 0) {
            targetEl = inlineNodes[inlineNodes.length - 1];
          }
        }
        if (!targetEl) continue;

        const targetRect = targetEl.getBoundingClientRect();
        const cardRect = card.getBoundingClientRect();
        if (targetRect.width === 0 || cardRect.width === 0) continue;

        const startX = targetRect.right - hostRect.left + scrollLeft + 3;
        const startY =
          targetRect.top + targetRect.height * 0.5 - hostRect.top + scrollTop;
        const endX = cardRect.left - hostRect.left + scrollLeft - 3;
        const endY = cardRect.top + 16 - hostRect.top + scrollTop;

        if (endX <= startX + 4) continue;
        const midX = startX + Math.max(18, (endX - startX) * 0.45);
        const path = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${midX.toFixed(1)} ${startY.toFixed(1)}, ${midX.toFixed(1)} ${endY.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
        next.push({
          id: anchor.id,
          path,
          startX,
          startY,
          endX,
          endY,
          color: COLOR_HEX[anchor.color] || COLOR_HEX.crimson,
          emphasized: true,
          dimmed: false,
        });
      }
      setLines(next);
    };

    const schedule = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(compute);
    };

    schedule();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(host);
    host.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      host.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [containerRef, anchors, focusId]);

  if (lines.length === 0 || size.w <= 0 || size.h <= 0) return null;

  return (
    <svg
      className="qj-anno-svg-layer"
      width={size.w}
      height={size.h}
      viewBox={`0 0 ${size.w} ${size.h}`}
      aria-hidden="true"
    >
      {lines.map((line) => (
        <g
          key={line.id}
          className={
            "qj-anno-connector" +
            (line.emphasized ? " is-emphasized" : "") +
            (line.dimmed ? " is-dimmed" : "")
          }
        >
          <path
            d={line.path}
            fill="none"
            stroke={line.color}
            strokeWidth={1.25}
            strokeDasharray="4 3"
            strokeLinecap="round"
          />
          <circle
            cx={line.startX}
            cy={line.startY}
            r={2.2}
            fill={line.color}
          />
          <circle
            cx={line.endX}
            cy={line.endY}
            r={2.2}
            fill={line.color}
          />
        </g>
      ))}
    </svg>
  );
}
