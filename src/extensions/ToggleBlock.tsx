import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import {
  Node,
  mergeAttributes,
  type MarkdownLexerConfiguration,
  type MarkdownToken,
} from "@tiptap/core";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { INDENT_STEP } from "./BlockStyle";

/**
 * 折叠块（Craft 1:1 体验）
 *
 * 结构：`paragraph block*` —— 第一个段落就是标题本身（可选中、可加格式、可被搜索），
 * 其余子块是收起后隐藏的正文。实心圆角小三角挂在左沟槽里，展开时带可点击的竖向引导线，
 * 收起且含正文时显示极简展开提示胶囊；支持整体 Tab/Shift+Tab 缩进与方向键跳过隐藏内容。
 */
function ToggleBlockView({
  node,
  editor,
  getPos,
  updateAttributes,
}: NodeViewProps) {
  const attrCollapsed = Boolean(node.attrs.collapsed);
  const [collapsed, setCollapsed] = useState(attrCollapsed);
  const editable = editor.isEditable;
  const indent = Math.max(0, Math.min(4, Number(node.attrs.indent) || 0));
  const bodyCount = Math.max(0, node.childCount - 1);
  const hasBody = bodyCount > 0;

  useEffect(() => {
    setCollapsed(attrCollapsed);
  }, [attrCollapsed]);

  const applyCollapsed = (next: boolean) => {
    setCollapsed(next);
    if (!editable) return;
    const pos = typeof getPos === "function" ? getPos() : null;
    if (typeof pos !== "number") {
      updateAttributes({ collapsed: next });
      return;
    }
    const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      collapsed: next,
    });
    // 折叠只是查看态，不该占一步撤销：⌘Z 应回到上一次真正的编辑
    tr.setMeta("addToHistory", false);
    if (next) {
      // 收起时若光标在正文里，先挪到标题，避免选区落在 display:none 的节点上
      const { from } = editor.state.selection;
      if (from > pos && from < pos + node.nodeSize) {
        const titleEnd = pos + 1 + (node.firstChild?.nodeSize ?? 2) - 1;
        tr.setSelection(TextSelection.near(tr.doc.resolve(titleEnd)));
      }
    }
    editor.view.dispatch(tr);
  };

  const wrapperStyle: CSSProperties | undefined =
    indent > 0 ? { marginLeft: `${indent * INDENT_STEP}px` } : undefined;

  return (
    <NodeViewWrapper
      className={`qj-toggle-block${collapsed ? " is-collapsed" : ""}`}
      data-toggle-block=""
      data-collapsed={collapsed ? "true" : "false"}
      data-has-body={hasBody ? "true" : undefined}
      data-indent={indent > 0 ? String(indent) : undefined}
      style={wrapperStyle}
    >
      <button
        type="button"
        className="qj-toggle-arrow"
        contentEditable={false}
        tabIndex={-1}
        aria-label={collapsed ? "展开折叠块" : "收起折叠块"}
        aria-expanded={!collapsed}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => applyCollapsed(!collapsed)}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M2.6 1.75c0-.66.74-1.05 1.28-.68l4.48 3.25a.82.82 0 0 1 0 1.36L3.88 8.93c-.54.37-1.28-.02-1.28-.68V1.75Z" />
        </svg>
      </button>
      {hasBody && !collapsed && (
        <button
          type="button"
          className="qj-toggle-guide"
          contentEditable={false}
          tabIndex={-1}
          title="点击收起折叠块"
          aria-label="点击引导线收起折叠块"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => applyCollapsed(true)}
        />
      )}
      {hasBody && collapsed && (
        <button
          type="button"
          className="qj-toggle-collapsed-pill"
          contentEditable={false}
          tabIndex={-1}
          title={`展开已折叠的 ${bodyCount} 个内容块`}
          aria-label={`展开已折叠的 ${bodyCount} 个内容块`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => applyCollapsed(false)}
        >
          <span>{bodyCount}</span>
        </button>
      )}
      <NodeViewContent className="qj-toggle-content" />
    </NodeViewWrapper>
  );
}

export const ToggleBlock = Node.create({
  name: "toggleBlock",
  group: "block",
  // 标题 = 首段（约定俗成，不写死成 paragraph，避免旧笔记里首块是标题/列表时整篇打不开）
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      collapsed: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-collapsed") === "true",
        renderHTML: (attrs) => ({
          "data-collapsed": attrs.collapsed ? "true" : "false",
        }),
      },
      /**
       * 旧版折叠块把标题存在 attrs.title 里。字段保留只为「读旧笔记不丢字」，
       * 加载后会由下面的插件搬进首段，随后清空。
       */
      title: {
        default: "",
        parseHTML: () => "",
        renderHTML: () => ({}),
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
          return { collapsed: !el.hasAttribute("open") };
        },
        // 把 <summary> 折成「第一个段落」，让 DOM 结构与新 schema 对齐
        contentElement: (el) => {
          if (!(el instanceof HTMLElement)) return el;
          const wrap = document.createElement("div");
          const summary = el.querySelector(":scope > summary");
          const title = document.createElement("p");
          title.textContent = summary?.textContent?.trim() || "";
          wrap.appendChild(title);
          Array.from(el.children).forEach((child) => {
            if (child.tagName.toLowerCase() === "summary") return;
            wrap.appendChild(child.cloneNode(true));
          });
          return wrap;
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
    const children = Array.isArray(node.content) ? node.content : [];
    const titleSource = children.length ? [children[0]] : [];
    const summary =
      helpers.renderChildren(titleSource).trim().replace(/\n+/g, " ") ||
      "折叠内容";
    const body = helpers.renderChildren(children.slice(1)).trim();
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
        title: rawTitle,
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
    const title = String(t.title || "").trim();
    const first = title
      ? {
          type: "paragraph",
          content: [{ type: "text", text: title }],
        }
      : { type: "paragraph" };
    return {
      type: "toggleBlock",
      attrs: { collapsed: Boolean(t.collapsed) },
      content: [first, ...parsed],
    };
  },

  addProseMirrorPlugins() {
    // 旧文档迁移：把 attrs.title 搬成首段，搬完清空，避免下次重复处理
    return [
      new Plugin({
        key: new PluginKey("toggleBlockLegacyTitle"),
        view: (view) => {
          const pending: { pos: number; title: string }[] = [];
          view.state.doc.descendants((node, pos) => {
            if (node.type.name !== "toggleBlock") return true;
            const legacyTitle = String(node.attrs.title || "");
            const first = node.firstChild;
            const needsTitleParagraph =
              !first || first.type.name !== "paragraph";
            if (legacyTitle.trim() || needsTitleParagraph) {
              pending.push({ pos, title: legacyTitle });
            }
            return true;
          });
          if (!pending.length) return {};
          queueMicrotask(() => {
            const { state } = view;
            let tr = state.tr;
            for (let i = pending.length - 1; i >= 0; i -= 1) {
              const { pos, title } = pending[i];
              const node = tr.doc.nodeAt(pos);
              if (!node || node.type.name !== "toggleBlock") continue;
              tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, title: "" });
              const first = node.firstChild;
              if (!first || first.type.name !== "paragraph") {
                // 首块不是段落：补一个标题段落，正文原样留在下面
                const content = title.trim()
                  ? [state.schema.text(title)]
                  : undefined;
                tr = tr.insert(
                  pos + 1,
                  state.schema.nodes.paragraph.create(null, content),
                );
              } else if (first.content.size === 0 && title.trim()) {
                tr = tr.insert(pos + 2, state.schema.text(title));
              }
            }
            if (tr.docChanged) view.dispatch(tr);
          });
          return {};
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockView);
  },
});
