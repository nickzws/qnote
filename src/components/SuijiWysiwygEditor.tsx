import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import {
  Extension,
  InputRule,
  textblockTypeInputRule,
  wrappingInputRule,
} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import Code from "@tiptap/extension-code";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import {
  Color,
  FontFamily,
  FontSize,
  TextStyle,
} from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import {
  handleAndroidBeforeInputMarkdown,
  handleSmartMarkdownPaste,
  markNextPastePlainText,
} from "../markdownPaste";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { normalizeFullWidthMarkdownLine } from "../suiji";
import { Highlight } from "../extensions/Highlight";
import { Underline } from "../extensions/Underline";
import { CodeHighlight } from "../extensions/CodeHighlight";
import { mathBlock, mathFormula } from "../extensions/MathFormula";
import { ToggleBlock } from "../extensions/ToggleBlock";
import { Callout } from "../Callout";
import { decorateMarkdownAlerts } from "../markdownAlerts";
import { SuijiFormatBar } from "./SuijiFormatBar";

/**
 * Full-width-punctuation Markdown input rules for Chinese IME users:
 * - `》 ` -> blockquote (identical to `> `)
 * - `＃ ` / `＃＃ ` / `＃＃＃ ` -> headings (identical to `# ` / `## ` / `### `)
 * - `【】 ` / `[] ` / `[ ] ` / `- 【】 ` -> task item (identical to `- [ ] `)
 * - `· ` / `• ` / `— ` -> bullet list (identical to `- `)
 * - `—— ` -> horizontal rule (identical to `---`)
 */
const FullWidthMarkdownInputRules = Extension.create({
  name: "fullWidthMarkdownInputRules",
  addInputRules() {
    const { schema } = this.editor;
    const rules: InputRule[] = [];

    if (schema.nodes.blockquote) {
      rules.push(
        wrappingInputRule({
          find: /^\s*》\s$/,
          type: schema.nodes.blockquote,
        }),
      );
    }

    if (schema.nodes.heading) {
      rules.push(
        textblockTypeInputRule({
          find: /^(＃{1,6})\s$/,
          type: schema.nodes.heading,
          getAttributes: (match) => ({ level: match[1].length }),
        }),
      );
    }

    if (schema.nodes.bulletList) {
      rules.push(
        wrappingInputRule({
          find: /^\s*[·•—]\s$/,
          type: schema.nodes.bulletList,
        }),
      );
    }

    if (schema.nodes.taskItem) {
      rules.push(
        wrappingInputRule({
          find: /^\s*(?:[-*+]\s+)?(?:【\s*】|\[\s*\])\s$/,
          type: schema.nodes.taskItem,
          getAttributes: () => ({ checked: false }),
        }),
      );
    }

    if (schema.nodes.horizontalRule) {
      rules.push(
        new InputRule({
          find: /^——\s$/,
          handler: ({ state, range }) => {
            const { tr } = state;
            tr.replaceWith(
              range.from - 1,
              range.to,
              schema.nodes.horizontalRule.create(),
            );
          },
        }),
      );
    }

    return rules;
  },
});

/** 碎碎念以 Markdown 文本落盘：高亮/下划线必须显式序列化回标记，否则保存后格式丢失 */
const SuijiHighlight = Highlight.extend({
  renderMarkdown(node, helpers) {
    return `==${helpers.renderChildren(node.content || [])}==`;
  },
});
const SuijiUnderline = Underline.extend({
  renderMarkdown(node, helpers) {
    return `<u>${helpers.renderChildren(node.content || [])}</u>`;
  },
});
/** 与正文一致的行内代码：允许叠加下划线等其它标记 */
const SuijiInlineCode = Code.extend({ excludes: "" });

/**
 * 文字颜色 / 字号 / 字体：碎碎念以 Markdown 落盘，
 * 这些属性没有原生 Markdown 语法，必须显式写成 <span style>，否则保存即丢失。
 */
