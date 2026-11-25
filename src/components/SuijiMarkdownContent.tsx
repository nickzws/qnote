import React from "react";
import { CheckSquare, Image as ImageIcon, Square } from "lucide-react";
import { normalizeFeishuMarkdownLine, stripInlineSuijiTags } from "../suiji";

/**
 * Renders inline Markdown formatting cleanly:
 * `code`, **bold**, __bold__, *italic*, ~~strike~~, ==highlight==, [text](url)
 */
function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe =
    /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|~~[^~]+~~|==[^=]+==|\*[^*\s][^*]*\*|\[[^\]]+\]\([^)]+\))/g;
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
    } else if (token.startsWith("[")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const href = linkMatch[2].trim();
        const safeHref = /^https?:\/\//i.test(href) ? href : undefined;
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
 * Full, fast Markdown renderer for Suiji entry cards.
 * Supports headings (no raw `#`), blockquotes (`>` and `》`), task checklists with interactive toggle,
 * bullet & ordered lists, fenced code blocks, horizontal rules, images, and inline styles.
 */
export function SuijiMarkdownContent({
  content,
  readOnly,
  onToggleTodo,
}: {
  content: string;
  readOnly: boolean;
  onToggleTodo: (todoIdx: number) => void;
}) {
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

    // Skip pure tag-only lines (rendered cleanly as colored tag badges below)
    if (/^(?:#[^\s#]+(?:\s+|$))+$/.test(trimmed)) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+|——+)$/.test(trimmed)) {
      elements.push(<hr key={`hr-${i}`} className="qj-suiji-hr" />);
      i++;
      continue;
    }

    // Heading: # ... to ###### ...
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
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
    if (/^>\s*/.test(trimmed)) {
      const quoteLines: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const normalized = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!/^>\s*/.test(normalized)) break;
        const inner = stripInlineSuijiTags(normalized.replace(/^>\s*/, ""));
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
    const todoMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (todoMatch) {
      const checked = todoMatch[1].toLowerCase() === "x";
      const currentTodoIdx = todoIdx++;
      const cleanTodo = stripInlineSuijiTags(todoMatch[2]) || todoMatch[2];
      elements.push(
        <button
          key={`todo-${i}`}
          type="button"
          className={"qj-suiji-todo " + (checked ? "done" : "")}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            onToggleTodo(currentTodoIdx);
          }}
        >
          {checked ? (
            <CheckSquare size={15} className="qj-suiji-todo-icon done" />
          ) : (
            <Square size={15} className="qj-suiji-todo-icon" />
          )}
          <span>{renderInlineMarkdown(cleanTodo, `todo-${i}`)}</span>
        </button>,
      );
      i++;
      continue;
    }

    // Bullet list: group consecutive `- ` / `* ` / `+ ` (non-todo)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const t = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!/^[-*+]\s+/.test(t) || /^[-*+]\s+\[[ xX]\]\s+/.test(t)) break;
        const body = stripInlineSuijiTags(t.replace(/^[-*+]\s+/, ""));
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
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < rawLines.length) {
        const t = normalizeFeishuMarkdownLine(rawLines[i]).trim();
        if (!/^\d+\.\s+/.test(t)) break;
        const body = stripInlineSuijiTags(t.replace(/^\d+\.\s+/, ""));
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

    // Image markdown: ![alt](src)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      elements.push(
        <div key={`img-${i}`} className="qj-suiji-image-chip">
          <ImageIcon size={14} />
          <span>{imgMatch[1] || imgMatch[2]}</span>
        </div>,
      );
      i++;
      continue;
    }

    // Normal paragraph text with inline `#tag` stripped cleanly
    const cleanText = stripInlineSuijiTags(trimmed);
    if (cleanText) {
      elements.push(
        <p key={`p-${i}`} className="qj-suiji-text">
          {renderInlineMarkdown(cleanText, `p-${i}`)}
        </p>,
      );
    }
    i++;
  }

  return <div className="qj-suiji-md-content">{elements}</div>;
}
