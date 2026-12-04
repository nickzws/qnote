import { Fragment, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import {
  distributeSmartColumnWidths,
  type FitWidth,
} from "./tableOperations";
import { stripCodeBlockWrapperBrackets } from "./extensions/QNoteCodeBlock";

/**
 * 一键整理文档的纯规则实现：只处理结构与空白，不调用 AI。
 * 返回新的文档与每条规则的修改计数，供预览面板展示。
 */

export type PolishRuleId =
  | "tableFit"
  | "trailingSpaces"
  | "emptyParagraphs"
  | "blockSpacing"
  | "zeroWidth"
  | "taskSpaces"
  | "listSpaces"
  | "tabs"
  | "cellSpaces"
  | "codeBlockBrackets"
  | "collapseSpaces"
  | "punctuation"
  | "cjkSpacing"
  | "tableCleanup"
  | "headingLevels"
  | "orderedRenumber"
  | "sortTasks"
  | "removeBlockEmptyLines";

/** 默认开启的安全规则；其余为可选规则，默认关闭。 */
export const SAFE_RULE_IDS: PolishRuleId[] = [
  "tableFit",
  "trailingSpaces",
  "emptyParagraphs",
  "blockSpacing",
  "zeroWidth",
  "taskSpaces",
  "listSpaces",
  "tabs",
  "cellSpaces",
  "codeBlockBrackets",
];

export type PolishCounts = Partial<Record<PolishRuleId, number>>;

export type PolishRuleMeta = {
  id: PolishRuleId;
  label: string;
  desc: string;
  /** 需要用户谨慎操作的规则（UI 展示红色警示标识） */
  caution?: boolean;
};

export const POLISH_RULES: PolishRuleMeta[] = [
  {
    id: "tableFit",
    label: "表格宽度自适应",
    desc: "按内容重新分配列宽，并收进正文宽度",
  },
  {
    id: "trailingSpaces",
    label: "行尾多余空格",
    desc: "清理段末、标题末多余的空格与制表符",
  },
  {
    id: "emptyParagraphs",
    label: "连续空行与空段落",
    desc: "合并连续空行，去掉开头和结尾的空白段",
  },
  {
    id: "blockSpacing",
    label: "标题 / 表格 / 图片前后空行",
    desc: "缺少呼吸感的位置补一个空行，不重复堆叠",
  },
  {
    id: "removeBlockEmptyLines",
    label: "删除块与块之间空行",
    desc: "移除正文、标题、引用、表格、代码块等块之间的所有空段落",
    caution: true,
  },
  {
    id: "zeroWidth",
    label: "零宽字符与软连字符",
    desc: "清除复制粘贴带进来的不可见字符",
  },
  {
    id: "taskSpaces",
    label: "任务项首尾空格",
    desc: "让复选框和任务文字重新对齐",
  },
  {
    id: "listSpaces",
    label: "列表项首尾空格",
    desc: "统一列表文字的起止位置",
  },
  {
    id: "tabs",
    label: "制表符与不间断空格",
    desc: "Tab 转两个空格，不间断空格转普通空格",
  },
  {
    id: "cellSpaces",
    label: "表格单元格首尾空格",
    desc: "单元格内容与边框保持均匀留白",
  },
  {
    id: "codeBlockBrackets",
    label: "代码块首尾中括号行",
    desc: "去掉非 JSON 代码块首行「[」与末行「]」及对应行",
  },
  {
    id: "collapseSpaces",
    label: "合并连续空格",
    desc: "普通段落里 2 个以上空格压成 1 个，代码与链接不处理",
  },
  {
    id: "punctuation",
    label: "中文标点全角化",
    desc: "中文语境下的 , . ; : ! ? 转为，。；：！？",
  },
  {
    id: "cjkSpacing",
    label: "中英文之间补空格",
    desc: "中文与英文、数字相邻时补一个空格，代码与链接不处理",
  },
  {
    id: "tableCleanup",
    label: "清理空行空列 / 数字列右对齐",
    desc: "删除整行整列都为空的数据，数字列改为右对齐",
  },
  {
    id: "headingLevels",
    label: "标题层级不跳级",
    desc: "H1 直接跳到 H3 时自动补成 H2，只升不降",
  },
  {
    id: "orderedRenumber",
    label: "有序列表重新编号",
    desc: "把手动断开的编号重置为从 1 开始",
  },
  {
    id: "sortTasks",
    label: "已完成任务移到末尾",
    desc: "同一任务清单内，勾选的任务排到未完成任务之后",
  },
];

export type ColumnAlign = "left" | "center" | "right";

export type PolishSettings = {
  rules: PolishRuleId[];
  tableFit: FitWidth;
  defaultColumnAlign: ColumnAlign;
};

const RULES_KEY = "qingji.polish.rules";
const RULES_KNOWN_KEY = "qingji.polish.known-rules.v1";
const FIT_KEY = "qingji.polish.tableFit";
const ALIGN_KEY = "qingji.polish.defaultColumnAlign";

export function loadPolishSettings(): PolishSettings {
  const defaults: PolishSettings = {
    rules: [...SAFE_RULE_IDS],
    tableFit: "standard",
    defaultColumnAlign: "left",
  };
  try {
    const rawRules = localStorage.getItem(RULES_KEY);
    const rawFit = localStorage.getItem(FIT_KEY);
    const rawAlign = localStorage.getItem(ALIGN_KEY);
    const valid = new Set(POLISH_RULES.map((rule) => rule.id));
    let rules = rawRules
      ? (JSON.parse(rawRules) as unknown[]).filter(
          (id): id is PolishRuleId => typeof id === "string" && valid.has(id as PolishRuleId),
        )
      : defaults.rules;
    // 为老用户自动补入版本新增的安全默认规则（如 codeBlockBrackets），避免旧 localStorage 永久屏蔽新规则
    if (rawRules) {
      const rawKnown = localStorage.getItem(RULES_KNOWN_KEY);
      const known = new Set<string>(
        rawKnown ? (JSON.parse(rawKnown) as string[]) : [],
      );
      const newlyAddedSafe = SAFE_RULE_IDS.filter(
        (id) => !known.has(id) && !rules.includes(id),
      );
      if (newlyAddedSafe.length > 0) {
        rules = [...rules, ...newlyAddedSafe];
        localStorage.setItem(RULES_KEY, JSON.stringify(rules));
      }
      localStorage.setItem(RULES_KNOWN_KEY, JSON.stringify(SAFE_RULE_IDS));
    }
    const tableFit: FitWidth =
      rawFit === "narrow" || rawFit === "wide" || rawFit === "standard"
        ? rawFit
        : defaults.tableFit;
    const defaultColumnAlign: ColumnAlign =
      rawAlign === "left" || rawAlign === "center" || rawAlign === "right"
        ? rawAlign
        : defaults.defaultColumnAlign;
    return { rules, tableFit, defaultColumnAlign };
  } catch {
    return defaults;
  }
}

export function savePolishSettings(settings: PolishSettings) {
  try {
    localStorage.setItem(RULES_KEY, JSON.stringify(settings.rules));
    localStorage.setItem(FIT_KEY, settings.tableFit);
    localStorage.setItem(ALIGN_KEY, settings.defaultColumnAlign);
  } catch {
    // 忽略隐私模式下的写入失败
  }
}

/** 最近一次整库整理的备份信息，用于回滚入口。 */
export type PolishBackup = {
  root: string;
  id: string;
  files: number;
  at: number;
};

const BACKUP_KEY = "qingji.polish.last-backup.v1";

export function loadPolishBackup(): PolishBackup | null {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<PolishBackup>;
    if (
      typeof value.root !== "string" ||
      typeof value.id !== "string" ||
      typeof value.files !== "number"
    ) {
      return null;
    }
    return {
      root: value.root,
      id: value.id,
      files: value.files,
      at: Number(value.at) || 0,
    };
  } catch {
    return null;
  }
}

