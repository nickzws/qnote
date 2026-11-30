import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { encodeDocument } from "./model";
import type { Note } from "./types";
import {
  exportContentFor,
  exportPathFor,
  qingjiToMarkdown,
} from "./markdownExport";

const document = (content: JSONContent[]) =>
  encodeDocument({ type: "doc", content } as JSONContent);

describe("整库导出 Markdown", () => {
  it("把标题、段落与列表转换成标准 Markdown", () => {
    const raw = document([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "周记" }],
      },
      { type: "paragraph", content: [{ type: "text", text: "本周进展" }] },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                content: [{ type: "text", text: "第一条" }],
              },
            ],
          },
        ],
      },
    ]);
    const markdown = qingjiToMarkdown(raw);
    expect(markdown).toContain("# 周记");
    expect(markdown).toContain("本周进展");
    expect(markdown).toContain("第一条");
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("问答块导出为可读的问答应答文字", () => {
    const raw = document([
      {
        type: "qaBlock",
        attrs: { question: "为什么要导出？", collapsed: true },
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "为了数据能带走。" }],
          },
        ],
      },
    ]);
    const markdown = qingjiToMarkdown(raw);
    expect(markdown).toContain("为什么要导出？");
    expect(markdown).toContain("为了数据能带走。");
  });

  it("提示块导出为 GitHub 提示语法", () => {
    const raw = document([
      {
        type: "callout",
        attrs: { kind: "warning" },
        content: [
          { type: "paragraph", content: [{ type: "text", text: "注意备份" }] },
        ],
      },
    ]);
    const markdown = qingjiToMarkdown(raw);
    expect(markdown).toContain("> [!WARNING]");
    expect(markdown).toContain("> 注意备份");
  });

  it("代码块保留语言标记", () => {
    const raw = document([
      {
        type: "codeBlock",
        attrs: { language: "ts", showLineNumbers: true },
        content: [{ type: "text", text: "const a = 1" }],
      },
    ]);
    const markdown = qingjiToMarkdown(raw);
    expect(markdown).toContain("```ts");
    expect(markdown).toContain("const a = 1");
  });

  it("Markdown 笔记原样复制，不做二次转换", () => {
    const note = {
      path: "笔记/外部.md",
      name: "外部",
      folder: "笔记",
      format: "md" as const,
    };
    const raw = "---\ntags: [a]\n---\n\n原文\n\n| a | b |\n| - | - |\n";
    expect(exportContentFor(note, raw)).toBe(raw);
  });

  it("导出路径把 .qn 换成 .md，Markdown 保持原路径", () => {
    const qingji: Note = {
      path: "日记/2026.qn",
      name: "2026",
      folder: "日记",
      format: "qingji",
    };
    const markdown: Note = {
      path: "日记/2026.md",
      name: "2026",
      folder: "日记",
      format: "md",
    };
    expect(exportPathFor(qingji)).toBe("日记/2026.md");
    expect(exportPathFor(markdown)).toBe("日记/2026.md");
  });
});
