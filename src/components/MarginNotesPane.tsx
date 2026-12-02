import { useEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  ImagePlus,
  MessageSquarePlus,
  Trash2,
  X,
} from "lucide-react";
import { isInlineDataImageSrc, isRemoteImageSrc } from "../markdownPaste";
import {
  ANNOTATION_COLORS,
  formatAnnotationTime,
  formatCircledNumber,
  type AnnotationColor,
  type AnnotationDisplayMode,
  type NoteAnnotation,
  type OrderedAnnotationAnchor,
} from "../annotations";

const annoImageCache = new Map<string, string>();

async function readPastedImageAsDataUrl(file: File): Promise<string> {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("读取图片失败"));
    reader.readAsDataURL(file);
  });
  if (!raw || raw.length <= 450_000) return raw;
  // 大图适当等比压缩到 1600px 内，保证 .qn 笔记存储与渲染流畅
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(raw);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const out = canvas.toDataURL("image/webp", 0.86);
      resolve(out.length < raw.length ? out : raw);
    };
    img.onerror = () => resolve(raw);
    img.src = raw;
  });
}

function AnnotationImage({
  src,
  root,
  notePath,
  android,
  alt,
  className,
}: {
  src: string;
  root?: string;
  notePath?: string;
  android?: boolean;
  alt?: string;
  className?: string;
}) {
  const isDirect = isRemoteImageSrc(src) || isInlineDataImageSrc(src);
  const cacheKey = `${root || ""}::${notePath || ""}::${src}`;
  const [resolved, setResolved] = useState<string>(() =>
    isDirect ? src : annoImageCache.get(cacheKey) || "",
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (isDirect) {
      setResolved(src);
      setFailed(false);
      return;
    }
    const cached = annoImageCache.get(cacheKey);
    if (cached) {
      setResolved(cached);
      setFailed(false);
      return;
    }
    if (!root || !notePath || !src) {
      setFailed(true);
      return;
    }
    let active = true;
    setFailed(false);
    let assetPath = src;
    try {
      assetPath = decodeURIComponent(src);
    } catch {
      /* ignore */
    }
    const req = android
      ? invoke<{ data: string }>("plugin:notes-saf|read_asset", {
          root,
          path: notePath,
          asset: assetPath,
        }).then((v) => v.data)
      : invoke<string>("read_asset", {
          root,
          path: notePath,
          asset: assetPath,
        });
    void req
      .then((dataUrl) => {
        if (!active) return;
        annoImageCache.set(cacheKey, dataUrl);
        setResolved(dataUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [src, isDirect, cacheKey, root, notePath, android]);

  if (failed) {
    return <span className="qj-anno-img-fallback">图片无法读取</span>;
  }
  if (!resolved) {
    return <span className="qj-anno-img-fallback">加载中…</span>;
  }
  return <img src={resolved} alt={alt || "备注图片"} className={className} />;
}

export type MarginNotesPaneProps = {
  containerRef?: RefObject<HTMLElement | null>;
  anchors: OrderedAnnotationAnchor[];
  annotations: Record<string, NoteAnnotation>;
  mode: AnnotationDisplayMode;
  onChangeMode: (mode: AnnotationDisplayMode) => void;
  activeId: string | null;
  hoveredId: string | null;
  autoFocusId: string | null;
  flashSignal?: { id: string; seq: number } | null;
  editable: boolean;
  mobileMode?: boolean;
  root?: string;
  notePath?: string;
  android?: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  onUpdateText: (id: string, text: string) => void;
  onCommitSave?: (id: string, text: string) => void;
  onChangeColor: (id: string, color: AnnotationColor) => void;
  onPickImages?: (id: string) => void;
  onAppendImages?: (id: string, images: string[]) => void;
  onRemoveImage?: (id: string, index: number) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
};

function AnnotationCard({
  anchor,
  annotation,
  mode,
  isActive,
  isHovered,
  autoFocus,
  flashSeq,
  cardStyle,
  editable,
  root,
  notePath,
  android,
  onSelect,
  onHover,
  onUpdateText,
  onCommitSave,
  onChangeColor,
  onPickImages,
  onAppendImages,
  onRemoveImage,
  onOpenLightbox,
  onDelete,
  onHeightChange,
}: {
  anchor: OrderedAnnotationAnchor;
  annotation: NoteAnnotation | undefined;
  mode: AnnotationDisplayMode;
  isActive: boolean;
  isHovered: boolean;
  autoFocus: boolean;
  flashSeq: number;
  cardStyle?: CSSProperties;
  editable: boolean;
  root?: string;
  notePath?: string;
  android?: boolean;
  onSelect: () => void;
  onHover: (hovering: boolean) => void;
  onUpdateText: (text: string) => void;
  onCommitSave?: (text: string) => void;
  onChangeColor: (color: AnnotationColor) => void;
  onPickImages?: () => void;
  onAppendImages?: (images: string[]) => void;
  onRemoveImage?: (index: number) => void;
  onOpenLightbox?: (images: string[], index: number) => void;
  onDelete: () => void;
  onHeightChange?: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const committedText = annotation?.text ?? "";
  const images = annotation?.images ?? [];
  const [draft, setDraft] = useState(committedText);
  const [editing, setEditing] = useState(
    Boolean(autoFocus || (!committedText && images.length === 0)),
  );
  const [focused, setFocused] = useState(false);
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [flashing, setFlashing] = useState(false);
  const savedTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const color = annotation?.color ?? anchor.color;
  const activeColorHex =
    ANNOTATION_COLORS.find((c) => c.id === color)?.hex ??
    ANNOTATION_COLORS[0].hex;
  const isDirty = draft !== committedText;

  useEffect(() => {
    setDraft(committedText);
  }, [committedText]);

  useEffect(() => {
    if (flashSeq <= 0) return;
    setFlashing(false);
    const raf = requestAnimationFrame(() => {
      setFlashing(true);
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        setFlashing(false);
        flashTimerRef.current = null;
      }, 1500);
    });
    return () => cancelAnimationFrame(raf);
  }, [flashSeq]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const minH = focused || !committedText ? 76 : 44;
    el.style.height = `${Math.min(220, Math.max(minH, el.scrollHeight))}px`;
    onHeightChange?.();
  }, [draft, focused, committedText, images.length, mode, onHeightChange]);

  useEffect(() => {
    if (!autoFocus) return;
    setEditing(true);
    const raf = requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        const end = el.value.length;
        el.setSelectionRange(end, end);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [autoFocus]);

  const handleSaveClick = () => {
    onUpdateText(draft);
    onCommitSave?.(draft);
    textareaRef.current?.blur();
    if (draft.trim() || images.length > 0) {
      setEditing(false);
    }
    setSavedFlash(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      setSavedFlash(false);
      savedTimerRef.current = null;
    }, 1200);
  };

  return (
    <article
      className={
        "qj-anno-card" +
        (isActive ? " is-active" : "") +
        (isHovered ? " is-hovered" : "") +
        (focused || isDirty ? " is-editing" : "") +
        (flashing ? " is-flashing" : "")
      }
      style={cardStyle}
      data-annotation-card-id={anchor.id}
      data-annotation-color={color}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => {
        onHover(false);
        setColorMenuOpen(false);
      }}
      onClick={onSelect}
    >
      <div className="qj-anno-row">
        <span className="qj-anno-card-num" data-annotation-color={color}>
          {formatCircledNumber(anchor.index)}
        </span>
        {editing ? (
          <textarea
            ref={textareaRef}
            className="qj-anno-card-input"
            value={draft}
            readOnly={!editable}
            placeholder="写备注，支持直接粘贴图片…"
            rows={2}
            onClick={(e) => e.stopPropagation()}
            onFocus={() => {
              setFocused(true);
              onSelect();
            }}
            onPaste={(e) => {
              if (!editable || !onAppendImages) return;
              const items = Array.from(e.clipboardData?.items ?? []);
              const imageFiles: File[] = [];
              for (const item of items) {
                if (item.kind === "file" && item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (file) imageFiles.push(file);
                }
              }
              if (imageFiles.length === 0 && e.clipboardData?.files?.length) {
                for (const file of Array.from(e.clipboardData.files)) {
                  if (file.type.startsWith("image/")) imageFiles.push(file);
                }
              }
              if (imageFiles.length === 0) return;
              e.preventDefault();
              void Promise.all(
                imageFiles.map((file) => readPastedImageAsDataUrl(file)),
              ).then((urls) => {
                const valid = urls.filter(Boolean);
                if (valid.length > 0) onAppendImages(valid);
              });
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                handleSaveClick();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditing(false);
                setFocused(false);
              }
            }}
            onBlur={() => {
              setFocused(false);
              if (draft !== committedText) {
                onUpdateText(draft);
              }
              if (draft.trim() || images.length > 0) {
                setEditing(false);
              }
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              if (savedFlash) setSavedFlash(false);
            }}
          />
        ) : (
          <div
            className="qj-anno-card-text"
            title={editable ? "双击编辑备注（支持粘贴图片）" : undefined}
            onDoubleClick={(e) => {
              if (!editable) return;
              e.stopPropagation();
              setEditing(true);
              requestAnimationFrame(() => {
                const el = textareaRef.current;
                if (el) {
                  el.focus();
                  const end = el.value.length;
                  el.setSelectionRange(end, end);
                }
              });
            }}
          >
            {draft || (images.length > 0 ? "" : "（空备注）")}
          </div>
        )}
        <span className="qj-anno-card-time">
          {annotation?.updatedAt
            ? formatAnnotationTime(annotation.updatedAt)
            : ""}
        </span>
      </div>

      {images.length > 0 && (
        <div
          className="qj-anno-images-grid"
          onClick={(e) => e.stopPropagation()}
        >
          {images.map((src, idx) => (
            <div key={`${src}-${idx}`} className="qj-anno-thumb-wrap">
              <button
                type="button"
                className="qj-anno-thumb-btn"
                title="点击放大查看"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onOpenLightbox?.(images, idx)}
              >
                <AnnotationImage
                  src={src}
                  root={root}
                  notePath={notePath}
                  android={android}
                  className="qj-anno-thumb-img"
                />
              </button>
              {editable && onRemoveImage && (
                <button
                  type="button"
                  className="qj-anno-thumb-del"
                  title="移除图片"
                  aria-label="移除图片"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onRemoveImage(idx)}
                >
                  <X size={10} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {editable && (
        <div
          className={
            "qj-anno-hover-tools" +
            (focused || isDirty || savedFlash || colorMenuOpen
              ? " is-visible"
              : "")
          }
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="qj-anno-color-trigger-wrap"
            onMouseEnter={() => setColorMenuOpen(true)}
            onMouseLeave={() => setColorMenuOpen(false)}
          >
            <button
              type="button"
              className="qj-anno-color-trigger"
              style={{ backgroundColor: activeColorHex }}
              title="切换备注颜色"
              aria-label="切换备注颜色"
              aria-expanded={colorMenuOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setColorMenuOpen((open) => !open)}
            />
            {colorMenuOpen && (
              <div
                className="qj-anno-color-pop"
                role="group"
                aria-label="备注颜色"
              >
                {ANNOTATION_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={
                      "qj-anno-color-dot" + (color === c.id ? " is-active" : "")
                    }
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                    aria-label={c.label}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onChangeColor(c.id);
                      setColorMenuOpen(false);
                    }}
                  />
                ))}
              </div>
            )}
          </div>
          {(focused || isDirty || savedFlash) && (
            <button
              type="button"
              className={
                "qj-anno-save-btn" +
                (savedFlash ? " is-saved" : isDirty ? " is-dirty" : "")
              }
              title="保存备注（⌘Enter）"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleSaveClick}
            >
              {savedFlash ? (
                <>
                  <Check size={11} strokeWidth={2.6} />
                  <span>已保存</span>
                </>
              ) : (
                <span>保存</span>
              )}
            </button>
          )}
          {onPickImages && (
            <button
              type="button"
              className="qj-anno-img-add-btn"
              title="插入图片附件"
              aria-label="插入图片附件"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onPickImages}
            >
              <ImagePlus size={12} />
            </button>
          )}
          <button
            type="button"
            className="qj-anno-del-btn"
            title="删除此备注"
            aria-label="删除此备注"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onDelete}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </article>
  );
}

