import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Maximize2,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

export type LightboxImageItem = {
  src: string;
  displaySrc: string;
  alt: string;
  caption?: string;
};

type Props = {
  images: LightboxImageItem[];
  initialIndex: number;
  onClose: () => void;
};

export async function copyImageSrcToClipboard(src: string): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === "undefined"
  ) {
    return false;
  }
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("load failed"));
      img.src = src;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return true;
  } catch {
    return false;
  }
}

export function ImageLightbox({ images, initialIndex, onClose }: Props) {
  const [index, setIndex] = useState(() =>
    Math.max(0, Math.min(images.length - 1, initialIndex)),
  );
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const dragOrigin = useRef<{ x: number; y: number; px: number; py: number } | null>(
    null,
  );

  const current = images[index];

  const resetTransform = useCallback(() => {
    setScale(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  const stepIndex = useCallback(
    (delta: number) => {
      if (images.length <= 1) return;
      setIndex((prev) => (prev + delta + images.length) % images.length);
      resetTransform();
    },
    [images.length, resetTransform],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepIndex(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepIndex(1);
      } else if (e.key === "+" || e.key === "=") {
        setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))));
      } else if (e.key === "-") {
        setScale((s) => {
          const next = Math.max(0.25, Number((s - 0.25).toFixed(2)));
          if (next <= 1) setPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === "0") {
        resetTransform();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, stepIndex, resetTransform]);

  if (!current || typeof document === "undefined") return null;

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setScale((prev) => {
      const next = Math.max(0.25, Math.min(4, Number((prev * factor).toFixed(2))));
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || scale <= 1) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(true);
    dragOrigin.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragging || !dragOrigin.current) return;
    setPan({
      x: dragOrigin.current.px + (e.clientX - dragOrigin.current.x),
      y: dragOrigin.current.py + (e.clientY - dragOrigin.current.y),
    });
  };

  const handlePointerUp = () => {
    setDragging(false);
    dragOrigin.current = null;
  };

  const handleCopy = async () => {
    const ok = await copyImageSrcToClipboard(current.displaySrc);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const titleText =
    current.caption ||
    current.alt ||
    current.src.split("/").pop() ||
    "图片预览";

  return createPortal(
    <div
      className="qj-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="图片全屏预览"
      onClick={onClose}
      onWheel={handleWheel}
    >
      <div
        className="qj-lightbox-topbar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qj-lightbox-meta">
          <span className="qj-lightbox-title" title={titleText}>
            {titleText}
          </span>
          {images.length > 1 && (
            <span className="qj-lightbox-counter">
              {index + 1} / {images.length}
            </span>
          )}
        </div>
        <div className="qj-lightbox-actions">
          <button
            type="button"
            title="缩小 (-)"
            aria-label="缩小"
            onClick={() =>
              setScale((s) => {
                const next = Math.max(0.25, Number((s - 0.25).toFixed(2)));
                if (next <= 1) setPan({ x: 0, y: 0 });
                return next;
              })
            }
          >
            <ZoomOut size={15} />
          </button>
          <span className="qj-lightbox-pct">{Math.round(scale * 100)}%</span>
          <button
            type="button"
            title="放大 (+)"
            aria-label="放大"
            onClick={() =>
              setScale((s) => Math.min(4, Number((s + 0.25).toFixed(2))))
            }
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            title="适应屏幕 (0)"
            aria-label="适应屏幕"
            onClick={resetTransform}
          >
            <Maximize2 size={14} />
          </button>
          <button
            type="button"
            title="顺时针旋转 90°"
            aria-label="旋转"
            onClick={() => setRotation((r) => (r + 90) % 360)}
          >
            <RotateCw size={15} />
          </button>
          <button
            type="button"
            title="复制图片"
            aria-label="复制图片"
            onClick={() => void handleCopy()}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          <button
            type="button"
            title="关闭 (Esc)"
            aria-label="关闭预览"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {images.length > 1 && (
        <>
          <button
            type="button"
            className="qj-lightbox-nav is-prev"
            aria-label="上一张"
            onClick={(e) => {
              e.stopPropagation();
              stepIndex(-1);
            }}
          >
            <ChevronLeft size={24} />
          </button>
          <button
            type="button"
            className="qj-lightbox-nav is-next"
            aria-label="下一张"
            onClick={(e) => {
              e.stopPropagation();
              stepIndex(1);
            }}
          >
            <ChevronRight size={24} />
          </button>
        </>
      )}

      <div
        className="qj-lightbox-stage"
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={current.displaySrc}
          alt={current.alt}
          draggable={false}
          className={
            "qj-lightbox-img" +
            (scale > 1 ? " is-pannable" : "") +
            (dragging ? " is-dragging" : "")
          }
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale}) rotate(${rotation}deg)`,
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            if (scale !== 1) resetTransform();
            else setScale(2);
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />
      </div>
    </div>,
    document.body,
  );
}
