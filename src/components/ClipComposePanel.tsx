import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { EditorContent, useEditor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import { TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Check, Copy, ExternalLink, FilePlus2, MoreHorizontal, RotateCcw, Scissors, X } from "lucide-react";
import { decodeDocument, encodeDocument } from "../model";
import { noteImage } from "../NoteImage";
import { Callout } from "../Callout";
import { ImageGrid } from "../ImageGrid";
import { Highlight } from "../extensions/Highlight";
import { Underline } from "../extensions/Underline";
import { TaskItemDates } from "../extensions/TaskItemDates";
import { enqueueNoteIo, noteIoKey } from "../noteSaveQueue";
import { primeNoteCache, writeAndroidNote } from "../storage";
import { enqueueNoteSync } from "../syncStatus";
import { hasClipJsonContent } from "../clipLinks";

export interface ClipComposeHandle {
  appendNodes: (
    nodes: JSONContent[],
    options?: {
      sourceBlockId?: string;
      beforeTexts?: string[];
      afterTexts?: string[];
    },
  ) => void;
  removeBySourceBlockId: (sourceBlockId: string) => boolean;
  flushSave: () => Promise<void>;
}

interface ClipComposePanelProps {
  root: string;
  android: boolean;
  targetPath: string;
  targetTitle: string;
  initialRevision: string;
  initialContent: string;
  /** 文件是否已在磁盘落盘；首次进入空白剪摘时为 false，选词或输入内容后才建档 */
  persisted?: boolean;
  onEnsurePersisted?: () => Promise<{ path: string; revision: string } | null>;
  width: number;
  clipCount: number;
  onSaveAsFormalNote?: (encodedContent: string) => Promise<void> | void;
  onClearAllClips?: () => void;
  onOpenTarget: () => void;
  onClose: () => void;
}

/**
 * 剪摘模式右侧「新建可编辑成文页」：
 * - 直接绑定一篇真实落盘的 `.qn` 笔记，支持在右侧随时自由输入、改写、排版与撤回
 * - 接收左侧划选文字、整块、图片与子文件节点并自动防抖保存 + 入云同步队列
 */
export const ClipComposePanel = forwardRef<
  ClipComposeHandle,
  ClipComposePanelProps
>(function ClipComposePanel(
  {
    root,
    android,
    targetPath,
    targetTitle,
    initialRevision,
    initialContent,
    persisted = true,
    onEnsurePersisted,
    width,
    clipCount,
    onSaveAsFormalNote,
    onClearAllClips,
    onOpenTarget,
    onClose,
  },
  ref,
) {
  const [saveLabel, setSaveLabel] = useState<
    "未生成" | "已保存" | "保存中…" | "保存失败"
  >(persisted ? "已保存" : "未生成");
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) {
      setConfirmClear(false);
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menuOpen]);
  const revisionRef = useRef(initialRevision);
  const savedRef = useRef(initialContent);
  const latestRef = useRef(initialContent);
  const persistedRef = useRef(persisted);
  const targetPathRef = useRef(targetPath);
  const onEnsurePersistedRef = useRef(onEnsurePersisted);
  onEnsurePersistedRef.current = onEnsurePersisted;
  useEffect(() => {
    persistedRef.current = persisted;
    if (persisted) {
      targetPathRef.current = targetPath;
      if (initialRevision && !revisionRef.current) {
        revisionRef.current = initialRevision;
      }
      setSaveLabel((prev) => (prev === "未生成" ? "已保存" : prev));
    }
  }, [persisted, targetPath, initialRevision]);
  const timerRef = useRef<number | null>(null);
  const savingPromiseRef = useRef<Promise<void> | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const sourceBlockAnchorsRef = useRef<
    Map<string, { index: number; text: string }>
  >(new Map());

  const initialDoc: JSONContent = (() => {
    try {
      const decoded = decodeDocument(initialContent);
      return (decoded.content ||
        (decoded as { doc?: JSONContent }).doc || {
          type: "doc",
          content: [{ type: "paragraph" }],
        }) as JSONContent;
    } catch {
      return { type: "doc", content: [{ type: "paragraph" }] };
    }
  })();

  const hasMeaningfulEncodedContent = useCallback((encoded: string): boolean => {
    try {
      const decoded = decodeDocument(encoded);
      return hasClipJsonContent(decoded.content);
    } catch {
      return false;
    }
  }, []);

  const persistNow = useCallback(
    async (encoded: string) => {
      if (encoded === savedRef.current) {
        setSaveLabel(persistedRef.current ? "已保存" : "未生成");
        return;
      }
      if (!persistedRef.current) {
        if (!hasMeaningfulEncodedContent(encoded)) {
          setSaveLabel("未生成");
          return;
        }
        setSaveLabel("保存中…");
        const created = await onEnsurePersistedRef.current?.();
        if (!created) {
          setSaveLabel("保存失败");
          return;
        }
        persistedRef.current = true;
        targetPathRef.current = created.path;
        revisionRef.current = created.revision;
      }
      const savePath = targetPathRef.current;
      setSaveLabel("保存中…");
      const task = enqueueNoteIo(noteIoKey(root, savePath), async () => {
        if (android) {
          await writeAndroidNote(root, savePath, encoded);
        } else {
          const nextRev = await invoke<string>("save_note", {
            root,
            path: savePath,
            content: encoded,
            expectedRevision: revisionRef.current || null,
          });
          revisionRef.current = nextRev;
          primeNoteCache(root, savePath, {
            content: encoded,
            revision: nextRev,
          });
        }
        savedRef.current = encoded;
        enqueueNoteSync(android, root, savePath);
      });
      savingPromiseRef.current = task;
      try {
        await task;
        setSaveLabel("已保存");
      } catch {
        setSaveLabel("保存失败");
      } finally {
        if (savingPromiseRef.current === task) {
          savingPromiseRef.current = null;
        }
      }
    },
    [android, hasMeaningfulEncodedContent, root],
  );

  const flushSave = useCallback(async () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (savingPromiseRef.current) {
      await savingPromiseRef.current.catch(() => {});
    }
    await persistNow(latestRef.current);
  }, [persistNow]);

  const scheduleSave = useCallback(
    (encoded: string) => {
      latestRef.current = encoded;
      if (encoded === savedRef.current) return;
      if (!persistedRef.current && !hasMeaningfulEncodedContent(encoded)) {
        setSaveLabel("未生成");
        return;
      }
      setSaveLabel("保存中…");
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void persistNow(latestRef.current);
      }, 400);
    },
    [hasMeaningfulEncodedContent, persistNow],
  );

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          underline: false,
          link: { openOnClick: false },
        }),
        Placeholder.configure({
          placeholder:
            "在这里自由输入、改写或整理结构；在左侧划选文字/整块/图片/子文件也会自动采集到这里…",
        }),
        TextStyle,
        Color,
        Highlight,
        Underline,
        Markdown,
        TaskList,
        TaskItemDates.configure({ nested: true }),
        TableKit.configure({
          table: { resizable: true, cellMinWidth: 60, handleWidth: 8 },
        }),
        Callout,
        ImageGrid,
        noteImage(root, targetPath, android),
      ],
      content: initialDoc,
      editorProps: {
        attributes: {
          class: "qj-clip-compose-prose",
        },
      },
      onUpdate: ({ editor: ed }) => {
        try {
          const encoded = encodeDocument(ed.getJSON());
          scheduleSave(encoded);
        } catch {
          /* ignore */
        }
      },
    },
    [root, targetPath, android],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (
        latestRef.current !== savedRef.current &&
        (persistedRef.current || hasMeaningfulEncodedContent(latestRef.current))
      ) {
        void persistNow(latestRef.current);
      }
    };
  }, [hasMeaningfulEncodedContent, persistNow]);

  useImperativeHandle(
    ref,
    () => ({
      appendNodes: (
        nodes: JSONContent[],
        options?: {
          sourceBlockId?: string;
          beforeTexts?: string[];
          afterTexts?: string[];
        },
      ) => {
        if (!editor || editor.isDestroyed || nodes.length === 0) return;
        const doc = editor.state.doc;
        const sourceId = options?.sourceBlockId;

        const extractPlainText = (items: JSONContent[]): string =>
          items
            .map((n) => {
              if (typeof n.text === "string") return n.text;
              if (Array.isArray(n.content)) return extractPlainText(n.content);
              return "";
            })
            .join("")
            .trim();

        const nextText = extractPlainText(nodes);
        let replacedInPlace = false;
        let insertedInMiddle = false;

        if (sourceId && nodes.length === 1) {
          const anchor = sourceBlockAnchorsRef.current.get(sourceId);
          if (anchor) {
            let matchIndex = -1;
            const hintChild =
              anchor.index >= 0 && anchor.index < doc.childCount
                ? doc.child(anchor.index)
                : null;
            if (
              hintChild &&
              hintChild.textContent.trim() === anchor.text
            ) {
              matchIndex = anchor.index;
            } else {
              for (let i = 0; i < doc.childCount; i++) {
                if (doc.child(i).textContent.trim() === anchor.text) {
                  matchIndex = i;
                  break;
                }
              }
            }

            if (matchIndex >= 0) {
              let offset = 0;
              for (let i = 0; i < matchIndex; i++) {
                offset += doc.child(i).nodeSize;
              }
              const matchPos = offset;
              const matchSize = doc.child(matchIndex).nodeSize;
              editor
                .chain()
                .insertContentAt(
                  { from: matchPos, to: matchPos + matchSize },
                  nodes,
                )
                .run();
              sourceBlockAnchorsRef.current.set(sourceId, {
                index: matchIndex,
                text: nextText,
              });
              replacedInPlace = true;
            }
          }
        }

        if (!replacedInPlace) {
          const isOnlyEmptyPara =
            doc.childCount === 1 &&
            doc.firstChild?.type.name === "paragraph" &&
            doc.firstChild.content.size === 0;
          if (isOnlyEmptyPara) {
            editor.chain().setContent({ type: "doc", content: nodes }).run();
            if (sourceId && nodes.length === 1) {
              sourceBlockAnchorsRef.current.set(sourceId, {
                index: 0,
                text: nextText,
              });
            }
          } else {
            const matchesAnchorText = (childText: string, needle: string) => {
              if (!childText || !needle) return false;
              if (childText === needle) return true;
              if (needle.length >= 8 && childText.includes(needle)) return true;
              if (childText.length >= 8 && needle.includes(childText)) return true;
              return false;
            };

            let targetIndex = -1;
            let insertAtPos = doc.content.size;

            // 1. 优先找源文档中位于当前选区之后的第一个已剪摘块，插在它前面（即 A、B 中间）
            const afterTexts = options?.afterTexts || [];
            for (const needle of afterTexts) {
              for (let i = 0; i < doc.childCount; i++) {
                if (matchesAnchorText(doc.child(i).textContent.trim(), needle)) {
                  targetIndex = i;
                  let off = 0;
                  for (let k = 0; k < i; k++) off += doc.child(k).nodeSize;
                  insertAtPos = off;
                  insertedInMiddle = true;
                  break;
                }
              }
              if (insertedInMiddle) break;
            }

            // 2. 若后方未命中，再找位于当前选区之前的最近已剪摘块，插在它紧后面
            if (!insertedInMiddle) {
              const beforeTexts = options?.beforeTexts || [];
              for (const needle of beforeTexts) {
                for (let i = doc.childCount - 1; i >= 0; i--) {
                  if (matchesAnchorText(doc.child(i).textContent.trim(), needle)) {
                    targetIndex = i + 1;
                    let off = 0;
                    for (let k = 0; k <= i; k++) off += doc.child(k).nodeSize;
                    insertAtPos = off;
                    insertedInMiddle = i < doc.childCount - 1;
                    break;
                  }
                }
                if (targetIndex >= 0) break;
              }
            }

            if (targetIndex < 0) {
              targetIndex = doc.childCount;
            }
            editor.chain().insertContentAt(insertAtPos, nodes).run();
            if (sourceId && nodes.length === 1) {
              sourceBlockAnchorsRef.current.set(sourceId, {
                index: targetIndex,
                text: nextText,
              });
            }
          }
        }

        try {
          const encoded = encodeDocument(editor.getJSON());
          latestRef.current = encoded;
          if (!persistedRef.current) {
            if (timerRef.current !== null) {
              window.clearTimeout(timerRef.current);
              timerRef.current = null;
            }
            void persistNow(encoded);
          } else {
            scheduleSave(encoded);
          }
        } catch {
          /* ignore */
        }
        if (!replacedInPlace && !insertedInMiddle) {
          requestAnimationFrame(() => {
            const el = bodyScrollRef.current;
            if (el) {
              el.scrollTo?.({ top: el.scrollHeight, behavior: "smooth" });
            }
          });
        }
      },
      removeBySourceBlockId: (sourceBlockId: string): boolean => {
        if (!editor || editor.isDestroyed) return false;
        const anchor = sourceBlockAnchorsRef.current.get(sourceBlockId);
        if (!anchor) return false;
        const doc = editor.state.doc;
        let matchIndex = -1;
        const hintChild =
          anchor.index >= 0 && anchor.index < doc.childCount
            ? doc.child(anchor.index)
            : null;
        if (hintChild && hintChild.textContent.trim() === anchor.text) {
          matchIndex = anchor.index;
        } else {
          for (let i = 0; i < doc.childCount; i++) {
            if (doc.child(i).textContent.trim() === anchor.text) {
              matchIndex = i;
              break;
            }
          }
        }
        sourceBlockAnchorsRef.current.delete(sourceBlockId);
        if (matchIndex < 0) return false;
        let offset = 0;
        for (let i = 0; i < matchIndex; i++) {
          offset += doc.child(i).nodeSize;
        }
        const matchSize = doc.child(matchIndex).nodeSize;
        if (doc.childCount <= 1) {
          editor
            .chain()
            .setContent({ type: "doc", content: [{ type: "paragraph" }] })
            .run();
        } else {
          editor
            .chain()
            .deleteRange({ from: offset, to: offset + matchSize })
            .run();
        }
        return true;
      },
      flushSave,
    }),
    [editor, flushSave, scheduleSave],
  );

  return (
    <aside
      className="qj-highlight-margin-panel qj-clip-compose-panel"
      style={{ width }}
      aria-label="剪摘成文面板"
    >
      <div className="qj-highlight-margin-head" ref={menuRef}>
        <span
          className="qj-highlight-margin-title"
          title={`${targetPath}（专属剪摘工作台 · 标题已锁定）`}
        >
          <Scissors size={13} className="tree-clip-icon" />
          <span className="qj-clip-target-name">{targetTitle}</span>
          <em>{clipCount}</em>
        </span>
        <div className="qj-clip-head-actions">
          <span className="qj-clip-save-state">
            {copiedFeedback ? "已复制" : saveLabel}
          </span>
          <div className="qj-clip-more-wrap">
            <button
              type="button"
              className={
                "qj-highlight-margin-close" + (menuOpen ? " is-active" : "")
              }
              title="剪摘操作（复制全文 / 另存为正式笔记 / 清空重剪）"
              aria-label="剪摘更多操作"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <MoreHorizontal size={14} />
            </button>
            {menuOpen && (
              <div className="qj-clip-switcher-menu is-right" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="qj-clip-switcher-item"
                  onClick={() => {
                    if (!editor || editor.isDestroyed) return;
                    const text = editor
                      .getText({ blockSeparator: "\n\n" })
                      .trim();
                    if (text && navigator.clipboard?.writeText) {
                      void navigator.clipboard.writeText(text);
                      setCopiedFeedback(true);
                      window.setTimeout(() => setCopiedFeedback(false), 1500);
                    }
                    setMenuOpen(false);
                  }}
                >
                  <span className="qj-clip-menu-row">
                    <Copy size={13} />
                    <span>复制全文</span>
                  </span>
                </button>
                {onSaveAsFormalNote && (
                  <button
                    type="button"
                    role="menuitem"
                    className="qj-clip-switcher-item"
                    onClick={() => {
                      setMenuOpen(false);
                      void flushSave().then(() =>
                        onSaveAsFormalNote(latestRef.current),
                      );
                    }}
                  >
                    <span className="qj-clip-menu-row">
                      <FilePlus2 size={13} />
                      <span>另存为正式笔记</span>
                    </span>
                  </button>
                )}
                <div className="qj-clip-switcher-sep" />
                {!confirmClear ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="qj-clip-switcher-item is-danger"
                    onClick={() => setConfirmClear(true)}
                  >
                    <span className="qj-clip-menu-row">
                      <RotateCcw size={13} />
                      <span>清空重剪</span>
                    </span>
                  </button>
                ) : (
                  <div className="qj-clip-clear-confirm">
                    <span>清空右侧内容并清除左侧标记？</span>
                    <div className="qj-clip-clear-confirm-actions">
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="is-danger"
                        onClick={() => {
                          setMenuOpen(false);
                          setConfirmClear(false);
                          sourceBlockAnchorsRef.current.clear();
                          if (editor && !editor.isDestroyed) {
                            editor
                              .chain()
                              .setContent({
                                type: "doc",
                                content: [{ type: "paragraph" }],
                              })
                              .run();
                          }
                          const emptyEncoded = encodeDocument({
                            type: "doc",
                            content: [{ type: "paragraph" }],
                          });
                          latestRef.current = emptyEncoded;
                          void persistNow(emptyEncoded);
                          onClearAllClips?.();
                        }}
                      >
                        确认清空
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="qj-margin-digest-btn"
            disabled={!persisted && saveLabel === "未生成"}
            title={
              !persisted && saveLabel === "未生成"
                ? "请先在左侧选词或直接输入内容"
                : "保存并打开这篇专属剪摘笔记"
            }
            onClick={() => {
              void flushSave().then(() => {
                if (persistedRef.current) onOpenTarget();
              });
            }}
          >
            <ExternalLink size={12} />
            <span>打开</span>
          </button>
          <button
            type="button"
            className="qj-highlight-margin-close"
            title={
              !persisted && saveLabel === "未生成"
                ? "退出剪摘模式（未生成新文件）"
                : "退出剪摘模式（已自动保存）"
            }
            onClick={() => {
              void flushSave().then(() => onClose());
            }}
          >
            <X size={13} />
          </button>
        </div>
      </div>
      <div
        ref={bodyScrollRef}
        className="qj-highlight-margin-body qj-clip-compose-body"
        onClick={(e) => {
          if (e.target === bodyScrollRef.current && editor && !editor.isDestroyed) {
            editor.chain().focus("end").run();
          }
        }}
      >
        <EditorContent editor={editor} />
      </div>
    </aside>
  );
});
