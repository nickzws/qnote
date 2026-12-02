import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import { invoke } from "@tauri-apps/api/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import {
  ArrowLeft,
  Check,
  Columns2,
  Eye,
  EyeOff,
  Filter,
  Highlighter,
  ListTree,
  Lock,
  RotateCcw,
  Sparkles,
  Unlock,
  X,
} from "lucide-react";
import { Callout } from "./Callout";
import { scrollElementToTop } from "./scrollToTop";
import { BlockStyle } from "./extensions/BlockStyle";
import { Highlight } from "./extensions/Highlight";
import { mathFormula } from "./extensions/MathFormula";
import {
  MemoryTape,
  countMemoryTapes,
  revealNextTapeInContainer,
} from "./extensions/MemoryTape";
import { useTapeSettings } from "./tapeSettings";
import { TapeToolbar } from "./components/TapeToolbar";
import { TapeQuickMenu } from "./components/TapeQuickMenu";
import { QingjiCodeBlock } from "./extensions/QingjiCodeBlock";
import { Underline } from "./extensions/Underline";
import type { QAItem } from "./folderDirectory";
import {
  extractHighlightsFromAnswer,
  matchHighlightTier,
} from "./highlights";
import { decodeDocument, encodeDocument } from "./model";
import {
  loadRecitationProgress,
  saveRecitationProgress,
} from "./recitation";
import {
  advanceOrCompleteReviewItem,
  scheduleItemForReview,
} from "./reviewSchedule";
import { readNote, writeAndroidNote } from "./storage";
import { SelectionToolbar } from "./components/SelectionToolbar";
import { BlockControls } from "./components/BlockMenu";
import { SeamlessAutoTextarea } from "./components/SeamlessAutoTextarea";
import { SidebarExpandButton } from "./components/SidebarExpandButton";
import { toggleZoomOnDoubleClick } from "./windowZoom";
import { registerEditorContextActions } from "./contextMenuGuard";
import {
  buildSelectionMarkContextActions,
  countEditorHighlightAndUnderline,
} from "./editorContextActions";
import {
  handleAndroidBeforeInputMarkdown,
  handleSmartMarkdownPaste,
} from "./markdownPaste";

type Props = {
  root: string;
  folder: string;
  folderTitle: string;
  items: QAItem[];
  initialIndex?: number;
  android?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onHighlightSplitChange?: (splitOpen: boolean) => void;
  onExit: () => void;
};

