import type { JSONContent } from "@tiptap/core";

/** Decorates GitHub-style Markdown alerts after parsing; source text remains untouched. */
export function decorateMarkdownAlerts(node: JSONContent): JSONContent {
  const content = node.content?.map(decorateMarkdownAlerts);
  if (
    node.type !== "blockquote" ||
    !content?.length ||
    content.some((child) => child.type !== "paragraph")
  ) {
    return content ? { ...node, content } : node;
  }
  const first = content[0];
  const firstText = first.type === "paragraph" ? first.content?.[0] : undefined;
  if (firstText?.type !== "text" || typeof firstText.text !== "string") {
    return { ...node, content };
  }
  const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\n|$)/.exec(
    firstText.text,
  );
  if (!match) return { ...node, content };
  const remainder = firstText.text.slice(match[0].length);
  const children = [...(first.content || [])];
  if (remainder) children[0] = { ...firstText, text: remainder };
  else children.shift();
  const paragraph = {
    ...first,
    content: children.length ? children : undefined,
  };
  return {
    type: "callout",
    attrs: { kind: match[1].toLowerCase() },
    content: [paragraph, ...content.slice(1)],
  };
}
