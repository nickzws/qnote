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
  /** 正文刚变化、高亮结果等待重算；避免每敲一个字都全文档扫描 */
  stale: boolean;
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
  return { query, active, matches, decorations, stale: false };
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
              | { query: string; index: number }
              | undefined;
            if (next) return calculate(transaction.doc, next.query, next.index);
            // 查找框打开时，输入过程中只把已有高亮映射到新位置；
            // 全文档重扫交给下面的 view.update 去抖，避免每键一次全文正则匹配。
            if (transaction.docChanged && previous.query) {
              return {
                ...previous,
                decorations: previous.decorations.map(
                  transaction.mapping,
                  transaction.doc,
                ),
                stale: true,
              };
            }
            return previous;
          },
        },
        props: {
          decorations(state) {
            return documentSearchKey.getState(state)?.decorations ?? null;
          },
        },
        view(editorView) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          return {
            update(updatedView, previousState) {
              if (updatedView.state.doc === previousState.doc) return;
              const state = documentSearchKey.getState(updatedView.state);
              if (!state?.stale) return;
              clearTimeout(timer);
              timer = setTimeout(() => {
                if (updatedView.isDestroyed) return;
                const current = documentSearchKey.getState(updatedView.state);
                if (!current?.stale) return;
                updatedView.dispatch(
                  updatedView.state.tr.setMeta(documentSearchKey, {
                    query: current.query,
                    index: current.active,
                  }),
                );
              }, 180);
            },
            destroy() {
              if (timer) clearTimeout(timer);
            },
          };
        },
      }),
    ];
  },
});
