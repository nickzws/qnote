import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import {
  EMPTY_VIEW_FILTER_STATE,
  type ViewFilterState,
} from "../viewFilterSettings";

export const VIEW_FILTER_PLUGIN_KEY = new PluginKey("qjViewFilter");

function hasMatchingMark(node: PMNode, state: ViewFilterState): boolean {
  return node.marks.some(
    (m) =>
      (state.hideHighlight && m.type.name === "highlight") ||
      (state.hideUnderline && m.type.name === "underline") ||
      (state.hideTape && m.type.name === "memoryTape") ||
      (state.hideStrike && m.type.name === "strike"),
  );
}

function isTextFullyHidden(
  node: PMNode,
  state: ViewFilterState,
): boolean {
  let hasAnyVisible = false;
  node.descendants((child) => {
    if (hasAnyVisible) return false;
    if (child.isText) {
      const txt = (child.text || "").trim();
      if (!txt) return true;
      if (!hasMatchingMark(child, state)) {
        hasAnyVisible = true;
        return false;
      }
    }
    return true;
  });
  return !hasAnyVisible;
}

function isMatchedDoneTask(node: PMNode, state: ViewFilterState): boolean {
  return (
    state.hideDoneTasks &&
    node.type.name === "taskItem" &&
    node.attrs?.checked === true
  );
}

function nodeHasOnlyTarget(node: PMNode, state: ViewFilterState): boolean {
  if (isMatchedDoneTask(node, state)) return true;
  let found = false;
  node.descendants((child) => {
    if (found) return false;
    if (isMatchedDoneTask(child, state)) {
      found = true;
      return false;
    }
    if (
      child.isText &&
      (child.text || "").trim().length > 0 &&
      hasMatchingMark(child, state)
    ) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

const ONLY_CONTAINER_NODES = new Set([
  "bulletList",
  "orderedList",
  "taskList",
  "blockquote",
  "table",
]);

const ONLY_BLOCK_NODES = new Set([
  "paragraph",
  "heading",
  "listItem",
  "codeBlock",
]);

const ONLY_LEAF_NODES = new Set([
  "horizontalRule",
  "image",
  "formula",
  "progressBar",
]);

function buildOnlyShowDecorations(
  doc: PMNode,
  state: ViewFilterState,
  collapseEmptyBlocks: boolean,
): DecorationSet {
  const decos: Decoration[] = [];
  const hiddenBlockClass = collapseEmptyBlocks
    ? "qj-vf-collapsed-block"
    : "qj-vf-only-dim-block";

  doc.descendants((node, pos) => {
    if (node.type.name === "taskItem") {
      if (isMatchedDoneTask(node, state)) {
        return false;
      }
      if (!nodeHasOnlyTarget(node, state)) {
        decos.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: hiddenBlockClass,
          }),
        );
        return false;
      }
      return true;
    }

    if (
      ONLY_CONTAINER_NODES.has(node.type.name) ||
      ONLY_BLOCK_NODES.has(node.type.name)
    ) {
      if (!nodeHasOnlyTarget(node, state)) {
        decos.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: hiddenBlockClass,
          }),
        );
        return false;
      }
      return true;
    }

    if (ONLY_LEAF_NODES.has(node.type.name)) {
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, {
          class: hiddenBlockClass,
        }),
      );
      return false;
    }

    if (node.isText) {
      if (!hasMatchingMark(node, state)) {
        decos.push(
          Decoration.inline(pos, pos + node.nodeSize, {
            class: "qj-vf-only-hidden-text",
          }),
        );
      }
      return false;
    }

    return true;
  });

  return decos.length > 0
    ? DecorationSet.create(doc, decos)
    : DecorationSet.empty;
}

function buildHiddenBlockDecorations(
  doc: PMNode,
  state: ViewFilterState,
  collapseEmptyBlocks: boolean,
): DecorationSet {
  const hasAnyActive =
    state.hideHighlight ||
    state.hideUnderline ||
    state.hideTape ||
    state.hideStrike ||
    state.hideDoneTasks;
  if (!hasAnyActive) {
    return DecorationSet.empty;
  }

  if (state.mode === "only") {
    return buildOnlyShowDecorations(doc, state, collapseEmptyBlocks);
  }

  if (
    !collapseEmptyBlocks ||
    (!state.hideHighlight &&
      !state.hideUnderline &&
      !state.hideTape &&
      !state.hideStrike)
  ) {
    return DecorationSet.empty;
  }
  const decos: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (
      node.type.name === "paragraph" ||
      node.type.name === "heading" ||
      node.type.name === "listItem"
    ) {
      if (node.textContent.trim().length > 0 && isTextFullyHidden(node, state)) {
        decos.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: "qj-vf-collapsed-block",
          }),
        );
        return false;
      }
    }
    return true;
  });
  return decos.length > 0
    ? DecorationSet.create(doc, decos)
    : DecorationSet.empty;
}

export const ViewFilter = Extension.create({
  name: "viewFilter",

  addStorage() {
    return {
      filterState: { ...EMPTY_VIEW_FILTER_STATE } as ViewFilterState,
      collapseEmptyBlocks: true,
    };
  },

  addProseMirrorPlugins() {
    const ext = this;
    return [
      new Plugin({
        key: VIEW_FILTER_PLUGIN_KEY,
        state: {
          init(_config, instance) {
            return buildHiddenBlockDecorations(
              instance.doc,
              ext.storage.filterState,
              ext.storage.collapseEmptyBlocks,
            );
          },
          apply(tr, prev) {
            if (!tr.docChanged && !tr.getMeta(VIEW_FILTER_PLUGIN_KEY)) {
              return prev;
            }
            return buildHiddenBlockDecorations(
              tr.doc,
              ext.storage.filterState,
              ext.storage.collapseEmptyBlocks,
            );
          },
        },
        props: {
          decorations(state) {
            return this.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
