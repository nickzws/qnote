import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  CellSelection,
  findTable,
  moveTableColumn,
  moveTableRow,
  selectedRect,
} from "@tiptap/pm/tables";

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const MIN_COL_WIDTH = 60;
const PROTECT_COL_WIDTH = 116;
const MAX_COL_WIDTH = 800;
const CELL_PADDING = 24;
const WIDTH_SAFETY = 8;

/** Extra breathing room per column for each auto-fit preset. */
export type FitWidth = "narrow" | "standard" | "wide";
const FIT_PADDING: Record<FitWidth, number> = {
  narrow: 0,
  standard: 20,
  wide: 52,
};

/**
 * 智能分配表格列宽：
 * 1. 总宽未超出容器时，在可用空间内按需分配留白（优先给内容较宽的列，不让日期/短列虚胖）；
 * 2. 总宽超出容器时，优先保护短列（≤116px）保持单行不换行，只按比例收缩宽列，最大程度避免孤字换行。
 */
export function distributeSmartColumnWidths(
  naturalWidths: number[],
  available: number,
  fit: FitWidth,
): number[] {
  const n = naturalWidths.length;
  if (n === 0) return [];
  const base = naturalWidths.map((w) =>
    Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, Math.ceil(w) + WIDTH_SAFETY)),
  );
  const naturalTotal = base.reduce((sum, w) => sum + w, 0);

  if (naturalTotal <= available) {
    const spare = available - naturalTotal;
    const desiredExtra = Math.min(spare, n * FIT_PADDING[fit]);
    if (desiredExtra > 0) {
      const weightSum = base.reduce((sum, w) => sum + w, 0) || 1;
      for (let i = 0; i < n; i++) {
        base[i] = Math.min(
          MAX_COL_WIDTH,
          base[i] + desiredExtra * (base[i] / weightSum),
        );
      }
    }
    return base.map((w) => Math.max(MIN_COL_WIDTH, Math.round(w)));
  }

  // 超出容器宽度时：先保护短列（≤ PROTECT_COL_WIDTH），只压缩宽列超出部分
  const excess = naturalTotal - available;
  const wideShrinkable = base.reduce(
    (sum, w) => sum + Math.max(0, w - PROTECT_COL_WIDTH),
    0,
  );
  if (wideShrinkable >= excess && wideShrinkable > 0) {
    const factor = 1 - excess / wideShrinkable;
    for (let i = 0; i < n; i++) {
      if (base[i] > PROTECT_COL_WIDTH) {
        base[i] = PROTECT_COL_WIDTH + (base[i] - PROTECT_COL_WIDTH) * factor;
      }
    }
  } else {
    const shrinkable = base.reduce(
      (sum, w) => sum + Math.max(0, w - MIN_COL_WIDTH),
      0,
    );
    if (shrinkable > 0) {
      const factor = Math.max(0, 1 - excess / shrinkable);
      for (let i = 0; i < n; i++) {
        base[i] = Math.max(
          MIN_COL_WIDTH,
          MIN_COL_WIDTH + (base[i] - MIN_COL_WIDTH) * factor,
        );
      }
    }
  }
  return base.map((w) => Math.max(MIN_COL_WIDTH, Math.round(w)));
}

function textWidth(text: string): number {
  let px = 0;
  for (const ch of text) px += CJK.test(ch) ? 16 : 8.2;
  return px;
}

/** The table containing the current selection, if any. */
export function activeTable(editor: Editor) {
  if (!editor || editor.isDestroyed) return null;
  try {
    return findTable(editor.state.selection.$from);
  } catch {
    return null;
  }
}

export function isInTable(editor: Editor): boolean {
  return !!activeTable(editor);
}

type TableCellTarget = { pos: number; row: number; col: number };

type TableRect = ReturnType<typeof selectedRect>;

/**
 * `selectedRect` throws a RangeError when the selection is outside a table.
 * Menu actions can be triggered after the selection moved, so every caller
 * must be able to bail out safely instead of throwing inside an event handler.
 */
function tableRect(editor: Editor): TableRect | null {
  if (!editor || editor.isDestroyed) return null;
  try {
    return selectedRect(editor.state);
  } catch {
    return null;
  }
}

