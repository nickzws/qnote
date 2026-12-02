import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import { Callout } from "./Callout";
import { QABlock } from "./QABlock";
import { ImageGrid } from "./ImageGrid";
import { pageCards } from "./PageCards";
import { noteImage } from "./NoteImage";
import { Highlight } from "./extensions/Highlight";
import { Underline } from "./extensions/Underline";
import { MemoryTape } from "./extensions/MemoryTape";
import { BlockStyle } from "./extensions/BlockStyle";
import { mathBlock, mathFormula } from "./extensions/MathFormula";
import { QNoteCodeBlock } from "./extensions/QNoteCodeBlock";
import { ToggleBlock } from "./extensions/ToggleBlock";
import { OutlineItem, OutlineList } from "./extensions/OutlineList";
import { LeadingEmptyBlock } from "./extensions/LeadingEmptyBlock";
import { TodoProgressBar } from "./extensions/TodoProgressBar";
import { decodeDocument, encodeDocument } from "./model";
import { decorateMarkdownAlerts } from "./markdownAlerts";
import { preprocessExternalMarkdown } from "./markdownPaste";
import { DIALOG_FOLDER_NAME } from "./folderDirectory";

export const QA_INBOX_NOTE_NAME = "问答收件箱";
export const QA_INBOX_NOTE_PATH = `${DIALOG_FOLDER_NAME}/${QA_INBOX_NOTE_NAME}.qn`;
export const QA_LAST_TARGET_KEY = "qingji.qa-dropbox-last-target.v1";

export type ParsedQAEntry = {
  question: string;
  answerMarkdown: string;
};

/** 标准可下载的 QNote 问答 Markdown 模板 */
export const QA_TEMPLATE_MARKDOWN = `# QNote 问答导入模板
<!--
使用说明：
1. 每道题以 \`## Q: 问题内容\` 开头（也兼容 \`问：\`、\`Q:\` 等写法）。
2. 问题下方直接写答案，支持完整 Markdown（加粗、列表、表格、代码块、$LaTeX$ 公式、> [!NOTE] 高亮块）。
3. 不同题目之间可以用 \`---\` 分隔，也可以直接写下一条 \`## Q:\`。
4. 将本文件上传到 QNote「问答投递箱 → 批量导入」，或直接粘贴内容即可一键导入。
-->

## Q: 什么是 Go 语言的 GMP 调度模型？
- **G（Goroutine）**：轻量级用户态协程，初始栈仅 2 KB。
- **M（Machine）**：操作系统内核线程，真正执行代码的实体。
- **P（Processor）**：逻辑处理器，维护本地运行队列，数量默认等于 CPU 核数（\`GOMAXPROCS\`）。

---

## Q: HTTP/2 与 HTTP/3 的核心区别是什么？
| 维度 | HTTP/2 | HTTP/3 |
| --- | --- | --- |
| 传输层协议 | TCP | QUIC（基于 UDP） |
| 队头阻塞 | TCP 层仍存在队头阻塞 | 流级别独立重传，彻底解决队头阻塞 |
| 握手延迟 | TCP + TLS 多次往返 | 0-RTT / 1-RTT 极速建连 |
`;

/** 一键复制给 ChatGPT / Claude / DeepSeek 的整理提示词 */
export const QA_AI_PROMPT = `请帮我把接下来的学习资料/知识点整理成适合背诵的问答卡片，严格遵守以下 Markdown 格式：
1. 每条问答用 \`## Q: 问题\` 作为标题开头（问题尽量精炼明确）。
2. 紧接着下一行直接写答案，不要加“A:”或“答：”前缀；答案支持使用列表、加粗、表格、代码块和 LaTeX 公式（行内 \`$...$\`，块级 \`$$...$$\`）。
3. 每两条问答之间用 \`---\` 分隔。
4. 只输出问答内容本身，不要添加多余的寒暄或总结。

以下是需要整理的内容：
`;

const InlineCode = Code.extend({ excludes: "" });
let headlessManager: MarkdownManager | null = null;

/**
 * 惰性单例无头 MarkdownManager：零 DOM、零 Editor 实例，
 * 批量导入数百条复杂 Markdown 问答也可在毫秒级完成。
 */
