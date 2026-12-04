import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import Image from "@tiptap/extension-image";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Captions,
  Check,
  Copy,
  Crop,
  Maximize2,
  RotateCcw,
  Square,
  Trash2,
} from "lucide-react";
import { renderImageMarkdown } from "./imageMarkdown";
import { isInlineDataImageSrc, isRemoteImageSrc } from "./markdownPaste";
import {
  copyImageSrcToClipboard,
  ImageLightbox,
  type LightboxImageItem,
} from "./components/ImageLightbox";
import { ImageCanvasEditor } from "./components/ImageCanvasEditor";

type HandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
type AlignMode = "left" | "center" | "right";

type DragState = {
  widthPx: number;
  heightPx: number | null;
  pct: number;
};

const ASSET_CACHE_LIMIT = 120;
const assetDataCache = new Map<string, string>();

function assetCacheKey(root: string, path: string, source: string): string {
  return `${root}::${path}::${source}`;
}

function getCachedAsset(root: string, path: string, source: string): string {
  const key = assetCacheKey(root, path, source);
  const hit = assetDataCache.get(key);
  if (!hit) return "";
  assetDataCache.delete(key);
  assetDataCache.set(key, hit);
  return hit;
}

function setCachedAsset(
  root: string,
  path: string,
  source: string,
  dataUrl: string,
): void {
  const key = assetCacheKey(root, path, source);
  if (assetDataCache.has(key)) assetDataCache.delete(key);
  assetDataCache.set(key, dataUrl);
  if (assetDataCache.size > ASSET_CACHE_LIMIT) {
    const oldest = assetDataCache.keys().next().value;
    if (oldest !== undefined) assetDataCache.delete(oldest);
  }
}

function snapPercent(rawPct: number): number {
  for (const target of [25, 50, 75, 100]) {
    if (Math.abs(rawPct - target) <= 2) return target;
  }
  return Math.round(rawPct);
}

const SIZE_PRESETS = [
  { label: "小", value: "35%" },
  { label: "中", value: "60%" },
  { label: "大", value: "85%" },
  { label: "满宽", value: "100%" },
] as const;

