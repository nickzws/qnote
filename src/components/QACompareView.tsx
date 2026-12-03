import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { TaskList } from "@tiptap/extension-list";
import Code from "@tiptap/extension-code";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  ListTree,
  Pencil,
  Sparkles,
  X,
} from "lucide-react";
import { Callout } from "../Callout";
import { BlockStyle } from "../extensions/BlockStyle";
import { Highlight } from "../extensions/Highlight";
import { mathBlock, mathFormula } from "../extensions/MathFormula";
import {
  MemoryTape,
  countMemoryTapes,
  revealNextTapeInContainer,
} from "../extensions/MemoryTape";
import { useTapeSettings } from "../tapeSettings";
import { TapeToolbar } from "./TapeToolbar";
import { TapeQuickMenu } from "./TapeQuickMenu";
import { QNoteCodeBlock } from "../extensions/QNoteCodeBlock";
import { CodeHighlight } from "../extensions/CodeHighlight";
import { ToggleBlock } from "../extensions/ToggleBlock";
import { Underline } from "../extensions/Underline";
import { AnnotationMark, BlockAnnotation } from "../extensions/Annotation";
import { TabGroup, TabPanel } from "../extensions/TabGroup";
import { ColumnGroup, ColumnItem } from "../extensions/ColumnLayout";
import { StepsGroup, StepItem } from "../extensions/StepsBlock";
import { LinkBookmark } from "../extensions/LinkBookmark";
import { OutlineItem, OutlineList } from "../extensions/OutlineList";
import { TodoProgressBar } from "../extensions/TodoProgressBar";
import { TaskItemDates } from "../extensions/TaskItemDates";
import { ClipMark } from "../clipMark";
import { ImageGrid } from "../ImageGrid";
import { pageCards } from "../PageCards";
import { noteImage } from "../NoteImage";
import { renderQuestionInlineMarkdown } from "../QABlock";
import { SelectionToolbar } from "./SelectionToolbar";
import { BlockControls } from "./BlockMenu";
import { SeamlessAutoTextarea } from "./SeamlessAutoTextarea";
import { registerEditorContextActions } from "../contextMenuGuard";
import {
  buildSelectionMarkContextActions,
  countEditorHighlightAndUnderline,
} from "../editorContextActions";
import {
  handleAndroidBeforeInputMarkdown,
  handleSmartMarkdownPaste,
} from "../markdownPaste";

export type QACompareItem = {
  /** qaBlock 在父文档中的 ProseMirror pos */
  pos: number;
  ordinal: number;
  question: string;
  answerBlocks: JSONContent[];
};

type AnswerHeading = {
  index: number;
  level: number;
  title: string;
};

const LEFT_WIDTH_KEY = "qingji.qa-compare-left-width.v1";
const InlineCode = Code.extend({ excludes: "" });

function collectPlainText(node: JSONContent): string {
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectPlainText).join("");
}

function buildPlainFallbackBlocks(blocks: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (const block of blocks) {
    const text = collectPlainText(block).trim();
    if (text) {
      out.push({ type: "paragraph", content: [{ type: "text", text }] });
    }
  }
  return out.length > 0 ? out : [{ type: "paragraph" }];
}

function extractAnswerHeadings(blocks: JSONContent[]): AnswerHeading[] {
  const out: AnswerHeading[] = [];
  let idx = 0;
  const walk = (nodes: JSONContent[] | undefined) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (node.type === "heading") {
        const text = collectPlainText(node).trim() || "未命名小节";
        out.push({
          index: idx++,
          level: Math.max(1, Math.min(4, Number(node.attrs?.level) || 2)),
          title: text,
        });
      }
      if (Array.isArray(node.content)) {
        walk(node.content);
      }
    }
  };
  walk(blocks);
  return out;
}

