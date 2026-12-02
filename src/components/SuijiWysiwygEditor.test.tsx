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

  it("提示块以 > [!NOTE] 落盘，重新载入仍是提示块而不是引用", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor ref={ref} value="" onChange={() => {}} />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap")!;

    await act(async () => {
      ref.current?.setMarkdown("> [!WARNING]\n> 记得先备份");
    });

    expect(editorDom.querySelector("aside[data-callout]")).not.toBeNull();
    const md = ref.current?.getMarkdown() || "";
    expect(md).toContain("[!WARNING]");
    expect(md).toContain("记得先备份");

    // 再回灌一次，确认不会退化成普通引用
    await act(async () => {
      ref.current?.setMarkdown(md);
    });
    expect(editorDom.querySelector("aside[data-callout]")).not.toBeNull();
    expect(editorDom.querySelector("blockquote")).toBeNull();
  });

  it("初始 value 里的提示块在打开详情页编辑态时就还原成提示块", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor
        ref={ref}
        value={"> [!NOTE]\n> 这是一条已保存的提示块"}
        onChange={() => {}}
      />,
    );

    expect(el.querySelector("aside[data-callout]")).not.toBeNull();
    expect(el.querySelector("blockquote")).toBeNull();
    expect(ref.current?.getMarkdown()).toContain("[!NOTE]");
  });

  it("折叠块以 <details> 落盘，重新载入仍是折叠块", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor ref={ref} value="" onChange={() => {}} />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap")!;

    await act(async () => {
      ref.current?.setMarkdown(
        "<details>\n<summary>展开看细节</summary>\n\n里面的内容\n</details>",
      );
    });

    expect(editorDom.querySelector("[data-toggle-block]")).not.toBeNull();
    const md = ref.current?.getMarkdown() || "";
    expect(md).toContain("<details>");
    expect(md).toContain("展开看细节");

    await act(async () => {
      ref.current?.setMarkdown(md);
    });
    expect(editorDom.querySelector("[data-toggle-block]")).not.toBeNull();
  });

  it("文字颜色以 <span style> 落盘，重新载入仍是彩色文字", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor ref={ref} value="" onChange={() => {}} />,
    );
    const editorDom = el.querySelector<HTMLElement>(".tiptap")!;

    await act(async () => {
      ref.current?.setMarkdown('<span style="color: #E60012">重要</span>');
    });

    const colored = editorDom.querySelector<HTMLElement>(
      'span[style*="color"]',
    );
    expect(colored).not.toBeNull();
    expect(colored?.textContent).toBe("重要");

    const md = ref.current?.getMarkdown() || "";
    expect(md).toContain("<span style=");
    expect(md).toContain("color:");
  });

  it("详情页格式工具条可以加粗、插入提示块与折叠块", async () => {
    const ref = createRef<SuijiWysiwygHandle>();
    const el = render(
      <SuijiWysiwygEditor ref={ref} value="" toolbar onChange={() => {}} />,
    );
    const bar = el.querySelector<HTMLElement>(".qj-suiji-format-bar");
    expect(bar).not.toBeNull();

    await act(async () => {
      ref.current?.setMarkdown("正文");
      ref.current?.focus({ scrollIntoView: false });
    });

    // 全选后点「加粗」
    const editorDom = el.querySelector<HTMLElement>(".tiptap")!;
    const boldBtn = Array.from(
      bar!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((btn) => btn.getAttribute("aria-label") === "加粗 ⌘B");
    expect(boldBtn).toBeTruthy();
    await act(async () => {
      editorDom.focus();
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editorDom);
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
      boldBtn!.click();
    });
    expect(ref.current?.getMarkdown()).toContain("**正文**");

    // 插入提示块
    const calloutBtn = Array.from(
      bar!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((btn) => btn.getAttribute("aria-label") === "提示块");
    await act(async () => {
      calloutBtn!.click();
    });
    const warningChip = Array.from(
      bar!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((btn) => btn.textContent?.includes("警告"));
    await act(async () => {
      warningChip!.click();
    });
    expect(el.querySelector("aside[data-callout]")).not.toBeNull();
    expect(ref.current?.getMarkdown()).toContain("[!CAUTION]");

    // 插入折叠块
    const toggleBtn = Array.from(
      bar!.querySelectorAll<HTMLButtonElement>("button"),
    ).find((btn) => btn.getAttribute("aria-label") === "折叠块");
    await act(async () => {
      toggleBtn!.click();
    });
    expect(el.querySelector("[data-toggle-block]")).not.toBeNull();
    expect(ref.current?.getMarkdown()).toContain("<details>");
  });
});
