import { describe, expect, it } from "vitest";
import {
  buildDirectoryMarkdown,
  compareNaturalNames,
  extractNoteSummary,
  parseChineseNumeral,
  sortDirectoryNotes,
} from "./folderDirectory";
import { encodeDocument } from "./model";
import type { Note } from "./types";

describe("folderDirectory", () => {
  it("parses Chinese numerals accurately", () => {
    expect(parseChineseNumeral("一")).toBe(1);
    expect(parseChineseNumeral("十")).toBe(10);
    expect(parseChineseNumeral("十二")).toBe(12);
    expect(parseChineseNumeral("二十三")).toBe(23);
    expect(parseChineseNumeral("一百零五")).toBe(105);
  });

  it("sorts Chinese chapter titles and numeric prefixes naturally", () => {
    const names = [
      "第十章 概率",
      "第二章 三角函数",
      "第一章 集合与函数",
      "第十一章 统计",
      "第三章 数列",
    ];
    expect([...names].sort(compareNaturalNames)).toEqual([
      "第一章 集合与函数",
      "第二章 三角函数",
      "第三章 数列",
      "第十章 概率",
      "第十一章 统计",
    ]);

    const numbered = ["10-总结", "2-进阶", "1-入门"];
    expect([...numbered].sort(compareNaturalNames)).toEqual([
      "1-入门",
      "2-进阶",
      "10-总结",
    ]);
  });

  it("extracts headings and Q&A items from Markdown while ignoring code fences", () => {
    const note: Note = {
      path: "高一数学/第三章 数列.md",
      name: "第三章 数列",
      folder: "高一数学",
      format: "md",
    };
    const md = [
      "# 第三章 数列",
      "## 等差数列",
      "```md",
      "# 代码块里的假标题",
      "```",
      "问：等差数列通项公式是什么？",
      "答：an = a1 + (n - 1)d",
      "",
      "### 等比数列",
    ].join("\n");

    const summary = extractNoteSummary(note, md);
    expect(summary.headings).toEqual([
      { level: 1, text: "第三章 数列" },
      { level: 2, text: "等差数列" },
      { level: 3, text: "等比数列" },
    ]);
    expect(summary.qaItems).toHaveLength(1);
    expect(summary.qaItems[0].question).toBe("等差数列通项公式是什么？");
    expect(summary.qaItems[0].answer).toBe("an = a1 + (n - 1)d");
  });

  it("extracts headings and qaBlock nodes from .qingji documents", () => {
    const note: Note = {
      path: "高一数学/第一章 集合与函数.qingji",
      name: "第一章 集合与函数",
      folder: "高一数学",
      format: "qingji",
    };
    const raw = encodeDocument({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "集合的概念" }],
        },
        {
          type: "qaBlock",
          attrs: { question: "集合的三要素是什么？", collapsed: false },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "确定性、互异性、无序性。" }],
            },
          ],
        },
      ],
    });

    const summary = extractNoteSummary(note, raw);
    expect(summary.headings).toEqual([{ level: 1, text: "集合的概念" }]);
    expect(summary.qaItems).toHaveLength(1);
    expect(summary.qaItems[0].question).toBe("集合的三要素是什么？");
    expect(summary.qaItems[0].answer).toBe("确定性、互异性、无序性。");
  });

  it("builds standard relative-link Markdown directory", () => {
    const notes: Note[] = [
      {
        path: "高一数学/第二章 三角函数.qingji",
        name: "第二章 三角函数",
        folder: "高一数学",
        format: "qingji",
      },
      {
        path: "高一数学/第一章 集合.md",
        name: "第一章 集合",
        folder: "高一数学",
        format: "md",
      },
    ];
    const sorted = sortDirectoryNotes(notes);
    const md = buildDirectoryMarkdown("高一数学", [
      { note: sorted[0], headings: [{ level: 2, text: "集合表示" }], qaItems: [] },
      { note: sorted[1], headings: [], qaItems: [] },
    ]);
    expect(md).toContain("# 高一数学 · 目录");
    expect(md).toContain("1. [第一章 集合](./%E7%AC%AC%E4%B8%80%E7%AB%A0%20%E9%9B%86%E5%90%88.md) `.md`");
    expect(md).toContain("     - 集合表示");
    expect(md).toContain("2. [第二章 三角函数](./%E7%AC%AC%E4%BA%8C%E7%AB%A0%20%E4%B8%89%E8%A7%92%E5%87%BD%E6%95%B0.qingji)");
  });
});
