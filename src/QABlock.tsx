import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Node, mergeAttributes, type Editor, type JSONContent } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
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
}: {
  initialDoc: JSONContent;
  editable: boolean;
  highlightOnly?: boolean;
  outerEditor: Editor;
  autoFocus: boolean;
  onSync: (question: string, questionDoc: JSONContent) => void;
  onCanUnmount: (canUnmount: boolean) => void;
}) {
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [formulaLatex, setFormulaLatex] = useState("");
  const formulaPosRef = useRef<number | null>(null);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;
  const qEditorRef = useRef<Editor | null>(null);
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
        onCanUnmount(!cur.isFocused && cur.state.selection.empty);
      },
      onUpdate: ({ editor: cur }) => {
        const plain = cur.getText({ blockSeparator: "\n" });
        const json = cur.getJSON();
        onSyncRef.current(plain, json);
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

  useEffect(() => {
    if (qEditor && autoFocus && editable) {
      requestAnimationFrame(() => {
        if (!qEditor.isDestroyed) {
          qEditor.commands.focus("end");
        }
      });
    }
  }, [qEditor, autoFocus, editable]);

  // 卸载前兜底同步一次提问内容，防止移动端快速点击返回时未触发 onBlur 导致丢数据
  useEffect(() => {
    return () => {
      if (qEditor && !qEditor.isDestroyed) {
        const plain = qEditor.getText({ blockSeparator: "\n" });
        const json = qEditor.getJSON();
        onSyncRef.current(plain, json);
      }
    };
  }, [qEditor]);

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
    () => defaultCollapsed || attrCollapsed,
  );
  const [richMounted, setRichMounted] = useState(false);
  const [autoFocusRich, setAutoFocusRich] = useState(false);
  const canUnmountRef = useRef(true);
  const hoveredRef = useRef(false);
  const lastAttr = useRef(attrCollapsed);
  const editable = editor.isEditable;
  const tapeSettings = useTapeSettings();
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

  // 点「答」或答案区空白处，把光标送进答案末尾
  const focusAnswer = () => {
    if (!editable) return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    editor.chain().focus(pos + node.nodeSize - 1).run();
  };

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

  const handleToggle = () => {
    const next = !collapsed;
    const opts = extension.options as {
      onExpandQA?: ((pos: number) => void) | null;
    };
    if (!next && opts.onExpandQA) {
      const pos = getPos();
      if (typeof pos === "number") {
        setCollapsed(false);
        opts.onExpandQA(pos);
        return;
      }
    }
    setCollapsed(next);
    if (editable) {
      updateAttributes({ collapsed: next });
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

  const handleSyncQuestion = useCallback(
    (nextPlain: string, nextDoc: JSONContent) => {
      updateAttributes({
        question: nextPlain,
        questionDoc: nextDoc,
      });
    },
    [updateAttributes],
  );

  const handleCanUnmount = useCallback((canUnmount: boolean) => {
    canUnmountRef.current = canUnmount;
    if (canUnmount && !hoveredRef.current) {
      setRichMounted(false);
      setAutoFocusRich(false);
    }
  }, []);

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
            setAutoFocusRich(false);
            setRichMounted(true);
          }
        }}
        onTouchStart={() => {
          hoveredRef.current = true;
          if (canHighlight && !richMounted) {
            setAutoFocusRich(false);
            setRichMounted(true);
          }
        }}
        onMouseLeave={() => {
          hoveredRef.current = false;
          if (richMounted && canUnmountRef.current) {
            setRichMounted(false);
            setAutoFocusRich(false);
          }
        }}
      >
        <div className="qa-head-badges">
          <span className="qa-badge">问{ordinal > 0 ? ordinal : ""}</span>
          <button
            type="button"
            className={"qa-badge qa-answer-toggle" + (collapsed ? "" : " is-open")}
            title={collapsed ? "展开答案" : "收起答案"}
            aria-label={collapsed ? "展开答案" : "收起答案"}
            aria-expanded={!collapsed}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleToggle}
          >
            答
          </button>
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
                setAutoFocusRich(true);
                setRichMounted(true);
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
                setAutoFocusRich(true);
                setRichMounted(true);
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
          {editable && (
            <button
              type="button"
              className="qa-delete-btn"
              title="删除此问答块"
              aria-label="删除此问答块"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => deleteNode()}
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
      <div
        className={`qa-block-body ${collapsed ? "collapsed" : ""}`}
        aria-hidden={collapsed}
        onClick={(event) => {
          if (
            !editable ||
            (event.target as HTMLElement).closest(".qa-block-content")
          ) {
            return;
          }
          focusAnswer();
        }}
      >
        <NodeViewContent className="qa-block-content" />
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
  addNodeView() {
    return ReactNodeViewRenderer(QABlockView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qa-block-head"));
      },
    });
  },
  renderMarkdown(node, helpers) {
    const q = String(node.attrs?.question || "").trim() || "未命名问题";
    const body = helpers.renderChildren(node.content || []).trim();
    return `问：${q}\n答：${body}`;
  },
});
