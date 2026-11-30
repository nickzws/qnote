import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Columns2, Columns3, Trash2 } from "lucide-react";

function ColumnGroupView({
  node,
  updateAttributes,
  editor,
  getPos,
  deleteNode,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const colCount = Math.max(2, Math.min(3, node.childCount || 2));

  const switchColumns = (targetCount: 2 | 3) => {
    if (!editable || targetCount === colCount || typeof getPos !== "function") {
      return;
    }
    const basePos = getPos();
    if (typeof basePos !== "number") return;
    const itemType = editor.schema.nodes.columnItem;
    const paraType = editor.schema.nodes.paragraph;
    if (!itemType || !paraType) return;

    if (targetCount > colCount) {
      const insertPos = basePos + node.nodeSize - 1;
      const newCol = itemType.create(null, [paraType.create()]);
      const tr = editor.state.tr
        .insert(insertPos, newCol)
        .setNodeMarkup(basePos, undefined, { ...node.attrs, columns: targetCount });
      editor.view.dispatch(tr);
    } else {
      // 3 栏切回 2 栏：如果第 3 栏有内容，把其子节点并入第 2 栏，绝不丢字
      const thirdCol = node.child(2);
      const secondCol = node.child(1);
      let thirdPos = basePos + 1 + node.child(0).nodeSize + secondCol.nodeSize;
      const tr = editor.state.tr;
      const hasContent = thirdCol.textContent.trim().length > 0;
      if (hasContent) {
        const secondEnd = thirdPos - 1;
        tr.insert(secondEnd, thirdCol.content);
        thirdPos += thirdCol.content.size;
      }
      tr.delete(thirdPos, thirdPos + thirdCol.nodeSize);
      tr.setNodeMarkup(basePos, undefined, { ...node.attrs, columns: 2 });
      editor.view.dispatch(tr);
    }
    updateAttributes({ columns: targetCount });
  };

  return (
    <NodeViewWrapper
      className={`qj-col-group is-cols-${colCount}`}
      data-column-group=""
      data-columns={colCount}
    >
      {editable && (
        <div className="qj-col-toolbar" contentEditable={false}>
          <button
            type="button"
            className={"qj-col-tool-btn" + (colCount === 2 ? " is-active" : "")}
            title="切换为双栏"
            aria-label="双栏"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => switchColumns(2)}
          >
            <Columns2 size={13} />
            <span>2 栏</span>
          </button>
          <button
            type="button"
            className={"qj-col-tool-btn" + (colCount === 3 ? " is-active" : "")}
            title="切换为三栏"
            aria-label="三栏"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => switchColumns(3)}
          >
            <Columns3 size={13} />
            <span>3 栏</span>
          </button>
          <button
            type="button"
            className="qj-col-tool-btn is-danger"
            title="删除分栏块"
            aria-label="删除分栏块"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => deleteNode()}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
      <NodeViewContent className="qj-col-grid" />
    </NodeViewWrapper>
  );
}

export const ColumnItem = Node.create({
  name: "columnItem",
  content: "block+",
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: "div[data-column-item]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-column-item": "",
        class: "qj-col-item",
      }),
      0,
    ];
  },

  renderMarkdown(node, helpers) {
    return helpers.renderChildren(node.content || []).trim();
  },
});

export const ColumnGroup = Node.create({
  name: "columnGroup",
  group: "block",
  content: "columnItem+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      columns: {
        default: 2,
        parseHTML: (el) => Number(el.getAttribute("data-columns")) || 2,
        renderHTML: (attrs) => ({ "data-columns": String(attrs.columns || 2) }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-column-group]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-column-group": "",
        class: "qj-col-group",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnGroupView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qj-col-toolbar"));
      },
    });
  },

  renderMarkdown(node, helpers) {
    const cols = Array.isArray(node.content) ? node.content : [];
    return cols
      .map((col) => helpers.renderChildren(col.content || []).trim())
      .filter(Boolean)
      .join("\n\n---\n\n");
  },
});