export function QACompareView({
  root,
  notePath,
  android = false,
  readOnly = false,
  contentWidth = "standard",
  items,
  jumpTarget,
  onUpdateQuestion,
  onUpdateAnswer,
  onExit,
}: {
  root: string;
  notePath: string;
  android?: boolean;
  readOnly?: boolean;
  contentWidth?: "narrow" | "standard" | "wide";
  items: QACompareItem[];
  jumpTarget?: { pos: number; seq: number } | null;
  onUpdateQuestion?: (pos: number, nextQuestion: string) => void;
  onUpdateAnswer?: (pos: number, nextBlocks: JSONContent[]) => void;
  onExit: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [editingAnswer, setEditingAnswer] = useState(false);
  const [editingQuestionIdx, setEditingQuestionIdx] = useState<number | null>(null);
  const [questionDraft, setQuestionDraft] = useState("");
  const [tapeCount, setTapeCount] = useState(0);
  const [highlightCount, setHighlightCount] = useState(0);
  const [underlineCount, setUnderlineCount] = useState(0);
  const tapeSettings = useTapeSettings();
  const [tocCollapsed, setTocCollapsed] = useState(false);
  const [leftWidth, setLeftWidth] = useState<number | null>(() => {
    try {
      const raw = Number(localStorage.getItem(LEFT_WIDTH_KEY));
      if (Number.isFinite(raw) && raw >= 200 && raw <= 520) return raw;
    } catch {
      /* ignore */
    }
    return null;
  });

  const hostRef = useRef<HTMLDivElement>(null);
  const answerScrollRef = useRef<HTMLDivElement>(null);
  const answerInnerRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);

  const safeIndex =
    items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1);
  const activeItem = items[safeIndex] ?? null;

  const pinTopOnNextScrollRef = useRef(false);

  // 第一列目录点击某问题时，立即选中该题并将其置顶到第二列最上方，第三列同步显示该题答案
  useEffect(() => {
    if (!jumpTarget) return;
    const idx = items.findIndex((item) => item.pos === jumpTarget.pos);
    if (idx < 0) return;
    pinTopOnNextScrollRef.current = true;
    setActiveIndex(idx);
    // 若本来就在该题上，也要确保第二列把它滚到最顶上
    requestAnimationFrame(() => {
      const container = listScrollRef.current;
      const btn = container?.querySelector(
        `[data-qa-idx="${idx}"]`,
      ) as HTMLElement | null;
      if (container && btn) {
        container.scrollTo({
          top: Math.max(0, btn.offsetTop - 10),
          behavior: "smooth",
        });
      }
    });
  }, [jumpTarget, items]);

  // 切换题目时自动退出编辑态、答案滚动回顶部、左栏当前卡片滚入视野
  useEffect(() => {
    setEditingAnswer(false);
    setEditingQuestionIdx(null);
    answerScrollRef.current?.scrollTo({ top: 0 });
    const container = listScrollRef.current;
    const btn = container?.querySelector(
      `[data-qa-idx="${safeIndex}"]`,
    ) as HTMLElement | null;
    if (container && btn) {
      if (pinTopOnNextScrollRef.current) {
        pinTopOnNextScrollRef.current = false;
        container.scrollTo({
          top: Math.max(0, btn.offsetTop - 10),
          behavior: "smooth",
        });
      } else {
        btn.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }
  }, [safeIndex]);

  // 手感 1：键盘 ↑ / ↓ 切换问题（编辑答案时不拦截光标移动）
  useEffect(() => {
    if (items.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingAnswer) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest("input, textarea, [contenteditable='true']")
      ) {
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(items.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === " ") {
        // 空格键渐进式逐条揭开记忆胶带
        if (revealNextTapeInContainer(answerScrollRef.current)) {
          e.preventDefault();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        onExit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items.length, editingAnswer, onExit]);

  // 答案富文本编辑器（默认纯净预览态，支持一键切编辑并实时写回父文档）
  const activePosRef = useRef(activeItem?.pos ?? -1);
  activePosRef.current = activeItem?.pos ?? -1;
  const onUpdateAnswerRef = useRef(onUpdateAnswer);
  onUpdateAnswerRef.current = onUpdateAnswer;
  const syncingRef = useRef(false);
  const answerEditorRef = useRef<Editor | null>(null);

  const noteFolder = useMemo(() => {
    const idx = notePath.lastIndexOf("/");
    return idx >= 0 ? notePath.slice(0, idx) : "";
  }, [notePath]);

  const answerEditor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4] },
          codeBlock: false,
          code: false,
          underline: false,
          link: { openOnClick: false },
        }),
        InlineCode,
        QNoteCodeBlock,
        CodeHighlight,
        TextStyle,
        Color,
        FontSize,
        FontFamily,
        Highlight,
        Underline,
        MemoryTape,
        AnnotationMark,
        BlockAnnotation,
        ClipMark,
        BlockStyle,
        TaskList,
        TaskItemDates.configure({ nested: true }),
        OutlineList,
        OutlineItem,
        TableKit.configure({
          table: { resizable: false },
        }),
        Callout,
        ToggleBlock,
        TabGroup,
        TabPanel,
        ColumnGroup,
        ColumnItem,
        StepsGroup,
        StepItem,
        LinkBookmark,
        TodoProgressBar,
        ImageGrid,
        mathFormula(),
        mathBlock(),
        noteImage(root, notePath, android || readOnly),
        ...pageCards(root, noteFolder, android || readOnly, () => {}),
        Markdown,
      ],
      editable: editingAnswer && !readOnly,
      content: {
        type: "doc",
        content: [{ type: "paragraph" }],
      },
      onUpdate: ({ editor }) => {
        if (syncingRef.current || readOnly) return;
        const pos = activePosRef.current;
        if (pos < 0) return;
        const json = editor.getJSON();
        const blocks =
          Array.isArray(json.content) && json.content.length > 0
            ? json.content
            : [{ type: "paragraph" }];
        onUpdateAnswerRef.current?.(pos, blocks);
      },
      editorProps: {
        attributes: {
          class: "prose qj-qa-compare-prose",
          spellcheck: "false",
        },
        handleDOMEvents: {
          beforeinput: (_view, event) => {
            if (!(event instanceof InputEvent)) return false;
            return handleAndroidBeforeInputMarkdown(answerEditorRef.current, event);
          },
        },
        handlePaste: (_view, event) => {
          return handleSmartMarkdownPaste(answerEditorRef.current, event);
        },
      },
    },
    [root, notePath, android, readOnly],
  );

  answerEditorRef.current = answerEditor;

  useEffect(() => {
    if (!answerEditor || answerEditor.isDestroyed) {
      setTapeCount(0);
      setHighlightCount(0);
      setUnderlineCount(0);
      return;
    }
    const refresh = () => {
      setTapeCount(countMemoryTapes(answerEditor));
      const { highlightCount: hl, underlineCount: ul } =
        countEditorHighlightAndUnderline(answerEditor);
      setHighlightCount(hl);
      setUnderlineCount(ul);
    };
    refresh();
    answerEditor.on("update", refresh);
    return () => {
      answerEditor.off("update", refresh);
    };
  }, [answerEditor, activeItem?.pos, safeIndex]);

  useEffect(() => {
    if (!answerEditor || answerEditor.isDestroyed || readOnly) return;
    let dom: HTMLElement | null = null;
    try {
      dom = answerEditor.view.dom as HTMLElement;
    } catch {
      dom = null;
    }
    if (!dom) return;
    return registerEditorContextActions(dom, () =>
      buildSelectionMarkContextActions(answerEditor, {
        canHighlight: !readOnly,
        onChanged: () => setTapeCount(countMemoryTapes(answerEditor)),
      }),
    );
  }, [answerEditor, readOnly]);

  // 同步当前题目的答案内容到编辑器
  useEffect(() => {
    if (!answerEditor || answerEditor.isDestroyed || !activeItem) return;
    if (editingAnswer) return;
    const blocks =
      activeItem.answerBlocks.length > 0
        ? activeItem.answerBlocks
        : [{ type: "paragraph" }];
    syncingRef.current = true;
    try {
      let safeBlocks = blocks;
      try {
        answerEditor.schema.nodeFromJSON({
          type: "doc",
          content: blocks,
        });
      } catch {
        safeBlocks = buildPlainFallbackBlocks(blocks);
      }
      answerEditor.commands.setContent(
        {
          type: "doc",
          content: safeBlocks,
        },
        { emitUpdate: false },
      );
    } finally {
      syncingRef.current = false;
    }
  }, [answerEditor, activeItem, safeIndex, editingAnswer]);

  useEffect(() => {
    if (!answerEditor || answerEditor.isDestroyed) return;
    answerEditor.setEditable(editingAnswer && !readOnly, false);
    if (editingAnswer && !readOnly) {
      answerEditor.commands.focus("end");
    }
  }, [answerEditor, editingAnswer, readOnly]);

  const answerHeadings = useMemo(
    () => (activeItem ? extractAnswerHeadings(activeItem.answerBlocks) : []),
    [activeItem],
  );

  const jumpToAnswerHeading = useCallback((headingIdx: number) => {
    const container = answerScrollRef.current;
    if (!container) return;
    const headings = container.querySelectorAll(
      ".qj-qa-compare-prose h1, .qj-qa-compare-prose h2, .qj-qa-compare-prose h3, .qj-qa-compare-prose h4",
    );
    const target = headings[headingIdx];
    if (target instanceof HTMLElement) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  // 左右拖动分割线调整左栏宽度（双击恢复自适应）
  const startResizeLeft = (e: React.MouseEvent) => {
    e.preventDefault();
    const hostWidth = hostRef.current?.clientWidth || 1000;
    const startX = e.clientX;
    const startW = leftWidth ?? Math.round(Math.min(340, Math.max(240, hostWidth * 0.28)));
    document.body.classList.add("qj-resizing");
    const clamp = (w: number) =>
      Math.max(200, Math.min(Math.min(520, hostWidth - 360), w));
    const onMove = (ev: MouseEvent) => {
      setLeftWidth(clamp(startW + ev.clientX - startX));
    };
    const onUp = (ev: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const finalW = clamp(startW + ev.clientX - startX);
      setLeftWidth(finalW);
      try {
        localStorage.setItem(LEFT_WIDTH_KEY, String(finalW));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resetLeftWidth = () => {
    setLeftWidth(null);
    try {
      localStorage.removeItem(LEFT_WIDTH_KEY);
    } catch {
      /* ignore */
    }
  };

  if (items.length === 0) {
    return (
      <div className="qj-qa-compare-empty">
        <p>当前笔记还没有问答块，返回全文插入问答后再进入问答对照。</p>
        <button type="button" className="qj-qa-compare-exit-btn" onClick={onExit}>
          返回全文
        </button>
      </div>
    );
  }

  return (
    <div ref={hostRef} className="qj-qa-compare-shell" aria-label="问答对照视图">
      {/* 左栏：问答列表（问题卡片流，点击 / ↑↓ 切换） */}
      <aside
        className="qj-qa-compare-left"
        style={leftWidth ? { width: `${leftWidth}px`, flexBasis: `${leftWidth}px` } : undefined}
        aria-label="问答列表"
      >
        <div className="qj-qa-compare-left-head">
          <div className="qj-qa-compare-left-title">
            <strong>问答列表</strong>
            <span className="qj-qa-compare-count">{items.length} 题</span>
          </div>
          <span className="qj-qa-compare-kbd-hint" title="支持键盘上下键切换问题">
            ↑ / ↓
          </span>
        </div>
        <div ref={listScrollRef} className="qj-qa-compare-list">
          {items.map((item, idx) => {
            const active = idx === safeIndex;
            const isEditingQ = editingQuestionIdx === idx && !readOnly;
            const html = renderQuestionInlineMarkdown(
              item.question.trim() || "未命名问题",
            );
            const commitQuestion = () => {
              const trimmed = questionDraft.trim();
              setEditingQuestionIdx(null);
              if (trimmed && trimmed !== item.question) {
                onUpdateQuestion?.(item.pos, trimmed);
              }
            };
            return isEditingQ ? (
              <div
                key={`${item.pos}-${idx}`}
                data-qa-idx={idx}
                className="qj-qa-compare-qcard active is-editing"
              >
                <span className="qj-qa-compare-qbadge">问{item.ordinal}</span>
                <SeamlessAutoTextarea
                  className="qj-qa-compare-qinput"
                  autoFocus
                  value={questionDraft}
                  onChange={(e) => setQuestionDraft(e.target.value)}
                  onBlur={commitQuestion}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      commitQuestion();
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      commitQuestion();
                    }
                  }}
                />
              </div>
            ) : (
              <button
                key={`${item.pos}-${idx}`}
                type="button"
                data-qa-idx={idx}
                className={"qj-qa-compare-qcard" + (active ? " active" : "")}
                aria-current={active ? "true" : undefined}
                title={!readOnly ? "单击查看，双击直接编辑问题" : undefined}
                onClick={() => setActiveIndex(idx)}
                onDoubleClick={() => {
                  if (readOnly || !onUpdateQuestion) return;
                  setActiveIndex(idx);
                  setQuestionDraft(item.question);
                  setEditingQuestionIdx(idx);
                }}
              >
                <span className="qj-qa-compare-qbadge">问{item.ordinal}</span>
                <span
                  className="qj-qa-compare-qtext"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              </button>
            );
          })}
        </div>
      </aside>

      {/* 中间可拖动分割线 */}
      <div
        className="qj-qa-compare-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整问答列表宽度（双击恢复默认）"
        title="左右拖动调宽 · 双击恢复默认"
        onMouseDown={startResizeLeft}
        onDoubleClick={resetLeftWidth}
      />

      {/* 中栏：当前题完整答案区 */}
      <section className="qj-qa-compare-main" aria-label="答案内容">
        <div className="qj-qa-compare-main-head">
          <div className="qj-qa-compare-main-meta">
            <span className="qj-qa-compare-qbadge is-main">
              问{activeItem?.ordinal}
            </span>
            <span className="qj-qa-compare-main-qtitle">
              {activeItem?.question.trim() || "未命名问题"}
            </span>
          </div>
          <div className="qj-qa-compare-main-actions">
            {!readOnly && answerEditor && (
              <>
                <TapeToolbar
                  editor={answerEditor}
                  count={tapeCount}
                  highlightCount={highlightCount}
                  underlineCount={underlineCount}
                  onChanged={setTapeCount}
                />
              </>
            )}
            {!readOnly && onUpdateAnswer && (
              <button
                type="button"
                className={
                  "qj-qa-compare-action-btn" + (editingAnswer ? " active" : "")
                }
                onClick={() => setEditingAnswer((v) => !v)}
              >
                {editingAnswer ? (
                  <>
                    <Check size={13} />
                    <span>完成编辑</span>
                  </>
                ) : (
                  <>
                    <Pencil size={13} />
                    <span>编辑答案</span>
                  </>
                )}
              </button>
            )}
            {answerHeadings.length > 0 && (
              <button
                type="button"
                className={
                  "qj-qa-compare-action-btn" + (!tocCollapsed ? " active" : "")
                }
                title={tocCollapsed ? "显示答案目录" : "收起答案目录"}
                onClick={() => setTocCollapsed((v) => !v)}
              >
                <ListTree size={13} />
                <span>答案目录</span>
              </button>
            )}
            <button
              type="button"
              className="qj-qa-compare-action-btn"
              title="退出问答对照，返回全文"
              onClick={onExit}
            >
              <X size={13} />
              <span>退出对照</span>
            </button>
          </div>
        </div>

        <div className="qj-qa-compare-answer-body">
          <div
            ref={answerScrollRef}
            className="qj-qa-compare-answer-scroll"
            data-content-width={contentWidth}
          >
            <div
              ref={answerInnerRef}
              className="qj-qa-compare-answer-inner"
              style={{ position: "relative" }}
              data-tape-hover={tapeSettings.hover}
              data-tape-click={tapeSettings.click}
              data-hl-mask={tapeSettings.highlightMask}
              data-ul-mask={tapeSettings.underlineMask}
              onDoubleClick={(e) => {
                if (readOnly || editingAnswer || !onUpdateAnswer) return;
                const target = e.target as HTMLElement | null;
                if (target?.closest("[data-memory-tape], button, a")) return;
                setEditingAnswer(true);
              }}
            >
              {answerEditor && (
                <>
                  <EditorContent editor={answerEditor} />
                  <TapeQuickMenu editor={answerEditor} enabled={!readOnly} />
                  {!readOnly && (
                    <>
                      <BlockControls
                        editor={answerEditor}
                        containerRef={answerInnerRef}
                        editable={true}
                      />
                      <SelectionToolbar
                        editor={answerEditor}
                        editable={true}
                        isQNote={true}
                        highlightOnly={!editingAnswer}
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
            <div className="qj-qa-compare-footer-nav">
              <button
                type="button"
                className="qa-step-btn"
                disabled={safeIndex <= 0}
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              >
                <ChevronUp size={13} />
                <span>上一题</span>
              </button>
              <span className="qa-step-progress">
                {safeIndex + 1} / {items.length}
              </span>
              <button
                type="button"
                className="qa-step-btn is-next"
                disabled={safeIndex >= items.length - 1}
                onClick={() =>
                  setActiveIndex((i) => Math.min(items.length - 1, i + 1))
                }
              >
                <span>下一题</span>
                <ChevronDown size={13} />
              </button>
            </div>
          </div>

          {/* 右栏：答案目录（当前答案含标题时自动显示，无标题自动隐藏） */}
          {answerHeadings.length > 0 && !tocCollapsed && (
            <aside className="qj-qa-compare-toc" aria-label="答案目录">
              <div className="qj-qa-compare-toc-head">答案目录</div>
              <div className="qj-qa-compare-toc-list">
                {answerHeadings.map((h) => (
                  <button
                    key={h.index}
                    type="button"
                    className={`qj-qa-compare-toc-item level-${h.level}`}
                    data-hover-full={h.title}
                    onClick={() => jumpToAnswerHeading(h.index)}
                  >
                    {h.title}
                  </button>
                ))}
              </div>
            </aside>
          )}
        </div>
      </section>
    </div>
  );
}
