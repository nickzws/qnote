import { describe, expect, it } from "vitest";
import {
  containsTable,
  normalizeMarkdownTables,
  preservedMarkdown,
  preservedTrailingNewlines,
  restoreTrailingNewlines,
} from "./markdown";
describe("Markdown 安全切换", () => {
  it("识别嵌套表格，避免启用有损可视化编辑", () => {
    expect(
      containsTable({
        type: "doc",
        content: [{ type: "blockquote", content: [{ type: "table" }] }],
      }),
    ).toBe(true);
    expect(
      containsTable({ type: "doc", content: [{ type: "paragraph" }] }),
    ).toBe(false);
  });
  it("保留原文件的尾部换行", () => {
    expect(
      preservedTrailingNewlines("# 标题\n\n正文\n", "# 标题\n\n正文"),
    ).toBe("\n");
    expect(preservedTrailingNewlines("# 标题", "# 标题")).toBe("");
    expect(preservedTrailingNewlines("正文", "正文\n\n")).toBe("");
    expect(restoreTrailingNewlines("新正文\n\n", "\n")).toBe("新正文\n");
  });
  it("其他任何原文差异都不能启用可视化编辑", () => {
    expect(
      preservedTrailingNewlines("# 标题\n\n内容", "# 标题\n内容"),
    ).toBeNull();
    expect(preservedTrailingNewlines("未知语法", "")).toBeNull();
    expect(preservedTrailingNewlines("正文\r\n", "正文\n")).toBeNull();
  });
  it("忽略表格对齐空白的差异，仍保留尾部换行", () => {
    const source = "| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 2 |\n";
    const rendered = "| 名称  | 数量  |\n| --- | --- |\n| 苹果  | 2    |\n";
    expect(preservedMarkdown(source, rendered)).toBe("\n");
    expect(preservedMarkdown(source, rendered.replace("苹果", "香蕉"))).toBeNull();
  });
  it("普通段落中的竖线不会被当成表格", () => {
    expect(normalizeMarkdownTables("a | b\n下一行")).toBe("a | b\n下一行");
  });
});
