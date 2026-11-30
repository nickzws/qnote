import type { JSONContent } from "@tiptap/core";
import { decodeDocument } from "./model";
import type { DocOutlineItem } from "./components/DocumentPanel";

function collectText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.text || "";
  if (node.type === "hardBreak") return " ";
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectText).join("");
}

function stripInlineMd(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

/**
 * 轻量无头目录提取器：零 DOM、零 TipTap 实例，
 * 用于在父文档目录树中按需懒加载子页面的标题/问答目录。
 */
export function extractOutlineFromRaw(
  raw: string,
  format: "qingji" | "md",
): DocOutlineItem[] {
  const items: DocOutlineItem[] = [];
  if (format === "md") {
    let inFence = false;
    let idx = 0;
    for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
      if (/^[ \t]*(?:`{3,}|~{3,})/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
      if (m) {
        const title = stripInlineMd(m[2]) || "未命名标题";
        items.push({ pos: idx++, level: m[1].length, title });
      }
    }
    return items;
  }

  try {
    const doc = decodeDocument(raw);
    const blocks = Array.isArray(doc.content?.content) ? doc.content.content : [];
    let pos = 0;
    let qaTotal = 0;

    const walk = (nodes: JSONContent[], inQa: boolean) => {
      for (const node of nodes) {
        if (node.type === "heading") {
          const title = collectText(node).trim() || "未命名标题";
          const rawLevel = Number(node.attrs?.level) || 1;
          items.push({
            pos: pos++,
            level: inQa ? Math.min(4, rawLevel + 1) : rawLevel,
            title,
          });
        } else if (node.type === "qaBlock") {
          qaTotal += 1;
          const rawQ = String(node.attrs?.question || "").trim() || "未命名问答";
          const q = stripInlineMd(rawQ) || "未命名问答";
          const chars = Array.from(q);
          const shortQ =
            chars.length > 10 ? `${chars.slice(0, 10).join("")}…` : q;
          items.push({
            pos: pos++,
            level: 1,
            title: `${qaTotal}-${shortQ}`,
            fullTitle: q,
          });
          if (Array.isArray(node.content)) {
            walk(node.content, true);
          }
        } else if (Array.isArray(node.content)) {
          walk(node.content, inQa);
        }
      }
    };

    walk(blocks, false);
  } catch {
    // 忽略损坏文件
  }
  return items;
}
