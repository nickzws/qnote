// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QACompareView, type QACompareItem } from "./QACompareView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (typeof Element !== "undefined") {
  if (!Element.prototype.scrollTo) {
    Element.prototype.scrollTo = vi.fn();
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
}

describe("QACompareView 答案渲染", () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
  });

  function mount(items: QACompareItem[]) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <QACompareView
          root="/vault"
          notePath="历史/中国历史.qn"
          items={items}
          onExit={vi.fn()}
        />,
      );
    });
    cleanup = () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    };
    return container;
  }

  it("包含批注、大纲列表与块级公式的答案也能正常显示", async () => {
    const container = mount([
      {
        pos: 1,
        ordinal: 1,
        question: "「中国历史」是什么？",
        answerBlocks: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "条目导语中的核心定义",
                marks: [
                  {
                    type: "annotation",
                    attrs: { id: "ann-1", comment: "重点" },
                  },
                ],
              },
            ],
          },
          {
            type: "outlineList",
            content: [
              {
                type: "outlineItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "大纲要点一" }],
                  },
                ],
              },
            ],
          },
          {
            type: "mathBlock",
            attrs: { latex: "a^2 + b^2 = c^2" },
          },
        ],
      },
    ]);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const prose = container.querySelector(".qj-qa-compare-prose");
    expect(prose?.textContent).toContain("条目导语中的核心定义");
    expect(prose?.textContent).toContain("大纲要点一");
  });

  it("遇到未注册的异常节点类型时自动降级展示纯文本而不空白", async () => {
    const container = mount([
      {
        pos: 10,
        ordinal: 1,
        question: "异常节点测试",
        answerBlocks: [
          {
            type: "futureUnknownBlock",
            content: [{ type: "text", text: "降级后仍应可见的答案正文" }],
          },
        ],
      },
    ]);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const prose = container.querySelector(".qj-qa-compare-prose");
    expect(prose?.textContent).toContain("降级后仍应可见的答案正文");
  });
});
