import { useEffect, useRef } from "react";
import { Node as TiptapNode, type JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import BoldMark from "@tiptap/extension-bold";
import ItalicMark from "@tiptap/extension-italic";
import StrikeMark from "@tiptap/extension-strike";
import CodeMark from "@tiptap/extension-code";
import LinkMark from "@tiptap/extension-link";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import {
  Bold,
  Highlighter,
  Italic,
  RemoveFormatting,
  Underline as UnderlineIcon,
} from "lucide-react";
import { Highlight } from "../extensions/Highlight";
import { Underline } from "../extensions/Underline";

const SingleParagraphDoc = TiptapNode.create({
  name: "doc",
  topNode: true,
  content: "paragraph",
});

const InlineCode = CodeMark.extend({ excludes: "" });

const MINI_HIGHLIGHTS = [
  { label: "暖黄高亮", value: "#FEF3C7" },
  { label: "鼠尾草绿高亮", value: "#EBF4EB" },
  { label: "雾蓝高亮", value: "#EBF3FA" },
  { label: "柔红高亮", value: "#FDECEC" },
];

/**
 * 思维导图单节点临时富文本编辑器：
 * 仅在双击编辑某一个节点时挂载，回车或失焦后提交 paragraph JSON 并立即销毁。
 * 任何时刻全屏最多 1 个实例，既支持加粗/高亮浮窗，又保持绝对零卡顿。
 */
export function MindMapNodeEditor({
  initialParagraph,
  onCommit,
  onCancel,
}: {
  initialParagraph: JSONContent;
  onCommit: (paragraphJson: JSONContent) => void;
  onCancel: () => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef(false);
  const onCommitRef = useRef(onCommit);
  const onCancelRef = useRef(onCancel);
  onCommitRef.current = onCommit;
  onCancelRef.current = onCancel;

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      SingleParagraphDoc,
      Paragraph,
      Text,
      BoldMark,
      ItalicMark,
      StrikeMark,
      InlineCode,
      LinkMark.configure({ openOnClick: false }),
      TextStyle,
      Color,
      Highlight,
      Underline,
    ],
    content: {
      type: "doc",
      content: [
        initialParagraph?.type === "paragraph"
          ? initialParagraph
          : { type: "paragraph" },
      ],
    },
    editorProps: {
      attributes: {
        class: "qj-mm-mini-prosemirror",
      },
      handleKeyDown: (view, event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          event.stopPropagation();
          if (!doneRef.current) {
            doneRef.current = true;
            const docJson = view.state.doc.toJSON();
            const para = docJson.content?.[0] ?? { type: "paragraph" };
            onCommitRef.current(para);
          }
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          if (!doneRef.current) {
            doneRef.current = true;
            onCancelRef.current();
          }
          return true;
        }
        return false;
      },
    },
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    // 聚焦并将光标放到末尾
    requestAnimationFrame(() => {
      if (!editor.isDestroyed) {
        editor.commands.focus("end");
      }
    });
  }, [editor]);

  // 点击节点编辑器和迷你浮窗外部时提交保存
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (doneRef.current) return;
      const target = e.target as globalThis.Node | null;
      if (wrapperRef.current && target && wrapperRef.current.contains(target)) {
        return;
      }
      if (editor && !editor.isDestroyed) {
        doneRef.current = true;
        const docJson = editor.getJSON();
        const para = docJson.content?.[0] ?? { type: "paragraph" };
        onCommitRef.current(para);
      }
    };
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [editor]);

  if (!editor) return null;

  const activeHighlight = String(editor.getAttributes("highlight").color || "");

  return (
    <div
      ref={wrapperRef}
      className="qj-mm-node-editor"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <div
        className="qj-mm-mini-toolbar"
        role="toolbar"
        aria-label="节点文字样式"
        onMouseDown={(e) => e.preventDefault()}
      >
        <button
          type="button"
          title="加粗"
          aria-label="加粗"
          className={editor.isActive("bold") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleBold().run()}
        >
          <Bold size={13} />
        </button>
        <button
          type="button"
          title="斜体"
          aria-label="斜体"
          className={editor.isActive("italic") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleItalic().run()}
        >
          <Italic size={13} />
        </button>
        <button
          type="button"
          title="下划线"
          aria-label="下划线"
          className={editor.isActive("underline") ? "active" : ""}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <UnderlineIcon size={13} />
        </button>
        <span className="qj-mm-mini-sep" />
        <span className="qj-mm-mini-hl-icon" aria-hidden="true">
          <Highlighter size={12} />
        </span>
        {MINI_HIGHLIGHTS.map((swatch) => {
          const active =
            activeHighlight.toLowerCase() === swatch.value.toLowerCase();
          return (
            <button
              key={swatch.value}
              type="button"
              title={swatch.label}
              aria-label={swatch.label}
              className={`qj-mm-mini-swatch ${active ? "active" : ""}`}
              style={{ backgroundColor: swatch.value }}
              onClick={() =>
                active
                  ? editor.chain().focus().unsetHighlightColor().run()
                  : editor.chain().focus().setHighlightColor(swatch.value).run()
              }
            />
          );
        })}
        <span className="qj-mm-mini-sep" />
        <button
          type="button"
          title="清除样式"
          aria-label="清除样式"
          onClick={() => editor.chain().focus().unsetAllMarks().run()}
        >
          <RemoveFormatting size={13} />
        </button>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
