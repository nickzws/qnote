import { useEffect, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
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
    return [{ tag: "div[data-toggle-block]" }];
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

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockView);
  },
});