export function savePolishBackup(value: PolishBackup) {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(value));
  } catch {
    // 忽略隐私模式下的写入失败
  }
}

export function clearPolishBackup() {
  try {
    localStorage.removeItem(BACKUP_KEY);
  } catch {
    // ignore
  }
}

// 与表格单元格菜单的自适应保持同一套参数
const MIN_COL_WIDTH = 60;
const CELL_PADDING = 24;
const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const HAN = /[\u2e80-\u9fff\uf900-\ufaff]/;
const LATIN = /[A-Za-z0-9]/;
const HALF_TO_FULL: Record<string, string> = {
  ",": "，",
  ".": "。",
  ";": "；",
  ":": "：",
  "!": "！",
  "?": "？",
};

function textWidth(text: string): number {
  let px = 0;
  for (const ch of text) px += CJK.test(ch) ? 16 : 8.2;
  return px;
}

function isCodeText(node: PMNode): boolean {
  return node.marks.some((mark) => mark.type.name === "code");
}

function isLinkText(node: PMNode): boolean {
  return node.marks.some((mark) => mark.type.name === "link");
}

/** 中文语境下的半角标点转全角，跳过数字、时间、小数与英文省略号。 */
function toFullWidthPunctuation(text: string): { text: string; count: number } {
  const chars = Array.from(text);
  let count = 0;
  for (let index = 0; index < chars.length; index++) {
    const ch = chars[index];
    const target = HALF_TO_FULL[ch];
    if (!target) continue;
    const prev = chars[index - 1] ?? "";
    const next = chars[index + 1] ?? "";
    if (!HAN.test(prev) && !HAN.test(next)) continue;
    const prevDigit = /[0-9]/.test(prev);
    const nextDigit = /[0-9]/.test(next);
    if (prevDigit && nextDigit) continue;
    if (ch === "." && (prev === "." || next === ".")) continue;
    chars[index] = target;
    count++;
  }
  return { text: chars.join(""), count };
}

