import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import { decodeDocument } from "./model";
import type { Note } from "./types";
import { Callout } from "./Callout";
import { QABlock } from "./QABlock";
import { ImageGrid } from "./ImageGrid";
import { pageCards } from "./PageCards";
import { noteImage } from "./NoteImage";
import { Highlight } from "./extensions/Highlight";
import { Underline } from "./extensions/Underline";
import { BlockStyle } from "./extensions/BlockStyle";
import { mathBlock, mathFormula } from "./extensions/MathFormula";
import { QNoteCodeBlock } from "./extensions/QNoteCodeBlock";
import { ToggleBlock } from "./extensions/ToggleBlock";
import { TabGroup, TabPanel } from "./extensions/TabGroup";
import { ColumnGroup, ColumnItem } from "./extensions/ColumnLayout";
import { StepsGroup, StepItem } from "./extensions/StepsBlock";
import { LinkBookmark } from "./extensions/LinkBookmark";
import { OutlineItem, OutlineList } from "./extensions/OutlineList";
import { LeadingEmptyBlock } from "./extensions/LeadingEmptyBlock";
import { TodoProgressBar } from "./extensions/TodoProgressBar";

// 与编辑器保持一致：QNote 笔记禁用默认 code / codeBlock，改用可叠加划线的自定义实现。
const InlineCode = Code.extend({ excludes: "" });

let manager: MarkdownManager | null = null;

/**
 * 独立于编辑器的 Markdown 序列化器：整库导出时不需要为每篇笔记创建 Editor 实例。
 * 这里注册的扩展必须覆盖所有实现了 renderMarkdown 的块，否则该块会退化成纯文本。
 */
function markdownManager(): MarkdownManager {
  if (!manager) {
    manager = new MarkdownManager({
      extensions: [
        StarterKit.configure({
          underline: false,
          link: { openOnClick: false },
          codeBlock: false,
          code: false,
        }),
        TextStyle,
        Color,
        Highlight,
        Underline,
        InlineCode,
        BlockStyle,
        QNoteCodeBlock,
        mathFormula(() => {}),
        mathBlock(() => {}),
        TaskList,
        TaskItem.configure({ nested: true }),
        OutlineList,
        OutlineItem,
        TableKit,
        Callout,
        QABlock,
        ToggleBlock,
        TabGroup,
        TabPanel,
        ColumnGroup,
        ColumnItem,
        StepsGroup,
        StepItem,
        LinkBookmark,
        LeadingEmptyBlock,
        TodoProgressBar,
        ImageGrid,
        noteImage("", "", true),
        ...pageCards("", "", true, () => {}),
      ],
    });
  }
  return manager;
}

/** 单篇 QNote 文档转 Markdown，供整库导出复用；解析失败时抛错由调用方计入失败数。 */
export function qnoteToMarkdown(raw: string): string {
  const doc = decodeDocument(raw);
  const output = markdownManager().serialize(doc.content);
  if (!output) return "";
  return output.endsWith("\n") ? output : `${output}\n`;
}

/** 导出的相对路径：QNote 笔记的 .qn 换成 .md，Markdown 笔记保持原路径。 */
export function exportPathFor(note: Note): string {
  return note.path.replace(/\.qn$/i, ".md");
}

/** 每篇笔记写出的内容：QNote 文档做无损转换，Markdown 原样复制。 */
export function exportContentFor(note: Note, raw: string): string {
  return note.format === "qingji" ? qnoteToMarkdown(raw) : raw;
}
