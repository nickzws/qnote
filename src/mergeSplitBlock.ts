import type { Editor } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

type TopBlockRange = {
  startIdx: number;
  endIdx: number;
  startPos: number;
  endPos: number;
};

function getTopLevelSpan(editor: Editor): TopBlockRange | null {
  if (!editor || editor.isDestroyed) return null;
  const { doc, selection } = editor.state;
  if (doc.childCount === 0) return null;

  const from = Math.max(0, Math.min(selection.from, doc.content.size));
  const to = Math.max(from, Math.min(selection.to, doc.content.size));

  let startIdx = -1;
  let endIdx = -1;
  let startPos = 0;
  let endPos = 0;
  let pos = 0;

  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i);
    const childStart = pos;
    const childEnd = pos + child.nodeSize;

    if (startIdx === -1 && from <= childEnd) {
      startIdx = i;
      startPos = childStart;
    }
    if (to >= childStart) {
      endIdx = i;
      endPos = childEnd;
    }
    pos = childEnd;
  }

  if (startIdx === -1 || endIdx === -1) return null;
  // 若选区正好落在下一块开头（to === nextChildStart），不把未选中的下一块算进来
  if (endIdx > startIdx) {
    let endBlockStart = 0;
    for (let i = 0; i < endIdx; i++) endBlockStart += doc.child(i).nodeSize;
    if (to === endBlockStart) {
      endIdx -= 1;
      endPos = endBlockStart;
    }
  }
  return { startIdx, endIdx, startPos, endPos };
}

type MergePlan = {
  from: number;
  to: number;
  replacement: ProseMirrorNode;
};

const MERGEABLE_CONTAINER_NODES = new Set([
  "bulletList",
  "orderedList",
  "taskList",
  "listItem",
  "taskItem",
  "blockquote",
]);

function isMergeableTextblock(node: ProseMirrorNode): boolean {
  return node.isTextblock && node.type.name !== "codeBlock";
}

function collectMergeableTextblocks(
  node: ProseMirrorNode,
  out: ProseMirrorNode[],
): boolean {
  if (isMergeableTextblock(node)) {
    out.push(node);
    return true;
  }
  if (!MERGEABLE_CONTAINER_NODES.has(node.type.name)) {
    return false;
  }
  let ok = true;
  node.content.forEach((child) => {
    if (!ok) return;
    if (!collectMergeableTextblocks(child, out)) {
      ok = false;
    }
  });
  return ok;
}

function buildMergedTextblock(
  template: ProseMirrorNode,
  blocks: ProseMirrorNode[],
  schema: Editor["state"]["schema"],
): ProseMirrorNode {
  const hardBreakType = schema.nodes.hardBreak;
  const pieces: ProseMirrorNode[] = [];
  blocks.forEach((block, idx) => {
    if (idx > 0 && hardBreakType) {
      pieces.push(hardBreakType.create());
    }
    block.content.forEach((inlineChild) => {
      pieces.push(inlineChild);
    });
  });
  return template.type.create(
    template.attrs,
    Fragment.fromArray(pieces),
    template.marks,
  );
}

