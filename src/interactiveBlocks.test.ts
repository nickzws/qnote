// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  extractInteractiveHtmlNodes,
  isStandaloneHttpUrl,
} from "./markdownPaste";
import { renderMermaidSvg } from "./extensions/mermaidRender";
import { encodeDocument } from "./model";
import { qnoteToMarkdown } from "./markdownExport";

describe("交互式块与智能粘贴防丢字", () => {
  it("从 AI 多 Tab 分组待办 HTML 无损提取为 tabGroup + taskList", () => {
    const html = `
      <div class="widget">
        <div role="tablist">
          <button role="tab" aria-selected="true">今天</button>
          <button role="tab" aria-selected="false">本周</button>
        </div>
        <div role="tabpanel">
          <label><input type="checkbox" checked /> 完成块拖拽优化</label>
          <label><input type="checkbox" /> 补充单元测试</label>
        </div>
        <div role="tabpanel">
          <label><input type="checkbox" /> 整理架构文档</label>
        </div>
      </div>
    `;
    const nodes = extractInteractiveHtmlNodes(html, true);
    expect(nodes).toHaveLength(1);
    expect(nodes![0].type).toBe("tabGroup");
    const panels = nodes![0].content!;
    expect(panels).toHaveLength(2);
    expect(panels[0].attrs?.title).toBe("今天");
    expect(panels[0].content?.[0].type).toBe("taskList");
    expect(panels[0].content?.[0].content?.[0].attrs?.checked).toBe(true);
    expect(panels[1].attrs?.title).toBe("本周");
  });

  it("支持降级模式（不含 tabGroup schema 时转为标题 + 待办清单，不丢字）", () => {
    const html = `
      <div role="tablist"><button role="tab">阶段一</button></div>
      <div role="tabpanel"><div role="checkbox" aria-checked="true">调研方案</div></div>
    `;
    const nodes = extractInteractiveHtmlNodes(html, false);
    expect(nodes?.map((n) => n.type)).toEqual(["heading", "taskList"]);
  });

  it("识别独立 HTTP URL 以便提供网址卡片转换", () => {
    expect(isStandaloneHttpUrl("https://example.com/docs")).toBe(
      "https://example.com/docs",
    );
    expect(isStandaloneHttpUrl("hello https://example.com")).toBeNull();
  });

  it("Mermaid 渲染器支持 flowchart 与 sequenceDiagram 输出合法 SVG", () => {
    const flowSvg = renderMermaidSvg(
      "flowchart LR\n  A[开始] --> B{判断}\n  B -->|通过| C((完成))",
    );
    expect(flowSvg).toContain("<svg");
    expect(flowSvg).toContain("开始");
    expect(flowSvg).toContain("通过");

    const seqSvg = renderMermaidSvg(
      "sequenceDiagram\n  用户->>QNote: 粘贴待办\n  QNote-->>用户: 自动渲染",
    );
    expect(seqSvg).toContain("<svg");
    expect(seqSvg).toContain("粘贴待办");
  });

  it("新增块（标签页 / 分栏 / 步骤条 / 网址卡片）导出为可读 Markdown 不丢字", () => {
    const doc = encodeDocument({
      type: "doc",
      content: [
        {
          type: "tabGroup",
          attrs: { activeIndex: 0 },
          content: [
            {
              type: "tabPanel",
              attrs: { title: "第一组" },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "标签页内容" }],
                },
              ],
            },
          ],
        },
        {
          type: "stepsGroup",
          content: [
            {
              type: "stepItem",
              attrs: { title: "准备环境" },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "安装依赖" }],
                },
              ],
            },
          ],
        },
        {
          type: "linkBookmark",
          attrs: {
            url: "https://example.com",
            title: "示例网站",
            description: "说明",
          },
        },
      ],
    });
    const md = qnoteToMarkdown(doc);
    expect(md).toContain("第一组");
    expect(md).toContain("标签页内容");
    expect(md).toContain("准备环境");
    expect(md).toContain("[示例网站](https://example.com)");
  });
});
