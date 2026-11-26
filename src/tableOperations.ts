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
const MIN_COL_WIDTH = 76;
const MAX_COL_WIDTH = 800;
const CELL_PADDING = 28;
const WIDTH_SAFETY = 10;

/** Extra breathing room per column for each auto-fit preset. */
export type FitWidth = "narrow" | "standard" | "wide";
const FIT_PADDING: Record<FitWidth, number> = {
  narrow: 0,
  standard: 24,
  wide: 64,
};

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

function tableRect(editor: Editor) {
  return selectedRect(editor.state);
}

/** Every cell inside the current (rectangular) selection, positions in the doc. */
function selectedCells(editor: Editor): {
  rect: ReturnType<typeof tableRect>;
  cells: TableCellTarget[];
} {
  const rect = tableRect(editor);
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
  const { table, tableStart } = tableRect(editor);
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
  const { table, tableStart, map } = tableRect(editor);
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

  const extra = FIT_PADDING[fit];
  for (let col = 0; col < widths.length; col++) {
    widths[col] = Math.min(
      MAX_COL_WIDTH,
      Math.max(MIN_COL_WIDTH, Math.ceil(widths[col]) + WIDTH_SAFETY + extra),
    );
  }

  // Only squeeze the columns that still have room above the minimum width, so
  // narrow columns keep their content width instead of wrapping needlessly.
  const available = Math.max(
    320,
    (editor.view.dom as HTMLElement).clientWidth - 8,
  );
  const total = widths.reduce((sum, w) => sum + w, 0);
  if (total > available) {
    const shrinkable = widths.reduce(
      (sum, w) => sum + Math.max(0, w - MIN_COL_WIDTH),
      0,
    );
    if (shrinkable > 0) {
      const factor = Math.max(0, 1 - (total - available) / shrinkable);
      for (let col = 0; col < widths.length; col++) {
        widths[col] = Math.max(
          MIN_COL_WIDTH,
          MIN_COL_WIDTH + (widths[col] - MIN_COL_WIDTH) * factor,
        );
      }
    }
  }

  const tr = editor.state.tr;
  eachCellPos(table, tableStart, (pos, cell, col) => {
    const span = cell.attrs?.colspan || 1;
    const colwidth: number[] = [];
    for (let i = 0; i < span && col + i < widths.length; i++) {
      colwidth.push(Math.max(MIN_COL_WIDTH, Math.round(widths[col + i])));
    }
    tr.setNodeMarkup(pos, undefined, { ...cell.attrs, colwidth });
  });
  if (!tr.docChanged) return false;
  editor.view.dispatch(tr);
  return true;
}

export type ColumnAlign = "left" | "center" | "right";

/** Apply horizontal alignment to every cell in the selected column(s). */
export function setColumnAlign(editor: Editor, align: ColumnAlign): boolean {
  const { table, tableStart, left, right } = tableRect(editor);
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
  const { cells } = selectedCells(editor);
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
  const { cells } = selectedCells(editor);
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
  const { rect } = selectedCells(editor);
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