function getListMergePlan(editor: Editor): MergePlan | null {
  const { state } = editor;
  const { doc, selection, schema } = state;
  const { $from, $to } = selection;

  let listDepth = -1;
  const maxDepth = Math.min($from.depth, $to.depth);
  for (let d = maxDepth; d >= 1; d--) {
    const node = $from.node(d);
    if (
      node === $to.node(d) &&
      (node.type.name === "bulletList" ||
        node.type.name === "orderedList" ||
        node.type.name === "taskList")
    ) {
      listDepth = d;
      break;
    }
  }
  if (listDepth === -1) return null;

  const listNode = $from.node(listDepth);
  const listContentStart = $from.start(listDepth);
  const startIdx = $from.index(listDepth);
  let endIdx = $to.index(listDepth);

  if (endIdx > startIdx) {
    let offset = listContentStart;
    for (let i = 0; i < endIdx; i++) offset += listNode.child(i).nodeSize;
    if (selection.to === offset) {
      endIdx -= 1;
    }
  }

  if (startIdx === endIdx) {
    if (startIdx + 1 >= listNode.childCount) return null;
    endIdx = startIdx + 1;
  }

  const collected: ProseMirrorNode[] = [];
  let fromPos = listContentStart;
  for (let i = 0; i < startIdx; i++) fromPos += listNode.child(i).nodeSize;
  let toPos = fromPos;
  for (let i = startIdx; i <= endIdx; i++) {
    const item = listNode.child(i);
    if (!collectMergeableTextblocks(item, collected)) return null;
    toPos += item.nodeSize;
  }
  if (collected.length < 2) return null;

  const firstItem = listNode.child(startIdx);
  const paraType = schema.nodes.paragraph || collected[0].type;
  const mergedPara = buildMergedTextblock(
    paraType.create(),
    collected,
    schema,
  );
  const mergedItem = firstItem.type.create(
    firstItem.attrs,
    Fragment.fromArray([mergedPara]),
    firstItem.marks,
  );
  return {
    from: Math.max(0, fromPos),
    to: Math.min(doc.content.size, toPos),
    replacement: mergedItem,
  };
}

function getMergePlan(editor: Editor): MergePlan | null {
  const listPlan = getListMergePlan(editor);
  if (listPlan) return listPlan;

  const span = getTopLevelSpan(editor);
  if (!span) return null;
  const { doc, schema } = editor.state;

  let { startIdx, endIdx, startPos, endPos } = span;

  if (startIdx === endIdx) {
    if (startIdx + 1 >= doc.childCount) return null;
    const cur = doc.child(startIdx);
    const next = doc.child(startIdx + 1);
    if (!isMergeableTextblock(cur) || !isMergeableTextblock(next)) return null;
    endIdx = startIdx + 1;
    endPos = startPos + cur.nodeSize + next.nodeSize;
    const mergedNode = buildMergedTextblock(cur, [cur, next], schema);
    return { from: startPos, to: endPos, replacement: mergedNode };
  }

  const blocks: ProseMirrorNode[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    if (!collectMergeableTextblocks(doc.child(i), blocks)) return null;
  }
  if (blocks.length < 2) return null;

  const firstTop = doc.child(startIdx);
  const template = isMergeableTextblock(firstTop)
    ? firstTop
    : schema.nodes.paragraph?.create() || blocks[0];
  const mergedNode = buildMergedTextblock(template, blocks, schema);
  return { from: startPos, to: endPos, replacement: mergedNode };
}

function isEditorEditable(editor: Editor): boolean {
  if (!editor || editor.isDestroyed) return false;
  return editor.options?.editable !== false;
}

export function canMergeBlocks(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  return getMergePlan(editor) !== null;
}

/**
 * 现代风格「合并块」：
 * - 选中跨多个文本块（含列表项、引用块等文本容器）时，将它们合并为同一个块（块间以软换行 hardBreak 连接，完整保留行内样式）；
 * - 光标停留在单个文本块或列表项时，将其与下方相邻的文本块/列表项合并。
 */
export function mergeSelectedBlocks(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  const plan = getMergePlan(editor);
  if (!plan) return false;

  const { state, view } = editor;
  const tr = state.tr.replaceWith(plan.from, plan.to, plan.replacement);
  const isListWrapper =
    plan.replacement.type.name === "listItem" ||
    plan.replacement.type.name === "taskItem";
  const caretPos = Math.min(
    plan.from + plan.replacement.nodeSize - (isListWrapper ? 2 : 1),
    tr.doc.content.size,
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos), -1));
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}

function hasHardBreak(node: ProseMirrorNode): boolean {
  let found = false;
  node.content.forEach((child) => {
    if (child.type.name === "hardBreak") found = true;
  });
  return found;
}

type SplitTarget = {
  block: ProseMirrorNode;
  blockPos: number;
  listItemParent?: {
    node: ProseMirrorNode;
    pos: number;
  };
};

