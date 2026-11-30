// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { MemoryTape } from "../extensions/MemoryTape";
import { TapeToolbar } from "./TapeToolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeEditor(mode: "cover" | "cloze" | "transparent" = "cover") {
  return new Editor({
    extensions: [StarterKit, MemoryTape],
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              marks: [{ type: "memoryTape", attrs: { mode, color: "cream", seed: 7 } }],
              text: "城市更新的下半场",
            },
          ],
        },
      ],
    },
  });
}

function tapeMode(editor: Editor): string | undefined {
  let mode: string | undefined;
  editor.state.doc.descendants((node) => {
    if (!node.isText) return;
    const mark = node.marks.find((m) => m.type.name === "memoryTape");
    if (mark) mode = mark.attrs.mode as string;
  });
  return mode;
}

describe("TapeToolbar 总控", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("全遮 / 全透 / 全随机 切换所有胶带", async () => {
    const editor = makeEditor();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(<TapeToolbar editor={editor} count={1} />);
    });

    const clickByText = async (label: string) => {
      const button = Array.from(document.querySelectorAll("button")).find(
        (el) => el.textContent?.trim() === label || el.textContent?.includes(label),
      );
      expect(button).toBeTruthy();
      await act(async () => {
        button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    };

    // 先点开「遮盖」浮层
    await clickByText("遮盖");

    await clickByText("部分遮盖");
    expect(tapeMode(editor)).toBe("cloze");

    await clickByText("全透明");
    expect(tapeMode(editor)).toBe("transparent");

    await clickByText("全遮");
    expect(tapeMode(editor)).toBe("cover");

    await act(async () => {
      root.unmount();
    });
    editor.destroy();
  });

  it("没有胶带时不渲染总控按钮", async () => {
    const editor = makeEditor();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<TapeToolbar editor={editor} count={0} showDig={false} />);
    });
    expect(host.textContent?.trim()).toBe("");
    await act(async () => {
      root.unmount();
    });
    editor.destroy();
  });
});
