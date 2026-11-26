import { Extension } from "@tiptap/core";

/**
 * 文档开头的空段落默认无法用 Backspace 删除（ProseMirror 在首个块上没有可合并的前驱节点）。
 * 这里允许在开头空段落内按 Backspace 直接删除该块，避免进度条等块上方残留删不掉的空块。
 */
export const LeadingEmptyBlock = Extension.create({
  name: "leadingEmptyBlock",
  addKeyboardShortcuts() {
    const removeLeadingEmptyParagraph = () => {
      const { state } = this.editor;
      const { selection } = state;
      if (!selection.empty) return false;
      const { $from } = selection;
      if ($from.depth !== 1) return false;
      if ($from.parent.type.name !== "paragraph") return false;
      if ($from.parent.content.size !== 0) return false;
      if ($from.index(0) !== 0) return false;
      if (state.doc.childCount < 2) return false;
      const pos = $from.before(1);
      this.editor.view.dispatch(
        state.tr.delete(pos, pos + $from.parent.nodeSize).scrollIntoView(),
      );
      return true;
    };
    return {
      Backspace: removeLeadingEmptyParagraph,
    };
  },
});
