import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Crop, Grid, RotateCcw, Undo2, X } from "lucide-react";

type Props = {
  imageSrc: string;
  onCancel: () => void;
  onSave: (dataUrl: string) => Promise<void> | void;
};

type CropRect = {
  x: number;
  y: number;
  w: number;
  h: number;
};

type EditMode = "crop" | "mosaic";

const MAX_UNDO_STEPS = 12;
const BRUSH_SIZES = [
  { label: "细", size: 14 },
  { label: "中", size: 24 },
  { label: "粗", size: 40 },
] as const;

export function ImageCanvasEditor({ imageSrc, onCancel, onSave }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalImageRef = useRef<HTMLImageElement | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const mosaicActiveRef = useRef(false);
  const mosaicImageDataRef = useRef<ImageData | null>(null);
  const mosaicDirtyBlocksRef = useRef<Set<string>>(new Set());
  const cropStartRef = useRef<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<EditMode>("crop");
  const [brushSize, setBrushSize] = useState<number>(24);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [canvasDims, setCanvasDims] = useState({ w: 0, h: 0 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const drawOriginalToCanvas = useCallback((img: HTMLImageElement) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    undoStackRef.current = [];
    setUndoCount(0);
    setCropRect(null);
    setCanvasDims({ w, h });
  }, []);

  useEffect(() => {
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!active) return;
      originalImageRef.current = img;
      drawOriginalToCanvas(img);
    };
    img.onerror = () => {
      if (active) setError("图片加载失败，无法编辑");
    };
    img.src = imageSrc;
    return () => {
      active = false;
    };
  }, [imageSrc, drawOriginalToCanvas]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  const pushUndoSnapshot = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !ctx || canvas.width <= 0 || canvas.height <= 0) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > MAX_UNDO_STEPS) {
      undoStackRef.current.shift();
    }
    setUndoCount(undoStackRef.current.length);
  };

  const handleUndo = () => {
    const snap = undoStackRef.current.pop();
    const canvas = canvasRef.current;
    if (!snap || !canvas) return;
    canvas.width = snap.width;
    canvas.height = snap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.putImageData(snap, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setCanvasDims({ w: snap.width, h: snap.height });
    setCropRect(null);
  };

  const handleReset = () => {
    if (originalImageRef.current) {
      drawOriginalToCanvas(originalImageRef.current);
    }
  };

  const toCanvasPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: Math.max(0, Math.min(canvas.width, (clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (clientY - rect.top) * scaleY)),
    };
  };

  const applyMosaicBrushAt = (cx: number, cy: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d", { willReadFrequently: true });
    const srcData = mosaicImageDataRef.current;
    if (!canvas || !ctx || !srcData) return;

    const rect = canvas.getBoundingClientRect();
    const displayScale = canvas.width / Math.max(1, rect.width);
    const radius = Math.max(6, Math.round((brushSize * displayScale) / 2));
    const block = Math.max(8, Math.round(radius * 0.72));

    const minBx = Math.max(0, Math.floor((cx - radius) / block));
    const maxBx = Math.min(
      Math.floor((canvas.width - 1) / block),
      Math.floor((cx + radius) / block),
    );
    const minBy = Math.max(0, Math.floor((cy - radius) / block));
    const maxBy = Math.min(
      Math.floor((canvas.height - 1) / block),
      Math.floor((cy + radius) / block),
    );

    const data = srcData.data;
    const imgW = srcData.width;
    const imgH = srcData.height;

    for (let by = minBy; by <= maxBy; by += 1) {
      for (let bx = minBx; bx <= maxBx; bx += 1) {
        const key = `${bx}:${by}`;
        if (mosaicDirtyBlocksRef.current.has(key)) continue;
        const x0 = bx * block;
        const y0 = by * block;
        const bw = Math.min(block, imgW - x0);
        const bh = Math.min(block, imgH - y0);
        const centerDistSq =
          (x0 + bw / 2 - cx) ** 2 + (y0 + bh / 2 - cy) ** 2;
        if (centerDistSq > radius * radius) continue;
        mosaicDirtyBlocksRef.current.add(key);

        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let py = y0; py < y0 + bh; py += 1) {
          for (let px = x0; px < x0 + bw; px += 1) {
            const idx = (py * imgW + px) * 4;
            r += data[idx];
            g += data[idx + 1];
            b += data[idx + 2];
            count += 1;
          }
        }
        if (count > 0) {
          ctx.fillStyle = `rgb(${Math.round(r / count)},${Math.round(g / count)},${Math.round(b / count)})`;
          ctx.fillRect(x0, y0, bw, bh);
        }
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || !canvasRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toCanvasPoint(e.clientX, e.clientY);
    if (mode === "crop") {
      cropStartRef.current = pt;
      setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
    } else {
      const ctx = canvasRef.current.getContext("2d", {
        willReadFrequently: true,
      });
      if (!ctx) return;
      pushUndoSnapshot();
      mosaicActiveRef.current = true;
      mosaicImageDataRef.current = ctx.getImageData(
        0,
        0,
        canvasRef.current.width,
        canvasRef.current.height,
      );
      mosaicDirtyBlocksRef.current.clear();
      applyMosaicBrushAt(pt.x, pt.y);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasPoint(e.clientX, e.clientY);
    if (mode === "crop" && cropStartRef.current) {
      const start = cropStartRef.current;
      const x = Math.min(start.x, pt.x);
      const y = Math.min(start.y, pt.y);
      const w = Math.abs(pt.x - start.x);
      const h = Math.abs(pt.y - start.y);
      setCropRect({ x, y, w, h });
    } else if (mode === "mosaic" && mosaicActiveRef.current) {
      applyMosaicBrushAt(pt.x, pt.y);
    }
  };

  const handlePointerUp = () => {
    cropStartRef.current = null;
    mosaicActiveRef.current = false;
    mosaicImageDataRef.current = null;
    mosaicDirtyBlocksRef.current.clear();
  };

  const applyCrop = () => {
    const canvas = canvasRef.current;
    if (!canvas || !cropRect || cropRect.w < 8 || cropRect.h < 8) return;
    const x = Math.round(cropRect.x);
    const y = Math.round(cropRect.y);
    const w = Math.min(canvas.width - x, Math.round(cropRect.w));
    const h = Math.min(canvas.height - y, Math.round(cropRect.h));
    if (w < 8 || h < 8) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    pushUndoSnapshot();
    const cropped = ctx.getImageData(x, y, w, h);
    canvas.width = w;
    canvas.height = h;
    ctx.putImageData(cropped, 0, 0);
    setCropRect(null);
    setCanvasDims({ w, h });
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || saving) return;
    setSaving(true);
    setError("");
    try {
      const dataUrl = canvas.toDataURL("image/png");
      await onSave(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
      setSaving(false);
    }
  };

  if (typeof document === "undefined") return null;

  const hasValidCrop = Boolean(cropRect && cropRect.w >= 8 && cropRect.h >= 8);
  const cropOverlayStyle =
    cropRect && canvasDims.w > 0 && canvasDims.h > 0
      ? {
          left: `${(cropRect.x / canvasDims.w) * 100}%`,
          top: `${(cropRect.y / canvasDims.h) * 100}%`,
          width: `${(cropRect.w / canvasDims.w) * 100}%`,
          height: `${(cropRect.h / canvasDims.h) * 100}%`,
        }
      : undefined;

  return createPortal(
    <div
      className="qj-img-editor-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="图片裁剪与马赛克编辑"
      onClick={onCancel}
    >
      <div
        className="qj-img-editor-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="qj-img-editor-head">
          <div className="qj-img-editor-tabs">
            <button
              type="button"
              className={mode === "crop" ? "active" : ""}
              onClick={() => setMode("crop")}
            >
              <Crop size={14} />
              <span>裁剪</span>
            </button>
            <button
              type="button"
              className={mode === "mosaic" ? "active" : ""}
              onClick={() => {
                setMode("mosaic");
                setCropRect(null);
              }}
            >
              <Grid size={14} />
              <span>马赛克</span>
            </button>
          </div>

          <div className="qj-img-editor-tools">
            {mode === "crop" && hasValidCrop && (
              <button
                type="button"
                className="qj-img-editor-apply"
                onClick={applyCrop}
              >
                <Check size={13} />
                <span>应用裁剪</span>
              </button>
            )}
            {mode === "mosaic" && (
              <div className="qj-img-editor-brushes" aria-label="马赛克笔刷大小">
                {BRUSH_SIZES.map((b) => (
                  <button
                    key={b.size}
                    type="button"
                    className={brushSize === b.size ? "active" : ""}
                    onClick={() => setBrushSize(b.size)}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={undoCount === 0}
              onClick={handleUndo}
              title="撤销上一步"
            >
              <Undo2 size={14} />
              <span>撤销</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              title="重置为原图"
            >
              <RotateCcw size={14} />
              <span>重置</span>
            </button>
            <button
              type="button"
              className="qj-img-editor-close"
              aria-label="关闭"
              onClick={onCancel}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        <div className="qj-img-editor-stage">
          {error ? (
            <p className="qj-img-editor-error">{error}</p>
          ) : (
            <div className="qj-img-editor-canvas-wrap">
              <canvas
                ref={canvasRef}
                className={
                  "qj-img-editor-canvas " +
                  (mode === "crop" ? "is-crop" : "is-mosaic")
                }
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
              />
              {mode === "crop" && cropOverlayStyle && hasValidCrop && (
                <div className="qj-img-crop-box" style={cropOverlayStyle}>
                  <span className="qj-img-crop-dim">
                    {Math.round(cropRect!.w)} × {Math.round(cropRect!.h)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="qj-img-editor-foot">
          <span className="qj-img-editor-hint">
            {mode === "crop"
              ? "在图上拖拽框选区域，点击「应用裁剪」；或切换「马赛克」涂抹隐私信息"
              : "在需要打码的区域按住鼠标拖动涂抹，支持多步撤销"}
            {canvasDims.w > 0 ? ` · ${canvasDims.w} × ${canvasDims.h}` : ""}
          </span>
          <div className="qj-img-editor-foot-actions">
            <button type="button" onClick={onCancel}>
              取消
            </button>
            <button
              type="button"
              className="is-primary"
              disabled={saving || canvasDims.w === 0}
              onClick={() => void handleSave()}
            >
              {saving ? "保存中…" : "保存修改"}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
