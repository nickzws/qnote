import type { JSONContent } from "@tiptap/core";
import { decodeDocument } from "./model";
import type {
  DocOutlineItem,
  DocSubpageItem,
} from "./components/DocumentPanel";
import type { Note } from "./types";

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
  format: Note["format"],
): DocOutlineItem[] {
  const items: DocOutlineItem[] = [];
  if (format !== "md" && format !== "qingji") {
    return items;
  }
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

/**
 * 轻量无头子页面提取器：从原始文件内容中提取嵌套的 pageCard 与内部子页链接，
 * 用于在目录树中递归展示「子页面 → 孙子页面」层级关系。
 */
export function extractSubpagesFromRaw(
  raw: string,
  format: Note["format"],
): DocSubpageItem[] {
  const result: DocSubpageItem[] = [];
  if (format !== "md" && format !== "qingji") {
    return result;
  }
  const seen = new Set<string>();
  const push = (filename: string, title: string) => {
    const clean = filename.trim();
    if (!clean || /^https?:\/\//i.test(clean) || /^mailto:/i.test(clean)) return;
    if (seen.has(clean)) return;
    seen.add(clean);
    const fallback = clean
      .split("/")
      .pop()
      ?.replace(/\.(?:qn|qingji|md)$/i, "") || clean;
    result.push({ filename: clean, title: title.trim() || fallback });
  };

  if (format === "md") {
    const re = /\[([^\]]+)\]\(([^)]+\.(?:qn|qingji|md))\)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) {
      push(decodeURIComponent(m[2]), m[1]);
    }
    return result;
  }

  try {
    const doc = decodeDocument(raw);
    const blocks = Array.isArray(doc.content?.content) ? doc.content.content : [];
    const walk = (nodes: JSONContent[]) => {
      for (const node of nodes) {
        if (node.type === "pageCard") {
          const filename = String(node.attrs?.filename || "");
          const title = String(node.attrs?.title || "");
          push(filename, title);
        } else if (node.type === "text" && Array.isArray(node.marks)) {
          for (const mark of node.marks) {
            if (mark.type === "link" && typeof mark.attrs?.href === "string") {
              const href = mark.attrs.href;
              if (/\.(?:qn|qingji|md)$/i.test(href)) {
                try {
                  push(decodeURIComponent(href), node.text || "");
                } catch {
                  push(href, node.text || "");
                }
              }
            }
          }
        }
        if (Array.isArray(node.content)) {
          walk(node.content);
        }
      }
    };
    walk(blocks);
  } catch {
    // 忽略损坏文件
  }
  return result;
}
