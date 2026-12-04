import type { JSONContent } from "@tiptap/core";
import { decodeDocument } from "./model";
import type { NoteHistoryEntry } from "./storage";

export type DiffBlock =
  | { type: "same"; text: string }
  | { type: "added"; text: string }
  | { type: "removed"; text: string }
  | { type: "modified"; oldText: string; newText: string };

export type InlineDiffSegment = {
  type: "same" | "added" | "removed";
  text: string;
};

export type DiffSummary = {
  added: number;
  removed: number;
  modified: number;
  totalChanges: number;
  addedChars: number;
  removedChars: number;
};

export type DiffDisplayItem =
  | {
      kind: "block";
      index: number;
      changeIndex: number;
      block: DiffBlock;
    }
  | {
      kind: "collapsed";
      id: string;
      startIndex: number;
      blocks: Array<{ index: number; block: DiffBlock }>;
    };

function collectText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.text || "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "mathInline") return `$${String(node.attrs?.latex || "")}$`;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectText).join("");
}

export function extractReadableBlocks(
  raw: string,
  format: "qingji" | "md",
): string[] {
  if (!raw.trim()) return [];
  if (format === "md") {
    return raw
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
  }
  try {
    const doc = decodeDocument(raw);
    const nodes = Array.isArray(doc.content?.content) ? doc.content.content : [];
    const blocks: string[] = [];
    for (const node of nodes) {
      if (node.type === "heading") {
        const lv = Math.max(1, Number(node.attrs?.level) || 1);
        const text = collectText(node).trim();
        if (text) blocks.push(`${"#".repeat(lv)} ${text}`);
      } else if (node.type === "qaBlock") {
        const q = String(node.attrs?.question || "").trim() || "未命名问题";
        const a = (node.content || []).map(collectText).join(" ").trim();
        blocks.push(a ? `问：${q}\n答：${a}` : `问：${q}`);
      } else if (node.type === "codeBlock") {
        const lang = String(node.attrs?.language || "code");
        const code = collectText(node).trim();
        blocks.push(`\`\`\`${lang}\n${code}\n\`\`\``);
      } else if (node.type === "taskList") {
        for (const item of node.content || []) {
          const checked = item.attrs?.checked ? "✓" : "○";
          const txt = collectText(item).trim();
          if (txt) blocks.push(`${checked} ${txt}`);
        }
      } else if (node.type === "bulletList" || node.type === "orderedList") {
        (node.content || []).forEach((item, idx) => {
          const prefix = node.type === "orderedList" ? `${idx + 1}.` : "•";
          const txt = collectText(item).trim();
          if (txt) blocks.push(`${prefix} ${txt}`);
        });
      } else {
        const txt = collectText(node).trim();
        if (txt) blocks.push(txt);
      }
    }
    return blocks;
  } catch {
    return raw
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  }
}

export function computeBlockDiff(
  oldBlocks: string[],
  newBlocks: string[],
): DiffBlock[] {
  const m = oldBlocks.length;
  const n = newBlocks.length;
  if (m === 0 && n === 0) return [];
  if (m * n > 250000) {
    // 超长文档降级为头尾匹配，避免卡顿
    const out: DiffBlock[] = [];
    for (const b of oldBlocks) out.push({ type: "removed", text: b });
    for (const b of newBlocks) out.push({ type: "added", text: b });
    return out;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] =
        oldBlocks[i] === newBlocks[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const rawOps: DiffBlock[] = [];
  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && oldBlocks[i] === newBlocks[j]) {
      rawOps.push({ type: "same", text: oldBlocks[i] });
      i += 1;
      j += 1;
    } else if (i < m && (j === n || dp[i + 1][j] >= dp[i][j + 1])) {
      rawOps.push({ type: "removed", text: oldBlocks[i] });
      i += 1;
    } else if (j < n) {
      rawOps.push({ type: "added", text: newBlocks[j] });
      j += 1;
    }
  }

  // 把相邻的一删一增合并成「modified」块，阅读体验对齐主流 Diff 视图
  const merged: DiffBlock[] = [];
  for (let k = 0; k < rawOps.length; k += 1) {
    const cur = rawOps[k];
    const next = rawOps[k + 1];
    if (cur.type === "removed" && next?.type === "added") {
      merged.push({ type: "modified", oldText: cur.text, newText: next.text });
      k += 1;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function tokenizeInline(text: string): string[] {
  if (!text) return [];
  return text.match(/[A-Za-z0-9_]+|\s+|./gu) ?? Array.from(text);
}

function pushInlineSegment(
  out: InlineDiffSegment[],
  type: InlineDiffSegment["type"],
  text: string,
): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === type) {
    last.text += text;
  } else {
    out.push({ type, text });
  }
}