/** 汉字与英文 / 数字相邻时补一个空格，不碰已是空白的位置。 */
function spaceCjkLatin(text: string): { text: string; count: number } {
  const chars = Array.from(text);
  const output: string[] = [];
  let count = 0;
  for (const ch of chars) {
    const prev = output[output.length - 1] ?? "";
    if (prev) {
      const prevHan = HAN.test(prev);
      const chHan = HAN.test(ch);
      const prevLatin = LATIN.test(prev);
      const chLatin = LATIN.test(ch);
      if ((prevHan && chLatin) || (prevLatin && chHan)) {
        output.push(" ");
        count++;
      }
    }
    output.push(ch);
  }
  return { text: output.join(""), count };
}

function isEmptyParagraph(node: PMNode): boolean {
  return (
    node.type.name === "paragraph" &&
    (node.content.size === 0 || node.textContent.trim() === "")
  );
}

function isImageParagraph(node: PMNode): boolean {
  if (node.type.name !== "paragraph") return false;
  const meaningful: PMNode[] = [];
  node.forEach((child) => {
    if (child.isText && !child.text?.trim()) return;
    meaningful.push(child);
  });
  return (
    meaningful.length > 0 && meaningful.every((child) => child.type.name === "image")
  );
}

function createEmptyParagraph(schema: Schema): PMNode {
  return schema.nodes.paragraph.create();
}

/** 去掉一个文本块开头 / 结尾的空白，返回新节点与是否改动。 */
function trimBlockBoundary(
  block: PMNode,
  schema: Schema,
  side: "start" | "end" | "both",
): { node: PMNode; changed: boolean } {
  const children: PMNode[] = [];
  block.forEach((child) => children.push(child));
  if (children.length === 0) return { node: block, changed: false };
  let changed = false;

  if ((side === "start" || side === "both") && children.length > 0) {
    const first = children[0];
    if (first.isText && !isCodeText(first)) {
      const text = first.text || "";
      const next = text.replace(/^[ \t\u00a0]+/, "");
      if (next !== text) {
        changed = true;
        if (next) children[0] = schema.text(next, first.marks);
        else children.shift();
      }
    }
  }
  if ((side === "end" || side === "both") && children.length > 0) {
    const last = children[children.length - 1];
    if (last.isText && !isCodeText(last)) {
      const text = last.text || "";
      const next = text.replace(/[ \t\u00a0]+$/, "");
      if (next !== text) {
        changed = true;
        if (next) children[children.length - 1] = schema.text(next, last.marks);
        else children.pop();
      }
    }
  }
  if (!changed) return { node: block, changed: false };
  return { node: block.copy(Fragment.fromArray(children)), changed: true };
}

