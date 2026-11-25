import { lazy, Suspense, useState } from "react";
import type { EditorStyle, NoteFormat } from "../model";
import type { Data, Note } from "../types";
import { ErrorBoundary } from "./ErrorBoundary";

const EditorPane = lazy(() => import("../EditorPane"));

export function RightNotePane({
  root,
  note,
  data,
  readOnly,
  defaultFormat,
  editorStyle,
  onEditorStyleChange,
  onReload,
  onLibraryChanged,
  onOpenPage,
  onDeleted,
  onSavedCopy,
  onRenamed,
  onClose,
}: {
  root: string;
  note: Note;
  data: Data;
  readOnly: boolean;
  defaultFormat: NoteFormat;
  editorStyle: EditorStyle;
  onEditorStyleChange: (style: EditorStyle) => void;
  onReload: () => Promise<boolean>;
  onLibraryChanged: () => Promise<void>;
  onOpenPage: (filename: string) => void;
  onDeleted: () => void;
  onSavedCopy: (copy: Data & { path: string }) => void;
  onRenamed: (renamed: Data & { path: string }) => void;
  onClose: () => void;
}) {
  const [width, setWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.right-pane-width"));
      return saved >= 340 && saved <= 780 ? saved : 480;
    } catch {
      return 480;
    }
  });

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    document.body.classList.add("qj-resizing");
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(340, Math.min(780, startW + (startX - ev.clientX)));
      setWidth(next);
    };
    const onUp = (ev: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const next = Math.max(340, Math.min(780, startW + (startX - ev.clientX)));
      try {
        localStorage.setItem("qingji.right-pane-width", String(next));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <>
      <div
        className="qj-split-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整右侧编辑区宽度"
        title="左右拖动调整宽度"
        onMouseDown={startResize}
      />
      <aside
        className="qj-right-note-pane"
        style={{ width }}
        aria-label="右侧分屏编辑区"
      >
        <ErrorBoundary
          fallbackTitle="右侧编辑区遇到异常"
          onReset={onClose}
        >
          <Suspense fallback={<main className="empty">正在打开…</main>}>
            <EditorPane
              key={`right:${note.path}:${data.revision}`}
              root={root}
              note={note}
              initial={data}
              onStatus={() => {}}
              onReload={onReload}
              readOnly={readOnly}
              defaultFormat={defaultFormat}
              editorStyle={editorStyle}
              onEditorStyleChange={onEditorStyleChange}
              onOpenPage={onOpenPage}
              onLibraryChanged={onLibraryChanged}
              onDeleted={onDeleted}
              onSavedCopy={onSavedCopy}
              onRenamed={onRenamed}
              onClosePane={onClose}
            />
          </Suspense>
        </ErrorBoundary>
      </aside>
    </>
  );
}
