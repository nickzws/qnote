import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import { Underline } from "./extensions/Underline";
import { extractUnderlinesFromDoc } from "./underlines";

const InlineCode = Code.extend({ excludes: "" });

function createEditor() {
  return new Editor({
    extensions: [
      StarterKit.configure({ code: false, underline: false }),
      InlineCode,
      Underline,
    ],
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "在文件夹下的 " },
            { type: "text", text: "assets", marks: [{ type: "code" }] },
            { type: "text", text: ", 相同内容可以复用" },
          ],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "第二段" }],
        },
      ],
    },
  });
}

describe("划线跨行内代码", () => {
  it("给整段文字加划线时，行内代码也会带上划线", () => {
    const editor = createEditor();
    editor.commands.setTextSelection({ from: 1, to: 24 });
    editor.commands.toggleUnderline();
    let codeTextMarks: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.isText && node.text === "assets") {
        codeTextMarks = node.marks.map((m) => m.type.name);
      }
      return true;
    });
    expect(codeTextMarks).toContain("code");
    expect(codeTextMarks).toContain("underline");
    editor.destroy();
  });

  it("抽取摘录时不会在行内代码处断成两段，并记录起止位置", () => {
    const editor = createEditor();
    editor.commands.setTextSelection({ from: 1, to: 24 });
    editor.commands.toggleUnderline();
    const result = extractUnderlinesFromDoc(editor.state.doc);
    expect(result.totalCount).toBe(1);
    const item = result.groups[0].items[0];
    expect(item.text).toContain("assets");
    expect(item.from).toBe(1);
    expect(item.to).toBeGreaterThan(item.from as number);
    editor.destroy();
  });
});

describe("容器内的划线摘录", () => {
  it("列表项里的划线只统计一次，不因容器与段落各扫一遍而重复", () => {
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ code: false, underline: false }),
        InlineCode,
        Underline,
      ],
      content: {
        type: "doc",
        content: [
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [
                      {
                        type: "text",
                        text: "列表里的划线",
                        marks: [{ type: "underline" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    const result = extractUnderlinesFromDoc(editor.state.doc);
    expect(result.totalCount).toBe(1);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].items[0].text).toContain("列表里的划线");
    editor.destroy();
  });
});
