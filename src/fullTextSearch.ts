import type { JSONContent } from "@tiptap/core";
import { decodeDocument } from "./model";
import type { Note } from "./types";

export type FullTextMatch = {
  note: Note;
  titleMatch: boolean;
  snippet?: string;
};

function collectPlainText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  const parts: string[] = [];
  if (node.type === "qaBlock" && typeof node.attrs?.question === "string") {
    parts.push(node.attrs.question);
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      parts.push(collectPlainText(child));
    }
  }
  return parts.join(
    node.type === "paragraph" || node.type === "heading" ? "\n" : " ",
  );
}

/** 把磁盘原文转成可检索的纯文本，供上层缓存复用。 */
export function extractPlainText(note: Note, raw: string): string {
  if (note.format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      return collectPlainText(doc.content).replace(/\s+/g, " ").trim();
    } catch {
      return "";
    }
  }
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*`_\[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 在已提取的纯文本里匹配，避免每次改关键词都重读文件。 */
export function matchPlainText(
  note: Note,
  plain: string,
  query: string,
): FullTextMatch | null {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return null;

  const titleMatch = note.name.toLocaleLowerCase().includes(q);
  const lowerPlain = plain.toLocaleLowerCase();
  const idx = lowerPlain.indexOf(q);

  if (!titleMatch && idx === -1) return null;

  let snippet: string | undefined;
  if (idx !== -1) {
    const start = Math.max(0, idx - 18);
    const end = Math.min(plain.length, idx + q.length + 28);
    snippet =
      (start > 0 ? "…" : "") +
      plain.slice(start, end).trim() +
      (end < plain.length ? "…" : "");
  }

  return { note, titleMatch, snippet };
}

/** Searches a note's raw disk content (convenience wrapper, no caching). */
export function matchNoteQuery(
  note: Note,
  raw: string,
  query: string,
): FullTextMatch | null {
  return matchPlainText(note, extractPlainText(note, raw), query);
}

/** Counts CJK characters + Latin words and estimates reading time in minutes. */
export function countWordsAndReadingTime(text: string): {
  words: number;
  minutes: number;
} {
  const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latin = (
    text
      .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ")
      .match(/[A-Za-z0-9_]+/g) || []
  ).length;
  const words = cjk + latin;
  const minutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 300));
  return { words, minutes };
}
