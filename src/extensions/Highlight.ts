import { Mark, mergeAttributes } from "@tiptap/core";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    qingjiHighlight: {
      setHighlightColor: (color: string) => ReturnType;
      unsetHighlightColor: () => ReturnType;
    };
  }
}

export const Highlight = Mark.create({
  name: "highlight",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-highlight") ||
          element.style.backgroundColor ||
          null,
        renderHTML: (attributes) => {
          if (!attributes.color) return {};
          return {
            "data-highlight": attributes.color,
            style: `background-color: ${attributes.color}; border-radius: 3px; padding: 0 2px;`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "mark[data-highlight]" }, { tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes), 0];
  },

  renderMarkdown(node, helpers) {
    return helpers.renderChildren(node.content || []);
  },

  addCommands() {
    return {
      setHighlightColor:
        (color: string) =>
        ({ commands }) =>
          commands.setMark(this.name, { color }),
      unsetHighlightColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});