const EMPTY_PARAGRAPH_CONTAINERS = new Set([
  "doc",
  "blockquote",
  "callout",
  "columnItem",
  "tabPanel",
  "stepItem",
  "qaBlock",
  "tableCell",
  "tableHeader",
  "toggleBlock",
]);

function collapseEmptyParagraphs(
  container: PMNode,
  ctx: Context,
): { node: PMNode; count: number } {
  const children: PMNode[] = [];
  container.forEach((child) => children.push(child));
  // toggleBlock 首子节点为标题段落，不可当作多余空行删掉
  const preserveFirst = container.type.name === "toggleBlock" && children.length > 0;
  const fixedHead = preserveFirst ? [children[0]] : [];
  const target = preserveFirst ? children.slice(1) : children;

  const kept: PMNode[] = [];
  let previousEmpty = false;
  for (const child of target) {
    if (isEmptyParagraph(child)) {
      previousEmpty = true;
      continue;
    }
    if (previousEmpty && (kept.length > 0 || preserveFirst)) {
      kept.push(createEmptyParagraph(ctx.schema));
    }
    previousEmpty = false;
    kept.push(child);
  }
  const removed = target.length - kept.length;
  if (!preserveFirst && kept.length === 0) {
    kept.push(createEmptyParagraph(ctx.schema));
  }
  if (removed === 0) return { node: container, count: 0 };
  return {
    node: container.copy(Fragment.fromArray([...fixedHead, ...kept])),
    count: removed,
  };
}

function removeEmptyLinesBetweenBlocks(
  container: PMNode,
  ctx: Context,
): { node: PMNode; count: number } {
  const children: PMNode[] = [];
  container.forEach((child) => children.push(child));
  const preserveFirst =
    container.type.name === "toggleBlock" && children.length > 0;
  const fixedHead = preserveFirst ? [children[0]] : [];
  const target = preserveFirst ? children.slice(1) : children;

  const kept: PMNode[] = [];
  for (const child of target) {
    if (!isEmptyParagraph(child)) {
      kept.push(child);
    }
  }
  if (!preserveFirst && kept.length === 0) {
    kept.push(createEmptyParagraph(ctx.schema));
  }
  const finalChildren = [...fixedHead, ...kept];
  const removed = children.length - finalChildren.length;
  if (removed <= 0) return { node: container, count: 0 };
  return {
    node: container.copy(Fragment.fromArray(finalChildren)),
    count: removed,
  };
}

function addBlockSpacing(
  doc: PMNode,
  ctx: Context,
): { node: PMNode; count: number } {
  const children: PMNode[] = [];
  doc.forEach((child) => children.push(child));
  if (children.length === 0) return { node: doc, count: 0 };
  const needsBefore = (node: PMNode) =>
    node.type.name === "heading" ||
    node.type.name === "table" ||
    isImageParagraph(node);
  const needsAfter = (node: PMNode) =>
    node.type.name === "table" || isImageParagraph(node);

  const result: PMNode[] = [];
  let count = 0;
  for (let index = 0; index < children.length; index++) {
    const child = children[index];
    const previous = result[result.length - 1];
    if (
      needsBefore(child) &&
      previous &&
      !isEmptyParagraph(previous)
    ) {
      result.push(createEmptyParagraph(ctx.schema));
      count++;
    }
    result.push(child);
    const next = children[index + 1];
    if (needsAfter(child) && next && !isEmptyParagraph(next)) {
      result.push(createEmptyParagraph(ctx.schema));
      count++;
    }
  }
  if (count === 0) return { node: doc, count: 0 };
  return { node: doc.copy(Fragment.fromArray(result)), count };
}

