import React, { memo } from "react";
import { CheckSquare, Image as ImageIcon, Square } from "lucide-react";
import { normalizeFeishuMarkdownLine, stripInlineSuijiTags } from "../suiji";
import { renderKatexHtml } from "../extensions/MathFormula";

const INLINE_TOKEN_RE =
  /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|\$[^$\n]+\$|<u>[\s\S]+?<\/u>|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]+\))/g;
const LINK_TOKEN_RE = /^\[([^\]]+)\]\(([^)]+)\)$/;
const SAFE_HTTP_RE = /^https?:\/\//i;
const SAFE_IMAGE_SRC_RE = /^(?:https?:\/\/|data:image\/)/i;
const TAG_ONLY_LINE_RE = /^(?:#[^\s#]+(?:\s+|$))+$/;
const HR_RE = /^(?:---+|\*\*\*+|___+|——+)$/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const QUOTE_RE = /^>\s*/;
const TODO_RE = /^[-*+]\s+\[([ xX])\]\s+(.+)$/;
const BULLET_RE = /^[-*+]\s+/;
const ORDERED_RE = /^\d+\.\s+/;
const IMG_RE = /^!\[([^\]]*)\]\(([^)]+)\)$/;
const TABLE_SEP_RE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/;
const CURRENCY_MATH_RE = /^\d+(?:[.,]\d+)?\s+[^+\-*/=<>^_\\]/;

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/**
 * Renders inline Markdown formatting cleanly:
 * `code`, **bold**, __bold__, *italic*, ~~strike~~, ==highlight==, [text](url)
 */
