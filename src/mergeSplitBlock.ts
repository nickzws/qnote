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

function getMergeTargetRange(editor: Editor): TopBlockRange | null {
  const span = getTopLevelSpan(editor);
  if (!span) return null;
  const { doc } = editor.state;

  let { startIdx, endIdx, startPos, endPos } = span;

  // 若只停留在单个文本块，则尝试与紧随其后的下一个文本块合并
  if (startIdx === endIdx) {
    if (startIdx + 1 >= doc.childCount) return null;
    const cur = doc.child(startIdx);
    const next = doc.child(startIdx + 1);
    if (!cur.isTextblock || !next.isTextblock) return null;
    endIdx = startIdx + 1;
    endPos = startPos + cur.nodeSize + next.nodeSize;
  } else {
    for (let i = startIdx; i <= endIdx; i++) {
      if (!doc.child(i).isTextblock) return null;
    }
  }

  return { startIdx, endIdx, startPos, endPos };
}

function isEditorEditable(editor: Editor): boolean {
  if (!editor || editor.isDestroyed) return false;
  return editor.options?.editable !== false;
}

export function canMergeBlocks(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  return getMergeTargetRange(editor) !== null;
}

/**
 * Craft 风格「合并块」：
 * - 选中跨多个文本块时，将它们合并为同一个块（块间以软换行 hardBreak 连接，完整保留加粗/高亮/颜色/链接等行内样式）；
 * - 光标停留在单个文本块时，将其与下方相邻的文本块合并。
 */
export function mergeSelectedBlocks(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  const target = getMergeTargetRange(editor);
  if (!target) return false;

  const { state, view } = editor;
  const { doc, schema } = state;
  const hardBreakType = schema.nodes.hardBreak;
  const firstNode = doc.child(target.startIdx);

  const pieces: ProseMirrorNode[] = [];
  for (let i = target.startIdx; i <= target.endIdx; i++) {
    const block = doc.child(i);
    if (i > target.startIdx && hardBreakType) {
      pieces.push(hardBreakType.create());
    }
    block.content.forEach((inlineChild) => {
      pieces.push(inlineChild);
    });
  }

  const mergedNode = firstNode.type.create(
    firstNode.attrs,
    Fragment.fromArray(pieces),
    firstNode.marks,
  );

  const tr = state.tr.replaceWith(target.startPos, target.endPos, mergedNode);
  const caretPos = Math.min(
    target.startPos + mergedNode.nodeSize - 1,
    tr.doc.content.size,
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos)));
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

export function canSplitBlock(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  const span = getTopLevelSpan(editor);
  if (!span) return false;
  const { doc, selection } = editor.state;
  const block = doc.child(span.startIdx);
  if (!block.isTextblock) return false;
  if (hasHardBreak(block)) return true;
  // 若无软换行，则光标位于块内文字中间时也可拆分
  const $from = selection.$from;
  if ($from.depth >= 1 && $from.parent === block) {
    return $from.parentOffset > 0 && $from.parentOffset < block.content.size;
  }
  return false;
}

/**
 * Craft 风格「拆开块」：
 * - 若当前块包含软换行（hardBreak，如合并块或 Shift+Enter 产生），按软换行一键拆回多个独立块（保留所有行内样式）；
 * - 若当前块不含软换行且光标在块内文字中间，则从光标处拆分为上下两个独立块。
 */
export function splitCurrentBlock(editor: Editor): boolean {
  if (!isEditorEditable(editor)) return false;
  const span = getTopLevelSpan(editor);
  if (!span) return false;

  const { state, view } = editor;
  const { doc, schema, selection } = state;
  const block = doc.child(span.startIdx);
  if (!block.isTextblock) return false;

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
      const nodeType = index === 0 ? block.type : block.type.name === "paragraph" ? block.type : paraType;
      const attrs = index === 0 ? block.attrs : nodeType === block.type ? block.attrs : undefined;
      return nodeType.create(attrs, Fragment.fromArray(inlines));
    });

    const tr = state.tr.replaceWith(
      span.startPos,
      span.startPos + block.nodeSize,
      Fragment.fromArray(newBlocks),
    );
    const firstEnd = Math.min(
      span.startPos + newBlocks[0].nodeSize - 1,
      tr.doc.content.size,
    );
    tr.setSelection(TextSelection.near(tr.doc.resolve(firstEnd)));
    view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    return true;
  }

  // 无软换行时，若光标在块内中间，按光标拆成两块
  const $from = selection.$from;
  if (
    $from.depth >= 1 &&
    $from.parent === block &&
    $from.parentOffset > 0 &&
    $from.parentOffset < block.content.size
  ) {
    const tr = state.tr.split(selection.from);
    view.dispatch(tr.scrollIntoView());
    editor.commands.focus();
    return true;
  }

  return false;
}
