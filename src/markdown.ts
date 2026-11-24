import type { JSONContent } from "@tiptap/core";

/** Returns trailing newlines that must be restored, or null if conversion changes content. */
export function preservedTrailingNewlines(
  source: string,
  rendered: string,
): string | null {
  const sourceBody = source.replace(/\n+$/, "");
  const renderedBody = rendered.replace(/\n+$/, "");
  return sourceBody === renderedBody ? source.slice(sourceBody.length) : null;
}

export function restoreTrailingNewlines(
  rendered: string,
  trailing: string,
): string {
  return rendered.replace(/\n+$/, "") + trailing;
}
export function containsTable(node: JSONContent): boolean {
  return node.type === "table" || !!node.content?.some(containsTable);
}
