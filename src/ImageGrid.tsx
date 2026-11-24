import type { CSSProperties } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
function Grid({ node }: NodeViewProps) {
  const columns = Math.max(1, Math.min(4, Number(node.attrs.columns) || 1));
  return (
    <NodeViewWrapper
      className="image-grid"
      data-columns={columns}
      style={{ "--columns": columns } as CSSProperties}
    >
      <NodeViewContent className="image-grid-items" />
    </NodeViewWrapper>
  );
}
export const ImageGrid = Node.create({
  name: "imageGrid",
  group: "block",
  content: "image+",
  defining: true,
  addAttributes() {
    return { columns: { default: 1 } };
  },
  parseHTML() {
    return [{ tag: "div[data-image-grid]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-image-grid": "" }),
      0,
    ];
  },
  renderMarkdown(node, helpers) {
    return helpers.renderChildren(node.content || [], "\n\n");
  },
  addNodeView() {
    return ReactNodeViewRenderer(Grid);
  },
});
