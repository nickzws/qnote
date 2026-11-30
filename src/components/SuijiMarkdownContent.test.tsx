// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { SuijiMarkdownContent } from "./SuijiMarkdownContent";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

function render(node: ReactNode): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe("碎碎念 Markdown 渲染", () => {
  it("保留标题、加粗、行内代码、删除线与列表格式", () => {
    const el = render(
      <SuijiMarkdownContent
        entryId="reply-1"
        readOnly
        variant="reply"
        stripTags={false}
        content={[
          "## 小标题",
          "**加粗** 和 `code`，还有 ~~删除线~~",
          "",
          "- 第一项",
          "- 第二项",
        ].join("\n")}
      />,
    );

    expect(el.querySelector("h2")?.textContent).toBe("小标题");
    expect(el.querySelector("strong")?.textContent).toBe("加粗");
    expect(el.querySelector("code")?.textContent).toBe("code");
    expect(el.querySelector("del")?.textContent).toBe("删除线");
    expect(Array.from(el.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
      "第一项",
      "第二项",
    ]);
  });

  it("碎碎念里的 #话题 按原文显示，不被当作标签吞掉", () => {
    const el = render(
      <SuijiMarkdownContent
        entryId="reply-2"
        readOnly
        variant="reply"
        stripTags={false}
        content={"#灵感"}
      />,
    );

    expect(el.textContent).toContain("#灵感");
  });

  it("闪念正文仍沿用既有规则：纯标签行由标签胶囊展示而非正文", () => {
    const el = render(
      <SuijiMarkdownContent
        entryId="entry-1"
        readOnly
        onToggleTodo={() => {}}
        content={"正文内容\n#灵感"}
      />,
    );

    expect(el.textContent).toContain("正文内容");
    expect(el.textContent).not.toContain("#灵感");
  });

  it("碎碎念中的任务列表按只读状态渲染，点击不会抛错", () => {
    const el = render(
      <SuijiMarkdownContent
        entryId="reply-3"
        readOnly
        variant="reply"
        stripTags={false}
        content={"- [x] 已完成"}
      />,
    );

    const button = el.querySelector<HTMLButtonElement>(".qj-suiji-todo-check");
    expect(button?.disabled).toBe(true);
    act(() => {
      button?.click();
    });
    expect(el.textContent).toContain("已完成");
  });

  it("渲染表格、下划线、行内公式与图片", () => {
    const el = render(
      <SuijiMarkdownContent
        entryId="reply-4"
        readOnly
        variant="reply"
        stripTags={false}
        content={[
          "| 指标 | 数值 |",
          "| --- | --- |",
          "| 收入 | 100 |",
          "",
          "<u>下划线</u> 和 $E=mc^2$",
          "",
          "![示意图](https://example.com/a.png)",
        ].join("\n")}
      />,
    );

    expect(el.querySelectorAll("table th").length).toBe(2);
    expect(el.querySelector(".qj-suiji-table td")?.textContent).toBe("收入");
    expect(el.querySelector("u")?.textContent).toBe("下划线");
    expect(el.querySelector(".qj-suiji-math-inline .katex")).not.toBeNull();
    expect(el.querySelector<HTMLImageElement>("img.qj-suiji-image")?.src).toContain(
      "https://example.com/a.png",
    );
  });
});
