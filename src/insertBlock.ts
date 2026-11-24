import type { Editor, JSONContent } from "@tiptap/core";

/** Insert a block after the current top-level block without splitting nested content. */
export function insertAfterCurrentBlock(
  editor: Editor,
  content: JSONContent,
): boolean {
  const { $from } = editor.state.selection;
  const position = $from.depth > 0 ? $from.after(1) : $from.pos;
  return editor.chain().focus().insertContentAt(position, content).run();
}
