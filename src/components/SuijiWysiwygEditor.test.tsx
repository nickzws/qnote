// @vitest-environment jsdom
import { act, createRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SuijiWysiwygEditor, type SuijiWysiwygHandle } from "./SuijiWysiwygEditor";

if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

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

function pressEnter(editorDom: HTMLElement, init: KeyboardEventInit = {}) {
  act(() => {
    editorDom.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

function pasteMarkdown(editorDom: HTMLElement, text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) => (type === "text/plain" ? text : ""),
      items: [],
    },
  });
  act(() => {
    editorDom.dispatchEvent(event);
  });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe("碎碎念行内编辑器", () => {
  it("普通段落里回车直接发送", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const onSubmit = vi.fn();
    const el = render(
      <SuijiWysiwygEditor
        ref={ref}
        value=""
        submitOnEnter
        onChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap");
    expect(editorDom).not.toBeNull();

    await act(async () => {
      ref.current?.setMarkdown("一条想法");
      ref.current?.focus({ scrollIntoView: false });
    });
    expect(ref.current?.getMarkdown()).toBe("一条想法");

    pressEnter(editorDom!);

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("Shift+回车拆成新段落，而不是丢失换行的 hardBreak", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const onSubmit = vi.fn();
    const el = render(
      <SuijiWysiwygEditor
        ref={ref}
        value=""
        submitOnEnter
        onChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap");

    await act(async () => {
      ref.current?.setMarkdown("第一行");
      ref.current?.focus({ scrollIntoView: false });
    });
    pressEnter(editorDom!, { shiftKey: true });

    expect(onSubmit).not.toHaveBeenCalled();
    expect(editorDom?.querySelectorAll("p").length).toBe(2);
  });

  it("列表内回车交给编辑器处理，不触发发送", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const onSubmit = vi.fn();
    const el = render(
      <SuijiWysiwygEditor
        ref={ref}
        value=""
        submitOnEnter
        onChange={() => {}}
        onSubmit={onSubmit}
      />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap");

    await act(async () => {
      ref.current?.setMarkdown("第一项");
      ref.current?.focus({ scrollIntoView: false });
      ref.current?.toggleBulletList();
    });

    pressEnter(editorDom!);

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("粘贴 Markdown 表格时保留为表格，而不是压平成段落", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor
        ref={ref}
        value=""
        onChange={() => {}}
      />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap")!;

    await act(async () => {
      ref.current?.focus({ scrollIntoView: false });
    });
    pasteMarkdown(editorDom, "| 指标 | 数值 |\n| --- | --- |\n| 收入 | 100 |");

    expect(editorDom.querySelector("table")).not.toBeNull();
    expect(editorDom.textContent).toContain("收入");
    expect(ref.current?.getMarkdown()).toMatch(/收入\s*\|\s*100/);
  });

  it("粘贴 Markdown 高亮时保留 ==标记== 并正确回写", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor
        ref={ref}
        value=""
        onChange={() => {}}
      />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap")!;

    await act(async () => {
      ref.current?.focus({ scrollIntoView: false });
    });
    pasteMarkdown(editorDom, "这是 ==重点== 内容");

    expect(editorDom.querySelector("mark")).not.toBeNull();
    expect(ref.current?.getMarkdown()).toContain("==重点==");
  });
});