function computeTableWidths(
  table: PMNode,
  fit: FitWidth,
  available: number,
): number[] {
  let colCount = 0;
  table.forEach((row) => {
    let cols = 0;
    row.forEach((cell) => {
      cols += cell.attrs?.colspan || 1;
    });
    colCount = Math.max(colCount, cols);
  });
  const widths = new Array(Math.max(1, colCount)).fill(MIN_COL_WIDTH);
  table.forEach((row) => {
    let col = 0;
    row.forEach((cell) => {
      const span = Math.max(1, cell.attrs?.colspan || 1);
      const needed = Math.max(
        MIN_COL_WIDTH,
        textWidth(cell.textContent) + CELL_PADDING,
      );
      const perColumn = Math.ceil(needed / span);
      for (let i = 0; i < span && col + i < widths.length; i++) {
        widths[col + i] = Math.max(widths[col + i], perColumn);
      }
      col += span;
    });
  });

  return distributeSmartColumnWidths(widths, available, fit);
}

function applyTableFit(
  table: PMNode,
  widths: number[],
): { node: PMNode; changed: boolean } {
  let changed = false;
  const rows: PMNode[] = [];
  table.forEach((row) => {
    let col = 0;
    const cells: PMNode[] = [];
    row.forEach((cell) => {
      const span = Math.max(1, cell.attrs?.colspan || 1);
      const colwidth: number[] = [];
      for (let i = 0; i < span && col + i < widths.length; i++) {
        colwidth.push(widths[col + i]);
      }
      col += span;
      const previous = Array.isArray(cell.attrs?.colwidth)
        ? (cell.attrs.colwidth as number[])
        : [];
      const same =
        previous.length === colwidth.length &&
        previous.every((value, index) => value === colwidth[index]);
      if (!same) changed = true;
      cells.push(
        cell.type.create(
          { ...cell.attrs, colwidth },
          cell.content,
          cell.marks,
        ),
      );
    });
    rows.push(row.copy(Fragment.fromArray(cells)));
  });
  if (!changed) return { node: table, changed: false };
  return { node: table.copy(Fragment.fromArray(rows)), changed: true };
}

function cellIsEmpty(cell: PMNode): boolean {
  if (cell.textContent.trim() !== "") return false;
  let hasAtom = false;
  cell.descendants((child) => {
    if (
      child.isLeaf &&
      child.type.name !== "text" &&
      child.type.name !== "hardBreak"
    ) {
      hasAtom = true;
      return false;
    }
    return true;
  });
  return !hasAtom;
}

function isDateLikeText(text: string): boolean {
  return /^(?:19|20)\d{2}[./-](?:0?[1-9]|1[0-2])(?:[./-](?:0?[1-9]|[12]\d|3[01]))?$/.test(
    text,
  );
}

function isNumericText(text: string): boolean {
  // 排除 2021.02 这类年月/日期，避免把时间列误当成金额数字做右对齐
  if (isDateLikeText(text)) return false;
  return /^[+\-−]?\s*[¥$€£]?\s*\d[\d,，._]*\s*%?$/.test(text);
}

