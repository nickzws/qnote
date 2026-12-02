// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { QABlock } from "./QABlock";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

function TestHarness({
  onEditor,
  answer,
  question = "菜市场",
}: {
  onEditor: (e: ReturnType<typeof useEditor>) => void;
  answer?: string;
  question?: string;
}) {
  const editor = useEditor({
    extensions: [StarterKit, QABlock],
    content: {
      type: "doc",
      content: [
        {
          type: "qaBlock",
          attrs: { question, collapsed: false },
          content: [
            {
              type: "paragraph",
              content: answer ? [{ type: "text", text: answer }] : undefined,
            },
          ],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "多撒点" }],
        },
      ],
    },
  });
  onEditor(editor);
  return <EditorContent editor={editor} />;
}

describe("QABlock 答案区聚焦与输入", () => {
  it("点击 .qa-block-body 或 .qa-block-content 空白处后，选区必须落在 qaBlock 内部而不是下方段落", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let ed: ReturnType<typeof useEditor> | null = null;

    await act(async () => {
      root.render(<TestHarness onEditor={(e) => (ed = e)} />);
    });
    expect(ed).not.toBeNull();
    const editor = ed!;

    // 先把光标放到块外下一行 "多撒点"
    let outsidePos = -1;
    editor.state.doc.descendants((n, pos) => {
      if (n.isText && n.text === "多撒点") {
        outsidePos = pos;
        return false;
      }
      return true;
    });
    expect(outsidePos).toBeGreaterThan(0);
    await act(async () => {
      editor.commands.setTextSelection(outsidePos);
    });

    const qaBody = host.querySelector<HTMLElement>(".qa-block-body");
    const qaContent = host.querySelector<HTMLElement>(".qa-block-content");
    expect(qaBody).not.toBeNull();
    expect(qaContent).not.toBeNull();

    // 模拟点击 .qa-block-content 空白处
    await act(async () => {
      qaContent!.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      );
    });

    const { $from } = editor.state.selection;
    let inQA = false;
    for (let d = $from.depth; d >= 1; d -= 1) {
      if ($from.node(d).type.name === "qaBlock") inQA = true;
    }
    expect(inQA).toBe(true);

    // 输入文字，应该写进 qaBlock 内部而不是 "多撒点" 那一行
    await act(async () => {
      editor.commands.insertContent("答案内容");
    });
    const firstNode = editor.state.doc.child(0);
    const secondNode = editor.state.doc.child(1);
    expect(firstNode.type.name).toBe("qaBlock");
    expect(firstNode.textContent).toBe("答案内容");
    expect(secondNode.textContent).toBe("多撒点");

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("点「答」角标是进入答案而收起，写完立刻能接着打", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let ed: ReturnType<typeof useEditor> | null = null;

    await act(async () => {
      root.render(
        <TestHarness answer="旧答案" onEditor={(e) => (ed = e)} />,
      );
    });
    const editor = ed!;
    expect(editor).not.toBeNull();

    // 先把光标放到块外下一行
    let outsidePos = -1;
    editor.state.doc.descendants((n, pos) => {
      if (n.isText && n.text === "多撒点") {
        outsidePos = pos;
        return false;
      }
      return true;
    });
    await act(async () => {
      editor.commands.setTextSelection(outsidePos);
    });

    const badge = host.querySelector<HTMLElement>(".qa-answer-badge");
    expect(badge).not.toBeNull();
    await act(async () => {
      badge!.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    // 点「答」不应该收起卡片
    expect(host.querySelector(".qa-block.is-collapsed")).toBeNull();

    const { $from } = editor.state.selection;
    let inQA = false;
    for (let d = $from.depth; d >= 1; d -= 1) {
      if ($from.node(d).type.name === "qaBlock") inQA = true;
    }
    expect(inQA).toBe(true);

    await act(async () => {
      editor.commands.insertContent("补一句");
    });
    expect(editor.state.doc.child(0).textContent).toContain("补一句");
    expect(editor.state.doc.child(1).textContent).toBe("多撒点");

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("有答案且收起时「答」字带绿框圈住，点击后立刻去框并展示答案内容", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let ed: ReturnType<typeof useEditor> | null = null;

    await act(async () => {
      root.render(
        <TestHarness answer="隐藏的答案正文" onEditor={(e) => (ed = e)} />,
      );
    });
    const editor = ed!;
    expect(editor).not.toBeNull();

    // 先通过右上角收起按钮将问答块收起
    const toggleBtn = host.querySelector<HTMLButtonElement>(".qa-answer-toggle");
    expect(toggleBtn).not.toBeNull();
    await act(async () => {
      toggleBtn!.click();
    });

    const badge = host.querySelector<HTMLButtonElement>(".qa-answer-badge");
    expect(badge).not.toBeNull();
    expect(badge!.classList.contains("has-answer")).toBe(true);
    expect(badge!.classList.contains("is-collapsed")).toBe(true);
    expect(host.querySelector(".qa-answer-bar")).toBeNull();
    expect(host.querySelector(".qa-block-body.collapsed")).not.toBeNull();

    // 点击绿框「答」字：立刻去掉绿框并展开展示答案正文
    await act(async () => {
      badge!.click();
    });

    expect(badge!.classList.contains("is-collapsed")).toBe(false);
    expect(host.querySelector(".qa-block-body.collapsed")).toBeNull();
    expect(editor.state.doc.child(0).attrs.collapsed).toBe(false);
    expect(host.textContent).toContain("隐藏的答案正文");

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("问答答案内部不允许嵌套问答块，插入嵌套 qaBlock 会自动拍平且不丢文字", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let ed: ReturnType<typeof useEditor> | null = null;

    await act(async () => {
      root.render(
        <TestHarness question="外层问题" answer="外层答案" onEditor={(e) => (ed = e)} />,
      );
    });
    const editor = ed!;
    expect(editor).not.toBeNull();

    // 尝试在第一个 qaBlock 答案内部插入一个嵌套 qaBlock
    await act(async () => {
      editor
        .chain()
        .setTextSelection(2)
        .insertContent({
          type: "qaBlock",
          attrs: { question: "内层问题", collapsed: false },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "内层答案" }],
            },
          ],
        })
        .run();
    });

    // 文档中只允许存在 1 个顶层 qaBlock，内部不能有任何嵌套 qaBlock
    let qaCount = 0;
    let nestedQaCount = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "qaBlock") {
        qaCount += 1;
        const $p = editor.state.doc.resolve(pos);
        for (let d = $p.depth; d >= 1; d -= 1) {
          if ($p.node(d).type.name === "qaBlock") nestedQaCount += 1;
        }
      }
      return true;
    });
    expect(qaCount).toBe(1);
    expect(nestedQaCount).toBe(0);
    expect(editor.state.doc.child(0).textContent).toContain("内层问题");
    expect(editor.state.doc.child(0).textContent).toContain("内层答案");

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("新建空问答块时「问」输入框就绪，且键盘事件不会冒泡到外层正文编辑器", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let ed: ReturnType<typeof useEditor> | null = null;

    await act(async () => {
      root.render(
        <TestHarness question="" onEditor={(e) => (ed = e)} />,
      );
    });
    const editor = ed!;
    expect(editor).not.toBeNull();

    let questionDom: HTMLElement | null = null;
    for (let i = 0; i < 20 && !questionDom; i += 1) {
      questionDom = host.querySelector<HTMLElement>(".qa-question-prosemirror");
      if (!questionDom) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 20));
        });
      }
    }
    expect(questionDom).not.toBeNull();

    // 外层正文编辑器的监听挂在祖先节点上；「问」里的按键若冒泡上去会被再处理一遍
    let leaked = 0;
    const spy = () => {
      leaked += 1;
    };
    document.addEventListener("keydown", spy);
    await act(async () => {
      questionDom!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "a",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    document.removeEventListener("keydown", spy);
    expect(leaked).toBe(0);

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
