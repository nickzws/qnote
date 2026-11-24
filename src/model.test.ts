import { describe, it, expect } from "vitest";
import {
  decodeDocument,
  emptyDocument,
  encodeDocument,
  readDefaultFormat,
  readEditorStyle,
  preservesOriginal,
} from "./model";

describe("轻记文件格式", () => {
  it("新建默认自有格式，设置后可选 Markdown", () => {
    expect(readDefaultFormat(null)).toBe("qingji");
    expect(readDefaultFormat("markdown")).toBe("markdown");
    expect(readDefaultFormat("bad")).toBe("qingji");
  });
  it("编辑器排版风格默认为当前格式，可选飞书格式", () => {
    expect(readEditorStyle(null)).toBe("default");
    expect(readEditorStyle("feishu")).toBe("feishu");
    expect(readEditorStyle("unknown")).toBe("default");
  });
  it("往返保留块和自定义属性", () => {
    const doc = emptyDocument();
    doc.content.content = [
      {
        type: "paragraph",
        attrs: { color: "blue" },
        content: [{ type: "text", text: "你好" }],
      },
    ];
    expect(decodeDocument(encodeDocument(doc.content))).toEqual(doc);
  });
  it("拒绝未知版本和损坏文件", () => {
    expect(() => decodeDocument('{"format":"qingji","version":2}')).toThrow();
    expect(() => decodeDocument("invalid")).toThrow();
  });
  it("编辑正文时保留整篇颜色和其他已有元信息", () => {
    const doc = {
      ...emptyDocument(),
      style: { textColor: "#123456", extra: "保留" },
      custom: "元信息",
    };
    expect(decodeDocument(encodeDocument(doc.content, doc))).toEqual(doc);
  });
  it("允许编辑器增加默认属性，但不能漏掉已有属性或内容", () => {
    const original = {
      type: "image",
      attrs: { src: "assets/a.png", future: 42 },
    };
    expect(
      preservesOriginal(original, {
        ...original,
        attrs: { ...original.attrs, alt: null },
      }),
    ).toBe(true);
    expect(
      preservesOriginal(original, {
        type: "image",
        attrs: { src: "assets/a.png" },
      }),
    ).toBe(false);
    expect(preservesOriginal(["a", "b"], ["a"])).toBe(false);
  });
});