function getSplitTarget(editor: Editor): SplitTarget | null {
  const { doc, selection } = editor.state;
  const { $from } = selection;

  if ($from.depth >= 1 && isMergeableTextblock($from.parent)) {
    const block = $from.parent;
    const blockPos = $from.before($from.depth);
    let listItemParent: SplitTarget["listItemParent"];
    if ($from.depth >= 2) {
      const parent = $from.node($from.depth - 1);
      if (
        (parent.type.name === "listItem" || parent.type.name === "taskItem") &&
        parent.childCount === 1
      ) {
        listItemParent = {
          node: parent,
          pos: $from.before($from.depth - 1),
        };
      }
    }
    if (hasHardBreak(block)) {
      return { block, blockPos, listItemParent };
    }
    if ($from.parentOffset > 0 && $from.parentOffset < block.content.size) {
      return { block, blockPos, listItemParent };
    }
  }

  const span = getTopLevelSpan(editor);
  if (!span) return null;
  const topBlock = doc.child(span.startIdx);
  if (!isMergeableTextblock(topBlock)) return null;
  if (hasHardBreak(topBlock)) {
    return { block: topBlock, blockPos: span.startPos };
  }
  return null;
}

export function canSplitBlock(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  return getSplitTarget(editor) !== null;
}

/**
 * 现代风格「拆开块」：
 * - 若当前块（含列表项/引用块内的段落）包含软换行（hardBreak，如合并块或 Shift+Enter 产生），按软换行一键拆回多个独立块或列表项（保留所有行内样式）；
 * - 若当前块不含软换行且光标在块内文字中间，则从光标处拆分为上下两个独立块或列表项。
 */
export function splitCurrentBlock(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  const target = getSplitTarget(editor);
  if (!target) return false;

  const { state, view } = editor;
  const { schema, selection } = state;
  const { block, blockPos, listItemParent } = target;

  if (hasHardBreak(block)) {
    const groups: ProseMirrorNode[][] = [[]];
    block.content.forEach((child) => {
      if (child.type.name === "hardBreak") {
        groups.push([]);
      } else {
        groups[groups.length - 1].push(child);
      }
    });

    const paraType = schema.nodes.paragraph || block.type;
    const newBlocks = groups.map((inlines, index) => {
      const nodeType =
        index === 0
          ? block.type
          : block.type.name === "paragraph"
            ? block.type
            : paraType;
      const attrs =
        index === 0
          ? block.attrs
          : nodeType === block.type
            ? block.attrs
            : undefined;
      return nodeType.create(attrs, Fragment.fromArray(inlines));
    });

    if (listItemParent) {
      const newItems = newBlocks.map((b, index) =>
        listItemParent.node.type.create(
          index === 0
            ? listItemParent.node.attrs
            : { ...listItemParent.node.attrs, checked: false },
          Fragment.fromArray([b]),
        ),
      );
      const tr = state.tr.replaceWith(
        listItemParent.pos,
        listItemParent.pos + listItemParent.node.nodeSize,
        Fragment.fromArray(newItems),
      );
      const firstEnd = Math.min(
        listItemParent.pos + newItems[0].nodeSize - 2,
        tr.doc.content.size,
      );
      tr.setSelection(TextSelection.near(tr.doc.resolve(firstEnd)));
      view.dispatch(tr.scrollIntoView());
      editor.commands.focus();
      return true;
    }

    const tr = state.tr.replaceWith(
      blockPos,
      blockPos + block.nodeSize,
      Fragment.fromArray(newBlocks),
    );
    const firstEnd = Math.min(
      blockPos + newBlocks[0].nodeSize - 1,
      tr.doc.content.size,
    );
    tr.setSelection(TextSelection.near(tr.doc.resolve(firstEnd)));
    view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    return true;
  }

  // 无软换行时，若光标在块内中间，按光标拆成两块（列表项内按 depth=2 拆分）
  const splitDepth = listItemParent ? 2 : 1;
  const tr = state.tr.split(selection.from, splitDepth);
  view.dispatch(tr.scrollIntoView());
  editor.commands.focus();
  return true;
}
