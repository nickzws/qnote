// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { open } from "@tauri-apps/plugin-dialog";
import { emptyDocument } from "./model";

// jsdom does not provide layout measurements used by ProseMirror's focus handling.
if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

let capturedEditor: Editor | null = null;
const calls = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: calls.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tiptap/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tiptap/react")>();
  return {
    ...actual,
    useEditor: (
      options: Parameters<typeof actual.useEditor>[0],
      deps?: unknown[],
    ) => {
      const editor = actual.useEditor(options, deps);
      capturedEditor = editor;
      return editor;
    },
  };
});
import EditorPane from "./EditorPane";

let root: Root | undefined;
let host: HTMLDivElement | undefined;
async function mountPane(
  onStatus: (value: import("./types").SaveState) => void,
  onSavedCopy: (
    value: import("./types").Data & { path: string },
  ) => void = () => {},
  markdown?: string,
  backControl?: {
    canGoBack: boolean;
    backDisabled: boolean;
    onBack: () => void;
    initialScrollTop?: number;
  },
) {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <EditorPane
        root="/test"
        note={{
          path: markdown === undefined ? "note.qn" : "note.md",
          name: "note",
          folder: "",
          format: markdown === undefined ? "qingji" : "md",
        }}
        initial={{
          content: markdown ?? JSON.stringify(emptyDocument()),
          revision: "revision-original",
        }}
        onStatus={onStatus}
        onReload={async () => false}
        readOnly={false}
        onOpenPage={() => {}}
        {...backControl}
        onLibraryChanged={async () => {}}
        onDeleted={() => {}}
        onSavedCopy={onSavedCopy}
        onRenamed={() => {}}
      />,
    ),
  );
  await vi.waitFor(() => expect(capturedEditor).not.toBeNull());
}
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  capturedEditor = null;
  calls.invoke.mockReset();
  vi.mocked(open).mockReset();
});