function looksLikeRawMarkdown(text: string): boolean {
  return /(^|\n)\s*(#{1,4}\s+|[-*+]\s+|\d+\.\s+|>\s+|```)/.test(text) || /\*\*[^*]+\*\*/.test(text);
}

function hasStructuredNodes(content: QAItem["answerContent"]): boolean {
  if (!Array.isArray(content)) return false;
  return content.some((n) => n.type !== "paragraph");
}

function ReciteAnswerView({
  item,
  editLocked,
  containerRef,
  onEditorReady,
  onSaveAnswerBlocks,
}: {
  item: QAItem;
  editLocked: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  onEditorReady?: (editor: Editor | null) => void;
  onSaveAnswerBlocks?: (blocks: JSONContent[]) => void;
}) {
  const [fallbackPlain, setFallbackPlain] = useState(false);
  const syncingRef = useRef(false);
  const editorRef = useRef<Editor | null>(null);
  const onSaveRef = useRef(onSaveAnswerBlocks);
  onSaveRef.current = onSaveAnswerBlocks;
  const saveTimerRef = useRef<number | null>(null);

  const useMarkdown =
    item.answerFormat === "md" ||
    (!hasStructuredNodes(item.answerContent) && looksLikeRawMarkdown(item.answer)) ||
    !Array.isArray(item.answerContent) ||
    item.answerContent.length === 0;

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4] },
          codeBlock: false,
        }),
        QingjiCodeBlock,
        TextStyle,
        Color,
        FontSize,
        FontFamily,
        Highlight,
        Underline,
        MemoryTape,
        BlockStyle,
        TaskList,
        TaskItem.configure({ nested: true }),
        Table,
        TableRow,
        TableHeader,
        TableCell,
        Callout,
        mathFormula(),
        Markdown,
      ],
      editable: !editLocked,
      content: useMarkdown
        ? item.answer
        : { type: "doc", content: item.answerContent },
      ...(useMarkdown ? { contentType: "markdown" as const } : {}),
      onUpdate: ({ editor: ed }) => {
        if (syncingRef.current) return;
        const json = ed.getJSON();
        const blocks =
          Array.isArray(json.content) && json.content.length > 0
            ? json.content
            : [{ type: "paragraph" }];
        if (saveTimerRef.current !== null) {
          window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(() => {
          onSaveRef.current?.(blocks);
        }, 350);
      },
      onContentError: ({ editor: ed }) => {
        try {
          ed.commands.setContent(item.answer, {
            contentType: "markdown",
            emitUpdate: false,
          });
        } catch {
          setFallbackPlain(true);
        }
      },
      editorProps: {
        attributes: {
          class: "prose recite-prose",
        },
        handleDOMEvents: {
          beforeinput: (_view, event) => {
            if (!(event instanceof InputEvent)) return false;
            return handleAndroidBeforeInputMarkdown(editorRef.current, event);
          },
        },
        handlePaste: (_view, event) => {
          return handleSmartMarkdownPaste(editorRef.current, event);
        },
      },
    },
    [item.id, useMarkdown],
  );

  editorRef.current = editor;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let dom: HTMLElement | null = null;
    try {
      dom = editor.view.dom as HTMLElement;
    } catch {
      dom = null;
    }
    if (!dom) return;
    return registerEditorContextActions(dom, () =>
      buildSelectionMarkContextActions(editor, { canHighlight: true }),
    );
  }, [editor]);

  useEffect(() => {
    onEditorReady?.(editor ?? null);
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      onEditorReady?.(null);
    };
  }, [editor, onEditorReady]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!editLocked, false);
  }, [editor, editLocked]);

  useEffect(() => {
    setFallbackPlain(false);
    if (!editor) return;
    syncingRef.current = true;
    try {
      if (useMarkdown) {
        editor.commands.setContent(item.answer, {
          contentType: "markdown",
          emitUpdate: false,
        });
      } else if (item.answerContent) {
        editor.commands.setContent(
          { type: "doc", content: item.answerContent },
          { emitUpdate: false },
        );
      }
    } catch {
      try {
        editor.commands.setContent(item.answer, {
          contentType: "markdown",
          emitUpdate: false,
        });
      } catch {
        setFallbackPlain(true);
      }
    } finally {
      syncingRef.current = false;
    }
  }, [editor, item.id, useMarkdown]);

  const tapeSettings = useTapeSettings();
  return (
    <div
      ref={containerRef}
      className="recite-answer"
      data-tape-hover={tapeSettings.hover}
      data-tape-click={tapeSettings.click}
      data-hl-mask={tapeSettings.highlightMask}
      data-ul-mask={tapeSettings.underlineMask}
    >
      {fallbackPlain ? (
        <div className="recite-plain-fallback">{item.answer}</div>
      ) : (
        <>
          <EditorContent editor={editor} />
          {editor && <TapeQuickMenu editor={editor} />}
          {editor && (
            <>
              <BlockControls
                editor={editor}
                containerRef={containerRef}
                editable={true}
              />
              <SelectionToolbar
                editor={editor}
                editable={true}
                isQingji={true}
                highlightOnly={editLocked}
                reciteMode={true}
                onOpenLink={() => {}}
                formulaOpen={false}
                formulaLatex=""
                onFormulaLatexChange={() => {}}
                onOpenFormula={() => {}}
                onApplyFormula={() => {}}
                onCloseFormula={() => {}}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}

export function RecitationPane({
  root,
  folder,
  folderTitle,
  items,
  initialIndex = 0,
  android = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  onHighlightSplitChange,
  onExit,
}: Props) {
  const [onlyUnmastered, setOnlyUnmastered] = useState(false);
  const [editLocked, setEditLocked] = useState(true);
  const [answerEditor, setAnswerEditor] = useState<Editor | null>(null);
  const [answerTapeCount, setAnswerTapeCount] = useState(0);
  const [answerHighlightCount, setAnswerHighlightCount] = useState(0);
  const [answerUnderlineCount, setAnswerUnderlineCount] = useState(0);
  const [localQuestions, setLocalQuestions] = useState<Record<string, string>>(
    {},
  );
  const [questionDraft, setQuestionDraft] = useState("");
  const [highlightViewMode, setHighlightViewMode] = useState<
    "full" | "split" | "only"
  >("full");
  const highlightOnly = highlightViewMode === "only";
  const highlightSplit = highlightViewMode === "split";
  const [mastered, setMastered] = useState<Set<string>>(() => {
    const saved = loadRecitationProgress(root, folder);
    return new Set(saved.masteredIds);
  });
  const [activeHeading, setActiveHeading] = useState<string | null>(null);
  const answerContainerRef = useRef<HTMLDivElement>(null);
  const highlightListRef = useRef<HTMLDivElement>(null);

  const activeItems = useMemo(
    () => (onlyUnmastered ? items.filter((i) => !mastered.has(i.id)) : items),
    [items, onlyUnmastered, mastered],
  );

  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)),
  );
  const [revealed, setRevealed] = useState(false);

  const safeIndex =
    activeItems.length > 0 ? Math.min(index, activeItems.length - 1) : 0;
  const current = activeItems[safeIndex];

  useEffect(() => {
    if (!answerEditor || answerEditor.isDestroyed) {
      setAnswerTapeCount(0);
      setAnswerHighlightCount(0);
      setAnswerUnderlineCount(0);
      return;
    }
    const refresh = () => {
      setAnswerTapeCount(countMemoryTapes(answerEditor));
      const { highlightCount, underlineCount } =
        countEditorHighlightAndUnderline(answerEditor);
      setAnswerHighlightCount(highlightCount);
      setAnswerUnderlineCount(underlineCount);
    };
    refresh();
    answerEditor.on("update", refresh);
    return () => {
      answerEditor.off("update", refresh);
    };
  }, [answerEditor, current?.id]);

  useEffect(() => {
    if (!current) return;
    setQuestionDraft(localQuestions[current.id] ?? current.question);
  }, [current?.id, current?.question, localQuestions]);

  // 将背诵模式下的问题/答案修改（含高亮、划线、记忆胶带）写回原 .qn 笔记
  const persistQaPatch = useCallback(
    async (
      targetItem: QAItem,
      patch: { question?: string; answerBlocks?: JSONContent[] },
    ) => {
      if (!targetItem.notePath || !targetItem.notePath.endsWith(".qn")) return;
      try {
        const data = await readNote(android, root, targetItem.notePath);
        const doc = decodeDocument(data.content);
        const targetQuestion = (
          localQuestions[targetItem.id] ?? targetItem.question
        ).trim();
        let updated = false;
        const walk = (nodes: JSONContent[] | undefined): JSONContent[] | undefined => {
          if (!Array.isArray(nodes)) return nodes;
          return nodes.map((node) => {
            if (
              !updated &&
              node.type === "qaBlock" &&
              String(node.attrs?.question || "").trim() === targetQuestion
            ) {
              updated = true;
              return {
                ...node,
                attrs: {
                  ...node.attrs,
                  ...(patch.question !== undefined
                    ? { question: patch.question }
                    : {}),
                },
                content: patch.answerBlocks ?? node.content,
              };
            }
            if (Array.isArray(node.content)) {
              return { ...node, content: walk(node.content) };
            }
            return node;
          });
        };
        const nextContent = {
          ...doc.content,
          content: walk(doc.content.content) || doc.content.content,
        };
        if (!updated) return;
        const encoded = encodeDocument(nextContent, doc);
        let nextRevision = data.revision;
        if (android) {
          await writeAndroidNote(root, targetItem.notePath, encoded);
        } else {
          nextRevision = await invoke<string>("save_note", {
            root,
            path: targetItem.notePath,
            content: encoded,
            expectedRevision: data.revision,
          });
        }
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("qingji:local-note-saved", {
              detail: {
                root,
                path: targetItem.notePath,
                content: encoded,
                revision: nextRevision,
              },
            }),
          );
        }
      } catch {
        /* 静默容错，不打断背诵流程 */
      }
    },
    [android, root, localQuestions],
  );

  const highlightSummary = useMemo(
    () =>
      current
        ? extractHighlightsFromAnswer(current)
        : {
            totalCount: 0,
            hiddenParagraphCount: 0,
            groups: [],
            headingCounts: {},
            headingPosCounts: {},
          },
    [current],
  );

  const highlightColorStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of highlightSummary.groups) {
      for (const item of g.items) {
        map.set(item.color, (map.get(item.color) || 0) + 1);
      }
    }
    return Array.from(map.entries()).map(([color, count]) => ({
      color,
      count,
    }));
  }, [highlightSummary]);

  useEffect(() => {
    onHighlightSplitChange?.(highlightSplit && revealed);
    return () => {
      onHighlightSplitChange?.(false);
    };
  }, [highlightSplit, revealed, onHighlightSplitChange]);

  const persist = useCallback(
    (nextMastered: Set<string>, nextIndex: number) => {
      saveRecitationProgress(root, folder, {
        masteredIds: Array.from(nextMastered),
        lastIndex: nextIndex,
        lastNoteName: items[nextIndex]?.noteName,
        updatedAt: Date.now(),
      });
    },
    [root, folder, items],
  );

  const goNext = useCallback(
    (nextMastered: Set<string>, removedCurrent: boolean) => {
      const nextLen = onlyUnmastered
        ? items.filter((i) => !nextMastered.has(i.id)).length
        : items.length;
      if (nextLen === 0) {
        setIndex(0);
        setRevealed(false);
        setActiveHeading(null);
        persist(nextMastered, 0);
        return;
      }
      const nextIndex = removedCurrent
        ? Math.min(safeIndex, nextLen - 1)
        : safeIndex + 1 < nextLen
          ? safeIndex + 1
          : 0;
      setIndex(nextIndex);
      setRevealed(false);
      setActiveHeading(null);
      persist(nextMastered, nextIndex);
    },
    [onlyUnmastered, items, safeIndex, persist],
  );

  const markMastered = useCallback(() => {
    if (!current) return;
    advanceOrCompleteReviewItem(root, current.id);
    const next = new Set(mastered);
    next.add(current.id);
    setMastered(next);
    goNext(next, onlyUnmastered);
  }, [current, root, mastered, goNext, onlyUnmastered]);

  const markReview = useCallback(() => {
    if (!current) return;
    scheduleItemForReview(root, {
      id: current.id,
      notePath: current.notePath,
      noteName: current.noteName,
      folder,
      question: localQuestions[current.id] ?? current.question,
    });
    const next = new Set(mastered);
    next.delete(current.id);
    setMastered(next);
    goNext(next, false);
  }, [current, root, folder, localQuestions, mastered, goNext]);

  const resetProgress = () => {
    const empty = new Set<string>();
    setMastered(empty);
    setOnlyUnmastered(false);
    setIndex(0);
    setRevealed(false);
    setActiveHeading(null);
    persist(empty, 0);
  };

  const scrollToAnswerHeading = (headingText: string) => {
    setActiveHeading(headingText);
    if (highlightOnly) {
      const container = highlightListRef.current;
      if (container) {
        const groups = container.querySelectorAll("[data-section-title]");
        for (const el of Array.from(groups)) {
          if (
            (el.getAttribute("data-section-title") || "").trim() ===
            headingText.trim()
          ) {
            scrollElementToTop(el, 16);
            break;
          }
        }
      }
      return;
    }
    const rootEl = answerContainerRef.current;
    if (!rootEl) return;
    const els = rootEl.querySelectorAll("h1, h2, h3, h4");
    for (const el of Array.from(els)) {
      if ((el.textContent || "").trim() === headingText.trim()) {
        scrollElementToTop(el, 16);
        break;
      }
    }
  };

  const locateInFullAnswer = (sectionTitle: string) => {
    setHighlightViewMode("full");
    setActiveHeading(sectionTitle);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const rootEl = answerContainerRef.current;
        if (!rootEl) return;
        const els = rootEl.querySelectorAll("h1, h2, h3, h4");
        for (const el of Array.from(els)) {
          if ((el.textContent || "").trim() === sectionTitle.trim()) {
            scrollElementToTop(el, 16);
            break;
          }
        }
      });
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable='true']")) {
        if (e.key === "Escape") {
          (target as HTMLElement).blur();
        }
        return;
      }
      if (e.key === "Escape") {
        onExit();
      } else if (e.key === " " && current) {
        if (!revealed) {
          e.preventDefault();
          setRevealed(true);
        } else if (revealNextTapeInContainer(answerContainerRef.current)) {
          e.preventDefault();
        }
      } else if (revealed && e.key === "1") {
        e.preventDefault();
        markReview();
      } else if (revealed && e.key === "2") {
        e.preventDefault();
        markMastered();
      } else if (e.key === "ArrowLeft" && safeIndex > 0) {
        setIndex(safeIndex - 1);
        setRevealed(false);
        setActiveHeading(null);
      } else if (e.key === "ArrowRight" && safeIndex + 1 < activeItems.length) {
        setIndex(safeIndex + 1);
        setRevealed(false);
        setActiveHeading(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    revealed,
    current,
    safeIndex,
    activeItems.length,
    markMastered,
    markReview,
    onExit,
  ]);

  const validIds = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const masteredCount = Array.from(mastered).filter((id) =>
    validIds.has(id),
  ).length;
  const pct =
    items.length > 0 ? Math.round((masteredCount / items.length) * 100) : 0;

  return (
    <main className="workspace-card">
      <div
        className="document-bar"
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="document-location">
          {sidebarCollapsed && onToggleSidebar && (
            <SidebarExpandButton onClick={onToggleSidebar} />
          )}
          <span>{folderTitle} · 背诵模式</span>
        </div>
        <div className="actions">
          {current && (
            <button
              type="button"
              className={"recite-lock-btn" + (editLocked ? " is-locked" : " is-unlocked")}
              title={
                editLocked
                  ? "已锁定编辑（仅可高亮、划线与贴胶带），点击解锁编辑"
                  : "已解锁（可直接编辑问题与答案），点击重新锁定"
              }
              aria-label={editLocked ? "解锁编辑" : "锁定编辑"}
              onClick={() => setEditLocked((v) => !v)}
            >
              {editLocked ? <Lock size={14} /> : <Unlock size={14} />}
              <span>{editLocked ? "已锁定" : "编辑中"}</span>
            </button>
          )}
          {current && revealed && answerEditor && (
            <TapeToolbar
              editor={answerEditor}
              count={answerTapeCount}
              highlightCount={answerHighlightCount}
              underlineCount={answerUnderlineCount}
              onChanged={setAnswerTapeCount}
            />
          )}
          {current && (
            <div
              className="qj-highlight-toggle"
              role="group"
              aria-label="答案显示模式"
            >
              <button
                type="button"
                className={highlightViewMode === "full" ? "active" : ""}
                onClick={() => setHighlightViewMode("full")}
              >
                全文
              </button>
              <button
                type="button"
                className={
                  "qj-highlight-split-btn " +
                  (highlightSplit ? "active highlight-active" : "")
                }
                title="左全文 + 右高亮对照边栏（自动收起左侧文件树）"
                onClick={() => {
                  setHighlightViewMode((m) => (m === "split" ? "full" : "split"));
                  if (!revealed) setRevealed(true);
                }}
              >
                <Columns2 size={12} />
                <span>高亮对照</span>
              </button>
              <button
                type="button"
                className={highlightOnly ? "active highlight-active" : ""}
                onClick={() => {
                  setHighlightViewMode("only");
                  if (!revealed) setRevealed(true);
                }}
              >
                <Highlighter size={12} />
                <span>
                  仅看高亮
                  {highlightSummary.totalCount > 0
                    ? ` ${highlightSummary.totalCount}`
                    : ""}
                </span>
              </button>
            </div>
          )}
          <button
            type="button"
            className={onlyUnmastered ? "accent-btn" : ""}
            onClick={() => {
              setOnlyUnmastered((v) => !v);
              setIndex(0);
              setRevealed(false);
              setActiveHeading(null);
            }}
          >
            <Filter size={13} />
            {onlyUnmastered ? "仅未掌握（已开）" : "只看未掌握"}
          </button>
          {masteredCount > 0 && (
            <button type="button" onClick={resetProgress}>
              <RotateCcw size={13} />
              重置进度
            </button>
          )}
          <button type="button" onClick={onExit}>
            <ArrowLeft size={13} />
            退出背诵
          </button>
        </div>
      </div>

      <div className="recite-layout">
        <aside className="recite-outline" aria-label="背诵目录">
          <div className="recite-outline-section">
            <div className="recite-outline-head">
              <ListTree size={14} />
              <span>答案目录</span>
            </div>
            {!current ? (
              <p className="recite-outline-empty">暂无题目</p>
            ) : !revealed ? (
              <p className="recite-outline-empty">展开答案后显示目录层级</p>
            ) : highlightOnly ? (
              <>
                <div className="qj-highlight-filter-pill">
                  <Highlighter size={12} />
                  <span>
                    仅显示含高亮章节（{highlightSummary.groups.length}）
                  </span>
                </div>
                {highlightSummary.groups.length > 0 ? (
                  <div className="recite-outline-list">
                    {highlightSummary.groups.map((g, i) => (
                      <button
                        key={`${g.sectionKey}-${i}`}
                        type="button"
                        className={
                          "recite-outline-item qj-outline-hl-row level-" +
                          Math.max(1, g.headingLevel || 1) +
                          (activeHeading === g.sectionTitle ? " active" : "")
                        }
                        onClick={() => scrollToAnswerHeading(g.sectionTitle)}
                      >
                        <span className="qj-outline-hl-title">
                          {g.sectionTitle}
                        </span>
                        <span className="qj-outline-hl-badge">
                          {g.items.length}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="recite-outline-empty">当前答案暂无高亮章节</p>
                )}
              </>
            ) : current.answerHeadings.length > 0 ? (
              <div className="recite-outline-list">
                {current.answerHeadings.map((h, i) => (
                  <button
                    key={`${h.text}-${i}`}
                    type="button"
                    className={
                      "recite-outline-item level-" +
                      h.level +
                      (activeHeading === h.text ? " active" : "")
                    }
                    onClick={() => scrollToAnswerHeading(h.text)}
                  >
                    {h.text}
                  </button>
                ))}
              </div>
            ) : (
              <p className="recite-outline-empty">当前答案未包含标题层级</p>
            )}
          </div>

          {activeItems.length > 1 && (
            <div className="recite-outline-section recite-q-nav">
              <div className="recite-outline-head">
                <span>本组题目（{activeItems.length}）</span>
              </div>
              <div className="recite-outline-list">
                {activeItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    className={
                      "recite-outline-item " +
                      (idx === safeIndex ? "active" : "")
                    }
                    onClick={() => {
                      setIndex(idx);
                      setRevealed(false);
                      setActiveHeading(null);
                    }}
                  >
                    <span className="recite-q-idx">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span className="recite-q-title">{item.question}</span>
                    {mastered.has(item.id) && (
                      <Check size={12} className="recite-q-check" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        <div className="recite-main">
          <div className="recite-progress-row">
            <span>
              第 {activeItems.length > 0 ? safeIndex + 1 : 0} /{" "}
              {activeItems.length} 题
            </span>
            <div className="recite-progress-bar">
              <div
                className="recite-progress-fill"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span>
              已掌握 {masteredCount} / {items.length}（{pct}%）
            </span>
          </div>

          {current ? (
            <>
              <section className="recite-card">
                <div>
                  <div className="recite-source">
                    {current.noteName}
                    {mastered.has(current.id) ? " · 已掌握" : ""}
                  </div>
                  {editLocked ? (
                    <h2 className="recite-question">
                      {localQuestions[current.id] ?? current.question}
                    </h2>
                  ) : (
                    <SeamlessAutoTextarea
                      className="recite-question-input"
                      value={questionDraft}
                      aria-label="编辑当前问题"
                      placeholder="输入问题内容…"
                      onChange={(e) => setQuestionDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={() => {
                        const trimmed = questionDraft.trim();
                        if (
                          trimmed &&
                          trimmed !==
                            (localQuestions[current.id] ?? current.question)
                        ) {
                          void persistQaPatch(current, { question: trimmed });
                          setLocalQuestions((prev) => ({
                            ...prev,
                            [current.id]: trimmed,
                          }));
                        }
                      }}
                    />
                  )}
                </div>

                {revealed ? (
                  highlightOnly ? (
                    <div
                      ref={highlightListRef}
                      className="qj-highlight-summary"
                    >
                      <div className="qj-highlight-banner">
                        <div className="qj-highlight-banner-left">
                          <Highlighter size={14} />
                          <span>
                            {highlightSummary.totalCount > 0
                              ? `已汇总 ${highlightSummary.totalCount} 处高亮重点，自动隐藏 ${highlightSummary.hiddenParagraphCount} 段非高亮正文`
                              : "当前答案暂无高亮重点"}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="qj-highlight-banner-action"
                          onClick={() => setHighlightViewMode("full")}
                        >
                          展开全文
                        </button>
                      </div>
                      {highlightSummary.groups.length > 0 ? (
                        <div className="qj-highlight-groups">
                          {highlightSummary.groups.map((group) => (
                            <section
                              key={group.sectionKey}
                              className="qj-highlight-group"
                              data-section-title={group.sectionTitle}
                            >
                              <div className="qj-highlight-group-head">
                                <span className="qj-highlight-group-title">
                                  {group.sectionPath}
                                </span>
                                <button
                                  type="button"
                                  className="qj-highlight-locate-btn"
                                  onClick={() =>
                                    locateInFullAnswer(group.sectionTitle)
                                  }
                                >
                                  定位原文
                                </button>
                              </div>
                              <div className="qj-highlight-cards">
                                {group.items.map((hl) => {
                                  const tier = matchHighlightTier(hl.color);
                                  return (
                                    <div
                                      key={hl.id}
                                      className="qj-highlight-card"
                                      style={{
                                        backgroundColor: hl.color,
                                        borderLeft: tier
                                          ? `3px solid ${tier.accent}`
                                          : undefined,
                                      }}
                                    >
                                      {tier && (
                                        <span
                                          className="qj-hl-tier-tag"
                                          style={{ color: tier.accent }}
                                        >
                                          {tier.label}
                                        </span>
                                      )}
                                      <span>{hl.text}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            </section>
                          ))}
                        </div>
                      ) : (
                        <p className="qj-highlight-empty">
                          在笔记中为重点句子添加荧光笔高亮后，背诵时即可一键聚焦复盘。
                        </p>
                      )}
                    </div>
                  ) : (
                    <ReciteAnswerView
                      key={current.id}
                      item={current}
                      editLocked={editLocked}
                      containerRef={answerContainerRef}
                      onEditorReady={setAnswerEditor}
                      onSaveAnswerBlocks={(blocks) =>
                        void persistQaPatch(current, { answerBlocks: blocks })
                      }
                    />
                  )
                ) : (
                  <p className="hint">想一想答案，按空格键或点击下方按钮翻面查看</p>
                )}
              </section>

              <div className="recite-actions">
                {!revealed ? (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => setRevealed(true)}
                  >
                    <Eye size={15} />
                    显示答案（空格）
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="recite-btn review"
                      onClick={markReview}
                    >
                      <RotateCcw size={14} /> 再巩固（1）
                    </button>
                    <button
                      type="button"
                      className="recite-btn mastered"
                      onClick={markMastered}
                    >
                      <Check size={14} /> 已掌握（2）
                    </button>
                  </>
                )}
              </div>
            </>
          ) : onlyUnmastered && items.length > 0 ? (
            <section className="recite-card recite-done">
              <Sparkles size={28} />
              <h2>太棒了，本组知识点已全部掌握！</h2>
              <p className="hint">
                共掌握 {masteredCount} / {items.length} 题，可以重置进度开启新一轮复习。
              </p>
              <div className="recite-actions">
                <button
                  type="button"
                  className="recite-btn"
                  onClick={() => setOnlyUnmastered(false)}
                >
                  查看全部题目
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={resetProgress}
                >
                  重置进度
                </button>
              </div>
            </section>
          ) : (
            <p className="hint">当前没有可背诵的知识点。</p>
          )}
        </div>
        {highlightSplit && revealed && current && (
          <aside className="qj-highlight-margin" aria-label="背诵高亮对照边栏">
            <div className="qj-highlight-margin-head">
              <div className="qj-highlight-margin-title">
                <Highlighter size={14} />
                <span>高亮摘录</span>
                <span className="qj-highlight-margin-count">
                  共 {highlightSummary.totalCount} 处
                </span>
              </div>
              <button
                type="button"
                className="qj-highlight-margin-close"
                title="关闭高亮对照边栏"
                aria-label="关闭高亮对照边栏"
                onClick={() => setHighlightViewMode("full")}
              >
                <X size={14} />
              </button>
            </div>

            {highlightColorStats.length > 0 && (
              <div className="qj-highlight-margin-stats">
                <div className="qj-highlight-color-dots">
                  {highlightColorStats.map(({ color, count }) => (
                    <span key={color} className="qj-highlight-color-stat">
                      <span
                        className="qj-highlight-color-dot"
                        style={{ backgroundColor: color }}
                      />
                      <span>{count}</span>
                    </span>
                  ))}
                </div>
                <span className="qj-highlight-sync-badge">实时同步</span>
              </div>
            )}

            <div className="qj-highlight-margin-list">
              {highlightSummary.groups.length > 0 ? (
                highlightSummary.groups.map((group) => (
                  <section
                    key={group.sectionKey}
                    className="qj-highlight-margin-group"
                  >
                    <div className="qj-highlight-margin-group-head">
                      <span>{group.sectionPath}</span>
                    </div>
                    <div className="qj-highlight-margin-cards">
                      {group.items.map((hl) => (
                        <button
                          key={hl.id}
                          type="button"
                          className="qj-highlight-margin-card"
                          onClick={() =>
                            scrollToAnswerHeading(group.sectionTitle)
                          }
                        >
                          <div
                            className="qj-highlight-margin-excerpt"
                            style={{ backgroundColor: hl.color }}
                          >
                            {hl.text}
                          </div>
                          <span className="qj-highlight-margin-locate">
                            定位
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ))
              ) : (
                <p className="qj-highlight-margin-empty">
                  当前答案暂无高亮重点；在笔记中划词标亮后可在此对照复盘。
                </p>
              )}
            </div>

            <div className="qj-highlight-margin-foot">
              点击任意条目定位到对应章节
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
