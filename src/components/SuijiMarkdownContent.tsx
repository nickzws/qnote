import React, { memo } from "react";
import { CheckSquare, Image as ImageIcon, Square } from "lucide-react";
import { normalizeFullWidthMarkdownLine, stripInlineSuijiTags } from "../suiji";
import { renderKatexHtml } from "../extensions/MathFormula";

const INLINE_TOKEN_RE =
  /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|\$[^$\n]+\$|<u>[\s\S]+?<\/u>|<span\s+style="[^"]*">[\s\S]+?<\/span>|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]+\))/g;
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
const SPAN_TOKEN_RE = /^<span\s+style="([^"]*)"\s*>([\s\S]+)<\/span>$/i;
const CALLOUT_MARKER_RE = /^\[!([a-zA-Z]+)\]([+-])?(?:[ \t]+(.*))?$/;

/** 与正文编辑页的提示块保持同一套配色 */
const CALLOUT_STYLES: Record<
  string,
  { label: string; color: string; tint: string }
> = {
  note: { label: "说明", color: "#2563EB", tint: "rgba(37, 99, 235, 0.08)" },
  tip: { label: "建议", color: "#16A34A", tint: "rgba(22, 163, 74, 0.08)" },
  important: {
    label: "重点",
    color: "#7C3AED",
    tint: "rgba(124, 58, 237, 0.08)",
  },
  warning: { label: "注意", color: "#D97706", tint: "rgba(217, 119, 6, 0.1)" },
  caution: { label: "警告", color: "#DC2626", tint: "rgba(220, 38, 38, 0.08)" },
};

const CALLOUT_ALIAS: Record<string, string> = {
  note: "note",
  info: "note",
  abstract: "note",
  summary: "note",
  tldr: "note",
  todo: "note",
  example: "note",
  quote: "note",
  cite: "note",
  tip: "tip",
  hint: "tip",
  success: "tip",
  check: "tip",
  done: "tip",
  important: "important",
  question: "important",
  help: "important",
  faq: "important",
  warning: "warning",
  attention: "warning",
  caution: "caution",
  danger: "caution",
  error: "caution",
  fail: "caution",
  failure: "caution",
  missing: "caution",
  bug: "caution",
};

const STYLE_PROP_MAP: Record<string, string> = {
  color: "color",
  "font-size": "fontSize",
  "font-family": "fontFamily",
  "background-color": "backgroundColor",
  "font-weight": "fontWeight",
  "font-style": "fontStyle",
  "text-decoration": "textDecoration",
};

