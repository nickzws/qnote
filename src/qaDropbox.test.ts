import { describe, expect, it } from "vitest";
import { emptyDocument } from "./model";
import {
  QA_TEMPLATE_MARKDOWN,
  answerMarkdownToQingjiBlocks,
  appendQABlocksToQingjiDoc,
  parseQAMarkdownBatch,
} from "./qaDropbox";

describe("问答投递箱（无头解析与批量导入）", () => {
  it("完整解析标准模板文件，忽略 HTML 注释与分隔线", () => {
    const entries = parseQAMarkdownBatch(QA_TEMPLATE_MARKDOWN);
    expect(entries).toHaveLength(2);
    expect(entries[0].question).toContain("GMP 调度模型");
    expect(entries[0].answerMarkdown).toContain("Goroutine");
    expect(entries[1].question).toContain("HTTP/2 与 HTTP/3");
    expect(entries[1].answerMarkdown).toContain("| 传输层协议 | TCP |");
  });

  it("宽容兼容 Q:/问： 写法，剥离 A:/答： 前缀，且不误切代码块内的 Q:", () => {
    const sample = [
      "问：什么是闭包？",
      "答：闭包是函数及其词法环境的组合。",
      "```js",
      "// Q: 代码注释里的 Q 不应被切分",
      "const fn = () => 1;",
      "```",
      "",
      "**Q:** 什么是事件循环？",
      "**A:** 宏任务与微任务交替执行。",
    ].join("\n");

    const entries = parseQAMarkdownBatch(sample);
    expect(entries).toHaveLength(2);
    expect(entries[0].question).toBe("什么是闭包？");
    expect(entries[0].answerMarkdown).toContain("// Q: 代码注释里的 Q 不应被切分");
    expect(entries[0].answerMarkdown.startsWith("答：")).toBe(false);
    expect(entries[1].question).toBe("什么是事件循环？");
    expect(entries[1].answerMarkdown).toBe("宏任务与微任务交替执行。");
  });

  it("答案 Markdown 无头解析支持代码块、表格与公式", () => {
    const blocks = answerMarkdownToQingjiBlocks(
      "公式 $E=mc^2$\n\n```go\nfmt.Println(1)\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |",
    );
    const types = blocks.map((b) => b.type);
    expect(types).toContain("codeBlock");
    expect(types).toContain("table");
    expect(JSON.stringify(blocks)).toContain('"type":"mathFormula"');
  });

  it("追加到 .qn 文档时替换初始空段落并自动去重", () => {
    const emptyRaw = JSON.stringify(emptyDocument());
    const first = appendQABlocksToQingjiDoc(emptyRaw, [
      { question: "问题一", answerMarkdown: "答案一" },
      { question: "问题二", answerMarkdown: "答案二" },
    ]);
    expect(first.addedCount).toBe(2);
    expect(first.skippedCount).toBe(0);
    const parsedFirst = JSON.parse(first.content);
    // Initial empty paragraph replaced cleanly
    expect(parsedFirst.content.content).toHaveLength(2);
    expect(parsedFirst.content.content[0].type).toBe("qaBlock");

    // Importing again skips duplicates and appends only new ones
    const second = appendQABlocksToQingjiDoc(first.content, [
      { question: "问题一", answerMarkdown: "重复" },
      { question: "问题三", answerMarkdown: "新答案" },
    ]);
    expect(second.addedCount).toBe(1);
    expect(second.skippedCount).toBe(1);
    const parsedSecond = JSON.parse(second.content);
    expect(parsedSecond.content.content).toHaveLength(3);
  });

  it("原文档末尾存在空段落时，投递新问答后中间不留空行", () => {
    const base = emptyDocument();
    const docWithTrailingBlank = JSON.stringify({
      ...base,
      content: {
        type: "doc",
        content: [
          {
            type: "qaBlock",
            attrs: { question: "已有问题", collapsed: false },
            content: [
              { type: "paragraph", content: [{ type: "text", text: "已有答案" }] },
            ],
          },
          { type: "paragraph" },
          { type: "paragraph" },
        ],
      },
    });
    const res = appendQABlocksToQingjiDoc(docWithTrailingBlank, [
      { question: "新投递问题", answerMarkdown: "新答案" },
    ]);
    expect(res.addedCount).toBe(1);
    const parsed = JSON.parse(res.content);
    expect(parsed.content.content).toHaveLength(2);
    expect(parsed.content.content[0].type).toBe("qaBlock");
    expect(parsed.content.content[1].type).toBe("qaBlock");
  });
});
