import { useEffect, useMemo } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { TextStyle } from "@tiptap/extension-text-style";
import { decodeDocument } from "../model";
import { Callout } from "../Callout";
import { QABlock } from "../QABlock";
import { Highlight } from "../extensions/Highlight";
import { Underline } from "../extensions/Underline";
import { MemoryTape } from "../extensions/MemoryTape";
import { ToggleBlock } from "../extensions/ToggleBlock";
import { ColumnGroup, ColumnItem } from "../extensions/ColumnLayout";
import { StepsGroup, StepItem } from "../extensions/StepsBlock";
import { TabGroup, TabPanel } from "../extensions/TabGroup";
import { LinkBookmark } from "../extensions/LinkBookmark";
import { QingjiCodeBlock } from "../extensions/QingjiCodeBlock";

/**
 * 所见即所得的历史版本只读预览器（Notion / Craft 风格）：
 * 直接用轻记同一套只读 TipTap Schema + `.prose` 样式渲染历史文档，彻底告别 JSON 源码。
 */
export function HistoryVisualPreview({
  content,
  format,
}: {
  content: string;
  format: "qingji" | "md";
}) {
  const parsedContent = useMemo(() => {
    if (format === "md") return content;
    try {
      const decoded = decodeDocument(content);
      return decoded.content ?? { type: "doc", content: [{ type: "paragraph" }] };
    } catch {
      return { type: "doc", content: [{ type: "paragraph" }] };
    }
  }, [content, format]);

  const extensions = useMemo(
    () => [
      StarterKit.configure({ codeBlock: false }),
      Markdown,
      TextStyle,
      Highlight.configure({ multicolor: true }),
      Underline,
      MemoryTape,
      QingjiCodeBlock,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      Callout,
      QABlock.configure({ defaultCollapsed: false }),
      ToggleBlock,
      TabGroup,
      TabPanel,
      ColumnGroup,
      ColumnItem,
      StepsGroup,
      StepItem,
      LinkBookmark,
    ],
    [],
  );

  const editor = useEditor(
    {
      extensions,
      editable: false,
      content: parsedContent,
      contentType: format === "md" ? "markdown" : undefined,
      editorProps: {
        attributes: {
          class: "prose qj-history-prose",
        },
      },
    },
    [format],
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (format === "md") {
      editor.commands.setContent(content, {
        emitUpdate: false,
        contentType: "markdown",
      });
    } else {
      editor.commands.setContent(parsedContent, { emitUpdate: false });
    }
  }, [editor, content, format, parsedContent]);

  return (
    <div className="qj-history-visual-scroll">
      <div className="qj-history-visual-paper">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