function getHeadlessMarkdownManager(): MarkdownManager {
  if (!headlessManager) {
    headlessManager = new MarkdownManager({
      extensions: [
        StarterKit.configure({
          underline: false,
          link: { openOnClick: false },
          codeBlock: false,
          code: false,
        }),
        TextStyle,
        Color,
        FontSize,
        FontFamily,
        Highlight,
        Underline,
        MemoryTape,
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
        LeadingEmptyBlock,
        TodoProgressBar,
        ImageGrid,
        noteImage("", "", true),
        ...pageCards("", "", true, () => {}),
      ],
    });
  }
  return headlessManager;
}

const FENCE_RE = /^[ \t]*(?:`{3,}|~{3,})/;
const HR_RE = /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/;
const QUESTION_HEADING_RE =
  /^#{1,6}\s+(?:(?:Q|q|问)\s*[:：]\s*|(?:\d+[.、]\s*)?(?:Q|q|问)\s*[:：]\s*)(.+)$/;
const QUESTION_LINE_RE =
  /^(?:\*\*|__)?(?:Q|q|问)\s*[:：](?:\*\*|__)?\s*(.+)$/;
const ANSWER_PREFIX_RE = /^(?:\*\*|__)?(?:A|a|答)\s*[:：](?:\*\*|__)?\s*/;

/**
 * 从外部 Markdown / 纯文本批量解析问答条目。
 * 自动忽略 HTML 注释与代码块内部的伪标题，兼容多种常见 AI 输出写法。
 */
export function parseQAMarkdownBatch(raw: string): ParsedQAEntry[] {
  const withoutComments = raw
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "");
  const lines = withoutComments.split("\n");
  const entries: ParsedQAEntry[] = [];

  let currentQuestion: string | null = null;
  let answerLines: string[] = [];
  let inFence = false;

  const flush = () => {
    if (currentQuestion === null) return;
    // Trim leading/trailing blank lines and separator rules
    while (
      answerLines.length > 0 &&
      (answerLines[0].trim() === "" || HR_RE.test(answerLines[0]))
    ) {
      answerLines.shift();
    }
    while (
      answerLines.length > 0 &&
      (answerLines[answerLines.length - 1].trim() === "" ||
        HR_RE.test(answerLines[answerLines.length - 1]))
    ) {
      answerLines.pop();
    }
    if (answerLines.length > 0) {
      answerLines[0] = answerLines[0].replace(ANSWER_PREFIX_RE, "");
    }
    const q = currentQuestion.replace(/^\*\*|\*\*$/g, "").trim();
    if (q) {
      entries.push({
        question: q,
        answerMarkdown: answerLines.join("\n").trim(),
      });
    }
    currentQuestion = null;
    answerLines = [];
  };

  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      if (currentQuestion !== null) answerLines.push(line);
      continue;
    }
    if (!inFence) {
      const headingMatch = QUESTION_HEADING_RE.exec(line.trim());
      const plainMatch = headingMatch ? null : QUESTION_LINE_RE.exec(line.trim());
      const matchedQuestion = headingMatch?.[1] ?? plainMatch?.[1];
      if (matchedQuestion && matchedQuestion.trim()) {
        flush();
        currentQuestion = matchedQuestion.trim();
        continue;
      }
    }
    if (currentQuestion !== null) {
      answerLines.push(line);
    }
  }
  flush();

  return entries;
}

/**
 * 将单条答案 Markdown 无头解析为 QNote 标准 `JSONContent[]` 块数组（供 QABlock.content 使用）。
 */
export function answerMarkdownToQNoteBlocks(answerMd: string): JSONContent[] {
  const trimmed = answerMd.trim();
  if (!trimmed) return [{ type: "paragraph" }];
  try {
    const preprocessed = preprocessExternalMarkdown(trimmed);
    const parsed = getHeadlessMarkdownManager().parse(
      preprocessed,
    ) as JSONContent;
    const withAlerts = decorateMarkdownAlerts(parsed);
    const rawBlocks = Array.isArray(withAlerts.content)
      ? withAlerts.content
      : [];
    // Split any block-level images accidentally nested inside paragraphs
    const normalized: JSONContent[] = [];
    for (const block of rawBlocks) {
      if (
        block.type === "paragraph" &&
        Array.isArray(block.content) &&
        block.content.some((c) => c.type === "image")
      ) {
        let buf: JSONContent[] = [];
        const flushBuf = () => {
          if (buf.some((c) => c.type !== "text" || Boolean(c.text?.trim()))) {
            normalized.push({ type: "paragraph", content: buf });
          }
          buf = [];
        };
        for (const child of block.content) {
          if (child.type === "image") {
            flushBuf();
            normalized.push(child);
          } else {
            buf.push(child);
          }
        }
        flushBuf();
      } else {
        normalized.push(block);
      }
    }
    return normalized.length > 0 ? normalized : [{ type: "paragraph" }];
  } catch {
    return trimmed
      .split(/\n{2,}/)
      .map((para) => ({
        type: "paragraph",
        content: [{ type: "text", text: para }],
      }));
  }
}

/**
 * 将任意外部 Markdown 文本无损解析为 QNote `.qn` 文档 JSONContent（支持高亮块、表格、公式、待办、代码等）。
 */
export function markdownToQNoteDocContent(markdown: string): JSONContent {
  return {
    type: "doc",
    content: answerMarkdownToQNoteBlocks(markdown),
  };
}

/**
 * 将外部 Markdown 文本编码为唯一 QNote `.qn` 文档 JSON 字符串。
 */
export function encodeMarkdownAsQNoteDocument(markdown: string): string {
  return encodeDocument(markdownToQNoteDocContent(markdown));
}

function isEmptyPlaceholderDoc(blocks: JSONContent[]): boolean {
  if (blocks.length === 0) return true;
  if (blocks.length === 1) {
    const only = blocks[0];
    if (
      only.type === "paragraph" &&
      (!only.content || only.content.length === 0)
    ) {
      return true;
    }
    if (
      only.type === "qaBlock" &&
      !String(only.attrs?.question || "").trim() &&
      (!only.content ||
        only.content.every(
          (c) =>
            c.type === "paragraph" && (!c.content || c.content.length === 0),
        ))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 将解析好的问答条目追加到 `.qn` 文档中，自动按问题标题去重并保留原有内容。
 */
export function appendQABlocksToQNoteDoc(
  raw: string,
  entries: ParsedQAEntry[],
): {
  content: string;
  addedCount: number;
  skippedCount: number;
  totalQaCount: number;
} {
  const doc = decodeDocument(raw);
  const existingBlocks = Array.isArray(doc.content.content)
    ? [...doc.content.content]
    : [];

  const existingQuestions = new Set<string>();
  let existingQaCount = 0;
  for (const block of existingBlocks) {
    if (block.type === "qaBlock") {
      existingQaCount += 1;
      const q = String(block.attrs?.question || "")
        .trim()
        .toLowerCase();
      if (q) existingQuestions.add(q);
    }
  }

  const newBlocks: JSONContent[] = [];
  let skippedCount = 0;
  for (const entry of entries) {
    const q = entry.question
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0)
      .join("\n");
    if (!q) continue;
    const key = q.toLowerCase();
    if (existingQuestions.has(key)) {
      skippedCount += 1;
      continue;
    }
    existingQuestions.add(key);
    newBlocks.push({
      type: "qaBlock",
      attrs: { question: q, collapsed: false },
      content: answerMarkdownToQNoteBlocks(entry.answerMarkdown),
    });
  }

  if (newBlocks.length === 0) {
    return {
      content: raw,
      addedCount: 0,
      skippedCount,
      totalQaCount: existingQaCount,
    };
  }

  const baseBlocks = isEmptyPlaceholderDoc(existingBlocks)
    ? []
    : [...existingBlocks];
  // 去掉末尾多余的空段落，保证连续投递的问答块紧密衔接、中间不空出一行
  while (
    baseBlocks.length > 0 &&
    baseBlocks[baseBlocks.length - 1].type === "paragraph" &&
    (!baseBlocks[baseBlocks.length - 1].content ||
      baseBlocks[baseBlocks.length - 1].content!.length === 0)
  ) {
    baseBlocks.pop();
  }
  const nextDoc: JSONContent = {
    type: "doc",
    content: [...baseBlocks, ...newBlocks],
  };

  return {
    content: encodeDocument(nextDoc, doc),
    addedCount: newBlocks.length,
    skippedCount,
    totalQaCount: existingQaCount + newBlocks.length,
  };
}
