import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Node, mergeAttributes, type Editor, type JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Fragment } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import {
  EditorContent,
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import { ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { Highlight } from "./extensions/Highlight";
import { Underline } from "./extensions/Underline";
import {
  MemoryTape,
  computeClozeMask,
  nextTapePeek,
  type TapePeekState,
} from "./extensions/MemoryTape";
import { mathFormula, renderKatexHtml } from "./extensions/MathFormula";
import { SelectionToolbar } from "./components/SelectionToolbar";
import { TapeQuickMenu } from "./components/TapeQuickMenu";
import { registerEditorContextActions } from "./contextMenuGuard";
import { buildSelectionMarkContextActions } from "./editorContextActions";
import {
  handleAndroidBeforeInputMarkdown,
  handleSmartMarkdownPaste,
} from "./markdownPaste";
import { loadTapeSettings, useTapeSettings } from "./tapeSettings";

const QuestionInlineCode = Code.extend({ excludes: "" });

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(raw: string): string {
  return escapeHtml(raw).replace(/'/g, "&#39;");
}

/** 将问题文本中的行内 Markdown（加粗、行内代码、高亮、划线、删除线、KaTeX 公式、链接）安全渲染为 HTML */
export function renderQuestionInlineMarkdown(raw: string): string {
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const token = `\uE010Q${placeholders.length}\uE011`;
    placeholders.push(html);
    return token;
  };

  let text = escapeHtml(raw);
  text = text.replace(/`([^`\n]+)`/g, (_, code: string) =>
    stash(`<code>${code}</code>`),
  );
  text = text.replace(
    /\$(?!\$)(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g,
    (m, expr: string) => {
      if (/^\d+(?:[.,]\d+)?\s+[^+\-*/=<>^_\\]/.test(expr)) return m;
      const unescaped = expr
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"');
      const katex = renderKatexHtml(unescaped, false);
      return stash(
        katex
          ? `<span class="math-formula-inline">${katex}</span>`
          : `<code>${expr}</code>`,
      );
    },
  );
  text = text.replace(
    /\[([^\]\n]+)\]\((https?:\/\/[^)\s\n]+)\)/g,
    (_, label: string, href: string) =>
      stash(`<a href="${href}" target="_blank" rel="noreferrer">${label}</a>`),
  );
  text = text.replace(/&lt;u&gt;([\s\S]+?)&lt;\/u&gt;/gi, "<u>$1</u>");
  text = text.replace(/\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/==([^\s=](?:[^=\n]*?[^\s=])?)==/g, "<mark>$1</mark>");
  text = text.replace(/~~([^\s~](?:[^~\n]*?[^\s~])?)~~/g, "<del>$1</del>");
  text = text.replace(/(?<!\*)\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?!\*)/g, "<em>$1</em>");
  text = text.replace(/\n/g, "<br />");

  return text.replace(
    /\uE010Q(\d+)\uE011/g,
    (_, idx: string) => placeholders[Number(idx)] ?? "",
  );
}

/** 自动过滤问题区里的纯空行，保留有效换行分段，让长问题一眼可见 */
function stripEmptyQuestionLines(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

/** 答案区是否真的写了内容（纯空段落 / 仅换行不算），决定是否显示展开箭头 */
function nodeHasAnswerContent(node: PMNode): boolean {
  let found = false;
  node.descendants((child) => {
    if (found) return false;
    if (child.isText) {
      if ((child.text ?? "").trim().length > 0) found = true;
      return false;
    }
    if (child.isLeaf && child.type.name !== "hardBreak") {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

function isBlockEmpty(block: JSONContent): boolean {
  if (!Array.isArray(block.content) || block.content.length === 0) return true;
  return block.content.every(
    (child) =>
      child.type === "hardBreak" ||
      (child.type === "text" && !(child.text || "").trim()),
  );
}

function stripEmptyParagraphsFromDoc(doc: JSONContent): JSONContent {
  if (!Array.isArray(doc.content)) {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
  const nonEmpty = doc.content.filter((b) => !isBlockEmpty(b));
  return {
    type: "doc",
    content: nonEmpty.length > 0 ? nonEmpty : [{ type: "paragraph" }],
  };
}

/** 将纯文本问题转为 TipTap JSONContent，兼容旧版仅存 question 字符串的笔记 */
function plainQuestionToDoc(question: string): JSONContent {
  const cleaned = stripEmptyQuestionLines(question);
  if (!cleaned) {
    return { type: "doc", content: [{ type: "paragraph" }] };
  }
  const lines = cleaned.split("\n");
  return {
    type: "doc",
    content: lines.map((line) => ({
      type: "paragraph",
      content: [{ type: "text", text: line }],
    })),
  };
}

function isValidQuestionDoc(doc: unknown): doc is JSONContent {
  return (
    Boolean(doc) &&
    typeof doc === "object" &&
    (doc as JSONContent).type === "doc" &&
    Array.isArray((doc as JSONContent).content) &&
    (doc as JSONContent).content!.length > 0
  );
}

function renderClozeWrappedHtml(rawText: string, seed: number): string {
  const chars = Array.from(rawText);
  const mask = computeClozeMask(rawText, seed);
  let out = "";
  let buf = "";
  let inHide = false;
  const flush = () => {
    if (!buf) return;
    const escaped = escapeHtml(buf);
    out += inHide ? `<span class="qj-cloze-hide">${escaped}</span>` : escaped;
    buf = "";
  };
  for (let i = 0; i < chars.length; i++) {
    const hide = Boolean(mask[i]);
    if (hide !== inHide) {
      flush();
      inHide = hide;
    }
    buf += chars[i];
  }
  flush();
  return out;
}

/** 将 questionDoc JSONContent 渲染为轻量静态 HTML（未激活编辑器时零开销展示，完整保留高亮/划线/胶带/颜色） */
function renderInlineNodeHtml(node: JSONContent): string {
  if (node.type === "hardBreak") return "<br />";
  if (node.type === "mathFormula") {
    const latex = String(node.attrs?.latex || "");
    const katex = renderKatexHtml(latex, false);
    return katex
      ? `<span class="math-formula-inline">${katex}</span>`
      : `<code>${escapeHtml(latex)}</code>`;
  }
  if (node.type !== "text") return "";
  const rawText = node.text || "";
  const marks = Array.isArray(node.marks) ? node.marks : [];
  const tapeMark = marks.find((m) => m.type === "memoryTape");
  const needsClozeSpans =
    Boolean(tapeMark) ||
    marks.some((m) => m.type === "highlight" || m.type === "underline");
  let html = needsClozeSpans
    ? renderClozeWrappedHtml(
        rawText,
        tapeMark ? Number(tapeMark.attrs?.seed) || 7 : 17,
      )
    : escapeHtml(rawText);
  for (const mark of marks) {
    const attrs = (mark.attrs || {}) as Record<string, unknown>;
    switch (mark.type) {
      case "bold":
        html = `<strong>${html}</strong>`;
        break;
      case "italic":
        html = `<em>${html}</em>`;
        break;
      case "strike":
        html = `<s>${html}</s>`;
        break;
      case "code":
        html = `<code>${html}</code>`;
        break;
      case "link": {
        const href = String(attrs.href || "");
        html = `<a href="${escapeAttr(href)}" target="_blank" rel="noreferrer">${html}</a>`;
        break;
      }
      case "textStyle": {
        const styles: string[] = [];
        if (attrs.color) styles.push(`color: ${escapeAttr(String(attrs.color))}`);
        if (attrs.fontSize) {
          styles.push(`font-size: ${escapeAttr(String(attrs.fontSize))}`);
        }
        if (attrs.fontFamily) {
          styles.push(`font-family: ${escapeAttr(String(attrs.fontFamily))}`);
        }
        if (styles.length > 0) {
          html = `<span style="${styles.join("; ")}">${html}</span>`;
        }
        break;
      }
      case "highlight": {
        const color = attrs.color ? String(attrs.color) : "";
        html = color
          ? `<mark data-color="${escapeAttr(color)}" style="background-color: ${escapeAttr(color)}">${html}</mark>`
          : `<mark>${html}</mark>`;
        break;
      }
      case "underline": {
        const styleAttr = attrs.style === "wavy" ? "wavy" : "solid";
        const thickness = attrs.thickness === "bold" ? "bold" : "normal";
        const color = attrs.color ? String(attrs.color) : "";
        const cssParts: string[] = [
          `text-decoration-style: ${styleAttr}`,
          `text-decoration-thickness: ${thickness === "bold" ? "2.5px" : "1.5px"}`,
        ];
        if (color) cssParts.push(`text-decoration-color: ${escapeAttr(color)}`);
        html = `<u data-underline="" data-underline-style="${styleAttr}" data-underline-thickness="${thickness}" style="${cssParts.join("; ")}">${html}</u>`;
        break;
      }
      case "memoryTape": {
        const mode =
          attrs.mode === "transparent" || attrs.mode === "cloze"
            ? attrs.mode
            : "cover";
        const color =
          attrs.color === "mist" ||
          attrs.color === "sage" ||
          attrs.color === "pink"
            ? attrs.color
            : "cream";
        const seed = Number(attrs.seed) || 7;
        html = `<span class="qj-memory-tape" data-memory-tape="${mode}" data-tape-color="${color}" data-tape-seed="${seed}">${html}</span>`;
        break;
      }
      default:
        break;
    }
  }
  return html;
}

export function renderQuestionDocHtml(
  questionDoc: JSONContent | null,
  fallbackQuestion: string,
): string {
  if (isValidQuestionDoc(questionDoc)) {
    const cleaned = stripEmptyParagraphsFromDoc(questionDoc);
    return (cleaned.content || [])
      .filter((block) => !isBlockEmpty(block))
      .map((block) => {
        const inner = (block.content || []).map(renderInlineNodeHtml).join("");
        return `<p>${inner}</p>`;
      })
      .join("");
  }
  const cleanedFallback = stripEmptyQuestionLines(fallbackQuestion);
  if (!cleanedFallback) return "";
  return renderQuestionInlineMarkdown(cleanedFallback);
}

/** 独立富文本问题编辑器：与正文/答案共用同一套 SelectionToolbar、TapeQuickMenu 与右键菜单（高亮、划线、记忆胶带、颜色、加粗、斜体、链接、公式） */
function QAQuestionRichEditor({
  initialDoc,
  editable,
  highlightOnly = false,
  outerEditor,
  autoFocus,
  onSync,
  onCanUnmount,
  onEnterToAnswer,
}: {
  initialDoc: JSONContent;
  editable: boolean;
  highlightOnly?: boolean;
  outerEditor: Editor;
  autoFocus: boolean;
  onSync: (question: string, questionDoc: JSONContent) => void;
  onCanUnmount: (canUnmount: boolean) => void;
  onEnterToAnswer?: () => void;
}) {
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [formulaLatex, setFormulaLatex] = useState("");
  const formulaPosRef = useRef<number | null>(null);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;
  const onEnterToAnswerRef = useRef(onEnterToAnswer);
  onEnterToAnswerRef.current = onEnterToAnswer;
  const qEditorRef = useRef<Editor | null>(null);
  // 问题内容同步到外层文档的合流计时器：每敲一个字就 updateAttributes 会让外层
  // NodeView 反复重渲染，在 WKWebView 下容易打断输入法组合态，表现为"打不进去/丢字"。
  const syncTimerRef = useRef<number | null>(null);
  const clearSyncTimer = useCallback(() => {
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);
  const tapeSettings = useTapeSettings();
  const canHighlight = editable || highlightOnly;

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        bulletList: false,
        orderedList: false,
        codeBlock: false,
        horizontalRule: false,
        underline: false,
        code: false,
        link: { openOnClick: false },
      }),
      TextStyle,
      Color,
      FontSize,
      FontFamily,
      Highlight,
      Underline,
      MemoryTape,
      QuestionInlineCode,
      mathFormula((pos, latex) => {
        formulaPosRef.current = pos;
        setFormulaLatex(latex);
        setFormulaOpen(true);
      }),
      Markdown,
    ],
    [],
  );

  const qEditor = useEditor(
    {
      extensions,
      content: initialDoc,
      editable,
      editorProps: {
        attributes: {
          class: "qa-question-prosemirror",
          "data-placeholder": "输入提问或知识点标题…",
        },
        handleKeyDown: (_view, event) => {
          if (event.key === "Escape") {
            (_view.dom as HTMLElement).blur();
            return true;
          }
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !event.isComposing
          ) {
            event.preventDefault();
            clearSyncTimer();
            const cur = qEditorRef.current;
            if (cur && !cur.isDestroyed) {
              onSyncRef.current(
                cur.getText({ blockSeparator: "\n" }),
                cur.getJSON(),
              );
            }
            onEnterToAnswerRef.current?.();
            return true;
          }
          return false;
        },
        handleDOMEvents: {
          beforeinput: (_view, event) => {
            if (!(event instanceof InputEvent)) return false;
            return handleAndroidBeforeInputMarkdown(qEditorRef.current, event);
          },
        },
        handlePaste: (view, event) => {
          if (handleSmartMarkdownPaste(qEditorRef.current, event)) {
            return true;
          }
          const text = event.clipboardData?.getData("text/plain");
          if (!text || !/\r?\n[ \t]*\r?\n/.test(text)) return false;
          const cleaned = stripEmptyQuestionLines(text);
          if (!cleaned) return true;
          event.preventDefault();
          const lines = cleaned.split("\n");
          const nodes = lines.map((line) =>
            view.state.schema.nodes.paragraph.create(
              null,
              line ? view.state.schema.text(line) : null,
            ),
          );
          const { from, to } = view.state.selection;
          let tr = view.state.tr.delete(from, to);
          if (nodes.length === 1) {
            tr = tr.insertText(lines[0], tr.selection.from);
          } else {
            const slice = view.state.schema.nodes.doc.create(null, nodes);
            tr = tr.replaceSelectionWith(slice.firstChild!);
            let insertPos = tr.selection.to;
            for (let i = 1; i < nodes.length; i++) {
              tr = tr.insert(insertPos + 1, nodes[i]);
              insertPos += nodes[i].nodeSize;
            }
          }
          view.dispatch(tr.scrollIntoView());
          return true;
        },
      },
      onFocus: () => {
        onCanUnmount(false);
        // 避免外层编辑器同时残留选区工具栏
        if (!outerEditor.state.selection.empty) {
          outerEditor.commands.setTextSelection(outerEditor.state.selection.to);
        }
      },
      onBlur: ({ editor: cur }) => {
        clearSyncTimer();
        const currentJson = cur.getJSON();
        const hasEmpty =
          Array.isArray(currentJson.content) &&
          currentJson.content.length > 1 &&
          currentJson.content.some((b) => isBlockEmpty(b));
        if (hasEmpty) {
          const cleanedDoc = stripEmptyParagraphsFromDoc(currentJson);
          cur.commands.setContent(cleanedDoc, { emitUpdate: false });
          const plain = cur.getText({ blockSeparator: "\n" });
          onSyncRef.current(plain, cleanedDoc);
        } else {
          // 安卓输入法组合态结束或直接失焦时，兜底同步一次最新提问内容，避免丢字
          const plain = cur.getText({ blockSeparator: "\n" });
          onSyncRef.current(plain, currentJson);
        }
        if (cur.state.selection.empty && !formulaOpen) {
          onCanUnmount(true);
        }
      },
      onSelectionUpdate: ({ editor: cur }) => {
        // 只有真正拿到焦点时才解除"可卸载"；否则初始化 / 失焦过程中的一次
        // selectionUpdate 会在鼠标移出头部时把输入框卸掉，看起来像"录不进去"。
        if (cur.isFocused) onCanUnmount(false);
      },
      onUpdate: ({ editor: cur }) => {
        // 输入法组合中先不同步，组合结束 ProseMirror 会再发一次 update
        if (cur.view.composing) return;
        clearSyncTimer();
        syncTimerRef.current = window.setTimeout(() => {
          syncTimerRef.current = null;
          if (cur.isDestroyed) return;
          onSyncRef.current(
            cur.getText({ blockSeparator: "\n" }),
            cur.getJSON(),
          );
        }, 150);
      },
    },
    [editable],
  );

  qEditorRef.current = qEditor;

  useEffect(() => {
    if (!qEditor || qEditor.isDestroyed || !canHighlight) return;
    let dom: HTMLElement | null = null;
    try {
      dom = qEditor.view.dom as HTMLElement;
    } catch {
      dom = null;
    }
    if (!dom) return;
    return registerEditorContextActions(dom, () =>
      buildSelectionMarkContextActions(qEditor, { canHighlight }),
    );
  }, [qEditor, canHighlight]);

  // 内层「问」是嵌在外层 ProseMirror 里的独立编辑器：事件一旦冒泡到外层 view.dom，
  // 外层会把同一个按键 / 输入 / 粘贴再处理一遍（表现为打了字又消失、斜杠弹错菜单、
  // 内容落进下面段落）。React 的 onKeyDown stopPropagation 来不及——ProseMirror 的
  // 监听挂在祖先节点上，比 React 根容器更早收到原生事件。这里直接在 DOM 层截断冒泡。
  useEffect(() => {
    if (!qEditor || qEditor.isDestroyed) return;
    let dom: HTMLElement | null = null;
    try {
      dom = qEditor.view.dom as HTMLElement;
    } catch {
      dom = null;
    }
    if (!dom) return;
    const stop = (event: Event) => event.stopPropagation();
    const types = [
      "keydown",
      "keyup",
      "keypress",
      "beforeinput",
      "input",
      "compositionstart",
      "compositionupdate",
      "compositionend",
      "paste",
      "cut",
      "copy",
      "drop",
      "dragover",
      "mousedown",
      "mouseup",
      "click",
    ];
    for (const type of types) dom.addEventListener(type, stop);
    return () => {
      for (const type of types) dom.removeEventListener(type, stop);
    };
  }, [qEditor]);

  // 新建问答块时把光标稳定送进「问」：外层编辑器插入块后会在同一帧抢一次焦点，
  // 单次 rAF 容易被覆盖；这里 rAF + 两次定时补焦，且只在真正没拿到焦点时才补。
  useEffect(() => {
    if (!qEditor || !autoFocus || !editable) return;
    let cancelled = false;
    const focusOnce = () => {
      if (cancelled || qEditor.isDestroyed || qEditor.isFocused) return;
      qEditor.commands.focus("end", { scrollIntoView: false });
    };
    const raf = requestAnimationFrame(focusOnce);
    const timers = [
      window.setTimeout(focusOnce, 60),
      window.setTimeout(focusOnce, 180),
    ];
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [qEditor, autoFocus, editable]);

  // 卸载前兜底同步一次提问内容，防止移动端快速点击返回时未触发 onBlur 导致丢数据
  useEffect(() => {
    return () => {
      clearSyncTimer();
      if (qEditor && !qEditor.isDestroyed) {
        const plain = qEditor.getText({ blockSeparator: "\n" });
        const json = qEditor.getJSON();
        onSyncRef.current(plain, json);
      }
    };
  }, [qEditor, clearSyncTimer]);

  const handleOpenLink = useCallback(() => {
    if (!qEditor) return;
    const prev = String(qEditor.getAttributes("link").href || "");
    const next = window.prompt("输入链接地址（留空取消链接）：", prev);
    if (next === null) return;
    const trimmed = next.trim();
    if (!trimmed) {
      qEditor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    const href = /^(https?:\/\/|mailto:|#)/i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    qEditor.chain().focus().extendMarkRange("link").setLink({ href }).run();
  }, [qEditor]);

  const handleOpenFormula = useCallback(() => {
    if (!qEditor) return;
    const { from, to } = qEditor.state.selection;
    const selectedText = qEditor.state.doc.textBetween(from, to, " ").trim();
    formulaPosRef.current = null;
    setFormulaLatex(selectedText);
    setFormulaOpen(true);
  }, [qEditor]);

  const handleApplyFormula = useCallback(() => {
    if (!qEditor) return;
    const latex = formulaLatex.trim();
    if (!latex) {
      setFormulaOpen(false);
      return;
    }
    const editPos = formulaPosRef.current;
    if (editPos !== null) {
      const nodeAt = qEditor.state.doc.nodeAt(editPos);
      if (nodeAt?.type.name === "mathFormula") {
        qEditor.view.dispatch(
          qEditor.state.tr.setNodeMarkup(editPos, undefined, { latex }),
        );
      }
    } else {
      qEditor
        .chain()
        .focus()
        .insertContent({ type: "mathFormula", attrs: { latex } })
        .run();
    }
    formulaPosRef.current = null;
    setFormulaOpen(false);
  }, [qEditor, formulaLatex]);

  if (!qEditor) return null;

  return (
    <div
      className="qa-question-editor-wrap"
      data-tape-hover={tapeSettings.hover}
      data-tape-click={tapeSettings.click}
      data-hl-mask={tapeSettings.highlightMask}
      data-ul-mask={tapeSettings.underlineMask}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <EditorContent editor={qEditor} className="qa-question-editor" />
      <TapeQuickMenu editor={qEditor} enabled={canHighlight} />
      <SelectionToolbar
        editor={qEditor}
        isQingji
        editable={canHighlight}
        highlightOnly={!editable && highlightOnly}
        onOpenLink={handleOpenLink}
        formulaOpen={formulaOpen}
        formulaLatex={formulaLatex}
        onFormulaLatexChange={setFormulaLatex}
        onOpenFormula={handleOpenFormula}
        onCloseFormula={() => {
          setFormulaOpen(false);
          formulaPosRef.current = null;
        }}
        onApplyFormula={handleApplyFormula}
      />
    </div>
  );
}

/** 文档 -> 各问答块在文中的顺序编号；按需构建，避免每次输入重复遍历 */
const qaOrdinalCache = new WeakMap<object, Map<number, number>>();

function getQaOrdinal(editor: Editor, pos: number): number {
  const doc = editor.state.doc;
  let ordinals = qaOrdinalCache.get(doc);
  if (!ordinals) {
    const created = new Map<number, number>();
    let index = 0;
    doc.descendants((node, nodePos) => {
      if (node.type.name === "qaBlock") {
        index += 1;
        created.set(nodePos, index);
        return false;
      }
      return true;
    });
    qaOrdinalCache.set(doc, created);
    ordinals = created;
  }
  return ordinals.get(pos) ?? 0;
}

function QABlockView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
  extension,
}: NodeViewProps) {
  const question = String(node.attrs.question || "");
  const questionDoc = isValidQuestionDoc(node.attrs.questionDoc)
    ? (node.attrs.questionDoc as JSONContent)
    : null;
  const attrCollapsed = Boolean(node.attrs.collapsed);
  // 打开问答笔记时是否默认收起，由编辑器在创建时注入
  const defaultCollapsed = Boolean(
    (extension.options as { defaultCollapsed?: boolean }).defaultCollapsed,
  );
  const [collapsed, setCollapsed] = useState(
    () => (defaultCollapsed || attrCollapsed) && nodeHasAnswerContent(node),
  );
  // 新建空白问答块时默认直接挂载并聚焦「问」输入框，方便立刻输入问题再按回车跳到「答」
  const startsEmptyQuestion =
    editor.isEditable && !question.trim() && !nodeHasAnswerContent(node);
  const [richMounted, setRichMounted] = useState(() => startsEmptyQuestion);
  const [autoFocusRich, setAutoFocusRich] = useState(() => startsEmptyQuestion);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const deleteConfirmTimerRef = useRef<number | null>(null);
  const deleteArmTimerRef = useRef<number | null>(null);
  const canUnmountRef = useRef(true);
  const hoveredRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusTimersRef = useRef<number[]>([]);
  const lastAttr = useRef(attrCollapsed);
  const editable = editor.isEditable;
  const tapeSettings = useTapeSettings();
  // 只有答案区真的有内容时才允许收起与显示展开/收起按钮；新建空白问答块永远保持展开可直接输入答案
  const hasAnswer = useMemo(() => nodeHasAnswerContent(node), [node]);
  const isCollapsed = collapsed && hasAnswer;
  const { ordinal, total: qaTotal, allowHighlightOnly } = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const pos = getPos();
      const ord = typeof pos === "number" ? getQaOrdinal(current, pos) : 0;
      const tot = qaOrdinalCache.get(current.state.doc)?.size ?? 0;
      const storageFlag = Boolean(
        (current.storage as { qaBlock?: { allowHighlightOnly?: boolean } })
          ?.qaBlock?.allowHighlightOnly,
      );
      return { ordinal: ord, total: tot, allowHighlightOnly: storageFlag };
    },
  });
  const canHighlight = editable || allowHighlightOnly;

  const clearFocusTimers = useCallback(() => {
    for (const id of focusTimersRef.current) {
      window.clearTimeout(id);
    }
    focusTimersRef.current = [];
  }, []);

  useEffect(() => clearFocusTimers, [clearFocusTimers]);

  // 点「答」或答案区空白处，或在「问」里按回车，把光标稳稳送进答案区内部：
  // 关键：在 WKWebView 中，当内层「问」编辑器 blur/卸载时，WebKit 会把外层选区弹到块外下一行；
  // 因此必须同时校验 ProseMirror 选区与真实 DOM 选区是否落在本块 .qa-block-content 内。
  const focusAnswer = useCallback(() => {
    if (!editable) return;
    clearFocusTimers();
    setCollapsed(false);

    const answerRange = () => {
      const pos = getPos();
      if (typeof pos !== "number") return null;
      const liveNode = editor.state.doc.nodeAt(pos);
      if (!liveNode || liveNode.type.name !== "qaBlock") return null;
      const start = pos + 1;
      const end = Math.max(start, pos + liveNode.nodeSize - 1);
      return { liveNode, start, end };
    };

    const isDomSelectionInsideAnswer = () => {
      const contentEl = bodyRef.current?.querySelector(".qa-block-content");
      if (!contentEl) return false;
      const sel = window.getSelection();
      if (!sel || !sel.anchorNode) return false;
      return contentEl.contains(sel.anchorNode);
    };

    const applySelection = () => {
      const range = answerRange();
      if (!range) return;
      const { liveNode, start, end } = range;
      const hasContent = nodeHasAnswerContent(liveNode);
      const targetPos = hasContent ? end : start;
      const sel = TextSelection.near(
        editor.state.doc.resolve(
          Math.min(editor.state.doc.content.size, targetPos),
        ),
        hasContent ? -1 : 1,
      );
      const safeSel =
        sel.from >= start && sel.to <= end
          ? sel
          : TextSelection.near(
              editor.state.doc.resolve(
                Math.min(editor.state.doc.content.size, start + 1),
              ),
              1,
            );
      editor.view.dispatch(
        editor.state.tr.setSelection(safeSel).scrollIntoView(),
      );
    };

    const ensureFocus = () => {
      if (editor.isDestroyed) return;
      const range = answerRange();
      if (!range) return;
      const { from, to } = editor.state.selection;
      const inAnswer = from === to && from >= range.start && to <= range.end;
      if (inAnswer && editor.view.hasFocus() && isDomSelectionInsideAnswer()) {
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        active !== editor.view.dom &&
        typeof active.blur === "function"
      ) {
        active.blur();
      }
      editor.view.focus();
      applySelection();
    };

    ensureFocus();
    queueMicrotask(ensureFocus);
    requestAnimationFrame(ensureFocus);
    focusTimersRef.current = [
      window.setTimeout(ensureFocus, 50),
      window.setTimeout(ensureFocus, 140),
    ];
  }, [clearFocusTimers, editable, editor, getPos]);

  useEffect(() => {
    if (lastAttr.current === attrCollapsed) return;
    lastAttr.current = attrCollapsed;
    setCollapsed(attrCollapsed);
  }, [attrCollapsed]);

  const initialDoc = useMemo(
    () => questionDoc ?? plainQuestionToDoc(question),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [richMounted],
  );

  const staticHtml = useMemo(
    () => (richMounted ? "" : renderQuestionDocHtml(questionDoc, question)),
    [richMounted, questionDoc, question],
  );

  const expandAnswer = useCallback(
    (shouldFocus: boolean) => {
      const opts = extension.options as {
        onExpandQA?: ((pos: number) => void) | null;
      };
      setCollapsed(false);
      lastAttr.current = false;
      const pos = getPos();
      if (typeof pos === "number" && opts.onExpandQA) {
        opts.onExpandQA(pos);
      } else if (editable) {
        updateAttributes({ collapsed: false });
      }
      if (shouldFocus && editable) {
        focusAnswer();
      }
    },
    [editable, extension.options, focusAnswer, getPos, updateAttributes],
  );

  const handleToggle = () => {
    const next = !collapsed;
    if (!next) {
      expandAnswer(false);
      return;
    }
    setCollapsed(true);
    lastAttr.current = true;
    if (editable) {
      updateAttributes({ collapsed: true });
    }
  };

  const handleStep = (delta: -1 | 1) => {
    const opts = extension.options as {
      onStepQA?: ((pos: number, d: -1 | 1) => void) | null;
    };
    const pos = getPos();
    if (typeof pos === "number" && opts.onStepQA) {
      opts.onStepQA(pos, delta);
    }
  };

  const clearDeleteConfirm = useCallback(() => {
    if (deleteConfirmTimerRef.current !== null) {
      window.clearTimeout(deleteConfirmTimerRef.current);
      deleteConfirmTimerRef.current = null;
    }
    if (deleteArmTimerRef.current !== null) {
      window.clearTimeout(deleteArmTimerRef.current);
      deleteArmTimerRef.current = null;
    }
    setConfirmingDelete(false);
    setDeleteArmed(false);
  }, []);

  // 先弹确认提示，再真正删除，避免手滑丢掉整块问答
  const requestDelete = useCallback(() => {
    if (deleteConfirmTimerRef.current !== null) {
      window.clearTimeout(deleteConfirmTimerRef.current);
    }
    if (deleteArmTimerRef.current !== null) {
      window.clearTimeout(deleteArmTimerRef.current);
    }
    setConfirmingDelete(true);
    // 短暂延迟再让「删除」可点，防止双击或连点直接把内容删掉
    setDeleteArmed(false);
    deleteArmTimerRef.current = window.setTimeout(() => {
      deleteArmTimerRef.current = null;
      setDeleteArmed(true);
    }, 220);
    deleteConfirmTimerRef.current = window.setTimeout(() => {
      deleteConfirmTimerRef.current = null;
      setDeleteArmed(false);
      setConfirmingDelete(false);
    }, 4000);
  }, []);

  const confirmDelete = useCallback(() => {
    clearDeleteConfirm();
    deleteNode();
  }, [clearDeleteConfirm, deleteNode]);

  useEffect(() => {
    return () => {
      if (deleteConfirmTimerRef.current !== null) {
        window.clearTimeout(deleteConfirmTimerRef.current);
        deleteConfirmTimerRef.current = null;
      }
      if (deleteArmTimerRef.current !== null) {
        window.clearTimeout(deleteArmTimerRef.current);
        deleteArmTimerRef.current = null;
      }
    };
  }, []);

  const handleSyncQuestion = useCallback(
    (nextPlain: string, nextDoc: JSONContent) => {
      updateAttributes({
        question: nextPlain,
        questionDoc: nextDoc,
      });
    },
    [updateAttributes],
  );

  const richMountedAtRef = useRef(Date.now());
  const mountRichEditor = useCallback((focus: boolean) => {
    richMountedAtRef.current = Date.now();
    setAutoFocusRich(focus);
    setRichMounted(true);
  }, []);

  const handleCanUnmount = useCallback(
    (canUnmount: boolean) => {
      canUnmountRef.current = canUnmount;
      if (!canUnmount) return;
      // 刚挂载的 600ms 内不卸载：React 换掉 preview 节点时鼠标可能正好在边界上，
      // 会误触发一次 mouseleave，输入框瞬间被拆掉，看起来就是"问答框录不进去"。
      if (Date.now() - richMountedAtRef.current < 600) return;
      if (!hoveredRef.current) {
        setRichMounted(false);
        setAutoFocusRich(false);
      }
    },
    [],
  );

  return (
    <NodeViewWrapper
      className={
        "qa-block " +
        (collapsed ? "is-collapsed " : "") +
        (editable ? "" : "is-readonly")
      }
      data-qa-block=""
    >
      <div
        className="qa-block-head"
        contentEditable={false}
        onMouseEnter={() => {
          hoveredRef.current = true;
          if (canHighlight && !richMounted) {
            mountRichEditor(false);
          }
        }}
        onTouchStart={() => {
          hoveredRef.current = true;
          if (canHighlight && !richMounted) {
            mountRichEditor(false);
          }
        }}
        onMouseLeave={() => {
          hoveredRef.current = false;
          clearDeleteConfirm();
          // 手正在问里打字时（canUnmount 为 false）不热切换成静态预览，
          // 否则鼠标一移开输入框就被卸载，看起来像"录不进去"。
          if (richMounted && canUnmountRef.current) handleCanUnmount(true);
        }}
        onMouseDown={(event) => {
          if (!editable) return;
          const target = event.target as HTMLElement | null;
          if (!target) return;
          // 点到头部空白 / Q 角标：相当于点「问」，把光标送进问题里
          if (
            target.closest(".qa-block-actions") ||
            target.closest(".qa-question-editor-wrap") ||
            target.closest(".qa-question-preview")
          ) {
            return;
          }
          if (!richMounted) {
            mountRichEditor(true);
          }
        }}
      >
        <div className="qa-head-badges">
          <span className="qa-badge">问{ordinal > 0 ? ordinal : ""}</span>
        </div>
        {richMounted ? (
          <QAQuestionRichEditor
            initialDoc={initialDoc}
            editable={editable}
            highlightOnly={!editable && allowHighlightOnly}
            outerEditor={editor}
            autoFocus={autoFocusRich}
            onSync={handleSyncQuestion}
            onCanUnmount={handleCanUnmount}
            onEnterToAnswer={focusAnswer}
          />
        ) : (
          <div
            className={
              "qa-question-preview" + (!question.trim() ? " is-placeholder" : "")
            }
            data-tape-hover={tapeSettings.hover}
            data-tape-click={tapeSettings.click}
            data-hl-mask={tapeSettings.highlightMask}
            data-ul-mask={tapeSettings.underlineMask}
            role={editable ? "textbox" : undefined}
            tabIndex={editable ? 0 : undefined}
            onMouseDown={(e) => {
              e.stopPropagation();
              const target = e.target as HTMLElement | null;
              if (
                target?.closest(
                  "[data-memory-tape], mark, span.qj-underline, u[data-underline]",
                )
              ) {
                return;
              }
              if (editable) {
                mountRichEditor(true);
              }
            }}
            onClick={(e) => {
              const sel = window.getSelection();
              if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
                return;
              }
              const target = e.target as HTMLElement | null;
              if (!target) return;
              const settings = loadTapeSettings();
              let interactiveEl = target.closest<HTMLElement>(
                '[data-memory-tape="cover"], [data-memory-tape="cloze"]',
              );
              if (!interactiveEl && settings.highlightMask !== "transparent") {
                interactiveEl = target.closest<HTMLElement>("mark");
              }
              if (!interactiveEl && settings.underlineMask !== "transparent") {
                interactiveEl = target.closest<HTMLElement>(
                  "span.qj-underline, u[data-underline]",
                );
              }
              if (!interactiveEl) return;
              e.stopPropagation();
              const rawPeek = interactiveEl.getAttribute("data-tape-peek");
              const currentPeek: TapePeekState =
                rawPeek === "full" || rawPeek === "cloze" ? rawPeek : "";
              const next = nextTapePeek(currentPeek, settings.click);
              if (next) {
                interactiveEl.setAttribute("data-tape-peek", next);
              } else {
                interactiveEl.removeAttribute("data-tape-peek");
              }
            }}
            onFocus={() => {
              if (editable) {
                mountRichEditor(true);
              }
            }}
            dangerouslySetInnerHTML={{
              __html:
                staticHtml ||
                `<span class="qa-question-placeholder">输入提问或知识点标题…</span>`,
            }}
          />
        )}
        <div className="qa-block-actions">
          {hasAnswer && (
            <button
              type="button"
              className={"qa-answer-toggle" + (collapsed ? "" : " is-open")}
              title={collapsed ? "展开答案" : "收起答案"}
              aria-label={collapsed ? "展开答案" : "收起答案"}
              aria-expanded={!collapsed}
              data-qa-answer-toggle=""
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleToggle}
            >
              <ChevronDown size={14} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
          {editable &&
            (confirmingDelete ? (
              <div
                className="qa-delete-confirm"
                role="group"
                aria-label="确认删除问答块"
              >
                <span className="qa-delete-confirm-text">确认删除？</span>
                <button
                  type="button"
                  className="qa-delete-confirm-btn"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={clearDeleteConfirm}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="qa-delete-confirm-btn is-danger"
                  disabled={!deleteArmed}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={confirmDelete}
                >
                  删除
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="qa-delete-btn"
                title="删除此问答块"
                aria-label="删除此问答块"
                onMouseDown={(e) => e.preventDefault()}
                onClick={requestDelete}
              >
                <Trash2 size={13} />
              </button>
            ))}
        </div>
      </div>
      <div
        ref={bodyRef}
        className={`qa-block-body ${isCollapsed ? "collapsed" : ""}`}
        onMouseDown={(event) => {
          if (!editable) return;
          const target = event.target as HTMLElement | null;
          if (!target || target.closest(".qa-answer-badge")) return;
          if (isCollapsed) {
            event.preventDefault();
            event.stopPropagation();
            expandAnswer(false);
            return;
          }
          const hitEmptyWrapper =
            target.classList.contains("qa-block-body") ||
            target.classList.contains("qa-block-content") ||
            target.hasAttribute("data-node-view-content") ||
            target.hasAttribute("data-node-view-content-react");
          if (hitEmptyWrapper || !target.closest(".qa-block-content") || !hasAnswer) {
            event.preventDefault();
            event.stopPropagation();
            focusAnswer();
            return;
          }
          // 从「问」子编辑器切回已有答案正文时，下一帧校验选区未因 WKWebView blur 跳到块外
          if (richMounted) {
            requestAnimationFrame(() => {
              if (editor.isDestroyed) return;
              const pos = getPos();
              if (typeof pos !== "number") return;
              const live = editor.state.doc.nodeAt(pos);
              if (!live || live.type.name !== "qaBlock") return;
              const { from, to } = editor.state.selection;
              if (from < pos + 1 || to > pos + live.nodeSize - 1) {
                focusAnswer();
              }
            });
          }
        }}
        onMouseUp={(event) => {
          if (!editable) return;
          const target = event.target as HTMLElement | null;
          if (!target || target.closest(".qa-answer-badge")) return;
          const hitEmptyWrapper =
            target.classList.contains("qa-block-body") ||
            target.classList.contains("qa-block-content") ||
            target.hasAttribute("data-node-view-content") ||
            target.hasAttribute("data-node-view-content-react");
          if (hitEmptyWrapper || !target.closest(".qa-block-content")) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onClick={(event) => {
          if (!editable) return;
          const target = event.target as HTMLElement | null;
          if (!target || target.closest(".qa-answer-badge")) return;
          if (isCollapsed) {
            event.preventDefault();
            event.stopPropagation();
            expandAnswer(false);
            return;
          }
          const hitEmptyWrapper =
            target.classList.contains("qa-block-body") ||
            target.classList.contains("qa-block-content") ||
            target.hasAttribute("data-node-view-content") ||
            target.hasAttribute("data-node-view-content-react");
          if (hitEmptyWrapper || !target.closest(".qa-block-content")) {
            event.preventDefault();
            event.stopPropagation();
            focusAnswer();
          }
        }}
      >
        <button
          type="button"
          className={
            "qa-answer-badge" +
            (hasAnswer ? " has-answer" : "") +
            (isCollapsed ? " is-collapsed" : "")
          }
          contentEditable={false}
          title={isCollapsed ? "点击展开答案" : "写入答案"}
          aria-label={isCollapsed ? "展开答案" : "写入答案"}
          aria-expanded={!isCollapsed}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (isCollapsed) {
              // 收起态点绿框「答」：立刻去框并把答案正文展示出来
              expandAnswer(false);
            } else {
              focusAnswer();
            }
          }}
        >
          答
        </button>
        <NodeViewContent
          className="qa-block-content"
          aria-hidden={isCollapsed}
        />
      </div>
      {!collapsed && qaTotal > 1 && (
        <div className="qa-block-footer" contentEditable={false}>
          <button
            type="button"
            className="qa-step-btn"
            disabled={ordinal <= 1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleStep(-1)}
          >
            <ChevronUp size={13} />
            <span>上一题</span>
          </button>
          <span className="qa-step-progress">
            {ordinal} / {qaTotal}
            {ordinal < qaTotal ? " · 滑到底继续下滚切下一题" : ""}
          </span>
          <button
            type="button"
            className="qa-step-btn is-next"
            disabled={ordinal >= qaTotal}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleStep(1)}
          >
            <span>下一题</span>
            <ChevronDown size={13} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const QABlock = Node.create({
  name: "qaBlock",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addOptions() {
    return {
      /** 打开笔记时答案是否默认折叠（由 EditorPane 按设置注入） */
      defaultCollapsed: false,
      /** 展开某题时由编辑器统一收起其他题并将当前题吸顶 */
      onExpandQA: null as ((pos: number) => void) | null,
      /** 切换到上一题或下一题 */
      onStepQA: null as ((pos: number, delta: -1 | 1) => void) | null,
    };
  },
  addAttributes() {
    return {
      question: { default: "" },
      questionDoc: { default: null },
      collapsed: { default: false },
    };
  },
  parseHTML() {
    return [{ tag: "section[data-qa-block]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "section",
      mergeAttributes(HTMLAttributes, { "data-qa-block": "" }),
      0,
    ];
  },
  addKeyboardShortcuts() {
    return {
      "Mod-a": () => {
        const { state, view } = this.editor;
        const { selection } = state;
        const { $from } = selection;
        for (let d = $from.depth; d >= 1; d--) {
          if ($from.node(d).type.name === "qaBlock") {
            const qaStart = $from.start(d);
            const qaEnd = $from.end(d);
            const target = TextSelection.create(state.doc, qaStart, qaEnd);
            // 已经全选当前回答内容时，放行给外层全选整篇文档
            if (selection.from <= target.from && selection.to >= target.to) {
              return false;
            }
            view.dispatch(state.tr.setSelection(target));
            return true;
          }
        }
        return false;
      },
      Backspace: () => {
        const { state, view } = this.editor;
        const { selection, doc } = state;
        if (!selection.empty) return false;
        const { $from } = selection;

        // Case 1: Empty top-level paragraph adjacent to a qaBlock -> delete ONLY this empty paragraph
        if (
          $from.depth === 1 &&
          $from.parent.type.name === "paragraph" &&
          $from.parent.content.size === 0
        ) {
          const index = $from.index(0);
          const prevNode = index > 0 ? doc.child(index - 1) : null;
          const nextNode =
            index + 1 < doc.childCount ? doc.child(index + 1) : null;
          if (
            (prevNode?.type.name === "qaBlock" ||
              nextNode?.type.name === "qaBlock") &&
            doc.childCount > 1
          ) {
            const from = $from.before(1);
            const to = $from.after(1);
            view.dispatch(state.tr.delete(from, to));
            return true;
          }
        }

        // Case 2: At the very start of the first child inside a qaBlock -> do not swallow/merge across qaBlock boundary
        for (let d = $from.depth; d >= 1; d--) {
          if ($from.node(d).type.name === "qaBlock") {
            const atStartOfQA = $from.pos === $from.start(d) + 1;
            if (atStartOfQA) {
              return true;
            }
            break;
          }
        }

        return false;
      },
      Delete: () => {
        const { state, view } = this.editor;
        const { selection, doc } = state;
        if (!selection.empty) return false;
        const { $from } = selection;

        // Empty top-level paragraph right before a qaBlock -> delete ONLY this empty paragraph
        if (
          $from.depth === 1 &&
          $from.parent.type.name === "paragraph" &&
          $from.parent.content.size === 0
        ) {
          const index = $from.index(0);
          const nextNode =
            index + 1 < doc.childCount ? doc.child(index + 1) : null;
          if (nextNode?.type.name === "qaBlock" && doc.childCount > 1) {
            const from = $from.before(1);
            const to = $from.after(1);
            view.dispatch(state.tr.delete(from, to));
            return true;
          }
        }

        return false;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("qaBlockNoNesting"),
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;
          const nested: { pos: number; node: PMNode }[] = [];
          const walk = (parent: PMNode, parentStart: number, inQa: boolean) => {
            parent.forEach((child, offset) => {
              const childPos = parentStart + offset;
              if (child.type.name === "qaBlock") {
                if (inQa) {
                  nested.push({ pos: childPos, node: child });
                  return;
                }
                walk(child, childPos + 1, true);
              } else if (child.childCount > 0) {
                walk(child, childPos + 1, inQa);
              }
            });
          };
          walk(newState.doc, 0, false);
          if (nested.length === 0) return null;

          const { schema } = newState;
          const flattenQa = (qaNode: PMNode): PMNode[] => {
            const blocks: PMNode[] = [];
            const qText = String(qaNode.attrs?.question || "").trim();
            if (qText && schema.nodes.paragraph) {
              const marks = schema.marks.bold ? [schema.marks.bold.create()] : [];
              blocks.push(
                schema.nodes.paragraph.create(null, [schema.text(qText, marks)]),
              );
            }
            qaNode.forEach((child) => {
              if (child.type.name === "qaBlock") {
                blocks.push(...flattenQa(child));
              } else {
                blocks.push(child);
              }
            });
            if (blocks.length === 0 && schema.nodes.paragraph) {
              blocks.push(schema.nodes.paragraph.create());
            }
            return blocks;
          };

          const tr = newState.tr;
          for (let i = nested.length - 1; i >= 0; i -= 1) {
            const { pos, node } = nested[i];
            const blocks = flattenQa(node);
            tr.replaceWith(pos, pos + node.nodeSize, Fragment.fromArray(blocks));
          }
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
  addNodeView() {
    return ReactNodeViewRenderer(QABlockView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        if (!target) return false;
        if (target.closest(".qa-block-head")) return true;
        if (target.closest(".qa-answer-badge, .qa-answer-bar, .qa-block-footer")) {
          return true;
        }
        // 点击答案区外框或 content 空白包装层（未点到具体正文节点）时，
        // 拦截 mousedown / mouseup / click 全部三阶段，防止 WKWebView 在松手时把光标弹到块外下一行
        if (
          (event.type === "mousedown" ||
            event.type === "mouseup" ||
            event.type === "click") &&
          (target.classList.contains("qa-block-body") ||
            target.classList.contains("qa-block-content") ||
            target.hasAttribute("data-node-view-content") ||
            target.hasAttribute("data-node-view-content-react") ||
            (target.tagName === "P" &&
              Boolean(target.closest(".qa-block-content")) &&
              (target.closest(".qa-block-content")?.textContent || "").trim() ===
                ""))
        ) {
          return true;
        }
        return false;
      },
    });
  },
  renderMarkdown(node, helpers) {
    const q = String(node.attrs?.question || "").trim() || "未命名问题";
    const body = helpers.renderChildren(node.content || []).trim();
    return `问：${q}\n答：${body}`;
  },
});
