import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import {
  Extension,
  InputRule,
  textblockTypeInputRule,
  wrappingInputRule,
} from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { normalizeFeishuMarkdownLine } from "../suiji";

/**
 * Feishu-compatible Markdown input rules for Chinese IME users:
 * - `》 ` -> blockquote (identical to `> `)
 * - `＃ ` / `＃＃ ` / `＃＃＃ ` -> headings (identical to `# ` / `## ` / `### `)
 * - `【】 ` / `[] ` / `[ ] ` / `- 【】 ` -> task item (identical to `- [ ] `)
 * - `· ` / `• ` / `— ` -> bullet list (identical to `- `)
 * - `—— ` -> horizontal rule (identical to `---`)
 */
const FeishuMarkdownInputRules = Extension.create({
  name: "feishuMarkdownInputRules",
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

export type SuijiWysiwygHandle = {
  focus: () => void;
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
  onChange: (markdown: string) => void;
  onFocus?: () => void;
  onSubmit?: () => void;
};

function serializeEditorMarkdown(editor: ReturnType<typeof useEditor>): string {
  if (!editor) return "";
  try {
    const md = (editor as unknown as { getMarkdown?: () => string }).getMarkdown?.();
    if (typeof md === "string") {
      return md.replace(/\n{3,}/g, "\n\n").trim();
    }
  } catch {
    // Fallback to plain text if markdown serializer throws
  }
  return editor.getText().trim();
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
      onChange,
      onFocus,
      onSubmit,
    },
    ref,
  ) {
    const lastEmittedRef = useRef<string>(value);
    const onChangeRef = useRef(onChange);
    const onFocusRef = useRef(onFocus);
    const onSubmitRef = useRef(onSubmit);
    onChangeRef.current = onChange;
    onFocusRef.current = onFocus;
    onSubmitRef.current = onSubmit;

    const normalizedInitial = value
      .split(/\r?\n/)
      .map(normalizeFeishuMarkdownLine)
      .join("\n");

    const editor = useEditor({
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4] },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Placeholder.configure({ placeholder }),
        Markdown,
        FeishuMarkdownInputRules,
      ],
      content: normalizedInitial,
      contentType: "markdown",
      editable: !disabled,
      editorProps: {
        attributes: {
          class: "qj-suiji-wysiwyg-prose prose",
          style: `min-height: ${minHeight}px;`,
        },
        handleKeyDown: (_view, event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            onSubmitRef.current?.();
            return true;
          }
          return false;
        },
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

    useEffect(() => {
      if (!editor) return;
      editor.setEditable(!disabled);
    }, [editor, disabled]);

    useEffect(() => {
      if (!editor || !autoFocus) return;
      requestAnimationFrame(() => {
        editor.commands.focus("end");
      });
    }, [editor, autoFocus]);

    // Sync external resets (e.g., clearing draft after submit)
    useEffect(() => {
      if (!editor) return;
      if (value === lastEmittedRef.current) return;
      lastEmittedRef.current = value;
      const normalized = value
        .split(/\r?\n/)
        .map(normalizeFeishuMarkdownLine)
        .join("\n");
      editor.commands.setContent(normalized, {
        emitUpdate: false,
        contentType: "markdown",
      });
    }, [editor, value]);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => editor?.commands.focus("end"),
        clear: () => {
          lastEmittedRef.current = "";
          editor?.commands.clearContent(false);
        },
        setMarkdown: (md: string) => {
          lastEmittedRef.current = md;
          const normalized = md
            .split(/\r?\n/)
            .map(normalizeFeishuMarkdownLine)
            .join("\n");
          editor?.commands.setContent(normalized, {
            emitUpdate: false,
            contentType: "markdown",
          });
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
      <div className={`qj-suiji-wysiwyg ${className}`}>
        <EditorContent editor={editor} />
      </div>
    );
  },
);