const SuijiTextStyle = TextStyle.extend({
  renderMarkdown(node, helpers) {
    const attrs = (node.attrs || {}) as {
      color?: string | null;
      fontSize?: string | null;
      fontFamily?: string | null;
    };
    const children = helpers.renderChildren(node.content || []);
    const style = [
      attrs.color ? `color: ${attrs.color}` : "",
      attrs.fontSize ? `font-size: ${attrs.fontSize}` : "",
      attrs.fontFamily ? `font-family: ${attrs.fontFamily}` : "",
    ]
      .filter(Boolean)
      .join("; ");
    if (!style) return children;
    return `<span style="${style}">${children}</span>`;
  },
});

/**
 * 把 Markdown 写进编辑器：先解析成 JSON，再把 GitHub 风格的
 * `> [!NOTE]` 提示块还原成 callout 节点，保证「保存 → 重开」格式不退化。
 */
function applyMarkdownContent(editor: Editor, markdown: string) {
  const normalized = markdown
    .split(/\r?\n/)
    .map(normalizeFullWidthMarkdownLine)
    .join("\n");
  try {
    const manager = (editor as unknown as {
      markdown?: { parse?: (md: string) => unknown };
    }).markdown;
    const json = manager?.parse?.(normalized);
    if (json && typeof json === "object") {
      editor.commands.setContent(
        decorateMarkdownAlerts(json as never) as never,
        { emitUpdate: false },
      );
      return;
    }
  } catch {
    // 解析失败时退回 tiptap 自带的 markdown 内容类型
  }
  editor.commands.setContent(normalized, {
    emitUpdate: false,
    contentType: "markdown",
  });
}

/**
 * useEditor 在 StrictMode 双挂载或编辑器重建后，ref 可能仍指向已销毁的实例。
 * 以当前 EditorView.dom 上标记的编辑器为准，保证粘贴/快捷键总是作用在活的编辑器上。
 */
function resolveLiveEditor(view: { dom: HTMLElement }): Editor | null {
  const marked = (view.dom as unknown as { __qjEditor?: Editor }).__qjEditor;
  if (marked && !marked.isDestroyed && marked.schema) return marked;
  return null;
}

/** Markdown 解析失败时的兜底：按段落插入纯文本，绝不让粘贴变成“什么都没发生” */
function insertPlainTextFallback(editor: Editor, text: string): boolean {
  const content = text.split(/\r?\n/).map((line) =>
    line
      ? { type: "paragraph", content: [{ type: "text", text: line }] }
      : { type: "paragraph" },
  );
  try {
    return editor.chain().focus().insertContent(content).run();
  } catch {
    return false;
  }
}

export type SuijiWysiwygHandle = {  focus: (options?: { scrollIntoView?: boolean }) => void;
  clear: () => void;
  setMarkdown: (md: string) => void;
  getMarkdown: () => string;
  toggleHeading: (level?: 1 | 2 | 3) => void;
  toggleBold: () => void;
  toggleBulletList: () => void;
  toggleTaskList: () => void;
  toggleBlockquote: () => void;
  toggleCodeBlock: () => void;
  insertImagePlaceholder: () => void;
};

type Props = {
  value: string;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  minHeight?: number;
  className?: string;
  /** 碎碎念等快速录入场景：回车发送，Shift+回车换行（列表/引用/标题内仍保持编辑器默认行为） */
  submitOnEnter?: boolean;
  /** 在编辑区上方显示格式工具条（闪念详情页使用） */
  toolbar?: boolean;
  onChange: (markdown: string) => void;
  onFocus?: () => void;
  onSubmit?: () => void;
  onEscape?: () => void;
};

/** 光标位于普通段落（不在列表/标题/引用/代码块）时，回车才用于发送 */
function isPlainParagraphContext(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  if ($from.parent.type.name !== "paragraph") return false;
  return !(
    editor.isActive("bulletList") ||
    editor.isActive("orderedList") ||
    editor.isActive("taskList") ||
    editor.isActive("listItem") ||
    editor.isActive("blockquote") ||
    editor.isActive("heading") ||
    editor.isActive("codeBlock")
  );
}