/** 删除整行 / 整列为空的数据，并把纯数字列改为右对齐。 */
function cleanupTable(
  table: PMNode,
  ctx: Context,
): { node: PMNode; changed: boolean } {
  const rows: PMNode[] = [];
  table.forEach((row) => rows.push(row));
  const keptRows = rows.filter((row) => {
    let empty = true;
    row.forEach((cell) => {
      if (!cellIsEmpty(cell)) empty = false;
    });
    return !empty;
  });
  const removedRows = rows.length - keptRows.length;

  // 整表都空时若继续删行，会生成 content: [] 的 table 节点，
  // 违反 tableRow+ 内容模型，写盘后下次打开无法解析。保留空表不动。
  if (keptRows.length === 0) {
    return { node: table, changed: false };
  }

  // 遇到跨行 / 跨列时不做删除列，避免行列错位
  let hasSpan = false;
  keptRows.forEach((row) =>
    row.forEach((cell) => {
      if ((cell.attrs?.colspan || 1) > 1 || (cell.attrs?.rowspan || 1) > 1) {
        hasSpan = true;
      }
    }),
  );

  let workingRows = keptRows;
  let removedCols = 0;
  if (!hasSpan && keptRows.length > 0) {
    const colCount = keptRows.reduce(
      (max, row) => Math.max(max, row.childCount),
      0,
    );
    const emptyColumn = new Array<boolean>(colCount).fill(true);
    keptRows.forEach((row) => {
      row.forEach((cell, _offset, index) => {
        if (!cellIsEmpty(cell)) emptyColumn[index] = false;
      });
    });
    const keepIndexes: number[] = [];
    for (let index = 0; index < colCount; index++) {
      if (emptyColumn[index]) removedCols++;
      else keepIndexes.push(index);
    }
    if (removedCols > 0 && keepIndexes.length > 0) {
      workingRows = keptRows.map((row) => {
        const cells: PMNode[] = [];
        row.forEach((cell, _offset, index) => {
          if (keepIndexes.includes(index)) cells.push(cell);
        });
        return row.copy(Fragment.fromArray(cells));
      });
    } else {
      removedCols = 0;
    }
  }

  let alignedColumns = 0;
  if (!hasSpan && workingRows.length > 0) {
    const colCount = workingRows.reduce(
      (max, row) => Math.max(max, row.childCount),
      0,
    );
    const pending = workingRows.map((row) => {
      const cells: PMNode[] = [];
      row.forEach((cell) => cells.push(cell));
      return { row, cells };
    });
    let columnsChanged = false;
    for (let index = 0; index < colCount; index++) {
      let numeric = true;
      let samples = 0;
      for (const entry of pending) {
        const cell = entry.cells[index];
        if (!cell || cell.type.name === "tableHeader") continue;
        const text = cell.textContent.trim();
        if (!text) continue;
        samples++;
        if (!isNumericText(text)) {
          numeric = false;
          break;
        }
      }
      if (!numeric || samples === 0) continue;
      let columnChanged = false;
      for (const entry of pending) {
        const cell = entry.cells[index];
        if (!cell || cell.type.name !== "tableCell") continue;
        if (cell.attrs?.align === "right") continue;
        entry.cells[index] = cell.type.create(
          { ...cell.attrs, align: "right" },
          cell.content,
          cell.marks,
        );
        columnChanged = true;
      }
      if (columnChanged) {
        alignedColumns++;
        columnsChanged = true;
      }
    }
    if (columnsChanged) {
      workingRows = pending.map((entry) =>
        entry.row.copy(Fragment.fromArray(entry.cells)),
      );
    }
  }

  if (removedRows === 0 && removedCols === 0 && alignedColumns === 0) {
    return { node: table, changed: false };
  }
  bump(ctx, "tableCleanup", removedRows + removedCols + alignedColumns);
  return { node: table.copy(Fragment.fromArray(workingRows)), changed: true };
}

type Context = {
  schema: Schema;
  enabled: Set<PolishRuleId>;
  tableFit: FitWidth;
  availableWidth: number;
  counts: PolishCounts;
};

function bump(ctx: Context, rule: PolishRuleId, amount = 1) {
  if (amount <= 0) return;
  ctx.counts[rule] = (ctx.counts[rule] || 0) + amount;
}

