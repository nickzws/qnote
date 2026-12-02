import type { Editor, JSONContent } from "@tiptap/core";

/** Insert a block after the current top-level block, replacing an empty top-level paragraph so consecutive blocks don't leave blank gaps. */
export function insertAfterCurrentBlock(
  editor: Editor,
  content: JSONContent,
): boolean {
  const { $from } = editor.state.selection;
  if (
    $from.depth >= 1 &&
    $from.node(1).type.name === "paragraph" &&
    $from.node(1).content.size === 0
  ) {
    return editor
      .chain()
      .focus()
      .insertContentAt({ from: $from.before(1), to: $from.after(1) }, content)
      .run();
  }
  const position = $from.depth > 0 ? $from.after(1) : $from.pos;
  return editor.chain().focus().insertContentAt(position, content).run();
}
