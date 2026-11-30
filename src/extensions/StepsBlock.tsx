import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Plus, Trash2 } from "lucide-react";

function StepItemView({
  node,
  updateAttributes,
  editor,
  getPos,
  deleteNode,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const title = String(node.attrs.title || "");

  let stepNumber = 1;
  let siblingCount = 1;
  if (typeof getPos === "function") {
    const pos = getPos();
    if (typeof pos === "number") {
      try {
        const $pos = editor.state.doc.resolve(pos);
        stepNumber = $pos.index() + 1;
        siblingCount = $pos.parent.childCount;
      } catch {
        // Ignore transient resolve error
      }
    }
  }

  return (
    <NodeViewWrapper className="qj-step-item" data-step-item="">
      <div className="qj-step-rail" contentEditable={false}>
        <span className="qj-step-num">{stepNumber}</span>
        <span className="qj-step-line" aria-hidden="true" />
      </div>
      <div className="qj-step-main">
        <div className="qj-step-head" contentEditable={false}>
          <input
            type="text"
            className="qj-step-title-input"
            value={title}
            readOnly={!editable}
            placeholder={`步骤 ${stepNumber} 标题…`}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => updateAttributes({ title: e.target.value })}
          />
          {editable && siblingCount > 1 && (
            <button
              type="button"
              className="qj-step-del-btn"
              title="删除此步骤"
              aria-label={`删除步骤 ${stepNumber}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => deleteNode()}
            >
              <Trash2 size={12} />
            </button>
          )}
        </div>
        <NodeViewContent className="qj-step-body" />
      </div>
    </NodeViewWrapper>
  );
}

function StepsGroupView({ node, editor, getPos }: NodeViewProps) {
  const editable = editor.isEditable;

  const addStep = () => {
    if (!editable || typeof getPos !== "function") return;
    const basePos = getPos();
    if (typeof basePos !== "number") return;
    const stepType = editor.schema.nodes.stepItem;
    const paraType = editor.schema.nodes.paragraph;
    if (!stepType || !paraType) return;
    const insertPos = basePos + node.nodeSize - 1;
    const nextStep = stepType.create(
      { title: `步骤 ${node.childCount + 1}` },
      [paraType.create()],
    );
    editor.view.dispatch(editor.state.tr.insert(insertPos, nextStep));
  };

  return (
    <NodeViewWrapper className="qj-steps-group" data-steps-group="">
      <NodeViewContent className="qj-steps-list" />
      {editable && (
        <div className="qj-steps-footer" contentEditable={false}>
          <button
            type="button"
            className="qj-steps-add-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={addStep}
          >
            <Plus size={13} />
            <span>添加步骤</span>
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const StepItem = Node.create({
  name: "stepItem",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      title: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-step-title") || "",
        renderHTML: (attrs) => ({ "data-step-title": attrs.title || "" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-step-item]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-step-item": "",
        class: "qj-step-item",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(StepItemView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qj-step-head"));
      },
    });
  },

  renderMarkdown(node, helpers) {
    const title = String(node.attrs?.title || "").trim();
    const body = helpers.renderChildren(node.content || []).trim();
    return title ? `**${title}**\n\n${body}` : body;
  },
});

export const StepsGroup = Node.create({
  name: "stepsGroup",
  group: "block",
  content: "stepItem+",
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: "div[data-steps-group]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-steps-group": "",
        class: "qj-steps-group",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(StepsGroupView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qj-steps-footer"));
      },
    });
  },

  renderMarkdown(node, helpers) {
    const items = Array.isArray(node.content) ? node.content : [];
    return items
      .map((item, i) => {
        const title = String(item.attrs?.title || "").trim() || `步骤 ${i + 1}`;
        const body = helpers.renderChildren(item.content || []).trim();
        const indented = body
          ? body
              .split("\n")
              .map((line) => `   ${line}`)
              .join("\n")
          : "";
        return indented ? `${i + 1}. **${title}**\n\n${indented}` : `${i + 1}. **${title}**`;
      })
      .join("\n\n");
  },
});