function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = new RegExp(INLINE_TOKEN_RE.source, "g");
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={key} className="qj-suiji-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key}>
          {renderInlineMarkdown(token.slice(2, -2), `${key}-b`)}
        </strong>,
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key}>
          {renderInlineMarkdown(token.slice(2, -2), `${key}-d`)}
        </del>,
      );
    } else if (token.startsWith("==") && token.endsWith("==")) {
      nodes.push(
        <mark key={key} className="qj-suiji-mark">
          {renderInlineMarkdown(token.slice(2, -2), `${key}-m`)}
        </mark>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key}>{renderInlineMarkdown(token.slice(1, -1), `${key}-i`)}</em>,
      );
    } else if (token.startsWith("$") && token.endsWith("$")) {
      const latex = token.slice(1, -1);
      if (CURRENCY_MATH_RE.test(latex)) {
        nodes.push(token);
      } else {
        const katex = renderKatexHtml(latex, false);
        nodes.push(
          katex ? (
            <span
              key={key}
              className="qj-suiji-math-inline"
              dangerouslySetInnerHTML={{ __html: katex }}
            />
          ) : (
            token
          ),
        );
      }
    } else if (token.startsWith("<u>") && token.endsWith("</u>")) {
      nodes.push(
        <u key={key}>
          {renderInlineMarkdown(token.slice(3, -4), `${key}-u`)}
        </u>,
      );
    } else if (token.startsWith("[")) {
      const linkMatch = token.match(LINK_TOKEN_RE);
      if (linkMatch) {
        const href = linkMatch[2].trim();
        const safeHref = SAFE_HTTP_RE.test(href) ? href : undefined;
        nodes.push(
          <a
            key={key}
            href={safeHref}
            target={safeHref ? "_blank" : undefined}
            rel={safeHref ? "noreferrer noopener" : undefined}
            className="qj-suiji-link"
            onClick={(e) => {
              e.stopPropagation();
              if (!safeHref) e.preventDefault();
            }}
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Full, fast Markdown renderer for Suiji entry cards and 碎碎念 replies.
 * Supports headings (no raw `#`), blockquotes (`>` and `》`), task checklists with interactive toggle,
 * bullet & ordered lists, fenced code blocks, horizontal rules, images, and inline styles.
 * `variant="reply"` keeps the same editor semantics in a compact layout and leaves `#话题` untouched.
 */
export const SuijiMarkdownContent = memo(function SuijiMarkdownContent({
  entryId,
  content,
  readOnly,
  onToggleTodo,
  variant = "entry",
  stripTags = true,
}: {
  entryId: string;
  content: string;
  readOnly: boolean;
  onToggleTodo?: (entryId: string, todoIdx: number) => void;
  /** entry：闪念正文卡片；reply：碎碎念，排版更紧凑且不吞 #话题 */
  variant?: "entry" | "reply";
  /** 是否把 #话题 从正文里剥掉（闪念正文由标签胶囊单独展示；碎碎念不挂标签，保持原文） */
  stripTags?: boolean;
}) {
  const isReply = variant === "reply";
  const rawLines = content.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let todoIdx = 0;
  let i = 0;

  while (i < rawLines.length) {
    const rawLine = rawLines[i];
    const line = normalizeFeishuMarkdownLine(rawLine);
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Block math $$ ... $$ (same line or multi-line)
    if (trimmed.startsWith("$$")) {
      const startIdx = i;
      let latex = trimmed.slice(2);
      if (latex.endsWith("$$")) {
        latex = latex.slice(0, -2);
        i++;
      } else {
        i++;
        const parts: string[] = [];
        while (i < rawLines.length && !rawLines[i].trim().endsWith("$$")) {
          parts.push(rawLines[i]);
          i++;
        }
        if (i < rawLines.length) {
          parts.push(rawLines[i].trim().slice(0, -2));
          i++;
        }
        latex = [latex, ...parts].join("\n").trim();
      }
      const katex = latex.trim() ? renderKatexHtml(latex.trim(), true) : "";
      elements.push(
        katex ? (
          <div
            key={`math-${startIdx}`}
            className="qj-suiji-math-block"
            dangerouslySetInnerHTML={{ __html: katex }}
          />
        ) : (
          <pre key={`math-${startIdx}`} className="qj-suiji-codeblock">
            <code>{latex.trim()}</code>
          </pre>
        ),
      );
      continue;
    }

    // Fenced code block ```
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < rawLines.length && !rawLines[i].trim().startsWith("```")) {
        codeLines.push(rawLines[i]);
        i++;
      }
      if (i < rawLines.length) i++; // consume closing ```
      elements.push(
        <pre key={`code-${i}`} className="qj-suiji-codeblock" data-lang={lang || undefined}>
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // Skip pure tag-only lines (rendered cleanly as colored tag badges below).
    // 碎碎念不挂标签，`#灵感` 这类内容就是用户原文，必须保留。
    if (stripTags && TAG_ONLY_LINE_RE.test(trimmed)) {
      i++;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      elements.push(<hr key={`hr-${i}`} className="qj-suiji-hr" />);
      i++;
      continue;
    }

    // Heading: # ... to ###### ...
    const headingMatch = trimmed.match(HEADING_RE);
    if (headingMatch) {
      const level = Math.min(4, headingMatch[1].length);
      const headingText = headingMatch[2].trim();
      const HeadingTag = (`h${level}` as "h1" | "h2" | "h3" | "h4");
      elements.push(
        <HeadingTag key={`h-${i}`} className={`qj-suiji-heading qj-suiji-h${level}`}>
          {renderInlineMarkdown(headingText, `h-${i}`)}
        </HeadingTag>,
      );
      i++;
      continue;
    }

    // Blockquote: group consecutive `> ` lines
    if (QUOTE_RE.test(trimmed)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const normalized = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!QUOTE_RE.test(normalized)) break;
        const rawInner = normalized.replace(QUOTE_RE, "");
        const inner = stripTags ? stripInlineSuijiTags(rawInner) : rawInner;
        if (inner) quoteLines.push(inner);
        i++;
      }
      if (quoteLines.length > 0) {
        elements.push(
          <blockquote key={`q-${startIdx}`} className="qj-suiji-quote">
            {quoteLines.map((ql, qi) => (
              <p key={qi}>{renderInlineMarkdown(ql, `q-${startIdx}-${qi}`)}</p>
            ))}
          </blockquote>,
        );
      }
      continue;
    }

    // Task list item: - [ ] / - [x]
    const todoMatch = trimmed.match(TODO_RE);
    if (todoMatch) {
      const checked = todoMatch[1].toLowerCase() === "x";
      const currentTodoIdx = todoIdx++;
      const cleanTodo = stripTags
        ? stripInlineSuijiTags(todoMatch[2]) || todoMatch[2]
        : todoMatch[2];
      elements.push(
        <div
          key={`todo-${i}`}
          className={"qj-suiji-todo " + (checked ? "done" : "")}
        >
          <button
            type="button"
            className="qj-suiji-todo-check"
            disabled={readOnly || !onToggleTodo}
            aria-label={checked ? "取消完成任务" : "标记任务完成"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleTodo?.(entryId, currentTodoIdx);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            {checked ? (
              <CheckSquare size={15} className="qj-suiji-todo-icon done" />
            ) : (
              <Square size={15} className="qj-suiji-todo-icon" />
            )}
          </button>
          <span className="qj-suiji-todo-text">
            {renderInlineMarkdown(cleanTodo, `todo-${i}`)}
          </span>
        </div>,
      );
      i++;
      continue;
    }

    // Bullet list: group consecutive `- ` / `* ` / `+ ` (non-todo)
    if (BULLET_RE.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const t = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!BULLET_RE.test(t) || TODO_RE.test(t)) break;
        const rawBody = t.replace(BULLET_RE, "");
        const body = stripTags ? stripInlineSuijiTags(rawBody) : rawBody;
        if (body) items.push(body);
        i++;
      }
      if (items.length > 0) {
        elements.push(
          <ul key={`ul-${startIdx}`} className="qj-suiji-list">
            {items.map((item, li) => (
              <li key={li}>{renderInlineMarkdown(item, `ul-${startIdx}-${li}`)}</li>
            ))}
          </ul>,
        );
      }
      continue;
    }

    // Ordered list: group consecutive `1. `
    if (ORDERED_RE.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const t = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!ORDERED_RE.test(t)) break;
        const rawBody = t.replace(ORDERED_RE, "");
        const body = stripTags ? stripInlineSuijiTags(rawBody) : rawBody;
        if (body) items.push(body);
        i++;
      }
      if (items.length > 0) {
        elements.push(
          <ol key={`ol-${startIdx}`} className="qj-suiji-list ordered">
            {items.map((item, li) => (
              <li key={li}>{renderInlineMarkdown(item, `ol-${startIdx}-${li}`)}</li>
            ))}
          </ol>,
        );
      }
      continue;
    }

    // GFM table: | a | b | + | --- | --- |
    if (
      trimmed.includes("|") &&
      i + 1 < rawLines.length &&
      TABLE_SEP_RE.test(normalizeFeishuMarkdownLine(rawLines[i + 1]).trim())
    ) {
      const startIdx = i;
      const header = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < rawLines.length) {
        const rowLine = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!rowLine || !rowLine.includes("|")) break;
        rows.push(splitTableRow(rowLine));
        i++;
      }
      elements.push(
        <div key={`table-${startIdx}`} className="qj-suiji-table-wrap">
          <table className="qj-suiji-table">
            <thead>
              <tr>
                {header.map((cell, ci) => (
                  <th key={ci}>
                    {renderInlineMarkdown(cell, `th-${startIdx}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {header.map((_, ci) => (
                    <td key={ci}>
                      {renderInlineMarkdown(
                        row[ci] ?? "",
                        `td-${startIdx}-${ri}-${ci}`,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Image markdown: ![alt](src)
    const imgMatch = trimmed.match(IMG_RE);
    if (imgMatch) {
      const alt = imgMatch[1];
      const src = imgMatch[2].trim();
      if (SAFE_IMAGE_SRC_RE.test(src)) {
        elements.push(
          <img
            key={`img-${i}`}
            className="qj-suiji-image"
            src={src}
            alt={alt}
            loading="lazy"
          />,
        );
      } else {
        elements.push(
          <div key={`img-${i}`} className="qj-suiji-image-chip">
            <ImageIcon size={14} />
            <span>{alt || src}</span>
          </div>,
        );
      }
      i++;
      continue;
    }

    // Normal paragraph text；闪念正文会剥掉行内 `#tag`，碎碎念保留原文
    const cleanText = stripTags ? stripInlineSuijiTags(trimmed) : trimmed;
    if (cleanText) {
      elements.push(
        <p key={`p-${i}`} className="qj-suiji-text">
          {renderInlineMarkdown(cleanText, `p-${i}`)}
        </p>,
      );
    }
    i++;
  }

  return (
    <div
      className={"qj-suiji-md-content" + (isReply ? " is-reply" : "")}
      data-variant={variant}
    >
      {elements}
    </div>
  );
});
