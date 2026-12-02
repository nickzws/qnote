// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { Highlight } from "./extensions/Highlight";
import { Underline } from "./extensions/Underline";
import { MemoryTape, countMemoryTapes } from "./extensions/MemoryTape";
import {
  buildSelectionMarkContextActions,
  countEditorHighlightAndUnderline,
} from "./editorContextActions";
import { renderQuestionDocHtml } from "./QABlock";
import { encodeMarkdownAsQNoteDocument } from "./qaDropbox";
import { canAutoConvertMdNote } from "./noteConversion";
import { decodeDocument } from "./model";

function createTestEditor(editable = true) {
  return new Editor({
    editable,
    extensions: [
      StarterKit.configure({ underline: false }),
      Highlight,
      Underline,
      MemoryTape,
    ],
    content: "<p>记忆胶带与高亮划线测试内容</p>",
  });
}

describe("editorContextActions & 问答胶带同步", () => {
  it("选区右键菜单在编辑态和锁定复习态均可贴/撕胶带与切换高亮/划线", () => {
    const editor = createTestEditor(false);
    editor.commands.setTextSelection({ from: 1, to: 5 });

    const actions = buildSelectionMarkContextActions(editor, {
      canHighlight: true,
    });
    expect(actions.map((a) => a.id)).toEqual([
      "tape-cover",
      "tape-transparent",
      "tape-cloze",
      "toggle-highlight",
      "toggle-underline",
    ]);

    actions.find((a) => a.id === "tape-cover")!.onSelect?.();
    expect(countMemoryTapes(editor)).toBe(1);

    const actionsAfterTape = buildSelectionMarkContextActions(editor, {
      canHighlight: true,
    });
    expect(actionsAfterTape.some((a) => a.id === "tape-clear")).toBe(true);
    actionsAfterTape.find((a) => a.id === "toggle-highlight")!.onSelect?.();
    actionsAfterTape.find((a) => a.id === "toggle-underline")!.onSelect?.();
    expect(countEditorHighlightAndUnderline(editor)).toEqual({
      highlightCount: 1,
      underlineCount: 1,
    });

    actionsAfterTape.find((a) => a.id === "tape-clear")!.onSelect?.();
    expect(countMemoryTapes(editor)).toBe(0);
    editor.destroy();
  });

  it("问答问题预览静态 HTML 完整保留记忆胶带属性与随机提示隐藏字符", () => {
    const html = renderQuestionDocHtml(
      {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "这是一段需要背诵的核心定义内容",
                marks: [
                  {
                    type: "memoryTape",
                    attrs: { mode: "cloze", color: "sage", seed: 19 },
                  },
                ],
              },
            ],
          },
        ],
      },
      "",
    );
    expect(html).toContain('data-memory-tape="cloze"');
    expect(html).toContain('data-tape-color="sage"');
    expect(html).toContain('class="qj-cloze-hide"');
  });

  it("Markdown 文本与普通 .md 笔记可无损转换为唯一 QNote .qn 格式", () => {
    const encoded = encodeMarkdownAsQNoteDocument(
      "# 基金复盘\n\n- **核心**：分散配置\n",
    );
    const decoded = decodeDocument(encoded);
    expect(decoded.format).toBe("qingji");
    expect(decoded.content.content?.[0]?.type).toBe("heading");

    expect(
      canAutoConvertMdNote({ path: "02-问答/1-工作.md", format: "md" }),
    ).toBe(true);
    expect(
      canAutoConvertMdNote({ path: "闪念/2026/2026-12/2026-12-01.md", format: "md" }),
    ).toBe(false);
    expect(
      canAutoConvertMdNote({ path: "Tasks/2026-12.md", format: "md" }),
    ).toBe(false);
    expect(
      canAutoConvertMdNote({ path: "02-问答/1-工作.qn", format: "qingji" }),
    ).toBe(false);
  });
});
