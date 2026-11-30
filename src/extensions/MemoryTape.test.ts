// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";

const memStorage = new Map<string, string>();
beforeEach(() => {
  memStorage.clear();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => memStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStorage.set(k, String(v));
      },
      removeItem: (k: string) => {
        memStorage.delete(k);
      },
      clear: () => {
        memStorage.clear();
      },
    },
  });
});
import {
  MemoryTape,
  buildClozeHintText,
  convertHighlightsAndBoldToTape,
  countMemoryTapes,
  nextTapePeek,
  setAllMemoryTapeColor,
  setAllMemoryTapesMode,
  updateTapeRange,
} from "./MemoryTape";
import { Highlight } from "./Highlight";
import { DEFAULT_TAPE_SETTINGS, loadTapeSettings, saveTapeSettings } from "../tapeSettings";

function tapeAttrs(editor: Editor): Record<string, unknown> | null {
  let found: Record<string, unknown> | null = null;
  editor.state.doc.descendants((node) => {
    if (!node.isText) return;
    const mark = node.marks.find((m) => m.type.name === "memoryTape");
    if (mark) found = mark.attrs as Record<string, unknown>;
  });
  return found;
}

function clickTape(editor: Editor, tape: HTMLElement) {
  const event = {
    target: tape,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  } as unknown as MouseEvent;
  editor.view.someProp("handleClick", (fn) => fn(editor.view, 1, event));
}

function makeEditor(mode: "cover" | "cloze" | "transparent" = "cover") {
  return new Editor({
    extensions: [StarterKit, Highlight, MemoryTape],
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "前文 " },
            {
              type: "text",
              marks: [
                { type: "memoryTape", attrs: { mode, color: "cream", seed: 7 } },
              ],
              text: "城市更新的下半场",
            },
            { type: "text", text: " 后文" },
          ],
        },
      ],
    },
  });
}

describe("记忆胶带 cloze 提示", () => {
  it("保留标点与首字，并稳定复现", () => {
    const text = "城市更新，从拆到留。";
    const hint = buildClozeHintText(text, 11);
    expect(hint[0]).toBe("城");
    expect(hint).toContain("，");
    expect(hint).toContain("。");
    expect(buildClozeHintText(text, 11)).toBe(hint);
    expect(hint.length).toBe(Array.from(text).length);
  });
});

describe("单击阶段循环", () => {
  it("两态模式在空与全透之间切换", () => {
    expect(nextTapePeek("", "toggle")).toBe("full");
    expect(nextTapePeek("full", "toggle")).toBe("");
  });

  it("三阶模式按 提示 → 全透 → 盖回 循环", () => {
    expect(nextTapePeek("", "ladder")).toBe("cloze");
    expect(nextTapePeek("cloze", "ladder")).toBe("full");
    expect(nextTapePeek("full", "ladder")).toBe("");
  });
});

describe("胶带属性操作", () => {
  it("统计连续胶带数量", () => {
    const editor = makeEditor();
    expect(countMemoryTapes(editor)).toBe(1);
    editor.destroy();
  });

  it("批量切换状态时保留配色", () => {
    const editor = makeEditor();
    setAllMemoryTapeColor(editor, "sage");
    setAllMemoryTapesMode(editor, "cloze");
    const attrs = tapeAttrs(editor);
    expect(attrs?.mode).toBe("cloze");
    expect(attrs?.color).toBe("sage");
    editor.destroy();
  });

  it("按范围更新颜色与状态", () => {
    const editor = makeEditor();
    let from = 0;
    let to = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.marks.some((m) => m.type.name === "memoryTape")) {
        if (!from) from = pos;
        to = pos + node.nodeSize;
      }
    });
    updateTapeRange(editor, from, to, { color: "pink", mode: "transparent" });
    const attrs = tapeAttrs(editor);
    expect(attrs?.color).toBe("pink");
    expect(attrs?.mode).toBe("transparent");
    editor.destroy();
  });

  it("智能挖空只处理高亮与加粗", () => {
    const editor = new Editor({
      extensions: [StarterKit, Highlight, MemoryTape],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                marks: [{ type: "highlight", attrs: { color: "#FEF0C7" } }],
                text: "重点",
              },
              { type: "text", text: "普通" },
            ],
          },
        ],
      },
    });
    expect(convertHighlightsAndBoldToTape(editor)).toBe(1);
    expect(countMemoryTapes(editor)).toBe(1);
    editor.destroy();
  });

  it("单击按两态设置切换偷看状态", () => {
    window.localStorage.clear();
    saveTapeSettings({ click: "toggle" });
    const editor = makeEditor();
    const tape = editor.view.dom.querySelector(".qj-memory-tape") as HTMLElement;
    clickTape(editor, tape);
    expect(tape.getAttribute("data-tape-peek")).toBe("full");
    clickTape(editor, tape);
    expect(tape.getAttribute("data-tape-peek")).toBeNull();
    editor.destroy();
  });

  it("单击按三阶设置循环 提示 → 全透 → 盖回", () => {
    window.localStorage.clear();
    saveTapeSettings({ click: "ladder" });
    const editor = makeEditor();
    const tape = editor.view.dom.querySelector(".qj-memory-tape") as HTMLElement;
    clickTape(editor, tape);
    expect(tape.getAttribute("data-tape-peek")).toBe("cloze");
    clickTape(editor, tape);
    expect(tape.getAttribute("data-tape-peek")).toBe("full");
    clickTape(editor, tape);
    expect(tape.getAttribute("data-tape-peek")).toBeNull();
    editor.destroy();
  });

  it("全盖会清掉临时偷看", () => {
    const editor = makeEditor();
    const tape = editor.view.dom.querySelector(".qj-memory-tape") as HTMLElement;
    tape.setAttribute("data-tape-peek", "full");
    setAllMemoryTapesMode(editor, "cover");
    expect(tape.getAttribute("data-tape-peek")).toBeNull();
    editor.destroy();
  });

  it("cloze 模式通过字符级内联装饰遮盖部分字符，并保留首字与提示字", () => {
    const editor = makeEditor("cloze");
    const tape = editor.view.dom.querySelector(".qj-memory-tape") as HTMLElement;
    const hiddenRuns = tape.querySelectorAll(".qj-cloze-hide");
    expect(hiddenRuns.length).toBeGreaterThan(0);
    // 被隐藏字符数小于总字符数（首字与约 28% 锚点字保持露出）
    const hiddenText = Array.from(hiddenRuns)
      .map((el) => el.textContent || "")
      .join("");
    expect(hiddenText.length).toBeGreaterThan(0);
    expect(hiddenText.length).toBeLessThan((tape.textContent || "").length);
    expect(tape.getAttribute("data-tape-color")).toBe("cream");
    editor.destroy();
  });
});

describe("胶带设置持久化", () => {
  it("默认值为悬停透明 + 两态切换", () => {
    window.localStorage.clear();
    expect(loadTapeSettings()).toEqual(DEFAULT_TAPE_SETTINGS);
  });

  it("写入后可以读回", () => {
    saveTapeSettings({ hover: "off", click: "ladder" });
    const saved = loadTapeSettings();
    expect(saved.hover).toBe("off");
    expect(saved.click).toBe("ladder");
  });
});
