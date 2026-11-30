import type { JSONContent } from "@tiptap/core";

const ALERT_KIND_MAP: Record<string, string> = {
  note: "note",
  info: "note",
  abstract: "note",
  summary: "note",
  tldr: "note",
  todo: "note",
  example: "note",
  quote: "note",
  cite: "note",
  tip: "tip",
  hint: "tip",
  success: "tip",
  check: "tip",
  done: "tip",
  important: "important",
  question: "important",
  help: "important",
  faq: "important",
  warning: "warning",
  attention: "warning",
  caution: "caution",
  danger: "caution",
  error: "caution",
  fail: "caution",
  failure: "caution",
  missing: "caution",
  bug: "caution",
};

/** Decorates GitHub & Obsidian-style Markdown alerts/callouts after parsing. */
export function decorateMarkdownAlerts(node: JSONContent): JSONContent {
  const content = node.content?.map(decorateMarkdownAlerts);
  if (node.type !== "blockquote" || !content?.length) {
    return content ? { ...node, content } : node;
  }
  const first = content[0];
  const firstText = first.type === "paragraph" ? first.content?.[0] : undefined;
  if (firstText?.type !== "text" || typeof firstText.text !== "string") {
    return { ...node, content };
  }
  // Matches [!KIND], optionally followed by Obsidian fold marker (+/-) and custom title on same line
  const match =
    /^\[!([a-zA-Z]+)\]([+-])?(?:[ \t]+([^\n]+))?(?:\n|$)/.exec(
      firstText.text,
    );
  if (!match) return { ...node, content };
  const mappedKind = ALERT_KIND_MAP[match[1].toLowerCase()];
  if (!mappedKind) return { ...node, content };

  const customTitle = match[3]?.trim() || "";
  const remainder = firstText.text.slice(match[0].length);
  const children = [...(first.content || [])];
  if (remainder) {
    children[0] = { ...firstText, text: remainder };
  } else {
    children.shift();
    // Drop a leading hardBreak if `[!NOTE]\n` was parsed as text + hardBreak
    if (children[0]?.type === "hardBreak") {
      children.shift();
    }
  }

  const nextContent: JSONContent[] = [];
  if (customTitle) {
    nextContent.push({
      type: "paragraph",
      content: [{ type: "text", marks: [{ type: "bold" }], text: customTitle }],
    });
  }
  if (children.length > 0) {
    nextContent.push({ ...first, content: children });
  }
  nextContent.push(...content.slice(1));
  if (nextContent.length === 0) {
    nextContent.push({ type: "paragraph" });
  }

  return {
    type: "callout",
    attrs: { kind: mappedKind },
    content: nextContent,
  };
}
