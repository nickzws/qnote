import { useEffect } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Plus, Trash2 } from "lucide-react";
import { defaultStepTitle, normalizeStepTitle } from "../stepTitle";

function StepItemView({
  node,
  updateAttributes,
  editor,
  getPos,
  deleteNode,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const rawTitle = String(node.attrs.title || "");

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
  // 历史数据里的「第一步」「步骤 3」就地归一成「步骤一」「步骤三」，之后标题就是普通可编辑文本
  useEffect(() => {
    if (!editable) return;
    const normalized = normalizeStepTitle(rawTitle, stepNumber - 1);
    if (normalized !== rawTitle) {
      updateAttributes({ title: normalized });
    }
  }, [editable, rawTitle, stepNumber, updateAttributes]);

  const isLast = stepNumber >= siblingCount;

  const focusStepBody = () => {
    if (!editable || typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    requestAnimationFrame(() => {
      editor.commands.focus(pos + 1, { scrollIntoView: true });
    });
  };

  return (
    <NodeViewWrapper
      className="qj-step-item"
      data-step-item=""
      data-last={isLast ? "true" : undefined}
    >
      <div className="qj-step-rail" contentEditable={false}>
        <span className="qj-step-num">{stepNumber}</span>
        {!isLast && <span className="qj-step-line" aria-hidden="true" />}
      </div>
      <div className="qj-step-main">
        <div className="qj-step-head" contentEditable={false}>
          <input
            type="text"
            className="qj-step-title-input"
            value={rawTitle}
            readOnly={!editable}
            placeholder={defaultStepTitle(stepNumber - 1)}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey
              ) {
                e.preventDefault();
                focusStepBody();
              }
            }}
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
      { title: defaultStepTitle(node.childCount) },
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
            <span className="qj-steps-add-icon" aria-hidden="true">
              <Plus size={12} strokeWidth={2.4} />
            </span>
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
        const title = normalizeStepTitle(
          String(item.attrs?.title || ""),
          i,
        );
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
