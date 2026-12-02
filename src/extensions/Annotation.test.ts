// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import {
  ANNOTATION_COLORS,
  collectOrderedAnnotationAnchors,
  formatCircledNumber,
  loadAnnotationMode,
  pickNextAnnotationColor,
  saveAnnotationMode,
} from "../annotations";
import { decodeDocument, encodeDocument } from "../model";
import { AnnotationMark, BlockAnnotation } from "./Annotation";

describe("文档备注 / 旁注系统", () => {
  it("formatCircledNumber 为 1-20 生成语文课本风格圆圈数字 ①-⑳", () => {
    expect(formatCircledNumber(1)).toBe("①");
    expect(formatCircledNumber(2)).toBe("②");
    expect(formatCircledNumber(20)).toBe("⑳");
    expect(formatCircledNumber(21)).toBe("(21)");
  });

  it("备注显示模式默认为简约模式，支持切换并持久化标准模式", () => {
    window.localStorage.clear();
    expect(loadAnnotationMode()).toBe("compact");
    saveAnnotationMode("standard");
    expect(loadAnnotationMode()).toBe("standard");
    saveAnnotationMode("compact");
    expect(loadAnnotationMode()).toBe("compact");
  });

  it("支持行内文字与整块备注、按文档顺序编号、改色、删除及 .qn 持久化往返", () => {
    const editor = new Editor({
      extensions: [StarterKit, AnnotationMark, BlockAnnotation],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "第一段重点文字" }],
          },
          {
            type: "paragraph",
            content: [{ type: "text", text: "第二段整块内容" }],
          },
        ],
      },
    });

    // 1) 行内文字添加备注
    editor.chain().setTextSelection({ from: 4, to: 8 }).setAnnotation("an_1", "crimson").run();

    // 2) 第二段添加块级备注
    const secondPos = editor.state.doc.child(0).nodeSize;
    editor.commands.setBlockAnnotation(secondPos, "an_2", "blue");

    const anchors = collectOrderedAnnotationAnchors(editor.state.doc);
    expect(anchors).toHaveLength(2);
    expect(anchors[0]).toMatchObject({
      id: "an_1",
      index: 1,
      kind: "inline",
      color: "crimson",
      quote: "重点文字",
    });
    expect(anchors[1]).toMatchObject({
      id: "an_2",
      index: 2,
      kind: "block",
      color: "blue",
      quote: "第二段整块内容",
    });

    // 3) 修改颜色
    editor.commands.updateAnnotationColor("an_1", "green");
    expect(collectOrderedAnnotationAnchors(editor.state.doc)[0].color).toBe(
      "green",
    );

    // 4) .qn 持久化往返
    const encoded = encodeDocument(editor.getJSON(), {
      format: "qingji",
      version: 1,
      content: editor.getJSON(),
      annotations: {
        an_1: {
          id: "an_1",
          text: "这是行内备注",
          quote: "重点文字",
          targetKind: "inline",
          color: "green",
          createdAt: 1000,
          updatedAt: 1000,
        },
      },
    });
    const decoded = decodeDocument(encoded);
    expect(decoded.annotations?.an_1?.text).toBe("这是行内备注");

    // 5) 删除备注后自动从文档清除且保留原正文
    editor.commands.unsetAnnotationById("an_1");
    const afterDelete = collectOrderedAnnotationAnchors(editor.state.doc);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe("an_2");
    expect(afterDelete[0].index).toBe(1);
    expect(editor.state.doc.textContent).toContain("第一段重点文字");

    editor.destroy();
  });

  it("按创建时间 createdAt 稳定编号（先写永远是 ①），自动轮换 5 种区分色且避免重复嵌套", () => {
    const colors = Array.from({ length: ANNOTATION_COLORS.length }, (_, i) =>
      pickNextAnnotationColor(i),
    );
    expect(new Set(colors).size).toBe(5);

    const editor = new Editor({
      extensions: [StarterKit, AnnotationMark, BlockAnnotation],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "前半句和后半句都在同一行" }],
          },
        ],
      },
    });

    // 先给后半句加备注（较早时间 1000），再给前半句加备注（较晚时间 2000）
    editor.chain().setTextSelection({ from: 5, to: 8 }).setAnnotation("an_first", "crimson").run();
    editor.chain().setTextSelection({ from: 1, to: 4 }).setAnnotation("an_second", "blue").run();

    const ordered = collectOrderedAnnotationAnchors(editor.state.doc, {
      an_first: {
        id: "an_first",
        text: "最先写的",
        targetKind: "inline",
        color: "crimson",
        createdAt: 1000,
        updatedAt: 1000,
      },
      an_second: {
        id: "an_second",
        text: "后来写的",
        targetKind: "inline",
        color: "blue",
        createdAt: 2000,
        updatedAt: 2000,
      },
    });
    expect(ordered.map((a) => ({ id: a.id, index: a.index }))).toEqual([
      { id: "an_first", index: 1 },
      { id: "an_second", index: 2 },
    ]);

    // 覆盖已有备注区间时互斥替换，不产生多层嵌套 annotation mark
    editor.chain().setTextSelection({ from: 5, to: 8 }).setAnnotation("an_third", "green").run();
    let maxAnnotationMarks = 0;
    editor.state.doc.descendants((node) => {
      if (node.isText) {
        const count = node.marks.filter((m) => m.type.name === "annotation").length;
        if (count > maxAnnotationMarks) maxAnnotationMarks = count;
      }
      return true;
    });
    expect(maxAnnotationMarks).toBe(1);

    editor.destroy();
  });
});