/** 只接受行内排版相关、且不含 HTML 注入的声明，避免把任意 CSS 渲染出来 */
function parseSafeStyle(raw: string): React.CSSProperties {
  const style: Record<string, string> = {};
  raw.split(";").forEach((declaration) => {
    const index = declaration.indexOf(":");
    if (index === -1) return;
    const prop = declaration.slice(0, index).trim().toLowerCase();
    const value = declaration.slice(index + 1).trim();
    const mapped = STYLE_PROP_MAP[prop];
    if (!mapped || !value) return;
    if (/[<>{}]/.test(value)) return;
    style[mapped] = value;
  });
  return style as React.CSSProperties;
}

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
 * `code`, **bold**, __bold__, *italic*, ~~strike~~, ==highlight==, [text](url),
 * <u>underline</u> and `<span style>` (文字颜色 / 字号)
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
    } else if (token.startsWith("<span")) {
      const spanMatch = token.match(SPAN_TOKEN_RE);
      if (spanMatch) {
        nodes.push(
          <span key={key} style={parseSafeStyle(spanMatch[1])}>
            {renderInlineMarkdown(spanMatch[2], `${key}-s`)}
          </span>,
        );
      } else {
        nodes.push(token);
      }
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

function countTodos(lines: string[]): number {
  let total = 0;
  for (const line of lines) {
    if (TODO_RE.test(normalizeFullWidthMarkdownLine(line).trim())) total += 1;
  }
  return total;
}

const INLINE_HTML_RE =
  /<(span|u|mark|strong|em|del|code)\b[^>]*>[\s\S]*?<\/\1>/gi;

/**
 * 行内 HTML（<span style>、<u>…）里可能含 `#E60012` 这类十六进制颜色，
 * 直接过话题剥离会把颜色当成 #标签 删掉。这里先把行内 HTML 整体占位保护，
 * 剥离完再还原。
 */
function stripTagsSafely(text: string): string {
  if (!text.includes("<")) return stripInlineSuijiTags(text);
  const protectedChunks: string[] = [];
  const masked = text.replace(INLINE_HTML_RE, (chunk) => {
    protectedChunks.push(chunk);
    return `\u0000${protectedChunks.length - 1}\u0000`;
  });
  const stripped = stripInlineSuijiTags(masked);
  return stripped.replace(/\u0000(\d+)\u0000/g, (_match, index: string) =>
    protectedChunks[Number(index)] ?? "",
  );
}

/** 折叠块正文用同一个渲染器递归渲染，保证内部格式（列表/待办/代码）一致 */
function DetailsBody({
  body,
  entryId,
  readOnly,
  onToggleTodo,
  variant,
  stripTags,
  todoOffset,
  depth,
}: {
  body: string;
  entryId: string;
  readOnly: boolean;
  onToggleTodo?: (entryId: string, todoIdx: number) => void;
  variant: "entry" | "reply";
  stripTags: boolean;
  todoOffset: number;
  depth: number;
}) {
  return (
    <SuijiMarkdownContent
      entryId={entryId}
      content={body}
      readOnly={readOnly}
      onToggleTodo={onToggleTodo}
      variant={variant}
      stripTags={stripTags}
      todoOffset={todoOffset}
      depth={depth}
    />
  );
}

/**
 * Full, fast Markdown renderer for Suiji entry cards and 碎碎念 replies.
 * Supports headings (no raw `#`), blockquotes (`>` and `》`), GitHub
 * callouts (`> [!NOTE]`), `<details>` 折叠块, task checklists with interactive
 * toggle, bullet & ordered lists, fenced code blocks, horizontal rules, images,
 * tables, math and inline styles (含 `<span style>` 颜色/字号).
 * `variant="reply"` keeps the same editor semantics in a compact layout and
 * leaves `#话题` untouched.
 */
export const SuijiMarkdownContent = memo(function SuijiMarkdownContent({
  entryId,
  content,
  readOnly,
  onToggleTodo,
  variant = "entry",
  stripTags = true,
  todoOffset = 0,
  depth = 0,
}: {
  entryId: string;
  content: string;
  readOnly: boolean;
  onToggleTodo?: (entryId: string, todoIdx: number) => void;
  /** entry：闪念正文卡片；reply：碎碎念，排版更紧凑且不吞 #话题 */
  variant?: "entry" | "reply";
  /** 是否把 #话题 从正文里剥掉（闪念正文由标签胶囊单独展示；碎碎念不挂标签，保持原文） */
  stripTags?: boolean;
  /** 嵌套渲染（折叠块）时，待办序号需要接着父级继续排 */
  todoOffset?: number;
  /** 折叠块嵌套层级，超过 3 层后不再递归，避免异常 Markdown 造成无限递归 */
  depth?: number;
}) {
  const isReply = variant === "reply";
  const rawLines = content.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let todoIdx = todoOffset;
  let i = 0;

  while (i < rawLines.length) {
    const rawLine = rawLines[i];
    const line = normalizeFullWidthMarkdownLine(rawLine);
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

    // 折叠块 <details><summary>…</summary>…</details>
    if (/^<details\b/i.test(trimmed)) {
      const startIdx = i;
      const collected: string[] = [];
      i++; // 跳过 <details> 开标签
      while (i < rawLines.length && !/<\/details>/i.test(rawLines[i])) {
        collected.push(rawLines[i]);
        i++;
      }
      if (i < rawLines.length) i++; // consume closing tag line
      const block = collected.join("\n");
      const summaryMatch = /<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(block);
      const title =
        (summaryMatch?.[1] || "折叠内容").replace(/<[^>]+>/g, "").trim() ||
        "折叠内容";
      const body = (summaryMatch ? block.replace(summaryMatch[0], "") : block)
        .replace(/^<details[^>]*>\s*/i, "")
        .replace(/<\/details>\s*$/i, "");
      const bodyLines = body.split(/\r?\n/);
      const offset = todoIdx;
      todoIdx += countTodos(bodyLines);
      elements.push(
        <details key={`details-${startIdx}`} className="qj-suiji-details">
          <summary className="qj-suiji-details-summary">{title}</summary>
          <div className="qj-suiji-details-body">
            {depth >= 3 ? (
              <p className="qj-suiji-text">{body.trim()}</p>
            ) : (
              <DetailsBody
                body={body}
                entryId={entryId}
                readOnly={readOnly}
                onToggleTodo={onToggleTodo}
                variant={variant}
                stripTags={stripTags}
                todoOffset={offset}
                depth={depth + 1}
              />
            )}
          </div>
        </details>,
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

    // Blockquote: group consecutive `> ` lines（含 GitHub 提示块）
    if (QUOTE_RE.test(trimmed)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const normalized = normalizeFullWidthMarkdownLine(rawLines[i]).trim();
        if (!QUOTE_RE.test(normalized)) break;
        const rawInner = normalized.replace(QUOTE_RE, "");
        const inner = stripTags ? stripTagsSafely(rawInner) : rawInner;
        quoteLines.push(inner);
        i++;
      }
      const marker = quoteLines.length
        ? CALLOUT_MARKER_RE.exec(quoteLines[0].trim())
        : null;
      const kindKey = marker ? CALLOUT_ALIAS[marker[1].toLowerCase()] : undefined;
      if (marker && kindKey) {
        const preset = CALLOUT_STYLES[kindKey];
        const inlineTitle = (marker[3] || "").trim();
        const bodyLines = quoteLines.slice(1);
        const offset = todoIdx;
        todoIdx += countTodos(bodyLines);
        elements.push(
          <aside
            key={`callout-${startIdx}`}
            className="qj-suiji-callout"
            data-callout={kindKey}
            style={{ borderColor: preset.color, background: preset.tint }}
          >
            <div className="qj-suiji-callout-head" style={{ color: preset.color }}>
              <span
                className="qj-suiji-callout-dot"
                style={{ background: preset.color }}
              />
              <span>{inlineTitle || preset.label}</span>
            </div>
            <div className="qj-suiji-callout-body">
              <DetailsBody
                body={bodyLines.join("\n")}
                entryId={entryId}
                readOnly={readOnly}
                onToggleTodo={onToggleTodo}
                variant={variant}
                stripTags={stripTags}
                todoOffset={offset}
                depth={depth + 1}
              />
            </div>
          </aside>,
        );
        continue;
      }
      const cleanQuoteLines = quoteLines.filter((item) => item.trim());
      if (cleanQuoteLines.length > 0) {
        elements.push(
          <blockquote key={`q-${startIdx}`} className="qj-suiji-quote">
            {cleanQuoteLines.map((ql, qi) => (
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
        ? stripTagsSafely(todoMatch[2]) || todoMatch[2]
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
        const t = normalizeFullWidthMarkdownLine(rawLines[i]).trim();
        if (!BULLET_RE.test(t) || TODO_RE.test(t)) break;
        const rawBody = t.replace(BULLET_RE, "");
        const body = stripTags ? stripTagsSafely(rawBody) : rawBody;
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
        const t = normalizeFullWidthMarkdownLine(rawLines[i]).trim();
        if (!ORDERED_RE.test(t)) break;
        const rawBody = t.replace(ORDERED_RE, "");
        const body = stripTags ? stripTagsSafely(rawBody) : rawBody;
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
      TABLE_SEP_RE.test(normalizeFullWidthMarkdownLine(rawLines[i + 1]).trim())
    ) {
      const startIdx = i;
      const header = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < rawLines.length) {
        const rowLine = normalizeFullWidthMarkdownLine(rawLines[i]).trim();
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
    const cleanText = stripTags ? stripTagsSafely(trimmed) : trimmed;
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
