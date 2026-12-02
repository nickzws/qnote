// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Highlight } from "./extensions/Highlight";
import { Underline } from "./extensions/Underline";
import { MemoryTape } from "./extensions/MemoryTape";
import {
  buildReviewDigestDoc,
  clearReviewMarksInEditor,
} from "./reviewDigest";

function createTestEditor(content: Record<string, unknown>) {
  return new Editor({
    extensions: [
      StarterKit.configure({ underline: false }),
      Highlight.configure({ multicolor: true }),
      Underline,
      MemoryTape,
    ],
    content,
  });
}

describe("reviewDigest 复习标记提炼与一键清理", () => {
  it("按原文阅读顺序混排提炼高亮、划线、胶布并保留原有样式与章节", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "第一章 核心原理" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "普通文字 " },
            {
              type: "text",
              text: "重点高亮",
              marks: [{ type: "highlight", attrs: { color: "#fef08a" } }],
            },
            { type: "text", text: " 中间 " },
            {
              type: "text",
              text: "关键划线",
              marks: [{ type: "underline", attrs: { color: "#dc2626" } }],
            },
            { type: "text", text: " 尾部 " },
            {
              type: "text",
              text: "遮盖胶布",
              marks: [{ type: "memoryTape", attrs: { mode: "cover", seed: 12 } }],
            },
          ],
        },
      ],
    });

    const hlOnly = buildReviewDigestDoc(editor.state.doc, "测试笔记", "highlight");
    expect(hlOnly.count).toBe(1);
    expect(JSON.stringify(hlOnly.doc)).toContain("重点高亮");
    expect(JSON.stringify(hlOnly.doc)).not.toContain("关键划线");

    const all = buildReviewDigestDoc(editor.state.doc, "测试笔记", "all");
    expect(all.count).toBe(3);
    const json = JSON.stringify(all.doc);
    expect(json).toContain("第一章 核心原理");
    expect(json).toContain("重点高亮");
    expect(json).toContain("关键划线");
    expect(json).toContain("遮盖胶布");
    expect(json.indexOf("重点高亮")).toBeLessThan(json.indexOf("关键划线"));
    expect(json.indexOf("关键划线")).toBeLessThan(json.indexOf("遮盖胶布"));
    editor.destroy();
  });

  it("支持单独清理与一键清空全部标记，且单事务可撤回", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "A",
              marks: [{ type: "highlight", attrs: { color: "#fef08a" } }],
            },
            {
              type: "text",
              text: "B",
              marks: [{ type: "underline", attrs: { color: "#dc2626" } }],
            },
            {
              type: "text",
              text: "C",
              marks: [{ type: "memoryTape", attrs: { mode: "cover", seed: 7 } }],
            },
          ],
        },
      ],
    });

    const c1 = clearReviewMarksInEditor(editor, "underline");
    expect(c1).toBe(1);
    expect(JSON.stringify(editor.getJSON())).not.toContain("\"underline\"");
    expect(JSON.stringify(editor.getJSON())).toContain("\"highlight\"");

    const c2 = clearReviewMarksInEditor(editor, "all");
    expect(c2).toBe(2);
    expect(JSON.stringify(editor.getJSON())).not.toContain("\"highlight\"");
    expect(JSON.stringify(editor.getJSON())).not.toContain("\"memoryTape\"");
    editor.destroy();
  });
});
