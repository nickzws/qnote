import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Inbox, ListTree, PanelRight, Pin, PinOff, X } from "lucide-react";
import type { EditorDocBridge } from "../EditorPane";
import {
  closeCurrentWindow,
  currentWindowLabel,
  emitDockNote,
  emitNoteSaved,
  FLOATING_NOTE_SAVED_EVENT,
  openFloatingNoteWindow,
  type NoteSavedPayload,
} from "../floatingWindow";
import { resolveNoteLink } from "../links";
import { readEditorStyle, type EditorStyle } from "../model";
import { saveEditorTypography } from "../typography";
import { appendQABlocksToQNoteDoc, type ParsedQAEntry } from "../qaDropbox";
import {
  invalidateLibraryCache,
  invalidateNoteCache,
  listNotes,
  readNote,
} from "../storage";
import { applyAppTheme, loadAppTheme } from "../theme";
import { syncTypographyForEditorStyle } from "../typography";
import type { Data, Note, SaveState } from "../types";
import { toggleZoomOnDoubleClick } from "../windowZoom";
import { clearNoteDraft } from "../draftJournal";
import { flushOpenNote, getOpenNote } from "../openNotesRegistry";
import { enqueueNoteIo, noteIoKey } from "../noteSaveQueue";
import { ErrorBoundary } from "./ErrorBoundary";
import { GlobalHoverPreview } from "./GlobalHoverPreview";

const EditorPane = lazy(() => import("../EditorPane"));
const QADropboxModal = lazy(() =>
  import("./QADropboxModal").then((m) => ({ default: m.QADropboxModal })),
);

const EDITOR_STYLE_KEY = "qingji.editor-style";

function noteNameFromFilename(filename: string): string {
  return filename.replace(/\.(qn|qingji|md)$/i, "");
}

