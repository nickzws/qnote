import type { CSSProperties } from "react";

type QjProgressDotProps = {
  /** 0-100 百分比 */
  pct: number;
  /** small 12px / default 14px / large 18px */
  size?: "small" | "default" | "large";
  /** 全部完成时加绿色对勾高亮 */
  complete?: boolean;
  className?: string;
  style?: CSSProperties;
  /** hover/focus 可读 tooltip */
  title?: string;
};

/**
 * 极简圆形进度点。只用 conic-gradient，无 JS 绘图、无 SVG。
 * 视觉: 已完成部分填 accent, 剩余部分落 border。
 * 100% 时自动整体转绿 (--green-border)。
 */
export function QjProgressDot({
  pct,
  size = "default",
  complete = false,
  className,
  style,
  title,
}: QjProgressDotProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  // conic-gradient 从顶部开始, 完成弧长正比于百分比
  const fill =
    clamped === 0
      ? "var(--qj-dot-bg) 0 100%"
      : clamped === 100
        ? "var(--qj-dot-complete) 0 100%"
        : `var(--qj-dot-fill) 0 ${clamped}%, var(--qj-dot-bg) ${clamped}% 100%`;

  return (
    <span
      data-qj-progress-dot=""
      data-size={size}
      data-complete={complete ? "" : undefined}
      className={className}
      title={title}
      aria-label={title || `${clamped}% 进度`}
      role="img"
      style={{
        ...style,
        ["--qj-dot-fill" as any]: "var(--accent)",
        ["--qj-dot-complete" as any]: "var(--green-border)",
        ["--qj-dot-bg" as any]: "var(--border)",
        background: `conic-gradient(from -90deg, ${fill})`,
      }}
    />
  );
}