/** Every cell inside the current (rectangular) selection, positions in the doc. */
function selectedCells(editor: Editor): {
  rect: TableRect;
  cells: TableCellTarget[];
} | null {
  const rect = tableRect(editor);
  if (!rect) return null;
  const seen = new Set<number>();
  const cells: TableCellTarget[] = [];
  for (let row = rect.top; row < rect.bottom; row++) {
    for (let col = rect.left; col < rect.right; col++) {
      const offset = rect.map.positionAt(row, col, rect.table);
      const pos = rect.tableStart + offset;
      if (seen.has(pos)) continue;
      seen.add(pos);
      cells.push({ pos, row, col });
    }
  }
  return { rect, cells };
}

function cellAt(editor: Editor, pos: number) {
  const node = editor.state.doc.nodeAt(pos);
  if (!node) return null;
  return node.type.spec.tableRole === "cell" ||
    node.type.spec.tableRole === "header_cell"
    ? node
    : null;
}

/** Move the row(s) of the current selection up or down. */
export function moveRow(editor: Editor, direction: -1 | 1): boolean {
  const rect = tableRect(editor);
  if (!rect) return false;
  const to = rect.top + direction;
  if (to < 0 || to >= rect.map.height) return false;
  return moveTableRow({ from: rect.top, to, select: true })(
    editor.state,
    (tr) => editor.view.dispatch(tr),
  );
}

/** Move the column(s) of the current selection left or right. */
export function moveColumn(editor: Editor, direction: -1 | 1): boolean {
  const rect = tableRect(editor);
  if (!rect) return false;
  const to = rect.left + direction;
  if (to < 0 || to >= rect.map.width) return false;
  return moveTableColumn({ from: rect.left, to, select: true })(
    editor.state,
    (tr) => editor.view.dispatch(tr),
  );
}

function eachCellPos(
  table: ProseMirrorNode,
  tableStart: number,
  visit: (pos: number, cell: ProseMirrorNode, col: number) => void,
) {
  let rowOffset = 0;
  table.forEach((row) => {
    let cellOffset = rowOffset + 1;
    let col = 0;
    row.forEach((cell) => {
      visit(tableStart + cellOffset, cell, col);
      cellOffset += cell.nodeSize;
      col += cell.attrs?.colspan || 1;
    });
    rowOffset += row.nodeSize;
  });
}

/** Remove every explicitly set column width from the table. */
export function resetColumnWidths(editor: Editor): boolean {
  const rect = tableRect(editor);
  if (!rect) return false;
  const { table, tableStart } = rect;
  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell) => {
    if (cell.attrs.colwidth == null) return;
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth: null });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/**
 * Measure each column with the real rendered font by letting the browser lay
 * the table out at its natural width for one synchronous frame.
 */
function measureRenderedWidths(editor: Editor, tableStart: number) {
  const node = editor.view.nodeDOM(tableStart - 1) as HTMLElement | null;
  const tableEl =
    node?.tagName === "TABLE"
      ? node
      : (node?.querySelector("table") as HTMLTableElement | null);
  if (!tableEl) return null;
  const cols = Array.from(tableEl.querySelectorAll("col"));
  const previous = {
    width: tableEl.style.width,
    layout: tableEl.style.tableLayout,
    cols: cols.map((col) => col.style.width),
  };
  tableEl.classList.add("qj-table-measuring");
  tableEl.style.width = "max-content";
  tableEl.style.tableLayout = "auto";
  cols.forEach((col) => (col.style.width = ""));

  const widths: number[] = [];
  tableEl.querySelectorAll("tr").forEach((row) => {
    let col = 0;
    row.querySelectorAll(":scope > th, :scope > td").forEach((cell) => {
      const span = Number(cell.getAttribute("colspan") || 1);
      const rect = cell.getBoundingClientRect();
      const width = rect.width;
      if (span === 1) {
        widths[col] = Math.max(widths[col] ?? 0, width);
      } else {
        for (let i = 0; i < span; i++) {
          widths[col + i] = Math.max(widths[col + i] ?? 0, width / span);
        }
      }
      col += span;
    });
  });

  tableEl.classList.remove("qj-table-measuring");
  tableEl.style.width = previous.width;
  tableEl.style.tableLayout = previous.layout;
  cols.forEach((col, index) => {
    col.style.width = previous.cols[index] ?? "";
  });
  return widths.some((width) => width > 0) ? widths : null;
}

