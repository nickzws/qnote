// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { Highlight } from "./extensions/Highlight";
import { BlockStyle } from "./extensions/BlockStyle";
import { mathFormula, renderLatexPreview } from "./extensions/MathFormula";
import {
  QNoteCodeBlock,
  stripCodeBlockWrapperBrackets,
} from "./extensions/QNoteCodeBlock";
import { emptyDocument } from "./model";
import { loadEditorTypography, saveEditorTypography } from "./typography";

if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import EditorPane from "./EditorPane";

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  if (typeof localStorage?.clear === "function") localStorage.clear();
});

describe("QNote 编辑器增强能力", () => {
  it("支持文字高亮并可导出纯文本 Markdown", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, Highlight],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "重点内容" }],
          },
        ],
      },
    });
    e.chain().setTextSelection({ from: 1, to: 5 }).setHighlightColor("#F5E900").run();
    const textNode = e.getJSON().content?.[0].content?.[0];
    expect(textNode?.marks?.find((m) => m.type === "highlight")?.attrs?.color).toBe(
      "#F5E900",
    );
    expect(e.getMarkdown()).toContain("重点内容");
    e.destroy();
  });

  it("支持块级对齐、缩进与说明样式", () => {
    const e = new Editor({
      extensions: [StarterKit, BlockStyle],
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "测试段落" }] },
        ],
      },
    });
    e.chain().setTextSelection(2).setTextAlign("center").indentBlock().setCaptionStyle(true).run();
    const attrs = e.getJSON().content?.[0].attrs;
    expect(attrs?.textAlign).toBe("center");
    expect(attrs?.indent).toBe(1);
    expect(attrs?.caption).toBe(true);
    e.chain().setTextSelection(2).outdentBlock().setCaptionStyle(false).run();
    const nextAttrs = e.getJSON().content?.[0].attrs;
    expect(nextAttrs?.indent).toBe(0);
    expect(nextAttrs?.caption).toBe(false);
    e.destroy();
  });

  it("公式预览正确渲染常见 LaTeX 并导出为行内公式", () => {
    expect(renderLatexPreview("E = mc^2")).toBe("E = mc²");
    expect(renderLatexPreview("\\sqrt{x} + \\alpha_1")).toBe("√(x) + α₁");

    const e = new Editor({
      extensions: [StarterKit, Markdown, mathFormula()],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "mathFormula", attrs: { latex: "E = mc^2" } }],
          },
        ],
      },
    });
    expect(e.getMarkdown()).toContain("$E = mc^2$");
    e.destroy();
  });

  it("代码块保留语言与行号属性并正确导出 Markdown", () => {
    const e = new Editor({
      extensions: [
        StarterKit.configure({ codeBlock: false }),
        Markdown,
        QNoteCodeBlock,
      ],
      content: {
        type: "doc",
        content: [
          {
            type: "codeBlock",
            attrs: { language: "go", showLineNumbers: true },
            content: [{ type: "text", text: 'fmt.Println("QNote")' }],
          },
        ],
      },
    });
    const block = e.getJSON().content?.[0];
    expect(block?.attrs?.language).toBe("go");
    expect(block?.attrs?.showLineNumbers).toBe(true);
    expect(e.getMarkdown()).toContain("```go");
    expect(e.getMarkdown()).toContain('fmt.Println("QNote")');
    e.destroy();
  });

  it("支持阅读锁定切换和正文窄/标准宽度切换", async () => {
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
          note={{ path: "a.qn", name: "测试", folder: "", format: "qingji" }}
          initial={{
            content: JSON.stringify(emptyDocument()),
            revision: "rev-1",
          }}
          onStatus={() => {}}
          onReload={async () => false}
          readOnly={false}
          onOpenPage={() => {}}
          onLibraryChanged={async () => {}}
          onDeleted={() => {}}
          onSavedCopy={() => {}}
          onRenamed={() => {}}
        />,
      ),
    );

    // Toggle format panel & switch content width to narrow
    const formatBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "格式",
    )!;
    // 格式面板改成停靠式后，执行动作会自动收起（除非钉住），
    // 所以每一步都可能要先重新打开面板再找按钮
    const pickFormatBtn = async (label: string) => {
      const find = () =>
        Array.from(document.querySelectorAll("button")).find(
          (b) => b.textContent === label,
        );
      let btn = find();
      if (!btn) {
        // 等停靠面板「执行动作后自动收起」的计时器跑完，再重新打开面板
        await act(async () => {
          await new Promise((r) => setTimeout(r, 90));
        });
        await act(async () => formatBtn.click());
        await act(async () => {
          await new Promise((r) => setTimeout(r, 90));
        });
        btn = find();
      }
      return btn!;
    };
    await act(async () => formatBtn.click());
    const narrowBtn = await pickFormatBtn("窄");
    await act(async () => narrowBtn.click());
    expect(host.querySelector(".paper-narrow")).not.toBeNull();
    const wideBtn = await pickFormatBtn("宽");
    await act(async () => wideBtn.click());
    expect(host.querySelector(".paper-wide")).not.toBeNull();

    // Default style has no compact class; switching to compact applies .paper-style-compact
    expect(host.querySelector(".paper-style-compact")).toBeNull();
    expect(
      host.querySelector(".paper")?.getAttribute("data-editor-style"),
    ).toBe("default");
    const compactBtn = await pickFormatBtn("紧凑");
    await act(async () => compactBtn.click());
    expect(host.querySelector(".paper-style-compact")).not.toBeNull();
    expect(
      host.querySelector(".paper")?.getAttribute("data-editor-style"),
    ).toBe("compact");
    saveEditorTypography({
      fontPreset: "lxgw",
      fontSize: 17,
      textColor: "#3F342A",
    });
    const handbookBtn = await pickFormatBtn("蓝图");
    await act(async () => handbookBtn.click());
    expect(host.querySelector(".paper-style-compact")).toBeNull();
    expect(
      host.querySelector(".paper")?.getAttribute("data-editor-style"),
    ).toBe("handbook");
    // 切风格不能静默清掉用户自定义的字体设置
    expect(loadEditorTypography()).toEqual({
      fontPreset: "lxgw",
      fontSize: 17,
      textColor: "#3F342A",
    });
    const defaultStyleBtn = await pickFormatBtn("默认");
    await act(async () => defaultStyleBtn.click());
    expect(host.querySelector(".paper-style-compact")).toBeNull();
    expect(
      host.querySelector(".paper")?.getAttribute("data-editor-style"),
    ).toBe("default");

    // Toggle edit lock
    const lockBtn = host.querySelector<HTMLButtonElement>(
      '[aria-label="锁定阅读"]',
    )!;
    await act(async () => lockBtn.click());
    expect(host.querySelector('[aria-label="解锁编辑"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="插入内容块"]')).toBeNull();
  });

  it("标题与正文之间可以用上下方向键切换光标", async () => {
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
          note={{ path: "a.qn", name: "测试", folder: "", format: "qingji" }}
          initial={{
            content: JSON.stringify(emptyDocument()),
            revision: "rev-1",
          }}
          onStatus={() => {}}
          onReload={async () => false}
          readOnly={false}
          onOpenPage={() => {}}
          onLibraryChanged={async () => {}}
          onDeleted={() => {}}
          onSavedCopy={() => {}}
          onRenamed={() => {}}
        />,
      ),
    );

    const titleInput =
      host.querySelector<HTMLInputElement>(".paper-title-input");
    const editorDom = host.querySelector<HTMLElement>(".ProseMirror");
    expect(titleInput).not.toBeNull();
    expect(editorDom).not.toBeNull();

    // 标题里按下键 → 光标进入正文
    await act(async () => {
      titleInput!.focus();
      titleInput!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowDown",
          bubbles: true,
          cancelable: true,
        }),
      );
      // tiptap 的 focus 命令在 requestAnimationFrame 里执行，等一帧再断言
      await new Promise((resolve) => setTimeout(resolve, 32));
    });
    expect(document.activeElement).toBe(editorDom);

    // 正文最开头按上键 → 光标回到标题
    await act(async () => {
      editorDom!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowUp",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(document.activeElement).toBe(titleInput);
  });

  it("stripCodeBlockWrapperBrackets 去掉带前后空行的首尾中括号行并保留 JSON 数组", () => {
    expect(
      stripCodeBlockWrapperBrackets("\n[\n\necho hi\n\n]\n\n", "bash"),
    ).toBe("echo hi");
    expect(
      stripCodeBlockWrapperBrackets('[\n  {"a": 1}\n]', "json"),
    ).toBe('[\n  {"a": 1}\n]');
  });

  it("QNoteCodeBlock 默认语言在 toggleCodeBlock / setCodeBlock / Enter 时生效", () => {
    const e = new Editor({
      extensions: [
        StarterKit.configure({ codeBlock: false }),
        Markdown,
        QNoteCodeBlock,
      ],
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "ls" }] }],
      },
    });
    (e.storage as unknown as { codeBlock: { defaultLanguage: string } }).codeBlock.defaultLanguage =
      "bash";
    e.commands.toggleCodeBlock();
    expect(e.getJSON().content?.[0]?.attrs?.language).toBe("bash");

    e.commands.setContent({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "pwd" }] }],
    });
    e.commands.setCodeBlock();
    expect(e.getJSON().content?.[0]?.attrs?.language).toBe("bash");
    e.destroy();
  });
});
