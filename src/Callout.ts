import { Node, mergeAttributes } from "@tiptap/core";

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "paragraph+",
  defining: true,
  addAttributes() {
    return { kind: { default: "note" } };
  },
  parseHTML() {
    return [{ tag: "aside[data-callout]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      "aside",
      mergeAttributes(HTMLAttributes, {
        "data-callout": HTMLAttributes.kind || "note",
      }),
      0,
    ];
  },
  renderMarkdown(node, helpers) {
    const kind = String(node.attrs?.kind || "note").toUpperCase();
    const content = helpers.renderChildren(node.content || []);
    return `> [!${kind}]\n${content
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n")}`;
  },
});