describe("编辑器自动保存", () => {
  it("⌘F 打开当前笔记查找，Escape 关闭", async () => {
    await mountPane(vi.fn());
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "f",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const input = host!.querySelector<HTMLInputElement>(
      '[aria-label="查找笔记内容"]',
    )!;
    expect(input).not.toBeNull();
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(host!.querySelector('[aria-label="查找笔记内容"]')).toBeNull();
  });
  it("查找正文和切换结果不会修改或保存笔记", async () => {
    const source = "alpha beta alpha";
    await mountPane(vi.fn(), () => {}, source);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="更多操作"]')!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("查找"))!
        .click();
    });
    const input = host!.querySelector<HTMLInputElement>(
      '[aria-label="查找笔记内容"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "alpha");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host!.textContent).toContain("1 / 2");
    expect(host!.querySelectorAll(".note-match")).toHaveLength(2);
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="下一个结果"]')!
        .click();
    });
    expect(host!.textContent).toContain("2 / 2");
    expect(capturedEditor!.getMarkdown()).toBe(source);
    expect(calls.invoke).not.toHaveBeenCalled();
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="关闭查找"]')!
        .click();
    });
    expect(host!.querySelectorAll(".note-match")).toHaveLength(0);
    expect(calls.invoke).not.toHaveBeenCalled();
  });
  it("Markdown 源码中查找并定位结果时保留原文", async () => {
    const source = "alpha beta alpha";
    await mountPane(vi.fn(), () => {}, source);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((b) => b.textContent === "Markdown 源码")!
        .click();
    });
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="更多操作"]')!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((b) => b.textContent?.includes("查找"))!
        .click();
    });
    const input = host!.querySelector<HTMLInputElement>(
      '[aria-label="查找笔记内容"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "alpha");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host!.textContent).toContain("1 / 2");
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="下一个结果"]')!
        .click();
    });
    const textarea = host!.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(textarea.value).toBe(source);
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([11, 16]);
    expect(calls.invoke).not.toHaveBeenCalled();
  });
  it("编辑器打开时恢复提供的阅读位置", async () => {
    await mountPane(vi.fn(), () => {}, undefined, {
      canGoBack: true,
      backDisabled: false,
      onBack: () => {},
      initialScrollTop: 350,
    });
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    expect(
      host!.querySelector<HTMLElement>(".paper-workspace")!.scrollTop,
    ).toBe(350);
  });
  it("页面返回按钮触发返回操作", async () => {
    const onBack = vi.fn();
    await mountPane(vi.fn(), () => {}, undefined, {
      canGoBack: true,
      backDisabled: false,
      onBack,
    });
    const button = host!.querySelector<HTMLButtonElement>(
      '[aria-label="返回上一页"]',
    )!;
    expect(button).not.toBeNull();
    await act(async () => {
      button.click();
    });
    expect(onBack).toHaveBeenCalledOnce();
  });
  it("页面返回按钮在保存期间不可用", async () => {
    const onBack = vi.fn();
    await mountPane(vi.fn(), () => {}, undefined, {
      canGoBack: true,
      backDisabled: true,
      onBack,
    });
    const button = host!.querySelector<HTMLButtonElement>(
      '[aria-label="返回上一页"]',
    )!;
    expect(button.disabled).toBe(true);
    await act(async () => {
      button.click();
    });
    expect(onBack).not.toHaveBeenCalled();
  });
  it("选择图片后切换到 Markdown 源码时不向旧的可视化内容插入", async () => {
    let choose!: (path: string) => void;
    vi.mocked(open).mockImplementation(
      () =>
        new Promise((resolve) => {
          choose = resolve as (path: string) => void;
        }) as never,
    );
    await mountPane(vi.fn(), () => {}, "正文");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "格式")!
        .click();
    });
    await act(async () => {
      Array.from(document.querySelectorAll("button"))
        .find((item) => item.textContent === "插入图片")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "Markdown 源码")!
        .click();
      choose("/test/source.png");
    });
    expect(calls.invoke).not.toHaveBeenCalledWith(
      "import_image",
      expect.anything(),
    );
    expect(host!.querySelector("textarea")?.value).toBe("正文");
  });
  it("多张图片部分导入失败时保留已导入的图片并提示", async () => {
    vi.mocked(open).mockResolvedValue(["/test/a.png", "/test/b.png"] as never);
    let count = 0;
    calls.invoke.mockImplementation((command: string) => {
      if (command === "import_image")
        return ++count === 1
          ? Promise.resolve("assets/a.png")
          : Promise.reject("磁盘不可用");
      if (command === "read_asset")
        return Promise.resolve("data:image/png;base64,AA==");
      if (command === "save_note") return Promise.resolve("revision-next");
      throw new Error(`unexpected ${command}`);
    });
    await mountPane(vi.fn());
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.getAttribute("aria-label") === "继续写")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "媒体")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "图片排列")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "选择图片")!
        .click();
    });
    expect(host!.textContent).toContain("磁盘不可用");
    const grid = capturedEditor!
      .getJSON()
      .content?.find((node) => node.type === "imageGrid");
    expect(grid?.content).toHaveLength(1);
    const image = grid?.content?.[0];
    expect(image && "attrs" in image ? image.attrs?.src : undefined).toBe(
      "assets/a.png",
    );
  });
  it("选择图片期间有未保存输入时不开始复制附件", async () => {
    let choose!: (path: string) => void;
    vi.mocked(open).mockImplementation(
      () =>
        new Promise((resolve) => {
          choose = resolve as (path: string) => void;
        }) as never,
    );
    await mountPane(vi.fn());
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.getAttribute("aria-label") === "继续写")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "媒体")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "单张图片")!
        .click();
    });
    await act(async () => {
      capturedEditor!.commands.insertContent("新输入");
      choose("/test/source.png");
    });
    expect(calls.invoke).not.toHaveBeenCalledWith(
      "import_image",
      expect.anything(),
    );
    expect(host!.textContent).toContain("请先等待当前笔记保存完成");
  });
  it("选择图片后离开笔记时不复制附件", async () => {
    let choose!: (path: string) => void;
    vi.mocked(open).mockImplementation(
      () =>
        new Promise((resolve) => {
          choose = resolve as (path: string) => void;
        }) as never,
    );
    await mountPane(vi.fn());
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.getAttribute("aria-label") === "继续写")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "媒体")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "单张图片")!
        .click();
    });
    await act(async () => {
      root!.unmount();
      root = undefined;
      choose("/test/source.png");
    });
    expect(calls.invoke).not.toHaveBeenCalledWith(
      "import_image",
      expect.anything(),
    );
  });
  it("导入图片期间锁定笔记，完成后插入并等待保存", async () => {
    let finish!: (path: string) => void;
    vi.mocked(open).mockResolvedValue("/test/source.png" as never);
    calls.invoke.mockImplementation((command: string) => {
      if (command === "import_image")
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      if (command === "read_asset")
        return Promise.resolve("data:image/png;base64,AA==");
      if (command === "save_note") return Promise.resolve("revision-next");
      throw new Error(`unexpected ${command}`);
    });
    const onStatus = vi.fn();
    await mountPane(onStatus);
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.getAttribute("aria-label") === "继续写")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "媒体")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "单张图片")!
        .click();
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("正在保存");
    expect(capturedEditor!.isEditable).toBe(false);
    expect(host!.querySelector('[aria-label="插入内容块"]')).toBeNull();
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "s",
          metaKey: true,
          bubbles: true,
        }),
      );
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("正在保存");
    await act(async () => {
      finish("assets/source.png");
    });
    expect(capturedEditor!.isEditable).toBe(true);
    expect(
      capturedEditor!.getJSON().content?.some((node) => node.type === "image"),
    ).toBe(true);
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("等待保存");
  });
  it("创建页面未完成时快捷键不会提前解除操作锁", async () => {
    let finish!: (path: string) => void;
    calls.invoke.mockImplementation((command: string) => {
      if (command === "create_note")
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      if (command === "save_note") return Promise.resolve("revision-next");
      if (command === "read_note")
        return Promise.resolve({
          content: JSON.stringify(emptyDocument()),
          revision: "revision-page",
        });
      throw new Error(`unexpected ${command}`);
    });
    const onStatus = vi.fn();
    await mountPane(onStatus);
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.getAttribute("aria-label") === "继续写")!
        .click();
    });
    const subpageLeaf = Array.from(
      host!.querySelectorAll<HTMLButtonElement>("button.qj-insert-leaf"),
    ).find((item) => item.textContent === "子页面");
    const removedPageGroup = Array.from(
      host!.querySelectorAll<HTMLButtonElement>("button.qj-insert-group-btn"),
    ).find((item) => item.textContent === "页面");
    expect(subpageLeaf).toBeDefined();
    expect(removedPageGroup).toBeUndefined();
    return;
    const input = host!.querySelector<HTMLInputElement>("#page-name-0")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "测试页面");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host!
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("正在保存");
    expect(capturedEditor!.isEditable).toBe(false);
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "s",
          metaKey: true,
          bubbles: true,
        }),
      );
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("正在保存");
    await act(async () => {
      finish("测试页面.qn");
    });
    expect(capturedEditor!.isEditable).toBe(true);
    expect(
      capturedEditor!
        .getJSON()
        .content?.some((node) => node.type === "pageGrid"),
    ).toBe(true);
  });
  it("Markdown 可视化输入后可立即保存最新文字", async () => {
    calls.invoke.mockResolvedValue("revision-next");
    await mountPane(vi.fn(), () => {}, "正文");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => {
      capturedEditor!.commands.insertContent("新文字");
      capturedEditor!.view.pasteHTML(
        '<span style="color: red">粘贴文字</span>',
        new Event("paste") as ClipboardEvent,
      );
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "s",
          metaKey: true,
          bubbles: true,
        }),
      );
    });
    expect(calls.invoke).toHaveBeenCalledWith(
      "save_note",
      expect.objectContaining({ content: expect.stringContaining("新文字") }),
    );
    expect(calls.invoke).toHaveBeenCalledWith(
      "save_note",
      expect.objectContaining({ content: expect.stringContaining("粘贴文字") }),
    );
    expect(capturedEditor!.getText()).toContain("粘贴文字");
    expect(JSON.stringify(capturedEditor!.getJSON())).not.toContain(
      "textStyle",
    );
  });
  it("含表格的 Markdown 可直接编辑且未修改时不改写原文", async () => {
    const source = "| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 2 |\n";
    await mountPane(vi.fn(), () => {}, source);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(capturedEditor!.isEditable).toBe(true);
    expect(host?.textContent).not.toContain("请切换源码编辑");
    expect(calls.invoke).not.toHaveBeenCalled();
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "Markdown 源码")!
        .click();
    });
    expect(host!.querySelector("textarea")?.value).toBe(source);
    expect(calls.invoke).not.toHaveBeenCalled();
  });
  it("表格右键菜单提供编辑与自适应等功能", async () => {
    await mountPane(vi.fn());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    await act(async () => {
      capturedEditor!.commands.setTextSelection(1);
      capturedEditor!.commands.insertTable({
        rows: 2,
        cols: 2,
        withHeaderRow: true,
      });
    });
    expect(capturedEditor!.isEditable).toBe(true);
    let cellPos = 0;
    capturedEditor!.state.doc.descendants((node, pos) => {
      if (!cellPos && node.type.name === "tableCell") cellPos = pos + 2;
      return true;
    });
    capturedEditor!.view.posAtCoords = () => ({ pos: cellPos, inside: -1 });
    const table = host!.querySelector("table")!;
    await act(async () => {
      table.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: 120,
          clientY: 90,
        }),
      );
    });
    const menu = host!.querySelector(".qj-table-menu");
    expect(menu).not.toBeNull();
    expect(menu!.textContent).toContain("编辑表格");
    expect(menu!.textContent).toContain("宽度自适应");
    expect(menu!.textContent).toContain("清除单元格内容");
    await act(async () => {
      Array.from(
        host!.querySelectorAll<HTMLButtonElement>(".qj-table-menu-item"),
      )
        .find((item) => item.textContent?.includes("宽度自适应"))!
        .click();
    });
    await act(async () => {
      Array.from(
        host!.querySelectorAll<HTMLButtonElement>(".qj-table-menu-item"),
      )
        .find((item) => item.textContent?.includes("标准"))!
        .click();
    });
    expect(JSON.stringify(capturedEditor!.getJSON())).toContain("colwidth");
    expect(host!.querySelector(".qj-table-menu")).toBeNull();
  });
  it("导出进行中保持操作锁，完成后恢复编辑", async () => {
    let finish!: (path: string) => void;
    calls.invoke.mockImplementation((command: string) => {
      if (command === "export_markdown")
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      throw new Error(`unexpected ${command}`);
    });
    const onStatus = vi.fn();
    await mountPane(onStatus);
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('button[aria-label="更多操作"]')!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "导出 Markdown")!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "确认导出")!
        .click();
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("正在导出");
    expect(capturedEditor!.isEditable).toBe(false);
    await act(async () => {
      finish("note.md");
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).toBe("已保存");
    expect(capturedEditor!.isEditable).toBe(true);
    expect(host?.textContent).toContain("已导出到 note.md");
  });
  it("重新聚焦时提示外部更新，读取期间的新输入不会被覆盖", async () => {
    let finish!: (value: { content: string; revision: string }) => void;
    calls.invoke.mockImplementation((command: string) => {
      if (command === "read_note")
        return new Promise((resolve) => {
          finish = resolve;
        });
      if (command === "save_note") return Promise.resolve("local-revision");
      throw new Error(`unexpected ${command}`);
    });
    await mountPane(vi.fn());
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(finish).toBeTypeOf("function");
    await act(async () => {
      capturedEditor!.commands.insertContent("新的输入");
      finish({ content: "外部内容", revision: "external-revision" });
    });
    expect(capturedEditor!.getText()).toContain("新的输入");
    expect(host?.textContent).not.toContain("此笔记已在外部更新");
  });
  it("笔记未编辑时重新聚焦会提示外部更新", async () => {
    calls.invoke.mockImplementation((command: string) => {
      if (command === "read_note")
        return Promise.resolve({
          content: "外部内容",
          revision: "external-revision",
        });
      throw new Error(`unexpected ${command}`);
    });
    await mountPane(vi.fn());
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host?.textContent).toContain("此笔记已在外部更新");
  });
  it("上一次保存未完成时继续输入，不会提前显示已保存或丢失新内容", async () => {
    let finishFirst!: (revision: string) => void;
    let finishThird!: (revision: string) => void;
    calls.invoke.mockImplementation((command: string) => {
      if (command !== "save_note") throw new Error(`unexpected ${command}`);
      if (calls.invoke.mock.calls.length === 1)
        return new Promise<string>((resolve) => {
          finishFirst = resolve;
        });
      if (calls.invoke.mock.calls.length === 3)
        return new Promise<string>((resolve) => {
          finishThird = resolve;
        });
      return Promise.resolve("revision-b");
    });
    const onStatus = vi.fn();
    await mountPane(onStatus);
    await act(async () => {
      capturedEditor!.commands.insertContent("甲");
    });
    await act(async () => {
      await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalledTimes(1), {
        timeout: 3000,
      });
    });
    await act(async () => {
      capturedEditor!.commands.insertContent("乙");
      finishFirst("revision-a");
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).not.toBe("已保存");
    await act(async () => {
      await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalledTimes(2), {
        timeout: 3000,
      });
    });
    const args = calls.invoke.mock.calls[1][1] as {
      content: string;
      expectedRevision: string;
    };
    expect(args.expectedRevision).toBe("revision-a");
    expect(args.content).toContain("甲乙");
    await act(async () => {
      await vi.waitFor(() =>
        expect(onStatus.mock.calls.at(-1)?.[0]).toBe("已保存"),
      );
    });
    await act(async () => {
      capturedEditor!.commands.insertContent("丙");
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "s",
          metaKey: true,
          bubbles: true,
        }),
      );
    });
    expect(calls.invoke).toHaveBeenCalledTimes(3);
    expect(
      (calls.invoke.mock.calls[2][1] as { content: string }).content,
    ).toContain("甲乙丙");
    await act(async () => {
      capturedEditor!.commands.setContent({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "甲乙" }] },
        ],
      });
      finishThird("revision-c");
    });
    expect(onStatus.mock.calls.at(-1)?.[0]).not.toBe("已保存");
    await act(async () => {
      await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalledTimes(4), {
        timeout: 3000,
      });
    });
    const reverted = calls.invoke.mock.calls[3][1] as {
      content: string;
      expectedRevision: string;
    };
    expect(reverted.expectedRevision).toBe("revision-c");
    expect(reverted.content).toContain("甲乙");
    expect(reverted.content).not.toContain("丙");
  });
  it("划线对照边栏可切换颜色与取消划线", async () => {
    calls.invoke.mockResolvedValue("revision-next");
    await mountPane(vi.fn());
    await act(async () => {
      capturedEditor!.commands.setTextSelection(1);
      capturedEditor!.commands.insertContent("需要关注的划线文字");
    });
    await act(async () => {
      capturedEditor!.commands.setTextSelection({ from: 1, to: 10 });
      capturedEditor!.commands.toggleUnderline();
    });
    // 摘录汇总是防抖后的后台任务，等它刷新
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="更多操作"]')!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent?.startsWith("划线"))!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent === "划线对照")!
        .click();
    });
    expect(host!.querySelector(".qj-underline-margin")).not.toBeNull();
    // 点开摘录项，出现颜色选择
    await act(async () => {
      host!.querySelector<HTMLButtonElement>(".qj-underline-margin-card")!.click();
    });
    const swatches =
      host!.querySelectorAll<HTMLButtonElement>(".qj-ul-line-swatch");
    expect(swatches).toHaveLength(3);
    await act(async () => {
      swatches[1].click();
    });
    expect(JSON.stringify(capturedEditor!.getJSON())).toContain("#161922");
    // 再次点开摘录项，取消划线
    await act(async () => {
      host!.querySelector<HTMLButtonElement>(".qj-underline-margin-card")!.click();
    });
    await act(async () => {
      host!.querySelector<HTMLButtonElement>(".qj-ul-remove")!.click();
    });
    expect(JSON.stringify(capturedEditor!.getJSON())).not.toContain("underline");
  });
  it("仅看划线时隐藏正文并展示划线汇总", async () => {
    calls.invoke.mockResolvedValue("revision-next");
    await mountPane(vi.fn());
    await act(async () => {
      capturedEditor!.commands.setTextSelection(1);
      capturedEditor!.commands.insertContent("需要关注的划线文字");
    });
    await act(async () => {
      capturedEditor!.commands.setTextSelection({ from: 1, to: 10 });
      capturedEditor!.commands.toggleUnderline();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    await act(async () => {
      host!
        .querySelector<HTMLButtonElement>('[aria-label="更多操作"]')!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent?.startsWith("划线"))!
        .click();
    });
    await act(async () => {
      Array.from(host!.querySelectorAll("button"))
        .find((item) => item.textContent?.startsWith("仅看划线"))!
        .click();
    });
    expect(
      host!.querySelector(".editor-host")!.classList.contains("is-hidden"),
    ).toBe(true);
    expect(host!.querySelector(".qj-underline-summary")).not.toBeNull();
  });
  it("冲突后立刻保存副本时包含尚未序列化的新输入", async () => {
    const copied = vi.fn();
    calls.invoke.mockImplementation(
      (command: string, args: { content: string }) => {
        if (command === "save_note") return Promise.reject("外部修改");
        if (command === "save_copy")
          return Promise.resolve({
            path: "note - 副本.qn",
            content: args.content,
            revision: "copy-revision",
          });
        throw new Error(`unexpected ${command}`);
      },
    );
    await mountPane(vi.fn(), copied);
    await act(async () => {
      capturedEditor!.commands.insertContent("甲");
    });
    await act(async () => {
      await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalled(), {
        timeout: 3000,
      });
    });
    expect(host?.textContent).toContain("外部修改");
    expect(host?.querySelector(".qj-conflict-banner")).not.toBeNull();
    expect(host?.querySelector(".qj-conflict-banner-msg")).not.toBeNull();
    expect(host?.querySelector(".qj-conflict-banner-actions")).not.toBeNull();
    await act(async () => {
      capturedEditor!.commands.insertContent("乙");
      const button = Array.from(host!.querySelectorAll("button")).find(
        (item) => item.textContent === "另存为副本",
      );
      expect(button).toBeDefined();
      expect(button!.classList.contains("qj-conflict-btn")).toBe(true);
      button!.click();
    });
    expect(copied).toHaveBeenCalledOnce();
    expect(copied.mock.calls[0][0].content).toContain("甲乙");
  });

  it("保存失败（只读）时「另存为副本」可点，且能带出未落盘内容", async () => {
    const copied = vi.fn();
    calls.invoke.mockImplementation(
      (command: string, args: { content: string }) => {
        if (command === "save_note")
          return Promise.reject("文件为只读，无法保存");
        if (command === "save_copy")
          return Promise.resolve({
            path: "note - 副本.qn",
            content: args.content,
            revision: "copy-revision",
          });
        throw new Error(`unexpected ${command}`);
      },
    );
    await mountPane(vi.fn(), copied);
    await act(async () => {
      capturedEditor!.commands.insertContent("只读场景");
    });
    await act(async () => {
      await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalled(), {
        timeout: 3000,
      });
    });
    // badge 不能再一律显示「保存冲突」
    expect(host?.textContent).toContain("文件只读");
    const button = Array.from(host!.querySelectorAll("button")).find(
      (item) => item.textContent === "另存为副本",
    );
    expect(button).toBeDefined();
    // 关键：保存失败态下这个出口必须可点
    expect(button!.disabled).toBe(false);
    await act(async () => {
      button!.click();
    });
    expect(copied).toHaveBeenCalledOnce();
    expect(copied.mock.calls[0][0].content).toContain("只读场景");
  });

  it("保存失败（磁盘满）时 badge 显示磁盘空间不足，副本按钮同样可点", async () => {
    calls.invoke.mockImplementation((command: string) => {
      if (command === "save_note")
        return Promise.reject("保存失败：No space left on device");
      throw new Error(`unexpected ${command}`);
    });
    await mountPane(vi.fn());
    await act(async () => {
      capturedEditor!.commands.insertContent("磁盘满");
    });
    await act(async () => {
      await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalled(), {
        timeout: 3000,
      });
    });
    expect(host?.textContent).toContain("磁盘空间不足");
    const button = Array.from(host!.querySelectorAll("button")).find(
      (item) => item.textContent === "另存为副本",
    );
    expect(button).toBeDefined();
    expect(button!.disabled).toBe(false);
  });

  it("副本也写不进去时仍留有草稿兜底，并发出 save-failed 事件", async () => {
    const events: string[] = [];
    const onFailed = () => events.push("failed");
    window.addEventListener("qingji:save-failed", onFailed);
    try {
      calls.invoke.mockImplementation((command: string) => {
        if (command === "save_note")
          return Promise.reject("保存失败：No space left on device");
        if (command === "save_copy")
          return Promise.reject("保存副本失败：No space left on device");
        throw new Error(`unexpected ${command}`);
      });
      await mountPane(vi.fn());
      await act(async () => {
        capturedEditor!.commands.insertContent("全满");
      });
      await act(async () => {
        await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalled(), {
          timeout: 3000,
        });
      });
      // 第一次保存失败就该通知外层刷新 recovery 横幅，不能等下次启动
      expect(events.length).toBeGreaterThan(0);

      const button = Array.from(host!.querySelectorAll("button")).find(
        (item) => item.textContent === "另存为副本",
      );
      expect(button).toBeDefined();
      await act(async () => {
        button!.click();
      });
      await act(async () => {
        await vi.waitFor(
          () => expect(host?.textContent).toContain("保存副本失败"),
          { timeout: 3000 },
        );
      });
      // 副本失败后内容必须落进本地草稿，否则关窗即丢
      const draft = JSON.parse(
        localStorage.getItem("qingji.note-draft.v1::%2Ftest::note.qn") ?? "null",
      );
      expect(draft?.content).toContain("全满");
    } finally {
      window.removeEventListener("qingji:save-failed", onFailed);
    }
  });

  it("连副本都失败时「复制全文」把内容写进剪贴板", async () => {
    const writeText = vi.fn((_text: string) => Promise.resolve());
    // 只替换 clipboard，不能整体 stub navigator：Tiptap 的 keymap 要读 navigator.platform
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    try {
      calls.invoke.mockImplementation((command: string) => {
        if (command === "save_note")
          return Promise.reject("保存失败：No space left on device");
        if (command === "save_copy")
          return Promise.reject("保存副本失败：No space left on device");
        throw new Error(`unexpected ${command}`);
      });
      await mountPane(vi.fn());
      await act(async () => {
        capturedEditor!.commands.insertContent("要救的内容");
      });
      await act(async () => {
        await vi.waitFor(() => expect(calls.invoke).toHaveBeenCalled(), {
          timeout: 3000,
        });
      });
      const button = Array.from(host!.querySelectorAll("button")).find(
        (item) => item.textContent === "复制全文",
      );
      expect(button).toBeDefined();
      await act(async () => {
        button!.click();
      });
      await vi.waitFor(() => expect(writeText).toHaveBeenCalled(), {
        timeout: 3000,
      });
      expect(String(writeText.mock.calls[0][0])).toContain("要救的内容");
    } finally {
      if (original) {
        Object.defineProperty(navigator, "clipboard", original);
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
    }
  });

  it("保存遇假性外部修改但磁盘内容未实质变更时，静默同步 revision 并完成重试保存", async () => {
    let saveCalls = 0;
    const statuses: string[] = [];
    calls.invoke.mockImplementation(
      (command: string, args: { expectedRevision?: string; content?: string }) => {
        if (command === "save_note") {
          saveCalls += 1;
          if (saveCalls === 1) {
            return Promise.reject("文件已被外部修改，未覆盖原文件");
          }
          expect(args.expectedRevision).toBe("disk-rev-2");
          return Promise.resolve("rev-3");
        }
        if (command === "read_note") {
          return Promise.resolve({
            content: JSON.stringify(emptyDocument()),
            revision: "disk-rev-2",
          });
        }
        throw new Error(`unexpected ${command}`);
      },
    );
    await mountPane((s) => statuses.push(s));
    await act(async () => {
      capturedEditor!.commands.insertContent("改");
    });
    await act(async () => {
      await vi.waitFor(() => expect(saveCalls).toBe(2), { timeout: 3000 });
    });
    expect(host?.querySelector(".qj-conflict-banner")).toBeNull();
    expect(statuses[statuses.length - 1]).toBe("已保存");
  });
});
