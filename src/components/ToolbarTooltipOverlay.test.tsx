// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ToolbarTooltipOverlay,
  splitTooltipCopy,
} from "./ToolbarTooltipOverlay";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function mockRect(el: Element, rect: Partial<DOMRect>) {
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () =>
      ({
        top: 100,
        bottom: 128,
        left: 200,
        right: 260,
        width: 60,
        height: 28,
        x: 200,
        y: 100,
        toJSON: () => ({}),
        ...rect,
      }) as DOMRect,
  });
}

describe("ToolbarTooltipOverlay", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
  });

  it("splitTooltipCopy 能正确拆分名称与用途说明", () => {
    expect(splitTooltipCopy("剪摘成文：把选中的这段内容追加到右侧新建笔记")).toEqual({
      title: "剪摘成文",
      description: "把选中的这段内容追加到右侧新建笔记",
    });
    expect(splitTooltipCopy("单行提示")).toEqual({
      title: "单行提示",
      description: null,
    });
  });

  it("悬停工具栏按钮后显示分层提示，并暂存恢复原生 title", () => {
    act(() => {
      root.render(
        <>
          <ToolbarTooltipOverlay />
          <div className="actions">
            <button
              id="polish-btn"
              type="button"
              title="整理文档格式（⌘⇧L）：一键规范空行、多余空格与表格列宽"
            >
              整理
            </button>
            <button
              id="clip-btn"
              type="button"
              title="剪摘成文：采集所选内容生成右侧新笔记"
            >
              剪摘
            </button>
          </div>
          <div className="document-body">
            <button id="plain-btn" type="button" title="普通正文按钮">
              正文
            </button>
          </div>
        </>,
      );
    });

    const polishBtn = host.querySelector("#polish-btn") as HTMLButtonElement;
    const clipBtn = host.querySelector("#clip-btn") as HTMLButtonElement;
    const plainBtn = host.querySelector("#plain-btn") as HTMLButtonElement;
    mockRect(polishBtn, { top: 24, bottom: 52, left: 400, right: 460 });
    mockRect(clipBtn, { top: 24, bottom: 52, left: 470, right: 530 });

    // 非工具栏普通按钮不触发工具栏 tooltip
    act(() => {
      plainBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(300);
    });
    expect(document.body.querySelector(".qj-toolbar-tooltip")).toBeNull();

    // 悬停工具栏按钮，原生 title 暂存以防双层弹窗，140ms 后显示统一提示
    act(() => {
      polishBtn.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    });
    expect(polishBtn.getAttribute("title")).toBeNull();
    expect(document.body.querySelector(".qj-toolbar-tooltip")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(150);
    });
    const tip = document.body.querySelector(".qj-toolbar-tooltip") as HTMLElement;
    expect(tip).toBeTruthy();
    expect(tip.querySelector(".qj-toolbar-tooltip-title")?.textContent).toBe(
      "整理文档格式（⌘⇧L）",
    );
    expect(tip.querySelector(".qj-toolbar-tooltip-desc")?.textContent).toBe(
      "一键规范空行、多余空格与表格列宽",
    );

    // 连续切换到相邻工具栏按钮时立即切换提示，并恢复前一个按钮的原生 title
    act(() => {
      polishBtn.dispatchEvent(
        new MouseEvent("mouseout", { bubbles: true, relatedTarget: clipBtn }),
      );
      clipBtn.dispatchEvent(
        new MouseEvent("mouseover", { bubbles: true, relatedTarget: polishBtn }),
      );
    });
    expect(polishBtn.getAttribute("title")).toBe(
      "整理文档格式（⌘⇧L）：一键规范空行、多余空格与表格列宽",
    );
    expect(
      document.body.querySelector(".qj-toolbar-tooltip-title")?.textContent,
    ).toBe("剪摘成文");

    // 移出后隐藏并恢复 title
    act(() => {
      clipBtn.dispatchEvent(
        new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }),
      );
    });
    expect(document.body.querySelector(".qj-toolbar-tooltip")).toBeNull();
    expect(clipBtn.getAttribute("title")).toBe(
      "剪摘成文：采集所选内容生成右侧新笔记",
    );
  });
});