function transformText(
  node: PMNode,
  ctx: Context,
  parentType: string,
): PMNode {
  let text = node.text || "";
  const original = text;
  if (ctx.enabled.has("zeroWidth")) {
    const next = text.replace(/[\u200B\u200C\u200D\uFEFF\u00AD]/g, "");
    if (next !== text) {
      text = next;
      bump(ctx, "zeroWidth");
    }
  }
  if (ctx.enabled.has("tabs")) {
    const next = text.replace(/\t/g, "  ").replace(/\u00a0/g, " ");
    if (next !== text) {
      text = next;
      bump(ctx, "tabs");
    }
  }

  const inLink = isLinkText(node);
  if (!inLink) {
    if (
      parentType === "paragraph" &&
      ctx.enabled.has("collapseSpaces")
    ) {
      const matches = text.match(/ {2,}/g);
      if (matches) {
        text = text.replace(/ {2,}/g, " ");
        bump(ctx, "collapseSpaces", matches.length);
      }
    }
    if (
      (parentType === "paragraph" || parentType === "heading") &&
      ctx.enabled.has("punctuation")
    ) {
      const converted = toFullWidthPunctuation(text);
      if (converted.count > 0) {
        text = converted.text;
        bump(ctx, "punctuation", converted.count);
      }
    }
    if (
      (parentType === "paragraph" || parentType === "heading") &&
      ctx.enabled.has("cjkSpacing")
    ) {
      const spaced = spaceCjkLatin(text);
      if (spaced.count > 0) {
        text = spaced.text;
        bump(ctx, "cjkSpacing", spaced.count);
      }
    }
  }

  if (text === original) return node;
  return ctx.schema.text(text, node.marks);
}