function serializeEditorMarkdown(editor: ReturnType<typeof useEditor>): string {
  if (!editor) return "";
  try {
    const md = (editor as unknown as { getMarkdown?: () => string }).getMarkdown?.();
    if (typeof md === "string" && md.trim()) {
      return md.replace(/\n{3,}/g, "\n\n").trim();
    }
  } catch {
    // Fallback to plain text if markdown serializer throws
  }
  const plain = editor.getText().trim();
  if (plain) return plain;
  // 兜底：中文输入法尚未上屏确认时，直接读取 DOM 文本，避免点「记录」或 ⌘S 读到空串
  try {
    return ((editor.view.dom as HTMLElement).innerText || "").trim();
  } catch {
    return "";
  }
}

export const SuijiWysiwygEditor = forwardRef<SuijiWysiwygHandle, Props>(
  function SuijiWysiwygEditor(
    {
      value,
      placeholder = "记下此刻的想法… 支持 # 标题、> 或 》 引用、- [ ] 任务、**加粗**（所见即所得）",
      disabled = false,
      autoFocus = false,
      minHeight = 68,
      className = "",
      submitOnEnter = false,
      toolbar = false,
      onChange,
      onFocus,
      onSubmit,
      onEscape,
    },
    ref,
  ) {
    const lastEmittedRef = useRef<string>(value);
    const onChangeRef = useRef(onChange);
    const onFocusRef = useRef(onFocus);
    const onSubmitRef = useRef(onSubmit);
    const onEscapeRef = useRef(onEscape);
    onChangeRef.current = onChange;
    onFocusRef.current = onFocus;
    onSubmitRef.current = onSubmit;
    onEscapeRef.current = onEscape;

    const normalizedInitial = value
      .split(/\r?\n/)
      .map(normalizeFullWidthMarkdownLine)
      .join("\n");

    const editorRef = useRef<Editor | null>(null);
    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4] },
          underline: false,
          code: false,
        }),
        SuijiTextStyle,
        Color,
        FontSize,
        FontFamily,
        SuijiInlineCode,
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit.configure({ table: { resizable: false } }),
        Image.configure({ allowBase64: true }),
        SuijiHighlight,
        SuijiUnderline,
        CodeHighlight,
        Callout,
        ToggleBlock,
        mathFormula(),
        mathBlock(),
        Placeholder.configure({ placeholder }),
        Markdown,
        FullWidthMarkdownInputRules,
      ],
      content: normalizedInitial,
      contentType: "markdown",
      editable: !disabled,
      editorProps: {
        attributes: {
          class: "qj-suiji-wysiwyg-prose prose",
          style: `min-height: ${minHeight}px;`,
        },
        handleDOMEvents: {
          beforeinput: (_view, event) => {
            const ed = resolveLiveEditor(_view) ?? editorRef.current;
            return ed
              ? handleAndroidBeforeInputMarkdown(ed, event as InputEvent)
              : false;
          },
        },
        handlePaste: (_view, event) => {
          const ed = resolveLiveEditor(_view) ?? editorRef.current;
          if (!ed || ed.isDestroyed || !ed.schema) return false;
          try {
            return handleSmartMarkdownPaste(ed, event);
          } catch (error) {
            console.warn(
              "[qj-paste] Markdown 粘贴解析失败，回退为纯文本插入",
              error,
            );
            const text = event.clipboardData?.getData("text/plain") || "";
            if (!text.trim()) return false;
            event.preventDefault();
            return insertPlainTextFallback(ed, text);
          }
        },
        handleKeyDown: (_view, event) => {
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === "v"
          ) {
            markNextPastePlainText();
          }
          if (
            (event.metaKey || event.ctrlKey) &&
            (event.key === "Enter" ||
              event.key.toLowerCase() === "s" ||
              event.code === "KeyS")
          ) {
            event.preventDefault();
            event.stopPropagation();
            onSubmitRef.current?.();
            return true;
          }
          if (onEscapeRef.current && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onEscapeRef.current();
            return true;
          }
          const editing = resolveLiveEditor(_view) ?? editorRef.current;
          const composing =
            event.isComposing || (event as KeyboardEvent).keyCode === 229;
          if (
            submitOnEnter &&
            editing &&
            !composing &&
            event.key === "Enter" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            isPlainParagraphContext(editing)
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (event.shiftKey) {
              // Shift+回车换行：拆成新段落，Markdown 序列化时才能无损保留
              editing.chain().splitBlock().run();
            } else {
              onSubmitRef.current?.();
            }
            return true;
          }
          return false;
        },
      },
      onCreate: ({ editor: ed }) => {
        editorRef.current = ed;
        (ed.view.dom as unknown as { __qjEditor?: Editor }).__qjEditor = ed;
        // 提示块在 Markdown 里是 `> [!NOTE]`，创建后需要还原成 callout 节点
        if (value.includes("[!")) {
          try {
            applyMarkdownContent(ed, value);
          } catch {
            /* 还原失败时保持 blockquote 形态，不影响编辑 */
          }
        }
        if (autoFocus && !disabled) {
          try {
            (ed.view.dom as HTMLElement).focus({ preventScroll: true });
            ed.commands.focus("end");
          } catch {
            /* ignore */
          }
        }
      },
      onFocus: () => {
        onFocusRef.current?.();
      },
      onUpdate: ({ editor: ed }) => {
        const md = serializeEditorMarkdown(ed);
        lastEmittedRef.current = md;
        onChangeRef.current(md);
      },
    });
    if (editor && !editor.isDestroyed && editor.schema) {
      editorRef.current = editor;
    }

    useEffect(() => {
      if (!editor) return;
      editor.setEditable(!disabled);
    }, [editor, disabled]);

    useEffect(() => {
      if (!editor || editor.isDestroyed) return;
      (editor.view.dom as HTMLElement).style.minHeight = `${minHeight}px`;
    }, [editor, minHeight]);

    useEffect(() => {
      if (!editor || !autoFocus || disabled) return;
      try {
        (editor.view.dom as HTMLElement).focus({ preventScroll: true });
        editor.commands.focus("end");
      } catch {
        /* ignore */
      }
      const raf = requestAnimationFrame(() => {
        if (!editor.isDestroyed) {
          (editor.view.dom as HTMLElement).focus({ preventScroll: true });
          editor.commands.focus("end");
        }
      });
      const timer = window.setTimeout(() => {
        if (!editor.isDestroyed) {
          (editor.view.dom as HTMLElement).focus({ preventScroll: true });
          editor.commands.focus("end");
        }
      }, 80);
      return () => {
        cancelAnimationFrame(raf);
        window.clearTimeout(timer);
      };
    }, [editor, autoFocus, disabled]);

    // Sync external resets (e.g., clearing draft after submit)
    useEffect(() => {
      if (!editor) return;
      if (value === lastEmittedRef.current) return;
      lastEmittedRef.current = value;
      applyMarkdownContent(editor, value);
    }, [editor, value]);

    useImperativeHandle(
      ref,
      () => ({
        focus: (options) =>
          editor?.commands.focus("end", {
            scrollIntoView: options?.scrollIntoView ?? true,
          }),
        clear: () => {
          lastEmittedRef.current = "";
          editor?.commands.clearContent(false);
        },
        setMarkdown: (md: string) => {
          lastEmittedRef.current = md;
          if (!editor) return;
          applyMarkdownContent(editor, md);
        },
        getMarkdown: () => serializeEditorMarkdown(editor),
        toggleHeading: (level = 2) => {
          editor?.chain().focus().toggleHeading({ level }).run();
        },
        toggleBold: () => {
          editor?.chain().focus().toggleBold().run();
        },
        toggleBulletList: () => {
          editor?.chain().focus().toggleBulletList().run();
        },
        toggleTaskList: () => {
          editor?.chain().focus().toggleTaskList().run();
        },
        toggleBlockquote: () => {
          editor?.chain().focus().toggleBlockquote().run();
        },
        toggleCodeBlock: () => {
          editor?.chain().focus().toggleCodeBlock().run();
        },
        insertImagePlaceholder: () => {
          editor
            ?.chain()
            .focus()
            .insertContent("![图片](assets/image.png)")
            .run();
        },
      }),
      [editor],
    );

    return (
      <div
        className={
          "qj-suiji-wysiwyg" + (toolbar ? " has-toolbar" : "") + ` ${className}`
        }
      >
        {toolbar && editor && !disabled && (
          <SuijiFormatBar editor={editor} />
        )}
        <EditorContent editor={editor} />
      </div>
    );
  },
);
