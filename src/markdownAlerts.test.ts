import { describe, expect, it } from "vitest";
import { decorateMarkdownAlerts } from "./markdownAlerts";

describe("Markdown 提示块", () => {
  it("识别 WARNING 并保留后续文字", () => {
    const source = {
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "[!WARNING]\n留意天气。" }],
        },
      ],
    };
    const result = decorateMarkdownAlerts(source);
    expect(result.type).toBe("callout");
    expect(result.attrs?.kind).toBe("warning");
    expect(result.content?.[0].content?.[0].text).toBe("留意天气。");
    expect(source.content[0].content[0].text).toBe("[!WARNING]\n留意天气。");
  });
  it("普通引用和未知类型保留原样", () => {
    const source = {
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "[!OTHER]\n内容" }],
        },
      ],
    };
    expect(decorateMarkdownAlerts(source)).toEqual(source);
  });
});