function transformNode(
  node: PMNode,
  ctx: Context,
  parentType = "",
): PMNode {
  if (node.isText) {
    if (isCodeText(node)) return node;
    return transformText(node, ctx, parentType);
  }
  if (node.childCount === 0) return node;
  if (node.type.name === "codeBlock") {
    if (!ctx.enabled.has("codeBlockBrackets")) return node;
    const raw = node.textContent;
    const lang = String(node.attrs?.language || "");
    const cleaned = stripCodeBlockWrapperBrackets(raw, lang);
    if (cleaned === raw) return node;
    bump(ctx, "codeBlockBrackets");
    return node.copy(
      cleaned ? Fragment.from(ctx.schema.text(cleaned)) : Fragment.empty,
    );
  }

  const children: PMNode[] = [];
  node.forEach((child) =>
    children.push(transformNode(child, ctx, node.type.name)),
  );
  let result: PMNode = node.copy(Fragment.fromArray(children));

  if (result.type.name === "paragraph" || result.type.name === "heading") {
    if (ctx.enabled.has("trailingSpaces")) {
      const trimmed = trimBlockBoundary(result, ctx.schema, "end");
      if (trimmed.changed) {
        result = trimmed.node;
        bump(ctx, "trailingSpaces");
      }
    }
  }

  if (result.type.name === "taskItem" && ctx.enabled.has("taskSpaces")) {
    const first = result.firstChild;
    if (first && first.type.name === "paragraph") {
      const trimmed = trimBlockBoundary(first, ctx.schema, "both");
      if (trimmed.changed) {
        const rest: PMNode[] = [];
        let index = 0;
        result.forEach((child) => {
          rest.push(index === 0 ? trimmed.node : child);
          index++;
        });
        result = result.copy(Fragment.fromArray(rest));
        bump(ctx, "taskSpaces");
      }
    }
  }

  if (result.type.name === "listItem" && ctx.enabled.has("listSpaces")) {
    const first = result.firstChild;
    if (first && first.type.name === "paragraph") {
      const trimmed = trimBlockBoundary(first, ctx.schema, "both");
      if (trimmed.changed) {
        const rest: PMNode[] = [];
        let index = 0;
        result.forEach((child) => {
          rest.push(index === 0 ? trimmed.node : child);
          index++;
        });
        result = result.copy(Fragment.fromArray(rest));
        bump(ctx, "listSpaces");
      }
    }
  }

  if (
    (result.type.name === "tableCell" || result.type.name === "tableHeader") &&
    ctx.enabled.has("cellSpaces")
  ) {
    let cellChanged = false;
    const blocks: PMNode[] = [];
    result.forEach((child) => {
      if (child.type.name === "paragraph") {
        const trimmed = trimBlockBoundary(child, ctx.schema, "both");
        if (trimmed.changed) cellChanged = true;
        blocks.push(trimmed.node);
      } else {
        blocks.push(child);
      }
    });
    if (cellChanged) {
      result = result.copy(Fragment.fromArray(blocks));
      bump(ctx, "cellSpaces");
    }
  }

  if (result.type.name === "table" && ctx.enabled.has("tableCleanup")) {
    const cleaned = cleanupTable(result, ctx);
    if (cleaned.changed) result = cleaned.node;
  }

  if (result.type.name === "table" && ctx.enabled.has("tableFit")) {
    const widths = computeTableWidths(result, ctx.tableFit, ctx.availableWidth);
    const fitted = applyTableFit(result, widths);
    if (fitted.changed) {
      result = fitted.node;
      bump(ctx, "tableFit");
    }
  }

  if (result.type.name === "orderedList" && ctx.enabled.has("orderedRenumber")) {
    const start = result.attrs?.start ?? 1;
    if (start !== 1) {
      result = result.type.create(
        { ...result.attrs, start: 1 },
        result.content,
        result.marks,
      );
      bump(ctx, "orderedRenumber");
    }
  }

  if (result.type.name === "taskList" && ctx.enabled.has("sortTasks")) {
    const items: PMNode[] = [];
    result.forEach((child) => items.push(child));
    const unchecked = items.filter((item) => !item.attrs?.checked);
    const checked = items.filter((item) => item.attrs?.checked);
    const sorted = [...unchecked, ...checked];
    const moved = sorted.filter((item, index) => item !== items[index]).length;
    if (moved > 0) {
      result = result.copy(Fragment.fromArray(sorted));
      bump(ctx, "sortTasks", moved);
    }
  }

  if (EMPTY_PARAGRAPH_CONTAINERS.has(result.type.name)) {
    if (result.type.name === "doc" && ctx.enabled.has("headingLevels")) {
      const blocks: PMNode[] = [];
      let previous: number | null = null;
      let count = 0;
      result.forEach((child) => {
        if (child.type.name !== "heading") {
          blocks.push(child);
          return;
        }
        const level = Number(child.attrs?.level) || 1;
        const next =
          previous !== null && level > previous + 1 ? previous + 1 : level;
        if (next !== level) {
          count++;
          blocks.push(
            child.type.create(
              { ...child.attrs, level: next },
              child.content,
              child.marks,
            ),
          );
        } else {
          blocks.push(child);
        }
        previous = next;
      });
      if (count > 0) {
        result = result.copy(Fragment.fromArray(blocks));
        bump(ctx, "headingLevels", count);
      }
    }
    const removeAllBlockEmpty = ctx.enabled.has("removeBlockEmptyLines");
    if (ctx.enabled.has("emptyParagraphs") && !removeAllBlockEmpty) {
      const collapsed = collapseEmptyParagraphs(result, ctx);
      if (collapsed.count > 0) {
        result = collapsed.node;
        bump(ctx, "emptyParagraphs", collapsed.count);
      }
    }
    if (result.type.name === "doc" && ctx.enabled.has("blockSpacing") && !removeAllBlockEmpty) {
      const spaced = addBlockSpacing(result, ctx);
      if (spaced.count > 0) {
        result = spaced.node;
        bump(ctx, "blockSpacing", spaced.count);
      }
      if (ctx.enabled.has("emptyParagraphs")) {
        const collapsed = collapseEmptyParagraphs(result, ctx);
        if (collapsed.count > 0) {
          result = collapsed.node;
          bump(ctx, "emptyParagraphs", collapsed.count);
        }
      }
    }
    if (removeAllBlockEmpty) {
      const stripped = removeEmptyLinesBetweenBlocks(result, ctx);
      if (stripped.count > 0) {
        result = stripped.node;
        bump(ctx, "removeBlockEmptyLines", stripped.count);
      }
    }
  }

  return result;
}

export function polishDocument(
  doc: PMNode,
  schema: Schema,
  options: {
    rules: PolishRuleId[];
    tableFit: FitWidth;
    availableWidth: number;
  },
): { doc: PMNode; counts: PolishCounts } {
  const ctx: Context = {
    schema,
    enabled: new Set(options.rules),
    tableFit: options.tableFit,
    availableWidth: Math.max(320, options.availableWidth),
    counts: {},
  };
  const next = transformNode(doc, ctx);
  return { doc: next, counts: ctx.counts };
}
