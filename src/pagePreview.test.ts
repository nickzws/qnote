import { describe, expect, it } from "vitest";
import { previewOf } from "./PageCards";

describe("页面卡片预览", () => {
  it("保留同一段文字中不同样式片段的自然连接", () => {
    const raw = JSON.stringify({
      format: "qingji",
      version: 1,
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "我很" },
              { type: "text", text: "喜欢", marks: [{ type: "bold" }] },
              { type: "text", text: "阅读" },
              { type: "hardBreak" },
              { type: "text", text: "下一行" },
            ],
          },
          { type: "paragraph", content: [{ type: "text", text: "第二段" }] },
        ],
      },
    });
    expect(previewOf(raw, "qingji")).toBe("我很喜欢阅读 下一行 第二段");
  });
  it("限制预览长度", () => {
    expect(previewOf("这".repeat(60), "md")).toHaveLength(40);
    expect(previewOf("这".repeat(39) + "😀后续", "md")).toBe(
      "这".repeat(39) + "😀",
    );
  });
  it("Markdown 预览保留日期和词语内的连字符", () => {
    expect(previewOf("# 计划\n\n- 2026-11-11 处理 long-term 事项", "md")).toBe(
      "计划 2026-11-11 处理 long-term 事项",
    );
  });
});