/** Size each column to its content, then fit the table inside the editor. */
export function autoFitColumnWidths(
  editor: Editor,
  fit: FitWidth = "standard",
): boolean {
  const rect = tableRect(editor);
  if (!rect) return false;
  const { table, tableStart, map } = rect;
  const measured = measureRenderedWidths(editor, tableStart);
  const widths = new Array(map.width).fill(MIN_COL_WIDTH);

  if (measured) {
    for (let col = 0; col < Math.min(measured.length, widths.length); col++) {
      widths[col] = measured[col];
    }
  } else {
    eachCellPos(table, tableStart, (_pos, cell, col) => {
      const span = cell.attrs?.colspan || 1;
      const needed = Math.max(
        MIN_COL_WIDTH,
        textWidth(cell.textContent) + CELL_PADDING,
      );
      const perColumn = Math.ceil(needed / span);
      for (let i = 0; i < span && col + i < widths.length; i++) {
        widths[col + i] = Math.max(widths[col + i], perColumn);
      }
    });
  }

  const available = Math.max(
    320,
    (editor.view.dom as HTMLElement).clientWidth - 8,
  );
  const finalWidths = distributeSmartColumnWidths(widths, available, fit);

  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell, col) => {
    const span = cell.attrs?.colspan || 1;
    const colwidth: number[] = [];
    for (let i = 0; i < span && col + i < finalWidths.length; i++) {
      colwidth.push(Math.max(MIN_COL_WIDTH, Math.round(finalWidths[col + i])));
    }
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

function getTableInfoAtPos(editor: Editor, tablePos: number) {
  if (!editor || editor.isDestroyed) return null;
  const table = editor.state.doc.nodeAt(tablePos);
  if (!table || table.type.name !== "table") return null;
  let colCount = 0;
  table.forEach((row) => {
    let cols = 0;
    row.forEach((cell) => {
      cols += cell.attrs?.colspan || 1;
    });
    colCount = Math.max(colCount, cols);
  });
  return { table, tableStart: tablePos + 1, colCount: Math.max(1, colCount) };
}

/** 按指定表格节点位置自适应所有列宽（用于块操作菜单「表格设置」） */
export function autoFitTableAtPos(
  editor: Editor,
  tablePos: number,
  fit: FitWidth = "standard",
): boolean {
  const info = getTableInfoAtPos(editor, tablePos);
  if (!info) return false;
  const { table, tableStart, colCount } = info;
  const measured = measureRenderedWidths(editor, tableStart);
  const widths = new Array(colCount).fill(MIN_COL_WIDTH);
  if (measured) {
    for (let col = 0; col < Math.min(measured.length, widths.length); col++) {
      widths[col] = measured[col];
    }
  } else {
    eachCellPos(table, tableStart, (_pos, cell, col) => {
      const span = cell.attrs?.colspan || 1;
      const needed = Math.max(
        MIN_COL_WIDTH,
        textWidth(cell.textContent) + CELL_PADDING,
      );
      const perColumn = Math.ceil(needed / span);
      for (let i = 0; i < span && col + i < widths.length; i++) {
        widths[col + i] = Math.max(widths[col + i], perColumn);
      }
    });
  }
  const available = Math.max(
    320,
    (editor.view.dom as HTMLElement).clientWidth - 8,
  );
  const finalWidths = distributeSmartColumnWidths(widths, available, fit);
  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell, col) => {
    const span = cell.attrs?.colspan || 1;
    const colwidth: number[] = [];
    for (let i = 0; i < span && col + i < finalWidths.length; i++) {
      colwidth.push(finalWidths[col + i]);
    }
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 双击列分隔线时：仅自适应这一列的宽度，其余列保持当前宽度 */
export function autoFitSingleColumn(
  editor: Editor,
  tablePos: number,
  colIndex: number,
): boolean {
  const info = getTableInfoAtPos(editor, tablePos);
  if (!info || colIndex < 0 || colIndex >= info.colCount) return false;
  const { table, tableStart, colCount } = info;
  const measured = measureRenderedWidths(editor, tableStart);

  // 读取当前渲染的各列宽度，以便只改目标列、不动其他列
  const currentWidths = new Array<number>(colCount).fill(MIN_COL_WIDTH);
  const node = editor.view.nodeDOM(tablePos) as HTMLElement | null;
  const tableEl =
    node?.tagName === "TABLE"
      ? node
      : (node?.querySelector("table") as HTMLTableElement | null);
  if (tableEl) {
    const firstRow = tableEl.querySelector("tr");
    if (firstRow) {
      let c = 0;
      firstRow.querySelectorAll(":scope > th, :scope > td").forEach((cell) => {
        const span = Number(cell.getAttribute("colspan") || 1);
        const w = Math.max(MIN_COL_WIDTH, Math.round(cell.getBoundingClientRect().width));
        for (let i = 0; i < span && c + i < colCount; i++) {
          currentWidths[c + i] = Math.round(w / span);
        }
        c += span;
      });
    }
  }

  let targetWidth = MIN_COL_WIDTH;
  if (measured && measured[colIndex] > 0) {
    targetWidth = Math.min(
      MAX_COL_WIDTH,
      Math.max(MIN_COL_WIDTH, Math.ceil(measured[colIndex]) + WIDTH_SAFETY),
    );
  } else {
    eachCellPos(table, tableStart, (_pos, cell, col) => {
      const span = cell.attrs?.colspan || 1;
      if (col <= colIndex && col + span > colIndex) {
        const needed = Math.ceil((textWidth(cell.textContent) + CELL_PADDING) / span);
        targetWidth = Math.min(
          MAX_COL_WIDTH,
          Math.max(targetWidth, needed + WIDTH_SAFETY),
        );
      }
    });
  }
  currentWidths[colIndex] = targetWidth;

  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell, col) => {
    const span = cell.attrs?.colspan || 1;
    const prevColwidth = Array.isArray(cell.attrs?.colwidth)
      ? (cell.attrs.colwidth as (number | null)[])
      : [];
    const colwidth: number[] = [];
    for (let i = 0; i < span && col + i < colCount; i++) {
      if (col + i === colIndex) {
        colwidth.push(targetWidth);
      } else {
        colwidth.push(
          Math.max(
            MIN_COL_WIDTH,
            Math.round(prevColwidth[i] || currentWidths[col + i]),
          ),
        );
      }
    }
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 平均分配整张表的列宽以铺满正文宽度 */
export function distributeTableColumnsEvenly(
  editor: Editor,
  tablePos: number,
): boolean {
  const info = getTableInfoAtPos(editor, tablePos);
  if (!info) return false;
  const { table, tableStart, colCount } = info;
  const available = Math.max(
    320,
    (editor.view.dom as HTMLElement).clientWidth - 8,
  );
  const each = Math.max(MIN_COL_WIDTH, Math.floor(available / colCount));
  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell) => {
    const span = cell.attrs?.colspan || 1;
    const colwidth = new Array<number>(span).fill(each);
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 清除整张表的手动列宽设置 */
export function resetTableColumnWidthsAtPos(
  editor: Editor,
  tablePos: number,
): boolean {
  const info = getTableInfoAtPos(editor, tablePos);
  if (!info) return false;
  const { table, tableStart } = info;
  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell) => {
    if (cell.attrs.colwidth == null) return;
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth: null });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** 对整张表所有单元格统一设置水平对齐方式 */
export function setTableAllAlign(
  editor: Editor,
  tablePos: number,
  align: ColumnAlign,
): boolean {
  const info = getTableInfoAtPos(editor, tablePos);
  if (!info) return false;
  const { table, tableStart } = info;
  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell) => {
    if (cell.attrs.align === align) return;
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

export type ColumnAlign = "left" | "center" | "right";

/** Apply horizontal alignment to every cell in the selected column(s). */
export function setColumnAlign(editor: Editor, align: ColumnAlign): boolean {
  const rect = tableRect(editor);
  if (!rect) return false;
  const { table, tableStart, left, right } = rect;
  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell, col) => {
    const span = cell.attrs?.colspan || 1;
    if (col >= right || col + span <= left) return;
    if (cell.attrs.align === align) return;
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** Replace each selected cell's content with a single empty paragraph. */
export function clearCellContent(editor: Editor): boolean {
  const selection = selectedCells(editor);
  if (!selection) return false;
  const { cells } = selection;
  const paragraph = editor.state.schema.nodes.paragraph;
  if (!paragraph) return false;
  const tr = editor.state.tr;
  cells
    .slice()
    .sort((a, b) => b.pos - a.pos)
    .forEach(({ pos }) => {
      const cell = cellAt(editor, pos);
      if (!cell) return;
      tr.replaceWith(pos + 1, pos + cell.nodeSize - 1, paragraph.create());
    });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

/** Strip marks, alignment and indentation inside the selected cells. */
export function clearCellStyle(editor: Editor): boolean {
  const selection = selectedCells(editor);
  if (!selection) return false;
  const { cells } = selection;
  const tr = editor.state.tr;
  cells.forEach(({ pos }) => {
    const cell = cellAt(editor, pos);
    if (!cell) return;
    tr.removeMark(pos + 1, pos + cell.nodeSize - 1);
    if (cell.attrs.align) {
      tr.setNodeMarkup(pos, undefined, { ...cell.attrs, align: null });
    }
    cell.descendants((child, offset) => {
      if (child.type.name !== "paragraph" && child.type.name !== "heading")
        return true;
      const next = { ...child.attrs };
      let changed = false;
      if (next.textAlign) {
        next.textAlign = null;
        changed = true;
      }
      if (next.indent) {
        next.indent = 0;
        changed = true;
      }
      if (changed) tr.setNodeMarkup(pos + 1 + offset, undefined, next);
      return true;
    });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

function textGrid(table: ProseMirrorNode): string[][] {
  const rows: string[][] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      const span = cell.attrs?.colspan || 1;
      cells.push(cell.textContent.replace(/\s+/g, " ").trim());
      for (let i = 1; i < span; i++) cells.push("");
    });
    rows.push(cells);
  });
  return rows;
}

/** Text (TSV when several cells are selected) for the current selection. */
export function selectedCellsText(editor: Editor): string {
  const selection = selectedCells(editor);
  if (!selection) return "";
  const { rect } = selection;
  const grid = textGrid(rect.table);
  if (!(editor.state.selection instanceof CellSelection)) {
    return grid[rect.top]?.[rect.left] ?? "";
  }
  const lines: string[] = [];
  for (let row = rect.top; row < rect.bottom; row++) {
    const line: string[] = [];
    for (let col = rect.left; col < rect.right; col++) {
      line.push(grid[row]?.[col] ?? "");
    }
    lines.push(line.join("\t"));
  }
  return lines.join("\n");
}

/** Fill cells from a plain-text / TSV clipboard payload, starting at the cursor. */
export function pasteCellsText(editor: Editor, text: string): boolean {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (!normalized) return false;
  const rows = normalized
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((row, index, all) => {
      const isTrailingEmpty =
        index === all.length - 1 && row.length === 1 && row[0] === "";
      return !isTrailingEmpty;
    });
  if (!rows.length) return false;

  const rect = tableRect(editor);
  if (!rect) return false;
  const schema = editor.state.schema;
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return false;

  const targets: { pos: number; size: number; value: string }[] = [];
  for (let row = 0; row < rows.length; row++) {
    for (let col = 0; col < rows[row].length; col++) {
      const targetRow = rect.top + row;
      const targetCol = rect.left + col;
      if (targetRow >= rect.map.height || targetCol >= rect.map.width) continue;
      const offset = rect.map.positionAt(targetRow, targetCol, rect.table);
      const pos = rect.tableStart + offset;
      const cell = cellAt(editor, pos);
      if (!cell) continue;
      targets.push({ pos, size: cell.nodeSize, value: rows[row][col] });
    }
  }
  if (!targets.length) return false;

  const tr = editor.state.tr;
  targets
    .sort((a, b) => b.pos - a.pos)
    .forEach(({ pos, size, value }) => {
      const blocks = value
        .split("\n")
        .map((line) =>
          line
            ? paragraph.create(null, schema.text(line))
            : paragraph.create(),
        );
      tr.replaceWith(pos + 1, pos + size - 1, blocks.length ? blocks : [paragraph.create()]);
    });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}