export function MarginNotesPane({
  containerRef,
  anchors,
  annotations,
  mode,
  onChangeMode,
  activeId,
  hoveredId,
  autoFocusId,
  flashSignal,
  editable,
  mobileMode = false,
  root,
  notePath,
  android = false,
  onSelect,
  onHover,
  onUpdateText,
  onCommitSave,
  onChangeColor,
  onPickImages,
  onAppendImages,
  onRemoveImage,
  onDelete,
  onClose,
}: MarginNotesPaneProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [lightbox, setLightbox] = useState<{
    images: string[];
    index: number;
  } | null>(null);
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightbox(null);
      } else if (e.key === "ArrowLeft") {
        setLightbox((prev) =>
          prev
            ? {
                ...prev,
                index:
                  (prev.index - 1 + prev.images.length) % prev.images.length,
              }
            : null,
        );
      } else if (e.key === "ArrowRight") {
        setLightbox((prev) =>
          prev
            ? { ...prev, index: (prev.index + 1) % prev.images.length }
            : null,
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);
  const [alignedLayout, setAlignedLayout] = useState<{
    tops: Record<string, number>;
    minHeight: number;
  }>({ tops: {}, minHeight: 0 });
  const [layoutTick, setLayoutTick] = useState(0);
  const isStandardAligned = mode === "standard" && !mobileMode && anchors.length > 0;

  useEffect(() => {
    if (!isStandardAligned) {
      setAlignedLayout({ tops: {}, minHeight: 0 });
      return;
    }
    const host = containerRef?.current;
    const listEl = listRef.current;
    if (!host || !listEl) return;

    let rafId = 0;
    const compute = () => {
      rafId = 0;
      const listRect = listEl.getBoundingClientRect();
      const nextTops: Record<string, number> = {};
      let cursorY = 4;
      const GAP = 6;

      for (const anchor of anchors) {
        let targetEl = host.querySelector<HTMLElement>(
          `[data-block-annotation-id="${anchor.id}"]`,
        );
        if (!targetEl) {
          const inlineEls = host.querySelectorAll<HTMLElement>(
            `[data-annotation-id="${anchor.id}"]`,
          );
          if (inlineEls.length > 0) targetEl = inlineEls[0];
        }
        const cardEl = listEl.querySelector<HTMLElement>(
          `[data-annotation-card-id="${anchor.id}"]`,
        );
        const cardHeight = cardEl ? Math.max(32, cardEl.offsetHeight) : 36;
        const desiredTop = targetEl
          ? Math.max(4, Math.round(targetEl.getBoundingClientRect().top - listRect.top - 4))
          : cursorY;
        const top = Math.max(desiredTop, cursorY);
        nextTops[anchor.id] = top;
        cursorY = top + cardHeight + GAP;
      }

      setAlignedLayout({ tops: nextTops, minHeight: cursorY + 24 });
    };

    const schedule = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(compute);
    };

    schedule();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(host);
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [anchors, annotations, containerRef, isStandardAligned, layoutTick]);

  const paneContent = (
    <aside
      className={
        "qj-anno-pane" +
        (mobileMode ? " is-mobile" : "") +
        (isStandardAligned ? " is-standard" : "")
      }
      aria-label="文档备注"
    >
      <div className="qj-anno-pane-head">
        <div className="qj-anno-pane-title">
          <span>备注</span>
          {anchors.length > 0 && (
            <span className="qj-anno-pane-count">{anchors.length}</span>
          )}
        </div>
        <div className="qj-anno-pane-controls">
          {!mobileMode && (
            <div
              className="qj-anno-mode-seg"
              role="group"
              aria-label="备注显示模式"
            >
              <button
                type="button"
                className={mode === "compact" ? "is-active" : ""}
                title="简约模式：右上角显示 ①②③ 圆圈角标"
                onClick={() => onChangeMode("compact")}
              >
                简约
              </button>
              <button
                type="button"
                className={mode === "standard" ? "is-active" : ""}
                title="标准模式：红框 + 引线直连右侧备注"
                onClick={() => onChangeMode("standard")}
              >
                标准
              </button>
            </div>
          )}
          <button
            type="button"
            className="qj-anno-close-btn"
            title="关闭备注栏"
            aria-label="关闭备注栏"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div
        ref={listRef}
        className={
          "qj-anno-pane-list" + (isStandardAligned ? " is-aligned" : "")
        }
        style={
          isStandardAligned && alignedLayout.minHeight > 0
            ? { minHeight: `${alignedLayout.minHeight}px` }
            : undefined
        }
      >
        {anchors.length === 0 ? (
          <div className="qj-anno-empty">
            <MessageSquarePlus size={18} strokeWidth={1.6} />
            <p>暂无备注</p>
            <span>选中文字后点「备注」，或点击块菜单对整段 / 图片添加备注</span>
          </div>
        ) : (
          anchors.map((anchor) => {
            const alignedTop = isStandardAligned
              ? alignedLayout.tops[anchor.id]
              : undefined;
            const cardStyle: CSSProperties | undefined =
              typeof alignedTop === "number"
                ? {
                    position: "absolute",
                    top: `${alignedTop}px`,
                    left: "10px",
                    right: "10px",
                  }
                : undefined;
            return (
              <AnnotationCard
                key={anchor.id}
                anchor={anchor}
                annotation={annotations[anchor.id]}
                mode={mode}
                isActive={activeId === anchor.id}
                isHovered={hoveredId === anchor.id}
                autoFocus={autoFocusId === anchor.id}
                flashSeq={
                  flashSignal && flashSignal.id === anchor.id
                    ? flashSignal.seq
                    : 0
                }
                cardStyle={cardStyle}
                editable={editable}
                root={root}
                notePath={notePath}
                android={android}
                onSelect={() => onSelect(anchor.id)}
                onHover={(h) => onHover(h ? anchor.id : null)}
                onUpdateText={(text) => onUpdateText(anchor.id, text)}
                onCommitSave={
                  onCommitSave
                    ? (text) => onCommitSave(anchor.id, text)
                    : undefined
                }
                onChangeColor={(c) => onChangeColor(anchor.id, c)}
                onPickImages={
                  onPickImages ? () => onPickImages(anchor.id) : undefined
                }
                onAppendImages={
                  onAppendImages
                    ? (imgs) => onAppendImages(anchor.id, imgs)
                    : undefined
                }
                onRemoveImage={
                  onRemoveImage
                    ? (idx) => onRemoveImage(anchor.id, idx)
                    : undefined
                }
                onOpenLightbox={(imgs, idx) =>
                  setLightbox({ images: imgs, index: idx })
                }
                onDelete={() => onDelete(anchor.id)}
                onHeightChange={
                  isStandardAligned
                    ? () => setLayoutTick((t) => t + 1)
                    : undefined
                }
              />
            );
          })
        )}
      </div>
    </aside>
  );

  const lightboxEl =
    lightbox &&
    lightbox.images[lightbox.index] &&
    createPortal(
      <div
        className="qj-anno-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="查看备注图片"
        onClick={(e) => {
          if (e.target === e.currentTarget) setLightbox(null);
        }}
      >
        <button
          type="button"
          className="qj-anno-lightbox-close"
          aria-label="关闭大图"
          onClick={() => setLightbox(null)}
        >
          <X size={18} />
        </button>
        {lightbox.images.length > 1 && (
          <button
            type="button"
            className="qj-anno-lightbox-nav is-prev"
            aria-label="上一张"
            onClick={() =>
              setLightbox((prev) =>
                prev
                  ? {
                      ...prev,
                      index:
                        (prev.index - 1 + prev.images.length) %
                        prev.images.length,
                    }
                  : null,
              )
            }
          >
            <ChevronLeft size={22} />
          </button>
        )}
        <div className="qj-anno-lightbox-stage">
          <AnnotationImage
            src={lightbox.images[lightbox.index]}
            root={root}
            notePath={notePath}
            android={android}
            className="qj-anno-lightbox-img"
          />
          {lightbox.images.length > 1 && (
            <div className="qj-anno-lightbox-counter">
              {lightbox.index + 1} / {lightbox.images.length}
            </div>
          )}
        </div>
        {lightbox.images.length > 1 && (
          <button
            type="button"
            className="qj-anno-lightbox-nav is-next"
            aria-label="下一张"
            onClick={() =>
              setLightbox((prev) =>
                prev
                  ? { ...prev, index: (prev.index + 1) % prev.images.length }
                  : null,
              )
            }
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>,
      document.body,
    );

  if (mobileMode) {
    return (
      <>
        <div
          className="qj-anno-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="备注"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div className="qj-anno-sheet">{paneContent}</div>
        </div>
        {lightboxEl}
      </>
    );
  }

  return (
    <>
      {paneContent}
      {lightboxEl}
    </>
  );
}
