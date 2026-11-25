import type { JSONContent } from "@tiptap/core";

export type NoteFormat = "qingji" | "markdown";
export type EditorStyle = "default" | "feishu";
export type QingjiDocument = {
  format: "qingji";
  version: 1;
  content: JSONContent;
  style?: { textColor?: string; [key: string]: unknown };
  [key: string]: unknown;
};
export const emptyDocument = (): QingjiDocument => ({
  format: "qingji",
  version: 1,
  content: { type: "doc", content: [{ type: "paragraph" }] },
});
export function decodeDocument(text: string): QingjiDocument {
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== "object")
    throw new Error("不是有效的轻记文件");
  const doc = value as Partial<QingjiDocument>;
  if (
    doc.format !== "qingji" ||
    doc.version !== 1 ||
    doc.content?.type !== "doc" ||
    !Array.isArray(doc.content.content)
  ) {
    throw new Error("轻记文件格式不受支持或已损坏");
  }
  return doc as QingjiDocument;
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
export function readDefaultFormat(value: string | null): NoteFormat {
  return value === "markdown" ? "markdown" : "qingji";
}
export function readEditorStyle(value: string | null): EditorStyle {
  return value === "feishu" ? "feishu" : "default";
}

/** Checks that editor normalization has not removed any stored content. */
export function preservesOriginal(
  original: unknown,
  normalized: unknown,
): boolean {
  if (Array.isArray(original)) {
    return (
      Array.isArray(normalized) &&
      original.length === normalized.length &&
      original.every((item, index) =>
        preservesOriginal(item, normalized[index]),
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
