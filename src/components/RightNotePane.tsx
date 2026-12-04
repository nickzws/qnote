import { lazy, Suspense, useRef, useState } from "react";
import type { EditorDocBridge } from "../EditorPane";
import type { EditorStyle } from "../model";
import { isAttachmentNote, type Data, type Note } from "../types";
import { DocumentAttachmentPreview } from "./DocumentAttachmentPreview";
import { ErrorBoundary } from "./ErrorBoundary";
import { toggleZoomOnDoubleClick } from "../windowZoom";

const EditorPane = lazy(() => import("../EditorPane"));

export function RightNotePane({
  width,
  root,
  note,
  data,
  android = false,
  readOnly,
  editorStyle,
  onEditorStyleChange,
  onReload,
  onLibraryChanged,
  onOpenPage,
  onOpenPageInRight,
  onSubpageCreated,
  onDeleted,
  onSavedCopy,
  onRenamed,
  onClose,
  onFloat,
  qaDefaultCollapsed = false,
}: {
  /** 双栏中右栏宽度（px）；为空时默认与左栏平分 */
  width?: number | null;
  root: string;
  note: Note;
  data: Data;
  android?: boolean;
  readOnly: boolean;
  editorStyle: EditorStyle;
  onEditorStyleChange: (style: EditorStyle) => void;
  onReload: () => Promise<boolean>;
  onLibraryChanged: () => Promise<void>;
  onOpenPage: (filename: string) => void;
  onOpenPageInRight?: (filename: string) => void;
  onSubpageCreated?: (parentPath: string) => void;
  onDeleted: () => void;
  onSavedCopy: (copy: Data & { path: string }) => void;
  onRenamed: (renamed: Data & { path: string }) => void;
  onClose: () => void;
  onFloat?: () => void;
  qaDefaultCollapsed?: boolean;
}) {
  const asideRef = useRef<HTMLElement>(null);
  const [docBridge, setDocBridge] = useState<EditorDocBridge | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [outlineWidth, setOutlineWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.right-outline-width"));
      if (Number.isFinite(saved) && saved >= 120 && saved <= 340) return saved;
    } catch {
      /* ignore */
    }
    return 176;
  });
  const clampOutlineWidth = (next: number) => {
    const pane = asideRef.current?.clientWidth ?? 560;
    const max = Math.max(180, Math.min(340, pane - 220));
    return Math.max(120, Math.min(max, next));
  };
  const startOutlineResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = outlineWidth;
    document.body.classList.add("qj-resizing");
    const onMove = (ev: MouseEvent) => {
      setOutlineWidth(clampOutlineWidth(startW + ev.clientX - startX));
    };
    const onUp = (ev: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const next = clampOutlineWidth(startW + ev.clientX - startX);
      try {
        localStorage.setItem("qingji.right-outline-width", String(next));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const toggleOutline = () => setOutlineOpen((open) => !open);

  if (isAttachmentNote(note)) {
    return (
      <aside
        ref={asideRef}
        className="qj-right-note-pane"
        style={width ? { width: `${width}px` } : undefined}
        aria-label="右侧分屏预览区"
      >
        <DocumentAttachmentPreview
          root={root}
          note={note}
          data={data}
          android={android}
          compact
          onClose={onClose}
          onReload={onReload}
        />
      </aside>
    );
  }

  return (
    <aside
      ref={asideRef}
      className="qj-right-note-pane"
      style={width ? { width: `${width}px` } : undefined}
      aria-label="右侧分屏编辑区"
    >
      <div className="qj-right-pane-main">
        {outlineOpen && (
          <>
            <div
              className="qj-right-outline"
              aria-label="右侧笔记目录"
              style={{ width: outlineWidth }}
            >
              <div
                className="qj-right-outline-head"
                data-tauri-drag-region="deep"
                onDoubleClick={toggleZoomOnDoubleClick}
              >
                目录
              </div>
              <div className="qj-right-outline-scroll">
                {docBridge && docBridge.outline.length > 0 ? (
                  docBridge.outline.map((item, index) => (
                    <button
                      key={`${item.pos}-${index}`}
                      type="button"
                      className="qj-right-outline-item"
                      style={{
                        paddingLeft: 8 + Math.max(0, item.level - 1) * 11,
                      }}
                      data-hover-full={item.fullTitle || item.title}
                      onClick={() => docBridge.jumpToPos(item.pos)}
                    >
                      {item.title}
                    </button>
                  ))
                ) : (
                  <p className="qj-right-outline-empty">
                    {docBridge ? "当前笔记暂无标题" : "正在读取目录…"}
                  </p>
                )}
              </div>
            </div>
            <div
              className="qj-split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动调整右侧目录宽度"
              title="左右拖动调整目录宽度"
              onMouseDown={startOutlineResize}
            />
          </>
        )}
        <div className="qj-right-pane-editor">
          <ErrorBoundary fallbackTitle="右侧编辑区遇到异常" onReset={onClose}>
            <Suspense fallback={<main className="empty">正在打开…</main>}>
              <EditorPane
                key={`right:${note.path}:${data.revision}`}
                root={root}
                note={note}
                initial={data}
                onStatus={() => {}}
                onReload={onReload}
                readOnly={readOnly}
                editorStyle={editorStyle}
                onEditorStyleChange={onEditorStyleChange}
                onOpenPage={onOpenPage}
                onOpenPageInRight={onOpenPageInRight}
                onSubpageCreated={onSubpageCreated}
                onLibraryChanged={onLibraryChanged}
                onDeleted={onDeleted}
                onSavedCopy={onSavedCopy}
                onRenamed={onRenamed}
                onDocBridge={setDocBridge}
                docOutlineOpen={outlineOpen}
                onToggleDocOutline={toggleOutline}
                onClosePane={onClose}
                onFloatPane={onFloat}
                qaDefaultCollapsed={qaDefaultCollapsed}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      </div>
    </aside>
  );
}
