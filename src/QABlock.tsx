import { useEffect, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Trash2 } from "lucide-react";

function QABlockView({
  node,
  updateAttributes,
  deleteNode,
  editor,
}: NodeViewProps) {
  const question = String(node.attrs.question || "");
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
      className={`qa-block ${collapsed ? "is-collapsed" : ""}`}
      data-qa-block=""
    >
      <div className="qa-block-head" contentEditable={false}>
        <span className="qa-badge">问</span>
        <input
          className="qa-question-input"
          type="text"
          value={question}
          readOnly={!editable}
          placeholder="输入提问或知识点标题…"
          onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onChange={(e) => updateAttributes({ question: e.target.value })}
        />
        <button
          type="button"
          className="qa-toggle-btn"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggle}
        >
          {collapsed ? "展开答案" : "收起"}
        </button>
        {editable && (
          <button
            type="button"
            className="qa-delete-btn"
            title="删除此问答块"
            aria-label="删除此问答块"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => deleteNode()}
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>
      <div
        className={`qa-block-body ${collapsed ? "collapsed" : ""}`}
        aria-hidden={collapsed}
      >
        <NodeViewContent className="qa-block-content" />
      </div>
    </NodeViewWrapper>
  );
}

export const QABlock = Node.create({
  name: "qaBlock",
  group: "block",
  content: "block+",
  defining: true,
  isolating: true,
  addAttributes() {
    return {
      question: { default: "" },
      collapsed: { default: false },
    };
  },
  parseHTML() {
    return [{ tag: "section[data-qa-block]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "section",
      mergeAttributes(HTMLAttributes, { "data-qa-block": "" }),
      0,
    ];
  },
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { state, view } = this.editor;
        const { selection, doc } = state;
        if (!selection.empty) return false;
        const { $from } = selection;

        // Case 1: Empty top-level paragraph adjacent to a qaBlock -> delete ONLY this empty paragraph
        if (
          $from.depth === 1 &&
          $from.parent.type.name === "paragraph" &&
          $from.parent.content.size === 0
        ) {
          const index = $from.index(0);
          const prevNode = index > 0 ? doc.child(index - 1) : null;
          const nextNode =
            index + 1 < doc.childCount ? doc.child(index + 1) : null;
          if (
            (prevNode?.type.name === "qaBlock" ||
              nextNode?.type.name === "qaBlock") &&
            doc.childCount > 1
          ) {
            const from = $from.before(1);
            const to = $from.after(1);
            view.dispatch(state.tr.delete(from, to));
            return true;
          }
        }

        // Case 2: At the very start of the first child inside a qaBlock -> do not swallow/merge across qaBlock boundary
        for (let d = $from.depth; d >= 1; d--) {
          if ($from.node(d).type.name === "qaBlock") {
            const atStartOfQA = $from.pos === $from.start(d) + 1;
            if (atStartOfQA) {
              return true;
            }
            break;
          }
        }

        return false;
      },
      Delete: () => {
        const { state, view } = this.editor;
        const { selection, doc } = state;
        if (!selection.empty) return false;
        const { $from } = selection;

        // Empty top-level paragraph right before a qaBlock -> delete ONLY this empty paragraph
        if (
          $from.depth === 1 &&
          $from.parent.type.name === "paragraph" &&
          $from.parent.content.size === 0
        ) {
          const index = $from.index(0);
          const nextNode =
            index + 1 < doc.childCount ? doc.child(index + 1) : null;
          if (nextNode?.type.name === "qaBlock" && doc.childCount > 1) {
            const from = $from.before(1);
            const to = $from.after(1);
            view.dispatch(state.tr.delete(from, to));
            return true;
          }
        }

        return false;
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(QABlockView);
  },
  renderMarkdown(node, helpers) {
    const q = String(node.attrs?.question || "").trim() || "未命名问题";
    const body = helpers.renderChildren(node.content || []).trim();
    return `问：${q}\n答：${body}`;
  },
});