export function FloatingNoteWindow({
  root,
  initialNote,
}: {
  root: string;
  initialNote: Note;
}) {
  const [note, setNote] = useState<Note>(initialNote);
  const [data, setData] = useState<Data | null>(null);
  const [status, setStatus] = useState<SaveState>("已保存");
  const statusRef = useRef<SaveState>(status);
  statusRef.current = status;
  const [error, setError] = useState("");
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [docBridge, setDocBridge] = useState<EditorDocBridge | null>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [qaDropboxOpen, setQaDropboxOpen] = useState(false);
  const [libraryNotes, setLibraryNotes] = useState<Note[]>([]);
  const [editorStyle, setEditorStyle] = useState<EditorStyle>(() =>
    readEditorStyle(localStorage.getItem(EDITOR_STYLE_KEY)),
  );

  // Close outline drawer on Escape; support ⌘⇧Q to toggle QADropbox and ⌘W to close this window
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.metaKey &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === "w"
      ) {
        e.preventDefault();
        void closeCurrentWindow();
        return;
      }
      if (
        e.metaKey &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key.toLowerCase() === "q"
      ) {
        e.preventDefault();
        setQaDropboxOpen((v) => !v);
        return;
      }
      if (e.key === "Escape" && outlineOpen) {
        setOutlineOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [outlineOpen]);

  // 不拦截关闭请求：窗口必须能被系统红绿灯 / ⌘W / 按钮关掉。
  // 自动保存是 debounce 的，关窗前主动 flush 一次，不阻塞关闭流程。
  useEffect(() => {
    if (!isTauri()) return;
    const onBeforeUnload = () => {
      try {
        window.localStorage.setItem(
          "qingji.floating-last-status",
          statusRef.current,
        );
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // Load library notes list when QA Dropbox opens
  useEffect(() => {
    if (!qaDropboxOpen || !root) return;
    void listNotes(false, root)
      .then((list) => setLibraryNotes(list))
      .catch(() => {});
  }, [qaDropboxOpen, root]);

  // Sync theme with main app preference
  useEffect(() => {
    applyAppTheme(loadAppTheme());
    const onStorage = () => {
      applyAppTheme(loadAppTheme());
      setEditorStyle(readEditorStyle(localStorage.getItem(EDITOR_STYLE_KEY)));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Load initial note content
  const loadContent = useCallback(
    async (targetPath: string, bypassCache = false) => {
      try {
        if (bypassCache) invalidateNoteCache(root, targetPath);
        const loaded = await readNote(false, root, targetPath);
        setData(loaded);
        setError("");
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [root],
  );

  useEffect(() => {
    void loadContent(note.path);
  }, [note.path, loadContent]);

  // Keep OS window title synced with note name
  useEffect(() => {
    document.title = note.name || "QNote";
    if (isTauri()) {
      void getCurrentWindow()
        .setTitle(note.name || "QNote")
        .catch(() => {});
    }
  }, [note.name]);

  // Listen to cross-window saves for this same note
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const myLabel = currentWindowLabel();
    const unlistenPromise = listen<NoteSavedPayload>(
      FLOATING_NOTE_SAVED_EVENT,
      (event) => {
        if (!active) return;
        const p = event.payload;
        if (
          p.sourceWindow !== myLabel &&
          p.root === root &&
          p.path === note.path
        ) {
          void loadContent(note.path, true);
        }
      },
    ).catch(() => () => {});
    return () => {
      active = false;
      void unlistenPromise.then((fn) => fn());
    };
  }, [root, note.path, loadContent]);

  const handleToggleAlwaysOnTop = async () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    if (isTauri()) {
      try {
        await getCurrentWindow().setAlwaysOnTop(next);
      } catch {
        setAlwaysOnTop(!next);
      }
    }
  };

  const handleDockToMain = async () => {
    // 主窗口已经停在同一篇笔记上：直接把这个悬浮窗关掉，别打扰主窗口
    let mainShowingSameNote = false;
    try {
      mainShowingSameNote =
        localStorage.getItem("qingji.main-current-note") ===
        `${root}::${note.path}`;
    } catch {
      mainShowingSameNote = false;
    }
    if (!mainShowingSameNote) {
      await emitDockNote(root, note);
    }
    await closeCurrentWindow();
  };

  const handleEditorStyleChange = (next: EditorStyle) => {
    setEditorStyle(next);
    try {
      localStorage.setItem(EDITOR_STYLE_KEY, next);
    } catch {
      /* ignore */
    }
    syncTypographyForEditorStyle(next);
  };

  const handleOpenLinkedPage = useCallback(
    (filename: string) => {
      const target = resolveNoteLink(note.folder, filename);
      if (target) {
        void openFloatingNoteWindow(root, target);
      }
    },
    [note.folder, root],
  );

  // 与主窗口一致的问答投递箱提交逻辑，写盘后广播跨窗口同步事件
  const handleSubmitQADropbox = useCallback(
    async (targetPath: string, entries: ParsedQAEntry[]) => {
      const lastSlash = targetPath.lastIndexOf("/");
      const targetFolder = lastSlash >= 0 ? targetPath.slice(0, lastSlash) : "";
      const fileName =
        lastSlash >= 0 ? targetPath.slice(lastSlash + 1) : targetPath;
      const baseName = fileName.replace(/\.(?:qn|md)$/i, "");

      if (targetFolder) {
        const parts = targetFolder.split("/").filter(Boolean);
        let parent = "";
        for (const seg of parts) {
          try {
            await invoke("create_directory", { root, folder: parent, name: seg });
          } catch {
            // Directory may already exist
          }
          parent = parent ? `${parent}/${seg}` : seg;
        }
      }

      await flushOpenNote(root, targetPath);
      return await enqueueNoteIo(noteIoKey(root, targetPath), async () => {
        let noteData: Data;
        try {
          invalidateNoteCache(root, targetPath);
          noteData = await readNote(false, root, targetPath);
        } catch {
          await invoke("create_note", {
            root,
            folder: targetFolder,
            name: baseName,
          });
          invalidateLibraryCache(root);
          noteData = await readNote(false, root, targetPath);
        }

        const { content: serialized, addedCount, skippedCount, totalQaCount } =
          appendQABlocksToQNoteDoc(noteData.content, entries);

        if (addedCount > 0) {
          const newRevision = await invoke<string>("save_note", {
            root,
            path: targetPath,
            content: serialized,
            expectedRevision: noteData.revision,
          });
          invalidateNoteCache(root, targetPath);
          await emitNoteSaved(root, targetPath, newRevision);
          const hadOpenEditor = Boolean(getOpenNote(root, targetPath));
          window.dispatchEvent(
            new CustomEvent("qingji:local-note-saved", {
              detail: {
                root,
                path: targetPath,
                content: serialized,
                revision: newRevision,
                replaceFromExternal: true,
              },
            }),
          );
          clearNoteDraft(root, targetPath);
          if (!hadOpenEditor && targetPath === note.path) {
            setData({ content: serialized, revision: newRevision });
          }
        }

        return { addedCount, skippedCount, targetPath, totalQaCount };
      });
    },
    [root, note.path],
  );

  return (
    <div className="qj-floating-shell">
      <header
        className="qj-floating-titlebar"
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="qj-floating-titlebar-left">
          <span className="qj-floating-note-title" title={note.path}>
            {note.name}
          </span>
          <span className="qj-floating-save-status">{status}</span>
        </div>
        <div className="qj-floating-titlebar-actions">
          <button
            type="button"
            className={"qj-floating-btn" + (qaDropboxOpen ? " active" : "")}
            title="问答投递箱（⌘⇧Q）"
            aria-label="问答投递箱"
            onClick={() => setQaDropboxOpen((v) => !v)}
          >
            <Inbox size={13} />
            <span>投递问答</span>
          </button>
          <button
            type="button"
            className={"qj-floating-btn" + (outlineOpen ? " active" : "")}
            title={outlineOpen ? "收起文章目录" : "查看文章目录"}
            aria-label={outlineOpen ? "收起文章目录" : "查看文章目录"}
            aria-expanded={outlineOpen}
            onClick={() => setOutlineOpen((v) => !v)}
          >
            <ListTree size={13} />
            <span>目录</span>
          </button>
          <button
            type="button"
            className={"qj-floating-btn" + (alwaysOnTop ? " active" : "")}
            title={alwaysOnTop ? "取消窗口置顶" : "窗口置顶（始终浮在最上层）"}
            aria-label={alwaysOnTop ? "取消窗口置顶" : "窗口置顶"}
            onClick={() => void handleToggleAlwaysOnTop()}
          >
            {alwaysOnTop ? <Pin size={13} /> : <PinOff size={13} />}
            <span>{alwaysOnTop ? "已置顶" : "置顶"}</span>
          </button>
          <button
            type="button"
            className="qj-floating-btn"
            title="收回主窗口右侧分栏"
            aria-label="收回主窗口"
            onClick={() => void handleDockToMain()}
          >
            <PanelRight size={13} />
            <span>收回主窗口</span>
          </button>
        </div>
      </header>

      {error ? (
        <main className="empty">
          <p className="error">{error}</p>
        </main>
      ) : data ? (
        <div className="qj-floating-editor-wrap">
          {outlineOpen && (
            <aside
              className="qj-floating-outline-drawer"
              aria-label="文章目录"
            >
              <div className="qj-floating-outline-head">
                <span>目录</span>
                <button
                  type="button"
                  aria-label="关闭目录"
                  onClick={() => setOutlineOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="qj-floating-outline-list">
                {docBridge && docBridge.outline.length > 0 ? (
                  docBridge.outline.map((item, idx) => (
                    <button
                      key={`${item.pos}-${idx}`}
                      type="button"
                      className={`qj-floating-outline-item level-${Math.min(4, item.level)}`}
                      data-hover-full={item.fullTitle || item.title}
                      onClick={() => {
                        docBridge.jumpToPos(item.pos);
                      }}
                    >
                      {item.title}
                    </button>
                  ))
                ) : (
                  <p className="qj-floating-outline-empty">暂无标题</p>
                )}
              </div>
            </aside>
          )}
          <ErrorBoundary fallbackTitle="悬浮窗编辑区遇到异常">
            <Suspense fallback={<main className="empty">正在打开…</main>}>
              <EditorPane
                key={`float:${note.path}:${data.revision}`}
                root={root}
                note={note}
                initial={data}
                onStatus={setStatus}
                onReload={() => loadContent(note.path, true)}
                readOnly={false}
                editorStyle={editorStyle}
                onEditorStyleChange={handleEditorStyleChange}
                onDocBridge={setDocBridge}
                docOutlineOpen={outlineOpen}
                onToggleDocOutline={() => setOutlineOpen((v) => !v)}
                onOpenQADropbox={() => setQaDropboxOpen(true)}
                onOpenPage={handleOpenLinkedPage}
                onOpenPageInRight={handleOpenLinkedPage}
                onLibraryChanged={async () => {
                  invalidateLibraryCache(root);
                }}
                onDeleted={() => {
                  invalidateNoteCache(root, note.path);
                  invalidateLibraryCache(root);
                  void closeCurrentWindow();
                }}
                onSavedCopy={(copy) => {
                  const filename = copy.path.split("/").pop() || copy.path;
                  setNote({
                    path: copy.path,
                    name: noteNameFromFilename(filename),
                    folder: note.folder,
                    format: note.format,
                  });
                  setData({ content: copy.content, revision: copy.revision });
                }}
                onRenamed={(renamed) => {
                  const filename =
                    renamed.path.split("/").pop() || renamed.path;
                  setNote({
                    path: renamed.path,
                    name: noteNameFromFilename(filename),
                    folder: note.folder,
                    format: note.format,
                  });
                  setData({
                    content: renamed.content,
                    revision: renamed.revision,
                  });
                }}
              />
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : (
        <main className="empty">正在打开…</main>
      )}
      {qaDropboxOpen && root && (
        <Suspense fallback={null}>
          <QADropboxModal
            notes={libraryNotes.length > 0 ? libraryNotes : [note]}
            currentNote={note}
            onClose={() => setQaDropboxOpen(false)}
            onSubmitEntries={handleSubmitQADropbox}
            onOpenTargetNote={(path) => {
              const found = libraryNotes.find((n) => n.path === path);
              if (found) {
                setNote(found);
              } else {
                const lastSlash = path.lastIndexOf("/");
                const targetFolder =
                  lastSlash >= 0 ? path.slice(0, lastSlash) : "";
                const filename =
                  lastSlash >= 0 ? path.slice(lastSlash + 1) : path;
                setNote({
                  path,
                  name: noteNameFromFilename(filename),
                  folder: targetFolder,
                  format: "qingji",
                });
              }
            }}
          />
        </Suspense>
      )}
      <GlobalHoverPreview />
    </div>
  );
}
