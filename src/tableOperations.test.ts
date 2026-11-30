// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { describe, expect, it } from "vitest";
import {
  autoFitColumnWidths,
  clearCellContent,
  clearCellStyle,
  moveColumn,
  moveRow,
  pasteCellsText,
  resetColumnWidths,
  selectedCellsText,
  setColumnAlign,
  isInTable,
} from "./tableOperations";

const SOURCE = `| 名称 | 数量 |
| --- | --- |
| 苹果 | 2 |
| 香蕉 | 3 |
`;

function makeEditor(content = SOURCE) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: [StarterKit, Markdown, TableKit],
    content,
    contentType: "markdown",
  });
  return {
    editor,
    destroy: () => {
      editor.destroy();
      element.remove();
    },
  };
}

function cellNodes(editor: Editor) {
  const out: {
    pos: number;
    colwidth: unknown;
    text: string;
    align: unknown;
  }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
      out.push({
        pos,
        colwidth: node.attrs.colwidth,
        text: node.textContent,
        align: node.attrs.align,
      });
    }
    return true;
  });
  return out;
}

/** Put the caret inside the given cell (0-based, document order). */
function selectCell(editor: Editor, index: number) {
  const cell = cellNodes(editor)[index];
  editor.commands.setTextSelection(cell.pos + 2);
  return cell.pos;
}

describe("表格操作", () => {
  it("识别光标是否在表格内", () => {
    const { editor, destroy } = makeEditor();
    selectCell(editor, 0);
    expect(isInTable(editor)).toBe(true);
    destroy();
    const plain = makeEditor("普通正文");
    plain.editor.commands.setTextSelection(1);
    expect(isInTable(plain.editor)).toBe(false);
    plain.destroy();
  });

  it("宽度自适应按内容设置列宽，重置后恢复均分", () => {
    const { editor, destroy } = makeEditor(
      `| 名称 | 说明 |\n| --- | --- |\n| 甲 | 这是一段明显更长的说明文字 |\n`,
    );
    selectCell(editor, 0);
    expect(autoFitColumnWidths(editor)).toBe(true);
    const widths = cellNodes(editor).map((cell) => cell.colwidth as number[]);
    expect(widths.every((width) => Array.isArray(width))).toBe(true);
    expect(widths[0][0]).not.toBe(widths[1][0]);
    expect(resetColumnWidths(editor)).toBe(true);
    expect(cellNodes(editor).every((cell) => cell.colwidth === null)).toBe(true);
    destroy();
  });

  it("宽度自适应提供窄/标准/宽三档，逐级变宽", () => {
    const { editor, destroy } = makeEditor();
    selectCell(editor, 0);
    const firstColumnWidth = () =>
      (cellNodes(editor)[0].colwidth as number[])[0];
    expect(autoFitColumnWidths(editor, "narrow")).toBe(true);
    const narrow = firstColumnWidth();
    autoFitColumnWidths(editor, "standard");
    const standard = firstColumnWidth();
    autoFitColumnWidths(editor, "wide");
    const wide = firstColumnWidth();
    expect(narrow).toBeLessThan(standard);
    expect(standard).toBeLessThan(wide);
    destroy();
  });

  it("清除单元格内容只清空当前单元格", () => {
    const { editor, destroy } = makeEditor();
    selectCell(editor, 2);
    expect(clearCellContent(editor)).toBe(true);
    const texts = cellNodes(editor).map((cell) => cell.text);
    expect(texts).toEqual(["名称", "数量", "", "2", "香蕉", "3"]);
    destroy();
  });

  it("清除单元格样式移除加粗等标记", () => {
    const { editor, destroy } = makeEditor();
    const pos = selectCell(editor, 2);
    editor.commands.setTextSelection({ from: pos + 2, to: pos + 4 });
    editor.commands.setBold();
    expect(JSON.stringify(editor.getJSON())).toContain("bold");
    expect(clearCellStyle(editor)).toBe(true);
    expect(JSON.stringify(editor.getJSON())).not.toContain("bold");
    expect(editor.getText()).toContain("苹果");
    destroy();
  });

  it("读取选中单元格文本并粘贴写入单元格", () => {
    const { editor, destroy } = makeEditor();
    selectCell(editor, 2);
    expect(selectedCellsText(editor)).toBe("苹果");
    expect(pasteCellsText(editor, "葡萄\t5\n西瓜\t6")).toBe(true);
    const texts = cellNodes(editor).map((cell) => cell.text);
    expect(texts).toEqual([
      "名称",
      "数量",
      "葡萄",
      "5",
      "西瓜",
      "6",
    ]);
    destroy();
  });

  it("列对齐只作用于当前列", () => {
    const { editor, destroy } = makeEditor();
    selectCell(editor, 0);
    expect(setColumnAlign(editor, "center")).toBe(true);
    expect(cellNodes(editor).map((cell) => cell.align)).toEqual([
      "center",
      null,
      "center",
      null,
      "center",
      null,
    ]);
    selectCell(editor, 1);
    expect(setColumnAlign(editor, "right")).toBe(true);
    expect(cellNodes(editor).map((cell) => cell.align)).toEqual([
      "center",
      "right",
      "center",
      "right",
      "center",
      "right",
    ]);
    destroy();
  });

  it("移动行和列会改变单元格顺序", () => {    const { editor, destroy } = makeEditor();
    selectCell(editor, 2);
    expect(moveRow(editor, 1)).toBe(true);
    expect(cellNodes(editor).map((cell) => cell.text)).toEqual([
      "名称",
      "数量",
      "香蕉",
      "3",
      "苹果",
      "2",
    ]);
    selectCell(editor, 0);
    expect(moveColumn(editor, 1)).toBe(true);
    expect(cellNodes(editor).map((cell) => cell.text)).toEqual([
      "数量",
      "名称",
      "3",
      "香蕉",
      "2",
      "苹果",
    ]);
    destroy();
  });
});

describe("非表格选区", () => {
  it("菜单动作全部安全返回，不抛异常也不改动文档", () => {
    const { editor, destroy } = makeEditor("正文段落，没有表格。\n");
    const before = editor.getHTML();
    expect(isInTable(editor)).toBe(false);
    expect(() => {
      expect(moveRow(editor, 1)).toBe(false);
      expect(moveColumn(editor, 1)).toBe(false);
      expect(resetColumnWidths(editor)).toBe(false);
      expect(autoFitColumnWidths(editor)).toBe(false);
      expect(setColumnAlign(editor, "right")).toBe(false);
      expect(clearCellContent(editor)).toBe(false);
      expect(clearCellStyle(editor)).toBe(false);
      expect(selectedCellsText(editor)).toBe("");
      expect(pasteCellsText(editor, "a\tb")).toBe(false);
    }).not.toThrow();
    expect(editor.getHTML()).toBe(before);
    destroy();
  });
});
