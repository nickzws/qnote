import type { JSONContent } from "@tiptap/core";
import { decodeDocument } from "./model";
import type { NoteHistoryEntry } from "./storage";

export type DiffBlock =
  | { type: "same"; text: string }
  | { type: "added"; text: string }
  | { type: "removed"; text: string }
  | { type: "modified"; oldText: string; newText: string };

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

  // 把相邻的一删一增合并成「modified」块，阅读体验对齐 Notion Diff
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
