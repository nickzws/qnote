import type { JSONContent } from "@tiptap/core";
import type { NoteAnnotation } from "./annotations";

export type EditorStyle = "default" | "feishu";
export type QingjiDocument = {
  format: "qingji";
  version: 1;
  content: JSONContent;
  style?: { textColor?: string; [key: string]: unknown };
  annotations?: Record<string, NoteAnnotation>;
  [key: string]: unknown;
};
export const emptyDocument = (): QingjiDocument => ({
  format: "qingji",
  version: 1,
  content: { type: "doc", content: [{ type: "paragraph" }] },
});
export const CURRENT_DOCUMENT_VERSION = 1;

/** 全应用唯一的轻记笔记扩展名：新建、写入、导出、重命名、Android 共用。 */
export const NOTE_EXTENSION = ".qn";

const NOTE_FILENAME_EXTENSION = /\.(qn|md)$/i;

/** 文件名是否是轻记结构化笔记。 */
export function isQingjiNoteFilename(filename: string): boolean {
  return filename.endsWith(NOTE_EXTENSION);
}

/** 去掉扩展名，得到列表中显示的名称。 */
export function noteNameFromFilename(filename: string): string {
  return filename.replace(NOTE_FILENAME_EXTENSION, "");
}

/** 由文件名推断笔记格式；非笔记文件返回 null。 */
export function noteFormatFromFilename(
  filename: string,
): "qingji" | "md" | null {
  if (isQingjiNoteFilename(filename)) return "qingji";
  if (filename.endsWith(".md")) return "md";
  return null;
}

/**
 * 格式迁移入口。以后加字段时在这里按 version 补 case、填默认值，
 * 老文件才不会一升级就打不开。当前只有 v1。
 */
export function migrateDocument(value: unknown): QingjiDocument {
  if (!value || typeof value !== "object") {
    throw new Error("不是有效的轻记文件");
  }
  const doc = value as Partial<QingjiDocument> & { version?: number };
  switch (doc.version) {
    case CURRENT_DOCUMENT_VERSION:
      return doc as QingjiDocument;
    default:
      if (typeof doc.version === "number" && doc.version > CURRENT_DOCUMENT_VERSION) {
        throw new Error(
          `轻记文件版本 ${doc.version} 高于当前应用支持的版本 ${CURRENT_DOCUMENT_VERSION}，请升级应用后再打开`,
        );
      }
      throw new Error("轻记文件格式不受支持或已损坏");
  }
}

export function decodeDocument(text: string): QingjiDocument {
  const doc = migrateDocument(JSON.parse(text));
  if (
    doc.format !== "qingji" ||
    doc.content?.type !== "doc" ||
    !Array.isArray(doc.content.content)
  ) {
    throw new Error("轻记文件格式不受支持或已损坏");
  }
  return doc;
}
export function encodeDocument(
  content: JSONContent,
  original?: QingjiDocument,
): string {
  return (
    JSON.stringify(
      {
        ...original,
        format: "qingji",
        version: 1,
        content,
      } satisfies QingjiDocument,
      null,
      2,
    ) + "\n"
  );
}
export function readEditorStyle(value: string | null): EditorStyle {
  return value === "feishu" ? "feishu" : "default";
}

function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => sameJsonValue(item, b[index]));
  }
  if (typeof a !== "object") return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) => key in right && sameJsonValue(left[key], right[key]),
  );
}

/**
 * 语义比较两份已编码的内容：键顺序、可选属性等序列化差异不算改动。
 * 用于「草稿是否真的包含未保存的修改」与「目录笔记要不要重写」这类判断，
 * 避免编辑器重新序列化后误判成“有改动”。
 */
export function isSameDocumentContent(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return sameJsonValue(JSON.parse(a), JSON.parse(b));
  } catch {
    return false;
  }
}

function canonicalMarksKey(marks: unknown): string {
  if (!Array.isArray(marks) || marks.length === 0) return "";
  return marks
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === "object"))
    .map((m) => {
      const attrs =
        m.attrs && typeof m.attrs === "object" && !Array.isArray(m.attrs)
          ? Object.fromEntries(
              Object.entries(m.attrs as Record<string, unknown>)
                .filter(([, v]) => v !== null && v !== undefined)
                .sort(([a], [b]) => a.localeCompare(b)),
            )
          : {};
      return JSON.stringify({ type: m.type, attrs });
    })
    .sort()
    .join("|");
}

/**
 * 合并相邻且 marks 完全等价的文本节点，并忽略 ProseMirror 不允许的空文本节点。
 * 这样 ProseMirror 加载时自动合并相邻文本不会误报“不支持的内容”。
 */
function coalesceAdjacentTextNodes(items: unknown[]): unknown[] {
  const result: unknown[] = [];
  for (const item of items) {
    if (
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      (item as Record<string, unknown>).type === "text"
    ) {
      const cur = item as Record<string, unknown>;
      const text = typeof cur.text === "string" ? cur.text : "";
      if (text.length === 0) continue;
      const prev = result[result.length - 1];
      if (
        prev &&
        typeof prev === "object" &&
        !Array.isArray(prev) &&
        (prev as Record<string, unknown>).type === "text" &&
        canonicalMarksKey((prev as Record<string, unknown>).marks) ===
          canonicalMarksKey(cur.marks)
      ) {
        result[result.length - 1] = {
          ...(prev as Record<string, unknown>),
          text: `${(prev as Record<string, unknown>).text || ""}${text}`,
        };
        continue;
      }
    }
    result.push(item);
  }
  return result;
}

/** Checks that editor normalization has not removed any stored content. */
export function preservesOriginal(
  original: unknown,
  normalized: unknown,
): boolean {
  if (Array.isArray(original)) {
    if (!Array.isArray(normalized)) return false;
    const origCoalesced = coalesceAdjacentTextNodes(original);
    const normCoalesced = coalesceAdjacentTextNodes(normalized);
    return (
      origCoalesced.length === normCoalesced.length &&
      origCoalesced.every((item, index) =>
        preservesOriginal(item, normCoalesced[index]),
      )
    );
  }
  if (original && typeof original === "object") {
    if (
      !normalized ||
      typeof normalized !== "object" ||
      Array.isArray(normalized)
    )
      return false;
    const current = normalized as Record<string, unknown>;
    return Object.entries(original).every(([key, value]) => {
      // Allow ProseMirror to omit harmless empty arrays/objects or null defaults
      if (value === null || value === undefined) {
        return !Object.prototype.hasOwnProperty.call(current, key) || current[key] == null;
      }
      if (
        (key === "content" || key === "marks") &&
        Array.isArray(value) &&
        value.length === 0
      ) {
        return (
          !Object.prototype.hasOwnProperty.call(current, key) ||
          (Array.isArray(current[key]) && (current[key] as unknown[]).length === 0)
        );
      }
      // ProseMirror 会按 schema 优先级重排 marks，顺序无关
      if (key === "marks" && Array.isArray(value)) {
        const curMarks = current[key];
        if (!Array.isArray(curMarks)) return false;
        return value.every((origMark) =>
          curMarks.some((normMark) => preservesOriginal(origMark, normMark)),
        );
      }
      if (
        key === "attrs" &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.keys(value as Record<string, unknown>).length === 0
      ) {
        return true;
      }
      return (
        Object.prototype.hasOwnProperty.call(current, key) &&
        preservesOriginal(value, current[key])
      );
    });
  }
  return original === normalized;
}
