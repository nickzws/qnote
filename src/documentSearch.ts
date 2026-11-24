import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export type Match = { from: number; to: number };
const limit = 1000;
export function findTextMatches(
  text: string,
  query: string,
  maximum = limit,
): Match[] {
  if (!query) return [];
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "giu");
  const matches: Match[] = [];
  for (const match of text.matchAll(pattern)) {
    matches.push({ from: match.index!, to: match.index! + match[0].length });
    if (matches.length >= maximum) break;
  }
  return matches;
}
export function findDocumentMatches(
  doc: ProseMirrorNode,
  query: string,
): Match[] {
  const results: Match[] = [];
  if (!query) return results;
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    if (results.length >= limit) return false;
    let text = "";
    node.forEach((child) => {
      text += child.isText ? child.text || "" : "\ufffc".repeat(child.nodeSize);
    });
    for (const match of findTextMatches(text, query, limit - results.length))
      results.push({
        from: position + 1 + match.from,
        to: position + 1 + match.to,
      });
    return false;
  });
  return results;
}
type SearchState = {
  query: string;
  active: number;
  matches: Match[];
  decorations: DecorationSet;
};
export const documentSearchKey = new PluginKey<SearchState>(
  "qingjiDocumentSearch",
);
function calculate(
  doc: ProseMirrorNode,
  query: string,
  index: number,
): SearchState {
  const matches = findDocumentMatches(doc, query);
  const active = matches.length
    ? Math.max(0, Math.min(index, matches.length - 1))
    : 0;
  const visibleStart = Math.max(0, Math.min(active - 50, matches.length - 100));
  const decorations = DecorationSet.create(
    doc,
    matches.slice(visibleStart, visibleStart + 100).map((m, i) =>
      Decoration.inline(m.from, m.to, {
        class:
          visibleStart + i === active
            ? "note-match note-match-active"
            : "note-match",
      }),
    ),
  );
  return { query, active, matches, decorations };
}
export const DocumentSearch = Extension.create({
  name: "documentSearch",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: documentSearchKey,
        state: {
          init: (_, state) => calculate(state.doc, "", 0),
          apply(transaction, previous) {
            const next = transaction.getMeta(documentSearchKey) as
              { query: string; index: number } | undefined;
            if (next) return calculate(transaction.doc, next.query, next.index);
            return transaction.docChanged && previous.query
              ? calculate(transaction.doc, previous.query, previous.active)
              : previous;
          },
        },
        props: {
          decorations(state) {
            return documentSearchKey.getState(state)?.decorations ?? null;
          },
        },
      }),
    ];
  },
});
