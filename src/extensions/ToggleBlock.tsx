import { useEffect, useState } from "react";
import {
  Node,
  mergeAttributes,
  type MarkdownLexerConfiguration,
  type MarkdownToken,
} from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { ChevronDown, ChevronRight } from "lucide-react";

function ToggleBlockView({
  node,
  updateAttributes,
  editor,
}: NodeViewProps) {
  const title = String(node.attrs.title || "");
  const attrCollapsed = Boolean(node.attrs.collapsed);
  const [collapsed, setCollapsed] = useState(attrCollapsed);
  const editable = editor.isEditable;

  useEffect(() => {
    setCollapsed(attrCollapsed);
  }, [attrCollapsed]);

  const handleToggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    if (editable) {
      updateAttributes({ collapsed: next });
    }
  };

  return (
    <NodeViewWrapper
      className={`qj-toggle-block ${collapsed ? "is-collapsed" : ""}`}
      data-toggle-block=""
    >
      <div className="qj-toggle-head" contentEditable={false}>
        <button
          type="button"
          className="qj-toggle-arrow"
          aria-label={collapsed ? "展开折叠块" : "收起折叠块"}
          aria-expanded={!collapsed}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggle}
        >
          {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
        </button>
        <input
          type="text"
          className="qj-toggle-title-input"
          value={title}
          readOnly={!editable}
          placeholder="输入折叠标题…"
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => updateAttributes({ title: e.target.value })}
        />
      </div>
      <div
        className={`qj-toggle-body ${collapsed ? "collapsed" : ""}`}
        aria-hidden={collapsed}
      >
        <NodeViewContent className="qj-toggle-content" />
      </div>
    </NodeViewWrapper>
  );
}

export const ToggleBlock = Node.create({
  name: "toggleBlock",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      title: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-title") || "",
        renderHTML: (attrs) => ({ "data-title": attrs.title || "" }),
      },
      collapsed: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-collapsed") === "true",
        renderHTML: (attrs) => ({
          "data-collapsed": attrs.collapsed ? "true" : "false",
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: "div[data-toggle-block]" },
      {
        tag: "details",
        getAttrs: (el) => {
          if (!(el instanceof HTMLElement)) return null;
          const summary = el.querySelector(":scope > summary");
          const title = summary?.textContent?.trim() || "";
          const collapsed = !el.hasAttribute("open");
          return { title, collapsed };
        },
        contentElement: (el) => {
          if (!(el instanceof HTMLElement)) return el;
          const clone = el.cloneNode(true) as HTMLElement;
          const summary = clone.querySelector(":scope > summary");
          if (summary) summary.remove();
          return clone;
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-toggle-block": "" }),
      0,
    ];
  },

  renderMarkdown(node, helpers) {
    const summary = String(node.attrs?.title || "").trim() || "折叠内容";
    const body = helpers.renderChildren(node.content || []).trim();
    return `<details>\n<summary>${summary}</summary>\n\n${body}\n</details>\n\n`;
  },

  markdownTokenizer: {
    name: "toggleBlock",
    level: "block" as const,
    start(src: string) {
      return src.search(/<details\b/i);
    },
    tokenize(
      src: string,
      _tokens: MarkdownToken[],
      lexer: MarkdownLexerConfiguration,
    ) {
      const match =
        /^<details(\s[^>]*)?>\s*(?:<summary[^>]*>([\s\S]*?)<\/summary>)?([\s\S]*?)<\/details>[ \t]*(?:\n|$)/i.exec(
          src,
        );
      if (!match) return undefined;
      const attrs = match[1] || "";
      const isOpen = /\bopen\b/i.test(attrs);
      const rawTitle = (match[2] || "").replace(/<[^>]+>/g, "").trim();
      const body = (match[3] || "").trim();
      return {
        type: "toggleBlock",
        raw: match[0],
        title: rawTitle || "折叠内容",
        collapsed: !isOpen,
        tokens: body ? lexer.blockTokens(body) : [],
      };
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    const t = token as MarkdownToken & {
      title?: string;
      collapsed?: boolean;
      tokens?: MarkdownToken[];
    };
    const parsed = t.tokens?.length ? helpers.parseChildren(t.tokens) : [];
    const content = parsed.length > 0 ? parsed : [{ type: "paragraph" }];
    return {
      type: "toggleBlock",
      attrs: {
        title: t.title || "折叠内容",
        collapsed: Boolean(t.collapsed),
      },
      content,
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockView);
  },
});
