import type { Editor } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";

/** Move a top-level block from `fromIndex` to `toIndex` without splitting children. */
export function moveBlockByIndex(
  editor: Editor,
  fromIndex: number,
  toIndex: number,
): boolean {
  const { doc, tr } = editor.state;
  if (
    fromIndex < 0 ||
    fromIndex >= doc.childCount ||
    toIndex < 0 ||
    toIndex >= doc.childCount ||
    fromIndex === toIndex
  ) {
    return false;
  }

  const children = [];
  for (let i = 0; i < doc.childCount; i++) {
    children.push(doc.child(i));
  }
  const [moved] = children.splice(fromIndex, 1);
  children.splice(toIndex, 0, moved);

  let newPos = 0;
  for (let i = 0; i < toIndex; i++) {
    newPos += children[i].nodeSize;
  }

  try {
    tr.replaceWith(0, doc.content.size, Fragment.fromArray(children));
    const safeInside = Math.min(newPos + 1, tr.doc.content.size);
    tr.setSelection(TextSelection.near(tr.doc.resolve(safeInside)));
  } catch {
    return false;
  }

  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus(undefined, { scrollIntoView: false });
  return true;
}

/** Move one list item inside its parent list without touching the rest of the document. */
export function moveListItemByIndex(
  editor: Editor,
  listPos: number,
  fromIndex: number,
  toIndex: number,
): boolean {
  const { doc, tr } = editor.state;
  const list = doc.nodeAt(listPos);
  if (!list || list.isLeaf) return false;
  if (
    fromIndex < 0 ||
    fromIndex >= list.childCount ||
    toIndex < 0 ||
    toIndex >= list.childCount ||
    fromIndex === toIndex
  ) {
    return false;
  }

  const children = [];
  for (let i = 0; i < list.childCount; i++) {
    children.push(list.child(i));
  }
  const [moved] = children.splice(fromIndex, 1);
  children.splice(toIndex, 0, moved);

  try {
    tr.replaceWith(
      listPos,
      listPos + list.nodeSize,
      list.type.create(list.attrs, Fragment.fromArray(children)),
    );
  } catch {
    return false;
  }

  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus(undefined, { scrollIntoView: false });
  return true;
}

/** Move the selected top-level block as a whole without splitting its children. */
export function moveCurrentBlock(editor: Editor, direction: -1 | 1): boolean {
  const { doc, selection, tr } = editor.state;
  if (
    !(selection instanceof TextSelection) &&
    !(selection instanceof NodeSelection)
  )
    return false;
  const index = selection.$from.index(0);
  if (index >= doc.childCount) return false;
  if (selection instanceof TextSelection && selection.$to.index(0) !== index)
    return false;
  const target = index + direction;
  if (target < 0 || target >= doc.childCount) return false;
  let start = 0;
  for (let i = 0; i < Math.min(index, target); i++)
    start += doc.child(i).nodeSize;
  const first = doc.child(Math.min(index, target));
  const second = doc.child(Math.max(index, target));
  const shift = direction === -1 ? -first.nodeSize : second.nodeSize;
  try {
    tr.replaceWith(
      start,
      start + first.nodeSize + second.nodeSize,
      Fragment.fromArray([second, first]),
    );
    if (selection instanceof NodeSelection)
      tr.setSelection(NodeSelection.create(tr.doc, selection.from + shift));
    else
      tr.setSelection(
        TextSelection.create(
          tr.doc,
          selection.anchor + shift,
          selection.head + shift,
        ),
      );
  } catch {
    return false;
  }
  editor.view.dispatch(tr.scrollIntoView());
  editor.commands.focus(undefined, { scrollIntoView: false });
  return true;
}

/** Move the selected top-level block to the very top or very bottom of the document. */
export function moveBlockToEdge(
  editor: Editor,
  edge: "top" | "bottom",
): boolean {
  const { doc, selection } = editor.state;
  const index = selection.$from.index(0);
  if (index < 0 || index >= doc.childCount) return false;
  const target = edge === "top" ? 0 : doc.childCount - 1;
  return moveBlockByIndex(editor, index, target);
}
