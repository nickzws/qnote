// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {
  canMergeBlocks,
  canSplitBlock,
  mergeSelectedBlocks,
  splitCurrentBlock,
} from "./mergeSplitBlock";

function createEditor(content: unknown) {
  return new Editor({
    extensions: [StarterKit],
    content: content as never,
  });
}

describe("mergeSplitBlock (现代风格合并块 / 拆开块)", () => {
  it("merges multi-paragraph selection into one block with hardBreak and preserves bold marks", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "第一段内容", marks: [{ type: "bold" }] }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第二段内容" }],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第三段保持不变" }],
        },
      ],
    });

    // 选中跨越第一段和第二段
    editor.commands.setTextSelection({ from: 2, to: 11 });
    expect(canMergeBlocks(editor)).toBe(true);
    expect(mergeSelectedBlocks(editor)).toBe(true);

    expect(editor.state.doc.childCount).toBe(2);
    const first = editor.state.doc.child(0);
    expect(first.type.name).toBe("paragraph");
    expect(first.childCount).toBe(3); // text + hardBreak + text
    expect(first.child(0).marks.some((m) => m.type.name === "bold")).toBe(true);
    expect(first.child(1).type.name).toBe("hardBreak");
    expect(first.child(2).text).toBe("第二段内容");
    expect(editor.state.doc.child(1).textContent).toBe("第三段保持不变");

    // 拆开块：应按 hardBreak 拆回两段并保留加粗样式
    expect(canSplitBlock(editor)).toBe(true);
    expect(splitCurrentBlock(editor)).toBe(true);
    expect(editor.state.doc.childCount).toBe(3);
    expect(editor.state.doc.child(0).textContent).toBe("第一段内容");
    expect(
      editor.state.doc.child(0).child(0).marks.some((m) => m.type.name === "bold"),
    ).toBe(true);
    expect(editor.state.doc.child(1).textContent).toBe("第二段内容");
    expect(editor.state.doc.child(2).textContent).toBe("第三段保持不变");

    editor.destroy();
  });

  it("merges current block with next sibling when selection is collapsed", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "上一段" }] },
        { type: "paragraph", content: [{ type: "text", text: "下一段" }] },
      ],
    });

    editor.commands.setTextSelection(2);
    expect(canMergeBlocks(editor)).toBe(true);
    expect(mergeSelectedBlocks(editor)).toBe(true);
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.child(0).childCount).toBe(3);

    editor.destroy();
  });

  it("splits a plain paragraph at caret when there is no hardBreak", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "前半句后半句" }] },
      ],
    });

    editor.commands.setTextSelection(4); // "前半句|后半句"
    expect(canSplitBlock(editor)).toBe(true);
    expect(splitCurrentBlock(editor)).toBe(true);
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.state.doc.child(0).textContent).toBe("前半句");
    expect(editor.state.doc.child(1).textContent).toBe("后半句");

    editor.destroy();
  });

  it("merges and splits list items as well as mixed paragraph + list selections", () => {
    const editor = createEditor({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "列表一" }] }],
            },
            {
              type: "listItem",
              content: [{ type: "paragraph", content: [{ type: "text", text: "列表二" }] }],
            },
          ],
        },
      ],
    });

    // 跨两个列表项选中
    editor.commands.setTextSelection({ from: 4, to: 13 });
    expect(canMergeBlocks(editor)).toBe(true);
    expect(mergeSelectedBlocks(editor)).toBe(true);
    expect(editor.state.doc.child(0).childCount).toBe(1);

    // 拆回两个独立列表项
    expect(canSplitBlock(editor)).toBe(true);
    expect(splitCurrentBlock(editor)).toBe(true);
    expect(editor.state.doc.child(0).childCount).toBe(2);
    expect(editor.state.doc.child(0).child(0).textContent).toBe("列表一");
    expect(editor.state.doc.child(0).child(1).textContent).toBe("列表二");

    editor.destroy();
  });
});
