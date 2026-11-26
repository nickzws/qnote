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

/** Collapse the alignment padding a Markdown table row may carry. */
function normalizeTableRow(line: string): string {
  return line.trim().replace(/\s*\|\s*/g, "|");
}

function isTableSeparator(line: string): boolean {
  return (
    line.includes("|") &&
    line.includes("-") &&
    /^[\s|:-]+$/.test(line)
  );
}

/**
 * Normalize GFM table padding and the blank lines the serializer adds around
 * tables, so a re-rendered table still compares equal to the original source.
 */
export function normalizeMarkdownTables(source: string): string {
  const lines = source.split("\n");
  const out = [...lines];
  const tables: [number, number][] = [];
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    if (!lines[i].includes("|") || !next || !isTableSeparator(next)) continue;
    let row = i;
    while (row < lines.length && lines[row].trim() && lines[row].includes("|")) {
      out[row] = normalizeTableRow(lines[row]);
      row++;
    }
    tables.push([i, row - 1]);
    i = row - 1;
  }

  const drop = new Set<number>();
  for (const [start, end] of tables) {
    let before = start - 1;
    while (before >= 0 && out[before].trim() === "") before--;
    // Keep at most one blank line on either side of a table.
    for (let i = before + 2; i < start; i++) drop.add(i);
    let after = end + 1;
    while (after < out.length && out[after].trim() === "") after++;
    for (let i = end + 2; i < after; i++) drop.add(i);
  }

  let result = out.filter((_, index) => !drop.has(index));
  while (result.length && result[0].trim() === "") result.shift();
  while (result.length && result[result.length - 1].trim() === "")
    result.pop();
  return result.join("\n");
}

/**
 * Like {@link preservedTrailingNewlines}, but tolerates the whitespace
 * differences introduced when tables are re-rendered.
 */
export function preservedMarkdown(
  source: string,
  rendered: string,
): string | null {
  const body = source.replace(/\n+$/, "");
  const renderedBody = rendered.replace(/\n+$/, "");
  if (body === renderedBody) return source.slice(body.length);
  if (normalizeMarkdownTables(body) !== normalizeMarkdownTables(renderedBody))
    return null;
  return source.slice(body.length);
}
export function containsTable(node: JSONContent): boolean {
  return node.type === "table" || !!node.content?.some(containsTable);
}