const HANDLES: HandleDir[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function noteImage(root: string, path: string, android: boolean) {
  function View({
    node,
    editor,
    selected,
    getPos,
    updateAttributes,
    deleteNode,
  }: NodeViewProps) {
    const source = String(node.attrs.src || "");
    const directSrc =
      isRemoteImageSrc(source) || isInlineDataImageSrc(source) ? source : "";
    const cachedSrc = directSrc ? "" : getCachedAsset(root, path, source);
    const [image, setImage] = useState(directSrc || cachedSrc);
    const [error, setError] = useState("");
    const [dragSize, setDragSize] = useState<DragState | null>(null);
    const [captionOpen, setCaptionOpen] = useState(false);
    const [captionDraft, setCaptionDraft] = useState(
      String(node.attrs.caption || ""),
    );
    const [copied, setCopied] = useState(false);
    const [lightboxOpen, setLightboxOpen] = useState(false);
    const [cropOpen, setCropOpen] = useState(false);

    const frameRef = useRef<HTMLDivElement | null>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);
    const wrapperRef = useRef<HTMLDivElement | null>(null);

    const attrWidth =
      typeof node.attrs.width === "string" ? node.attrs.width.trim() : "";
    const attrHeight =
      typeof node.attrs.height === "string" ? node.attrs.height.trim() : "";
    const align: AlignMode | null =
      node.attrs.align === "left" ||
      node.attrs.align === "center" ||
      node.attrs.align === "right"
        ? node.attrs.align
        : null;
    const caption = String(node.attrs.caption || "");
    const bordered = Boolean(node.attrs.bordered);
    const editable = editor?.isEditable ?? false;

    useEffect(() => {
      setCaptionDraft(caption);
    }, [caption]);

    useEffect(() => {
      if (directSrc) {
        setImage(directSrc);
        setError("");
        return;
      }
      const hit = getCachedAsset(root, path, source);
      if (hit) {
        setImage(hit);
        setError("");
        return;
      }
      let active = true;
      setImage("");
      setError("");
      const read = android
        ? invoke<{ data: string }>("plugin:notes-saf|read_asset", {
            root,
            path,
            asset: source,
          }).then((v) => v.data)
        : invoke<string>("read_asset", { root, path, asset: source });
      void read
        .then((value) => {
          if (!active) return;
          setCachedAsset(root, path, source, value);
          setImage(value);
        })
        .catch(() => {
          if (active) setError("图片无法读取");
        });
      return () => {
        active = false;
      };
    }, [source, directSrc]);

    const selectThisNode = useCallback(() => {
      if (!editor || editor.isDestroyed || typeof getPos !== "function") return;
      const pos = getPos();
      if (typeof pos === "number") {
        editor.commands.setNodeSelection(pos);
      }
    }, [editor, getPos]);

    const startResize = (dir: HandleDir, e: React.PointerEvent) => {
      if (!editable) return;
      e.preventDefault();
      e.stopPropagation();
      selectThisNode();

      const imgEl = imgRef.current;
      const wrapperEl = wrapperRef.current;
      if (!imgEl || !wrapperEl) return;

      const startRect = imgEl.getBoundingClientRect();
      const containerW = Math.max(120, wrapperEl.getBoundingClientRect().width);
      const startW = Math.max(48, startRect.width);
      const startH = Math.max(32, startRect.height);
      const ratio =
        imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0
          ? imgEl.naturalWidth / imgEl.naturalHeight
          : startW / startH;

      const startX = e.clientX;
      const startY = e.clientY;
      const isHorizontalOnly = dir === "e" || dir === "w";
      const isVerticalOnly = dir === "n" || dir === "s";
      const xSign = dir.includes("w") ? -1 : 1;
      const ySign = dir.includes("n") ? -1 : 1;

      let latestState: DragState = {
        widthPx: Math.round(startW),
        heightPx: attrHeight ? Math.round(startH) : null,
        pct: snapPercent((startW / containerW) * 100),
      };
      let latestKeepHeight = Boolean(attrHeight);
      let rafId = 0;

      const compute = (ev: PointerEvent): { state: DragState; keepH: boolean } => {
        const dx = (ev.clientX - startX) * xSign;
        const dy = (ev.clientY - startY) * ySign;
        const factor = align === "center" && (isHorizontalOnly || dir.length === 2) ? 2 : 1;
        const freeStretch = isVerticalOnly ? !ev.shiftKey : ev.shiftKey;

        if (isVerticalOnly) {
          const nextH = Math.max(32, Math.min(2400, startH + dy));
          if (!freeStretch) {
            const nextW = Math.max(48, Math.min(containerW, nextH * ratio));
            const rawPct = Math.max(8, Math.min(100, (nextW / containerW) * 100));
            const pct = snapPercent(rawPct);
            return {
              state: {
                widthPx: Math.round((pct / 100) * containerW),
                heightPx: null,
                pct,
              },
              keepH: false,
            };
          }
          const pct = Math.max(8, Math.min(100, Math.round((startW / containerW) * 100)));
          return {
            state: {
              widthPx: Math.round(startW),
              heightPx: Math.round(nextH),
              pct,
            },
            keepH: true,
          };
        }

        const deltaW =
          dir.length === 2 && Math.abs(dy * ratio) > Math.abs(dx)
            ? dy * ratio
            : dx * factor;
        const unclampedW = Math.max(48, Math.min(containerW, startW + deltaW));
        const rawPct = Math.max(8, Math.min(100, (unclampedW / containerW) * 100));
        const pct = snapPercent(rawPct);
        const snappedW = Math.round((pct / 100) * containerW);

        if (freeStretch) {
          const nextH =
            dir.length === 2
              ? Math.max(32, Math.min(2400, startH + dy))
              : Math.round(startH);
          return {
            state: {
              widthPx: Math.round(unclampedW),
              heightPx: Math.round(nextH),
              pct: Math.round(rawPct),
            },
            keepH: true,
          };
        }

        return {
          state: {
            widthPx: snappedW,
            heightPx: null,
            pct,
          },
          keepH: false,
        };
      };

      const onMove = (ev: PointerEvent) => {
        const res = compute(ev);
        latestState = res.state;
        latestKeepHeight = res.keepH;
        if (!rafId) {
          rafId = window.requestAnimationFrame(() => {
            rafId = 0;
            setDragSize(latestState);
          });
        }
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (rafId) window.cancelAnimationFrame(rafId);
        setDragSize(null);
        if (latestKeepHeight && latestState.heightPx) {
          updateAttributes({
            width: `${latestState.pct}%`,
            height: `${latestState.heightPx}px`,
          });
        } else {
          updateAttributes({
            width: latestState.pct >= 100 ? "100%" : `${latestState.pct}%`,
            height: null,
          });
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    };

    const galleryItems = useMemo<LightboxImageItem[]>(() => {
      if (!lightboxOpen || !editor || editor.isDestroyed) return [];
      const list: LightboxImageItem[] = [];
      editor.state.doc.descendants((n) => {
        if (n.type.name !== "image") return;
        const src = String(n.attrs?.src || "");
        if (!src) return;
        const displaySrc =
          src === source && image
            ? image
            : isRemoteImageSrc(src) || isInlineDataImageSrc(src)
              ? src
              : getCachedAsset(root, path, src) || src;
        list.push({
          src,
          displaySrc,
          alt: String(n.attrs?.alt || ""),
          caption: String(n.attrs?.caption || ""),
        });
      });
      return list;
    }, [lightboxOpen, editor, source, image]);

    const initialLightboxIndex = useMemo(() => {
      if (!lightboxOpen) return 0;
      const idx = galleryItems.findIndex((it) => it.src === source);
      return idx >= 0 ? idx : 0;
    }, [lightboxOpen, galleryItems, source]);

    const commitCaption = () => {
      const next = captionDraft.trim();
      updateAttributes({ caption: next || null });
      if (!next) setCaptionOpen(false);
    };

    const handleCopyImage = async () => {
      if (!image) return;
      const ok = await copyImageSrcToClipboard(image);
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }
    };

    const handleSaveEditedCanvas = async (dataUrl: string) => {
      let nextSrc = dataUrl;
      if (!android && root && path) {
        try {
          nextSrc = await invoke<string>("save_pasted_image", {
            root,
            path,
            dataB64: dataUrl,
            extension: "png",
          });
          setCachedAsset(root, path, nextSrc, dataUrl);
        } catch {
          nextSrc = dataUrl;
        }
      }
      updateAttributes({ src: nextSrc, width: null, height: null });
      setImage(dataUrl);
      setCropOpen(false);
    };

    const frameStyle: CSSProperties = dragSize
      ? {
          width: `${dragSize.widthPx}px`,
          maxWidth: "100%",
        }
      : {
          width: attrWidth || undefined,
          maxWidth: "100%",
        };

    const imgStyle: CSSProperties = dragSize
      ? {
          width: "100%",
          height: dragSize.heightPx ? `${dragSize.heightPx}px` : "auto",
          objectFit: dragSize.heightPx ? "fill" : undefined,
        }
      : {
          width: attrWidth ? "100%" : undefined,
          height: attrHeight || "auto",
          objectFit: attrHeight ? "fill" : undefined,
        };

    const alignClass = align ? ` is-align-${align}` : "";
    const showToolbar = Boolean(selected && editable && !dragSize && image && !error);
    const showCaption = Boolean(caption || (selected && captionOpen));

    return (
      <NodeViewWrapper
        ref={wrapperRef}
        className={
          "note-image" +
          alignClass +
          (selected ? " is-selected" : "") +
          (bordered ? " is-bordered" : "") +
          (dragSize ? " is-resizing" : "")
        }
        data-align={align || undefined}
        data-bordered={bordered ? "true" : undefined}
      >
        {image && !error ? (
          <div
            ref={frameRef}
            className="qj-img-frame"
            style={frameStyle}
            onClick={() => selectThisNode()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(true);
            }}
          >
            {showToolbar && (
              <div
                className="qj-img-toolbar"
                contentEditable={false}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="qj-img-toolbar-group" aria-label="快捷宽度">
                  {SIZE_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      type="button"
                      className={attrWidth === preset.value && !attrHeight ? "active" : ""}
                      onClick={() =>
                        updateAttributes({ width: preset.value, height: null })
                      }
                    >
                      {preset.label}
                    </button>
                  ))}
                  {(attrWidth || attrHeight) && (
                    <button
                      type="button"
                      title="还原原图比例"
                      aria-label="还原原图比例"
                      onClick={() =>
                        updateAttributes({ width: null, height: null })
                      }
                    >
                      <RotateCcw size={12} />
                    </button>
                  )}
                </div>

                <span className="qj-img-toolbar-sep" aria-hidden="true" />

                <div className="qj-img-toolbar-group" aria-label="对齐方式">
                  <button
                    type="button"
                    className={align === "left" ? "active" : ""}
                    title="左对齐"
                    aria-label="左对齐"
                    onClick={() =>
                      updateAttributes({
                        align: align === "left" ? null : "left",
                      })
                    }
                  >
                    <AlignLeft size={13} />
                  </button>
                  <button
                    type="button"
                    className={align === "center" ? "active" : ""}
                    title="居中对齐"
                    aria-label="居中对齐"
                    onClick={() =>
                      updateAttributes({
                        align: align === "center" ? null : "center",
                      })
                    }
                  >
                    <AlignCenter size={13} />
                  </button>
                  <button
                    type="button"
                    className={align === "right" ? "active" : ""}
                    title="右对齐"
                    aria-label="右对齐"
                    onClick={() =>
                      updateAttributes({
                        align: align === "right" ? null : "right",
                      })
                    }
                  >
                    <AlignRight size={13} />
                  </button>
                </div>

                <span className="qj-img-toolbar-sep" aria-hidden="true" />

                <div className="qj-img-toolbar-group">
                  <button
                    type="button"
                    className={bordered ? "active" : ""}
                    title="切换细边框（适合白底截图）"
                    aria-label="细边框"
                    onClick={() => updateAttributes({ bordered: !bordered })}
                  >
                    <Square size={13} />
                  </button>
                  <button
                    type="button"
                    className={showCaption ? "active" : ""}
                    title="编辑图注说明"
                    aria-label="图注"
                    onClick={() => setCaptionOpen((v) => !v)}
                  >
                    <Captions size={13} />
                  </button>
                  <button
                    type="button"
                    title="全屏查看大图（也可双击图片）"
                    aria-label="查看大图"
                    onClick={() => setLightboxOpen(true)}
                  >
                    <Maximize2 size={13} />
                  </button>
                  <button
                    type="button"
                    title="裁剪与马赛克打码"
                    aria-label="裁剪与马赛克"
                    onClick={() => setCropOpen(true)}
                  >
                    <Crop size={13} />
                  </button>
                  <button
                    type="button"
                    title="复制图片到剪贴板"
                    aria-label="复制图片"
                    onClick={() => void handleCopyImage()}
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                  <button
                    type="button"
                    className="is-danger"
                    title="删除图片"
                    aria-label="删除图片"
                    onClick={() => deleteNode()}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )}

            <img
              ref={imgRef}
              src={image}
              alt={node.attrs.alt || ""}
              title={node.attrs.title || undefined}
              draggable={false}
              style={imgStyle}
              onError={() => setError("图片无法读取")}
            />

            {selected && editable &&
              HANDLES.map((dir) => (
                <span
                  key={dir}
                  role="presentation"
                  className={`qj-img-handle is-${dir}`}
                  title={
                    dir === "n" || dir === "s"
                      ? "竖向拉伸高度（按住 Shift 等比）"
                      : "拖拽缩放（按住 Shift 自由拉伸，双击还原）"
                  }
                  onPointerDown={(e) => startResize(dir, e)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    updateAttributes({ width: null, height: null });
                  }}
                />
              ))}

            {dragSize && (
              <div className="qj-img-size-badge" contentEditable={false}>
                {dragSize.heightPx
                  ? `${dragSize.widthPx} × ${dragSize.heightPx}px`
                  : `${dragSize.pct}% · ${dragSize.widthPx}px`}
              </div>
            )}
          </div>
        ) : (
          <span className="hint">{error || "图片加载中…"}</span>
        )}

        {showCaption && (
          <div
            className="qj-img-caption-wrap"
            contentEditable={false}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {editable ? (
              <input
                type="text"
                className="qj-img-caption-input"
                placeholder="添加图片说明…"
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                onBlur={commitCaption}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitCaption();
                    (e.currentTarget as HTMLInputElement).blur();
                  } else if (e.key === "Escape") {
                    setCaptionDraft(caption);
                    setCaptionOpen(false);
                  }
                }}
              />
            ) : (
              caption && <div className="qj-img-caption-text">{caption}</div>
            )}
          </div>
        )}

        {lightboxOpen && image && (
          <ImageLightbox
            images={
              galleryItems.length > 0
                ? galleryItems
                : [
                    {
                      src: source,
                      displaySrc: image,
                      alt: String(node.attrs.alt || ""),
                      caption,
                    },
                  ]
            }
            initialIndex={initialLightboxIndex}
            onClose={() => setLightboxOpen(false)}
          />
        )}

        {cropOpen && image && (
          <ImageCanvasEditor
            imageSrc={image}
            onCancel={() => setCropOpen(false)}
            onSave={handleSaveEditedCanvas}
          />
        )}
      </NodeViewWrapper>
    );
  }

  return Image.extend({
    renderMarkdown: renderImageMarkdown,
    addAttributes() {
      return {
        ...this.parent?.(),
        width: {
          default: null,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute("width") || element.style.width || null,
        },
        height: {
          default: null,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute("height") || element.style.height || null,
        },
        align: {
          default: null,
          parseHTML: (element: HTMLElement) => {
            const v = element.getAttribute("data-align");
            return v === "left" || v === "center" || v === "right" ? v : null;
          },
        },
        caption: {
          default: null,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute("data-caption") || null,
        },
        bordered: {
          default: false,
          parseHTML: (element: HTMLElement) =>
            element.getAttribute("data-bordered") === "true",
        },
      };
    },
    addNodeView() {
      return ReactNodeViewRenderer(View);
    },
  });
}