export function computeInlineDiff(
  oldText: string,
  newText: string,
): InlineDiffSegment[] {
  if (oldText === newText) {
    return oldText ? [{ type: "same", text: oldText }] : [];
  }
  const oldTokens = tokenizeInline(oldText);
  const newTokens = tokenizeInline(newText);

  let prefix = 0;
  while (
    prefix < oldTokens.length &&
    prefix < newTokens.length &&
    oldTokens[prefix] === newTokens[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    prefix + suffix < oldTokens.length &&
    prefix + suffix < newTokens.length &&
    oldTokens[oldTokens.length - 1 - suffix] ===
      newTokens[newTokens.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const oldMid = oldTokens.slice(prefix, oldTokens.length - suffix);
  const newMid = newTokens.slice(prefix, newTokens.length - suffix);
  const out: InlineDiffSegment[] = [];

  if (prefix > 0) {
    pushInlineSegment(out, "same", oldTokens.slice(0, prefix).join(""));
  }

  const m = oldMid.length;
  const n = newMid.length;
  if (m === 0 && n > 0) {
    pushInlineSegment(out, "added", newMid.join(""));
  } else if (n === 0 && m > 0) {
    pushInlineSegment(out, "removed", oldMid.join(""));
  } else if (m * n > 40000) {
    if (m > 0) pushInlineSegment(out, "removed", oldMid.join(""));
    if (n > 0) pushInlineSegment(out, "added", newMid.join(""));
  } else if (m > 0 && n > 0) {
    const dp: number[][] = Array.from({ length: m + 1 }, () =>
      new Array<number>(n + 1).fill(0),
    );
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i][j] =
          oldMid[i] === newMid[j]
            ? dp[i + 1][j + 1] + 1
            : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m || j < n) {
      if (i < m && j < n && oldMid[i] === newMid[j]) {
        pushInlineSegment(out, "same", oldMid[i]);
        i += 1;
        j += 1;
      } else if (i < m && (j === n || dp[i + 1][j] >= dp[i][j + 1])) {
        pushInlineSegment(out, "removed", oldMid[i]);
        i += 1;
      } else if (j < n) {
        pushInlineSegment(out, "added", newMid[j]);
        j += 1;
      }
    }
  }

  if (suffix > 0) {
    pushInlineSegment(
      out,
      "same",
      oldTokens.slice(oldTokens.length - suffix).join(""),
    );
  }

  return out;
}

function countNonWhitespaceChars(text: string): number {
  let count = 0;
  for (const ch of text) {
    if (!/\s/.test(ch)) count += 1;
  }
  return count;
}

export function summarizeDiff(blocks: DiffBlock[]): DiffSummary {
  let added = 0;
  let removed = 0;
  let modified = 0;
  let addedChars = 0;
  let removedChars = 0;

  for (const blk of blocks) {
    if (blk.type === "added") {
      added += 1;
      addedChars += countNonWhitespaceChars(blk.text);
    } else if (blk.type === "removed") {
      removed += 1;
      removedChars += countNonWhitespaceChars(blk.text);
    } else if (blk.type === "modified") {
      modified += 1;
      for (const seg of computeInlineDiff(blk.oldText, blk.newText)) {
        if (seg.type === "added") {
          addedChars += countNonWhitespaceChars(seg.text);
        } else if (seg.type === "removed") {
          removedChars += countNonWhitespaceChars(seg.text);
        }
      }
    }
  }

  return {
    added,
    removed,
    modified,
    totalChanges: added + removed + modified,
    addedChars,
    removedChars,
  };
}

export function buildDiffDisplayItems(
  blocks: DiffBlock[],
  options: { changesOnly: boolean; contextLines?: number },
): DiffDisplayItem[] {
  const { changesOnly, contextLines = 1 } = options;
  const changeIndexes = new Map<number, number>();
  let nextChangeIdx = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i].type !== "same") {
      changeIndexes.set(i, nextChangeIdx);
      nextChangeIdx += 1;
    }
  }

  if (!changesOnly) {
    return blocks.map((block, index) => ({
      kind: "block",
      index,
      changeIndex: changeIndexes.get(index) ?? -1,
      block,
    }));
  }

  const visible = new Array<boolean>(blocks.length).fill(false);
  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i].type === "same") continue;
    const from = Math.max(0, i - contextLines);
    const to = Math.min(blocks.length - 1, i + contextLines);
    for (let k = from; k <= to; k += 1) {
      visible[k] = true;
    }
  }

  const items: DiffDisplayItem[] = [];
  let i = 0;
  while (i < blocks.length) {
    if (visible[i]) {
      items.push({
        kind: "block",
        index: i,
        changeIndex: changeIndexes.get(i) ?? -1,
        block: blocks[i],
      });
      i += 1;
      continue;
    }
    const startIndex = i;
    const collapsedBlocks: Array<{ index: number; block: DiffBlock }> = [];
    while (i < blocks.length && !visible[i]) {
      collapsedBlocks.push({ index: i, block: blocks[i] });
      i += 1;
    }
    items.push({
      kind: "collapsed",
      id: `collapsed-${startIndex}-${i - 1}`,
      startIndex,
      blocks: collapsedBlocks,
    });
  }
  return items;
}

export function historyTriggerLabel(trigger: string): string {
  switch (trigger) {
    case "manual":
      return "里程碑";
    case "pre_qa":
      return "投递前";
    case "pre_sync":
      return "同步前";
    case "pre_restore":
      return "恢复前";
    case "pre_ai":
      return "整理前";
    default:
      return "自动";
  }
}

export function groupHistoryByDay(
  items: NoteHistoryEntry[],
): Array<{ group: string; items: NoteHistoryEntry[] }> {
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;

  const groups: Record<"今天" | "昨天" | "更早", NoteHistoryEntry[]> = {
    今天: [],
    昨天: [],
    更早: [],
  };
  for (const item of items) {
    if (item.createdAtMs >= startOfToday) groups["今天"].push(item);
    else if (item.createdAtMs >= startOfYesterday) groups["昨天"].push(item);
    else groups["更早"].push(item);
  }
  return (["今天", "昨天", "更早"] as const)
    .filter((g) => groups[g].length > 0)
    .map((g) => ({ group: g, items: groups[g] }));
}
