import React, { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

const ACTION_WIDTH = 76;

/**
 * 移动端通用的「从右往左滑动显示删除标志 → 点击弹出“确认删除吗？” → 确认删除」容器。
 * 仅在触摸设备上响应横向左滑，不影响纵向滚动与点击交互。
 */
export function SwipeDeleteRow({
  enabled = true,
  itemLabel = "这条内容",
  onConfirmDelete,
  className = "",
  children,
}: {
  enabled?: boolean;
  itemLabel?: string;
  onConfirmDelete: () => void | Promise<void>;
  className?: string;
  children: React.ReactNode;
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const startRef = useRef<{
    x: number;
    y: number;
    baseOffset: number;
    locked: "none" | "horizontal" | "vertical";
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // 点击外部区域时自动收起已滑出的删除按钮
  useEffect(() => {
    if (offsetX === 0) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && rootRef.current?.contains(target)) return;
      setOffsetX(0);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [offsetX]);

  if (!enabled) {
    return <>{children}</>;
  }

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    startRef.current = {
      x: t.clientX,
      y: t.clientY,
      baseOffset: offsetX,
      locked: "none",
    };
    setDragging(false);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = startRef.current;
    if (!start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;

    if (start.locked === "none") {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
        start.locked = "horizontal";
        setDragging(true);
      } else {
        start.locked = "vertical";
        return;
      }
    }

    if (start.locked !== "horizontal") return;

    const raw = start.baseOffset + dx;
    const clamped = Math.max(-ACTION_WIDTH - 14, Math.min(0, raw));
    setOffsetX(clamped);
  };

  const handleTouchEnd = () => {
    const start = startRef.current;
    startRef.current = null;
    if (!start || start.locked !== "horizontal") {
      setDragging(false);
      return;
    }
    setDragging(false);
    if (offsetX < -ACTION_WIDTH * 0.42) {
      setOffsetX(-ACTION_WIDTH);
    } else {
      setOffsetX(0);
    }
  };

  const handleContentClickCapture = (e: React.MouseEvent) => {
    if (offsetX < -4) {
      e.preventDefault();
      e.stopPropagation();
      setOffsetX(0);
    }
  };

  const runConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await onConfirmDelete();
      setConfirmOpen(false);
      setOffsetX(0);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <div
        ref={rootRef}
        className={`and-swipe-row ${offsetX < -4 ? "is-open" : ""} ${className}`}
        data-no-swipe="true"
      >
        <div className="and-swipe-actions" aria-hidden={offsetX === 0}>
          <button
            type="button"
            className="and-swipe-del-btn"
            aria-label={`删除 ${itemLabel}`}
            onClick={(e) => {
              e.stopPropagation();
              setConfirmOpen(true);
            }}
          >
            <Trash2 size={17} />
            <span>删除</span>
          </button>
        </div>
        <div
          className={`and-swipe-content ${dragging ? "is-dragging" : ""}`}
          style={{ transform: `translate3d(${offsetX}px, 0, 0)` }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onClickCapture={handleContentClickCapture}
        >
          {children}
        </div>
      </div>

      {confirmOpen && (
        <div
          className="and-confirm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除"
          onClick={() => {
            if (!deleting) {
              setConfirmOpen(false);
              setOffsetX(0);
            }
          }}
        >
          <div
            className="and-confirm-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            <h3>确认删除吗？</h3>
            <p>删除「{itemLabel}」后将无法恢复。</p>
            <div className="and-confirm-actions">
              <button
                type="button"
                className="and-confirm-btn"
                disabled={deleting}
                onClick={() => {
                  setConfirmOpen(false);
                  setOffsetX(0);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="and-confirm-btn is-danger"
                disabled={deleting}
                onClick={() => void runConfirmDelete()}
              >
                {deleting ? "删除中…" : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
