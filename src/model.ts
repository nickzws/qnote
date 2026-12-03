import type { JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import type { NoteAnnotation } from "./annotations";

export type EditorStyle = "default" | "compact";
export type QNoteDocument = {
  format: "qingji";
  version: 1;
  content: JSONContent;
  style?: { textColor?: string; [key: string]: unknown };
  annotations?: Record<string, NoteAnnotation>;
  [key: string]: unknown;
};
export const emptyDocument = (): QNoteDocument => ({
  format: "qingji",
  version: 1,
  content: { type: "doc", content: [{ type: "paragraph" }] },
});
export const CURRENT_DOCUMENT_VERSION = 1;

/** 全应用唯一的 QNote 笔记扩展名：新建、写入、导出、重命名、Android 共用。 */
export const NOTE_EXTENSION = ".qn";

const NOTE_FILENAME_EXTENSION = /\.(qn|md)$/i;

/** 文件名是否是 QNote 结构化笔记。 */
export function isQNoteNoteFilename(filename: string): boolean {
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
  if (isQNoteNoteFilename(filename)) return "qingji";
  if (filename.endsWith(".md")) return "md";
  return null;
}

/**
 * 格式迁移入口。以后加字段时在这里按 version 补 case、填默认值，
 * 老文件才不会一升级就打不开。当前只有 v1。
 */
export function migrateDocument(value: unknown): QNoteDocument {
  if (!value || typeof value !== "object") {
    throw new Error("不是有效的 QNote 文件");
  }
  const doc = value as Partial<QNoteDocument> & { version?: number };
  switch (doc.version) {
    case CURRENT_DOCUMENT_VERSION:
      return doc as QNoteDocument;
    default:
      if (typeof doc.version === "number" && doc.version > CURRENT_DOCUMENT_VERSION) {
        throw new Error(
          `QNote 文件版本 ${doc.version} 高于当前应用支持的版本 ${CURRENT_DOCUMENT_VERSION}，请升级应用后再打开`,
        );
      }
      throw new Error("QNote 文件格式不受支持或已损坏");
  }
}

export function decodeDocument(text: string): QNoteDocument {
  const doc = migrateDocument(JSON.parse(text));
  if (
    doc.format !== "qingji" ||
    doc.content?.type !== "doc" ||
    !Array.isArray(doc.content.content)
  ) {
    throw new Error("QNote 文件格式不受支持或已损坏");
  }
  return doc;
}
export function encodeDocument(
  content: JSONContent,
  original?: QNoteDocument,
): string {
  return (
    JSON.stringify(
      {
        ...original,
        format: "qingji",
        version: 1,
        content,
      } satisfies QNoteDocument,
      null,
      2,
    ) + "\n"
  );
}
export function readEditorStyle(value: string | null): EditorStyle {
  return value === "compact" ? "compact" : "default";
}

/**
 * 一次性迁移排版风格的历史取值：旧版本只存过「默认」和一种紧凑排版，
 * 非 default / compact 的历史值统一升级成 compact。
 */
export function migrateEditorStyleStorage(): void {
  try {
    const raw = localStorage.getItem("qingji.editor-style");
    if (raw !== null && raw !== "default" && raw !== "compact") {
      localStorage.setItem("qingji.editor-style", "compact");
    }
  } catch {
    // 受限环境下忽略
  }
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

/** 属性值为空 / 默认值时视为与「没有这个属性」等价。 */
function isDefaultAttrValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    value === false ||
    value === 0
  );
}

/**
 * 有些 schema 默认值不是空值：表格单元格默认跨 1 格，链接默认带 rel。
 * 编辑器会把它们补全，序列化后多出来的默认值不算改动。
 */
const SCHEMA_DEFAULT_ATTR_VALUES: Record<string, unknown> = {
  colspan: 1,
  rowspan: 1,
  rel: "noopener noreferrer nofollow",
  target: "_blank",
  start: 1,
};

const NODE_OR_MARK_DEFAULT_ATTRS: Record<string, Record<string, unknown>> = {
  codeBlock: { language: "plaintext" },
  callout: { kind: "note" },
  memoryTape: { mode: "cover", color: "cream", seed: 7 },
  underline: { style: "solid", thickness: "normal" },
  outlineList: { variant: "outline", arrowSide: "right" },
  columnGroup: { columns: 2 },
  todoProgressBar: { title: "本节任务进度", scope: "section" },
  tabPanel: { label: "标签 1" },
  annotation: { color: "crimson" },
};

function isSchemaDefaultAttr(
  nodeOrMarkType: string | undefined,
  attrKey: string,
  value: unknown,
): boolean {
  if (isDefaultAttrValue(value)) return true;
  if (
    Object.prototype.hasOwnProperty.call(SCHEMA_DEFAULT_ATTR_VALUES, attrKey) &&
    SCHEMA_DEFAULT_ATTR_VALUES[attrKey] === value
  ) {
    return true;
  }
  const typedDefaults = nodeOrMarkType
    ? NODE_OR_MARK_DEFAULT_ATTRS[nodeOrMarkType]
    : undefined;
  return Boolean(
    typedDefaults &&
      Object.prototype.hasOwnProperty.call(typedDefaults, attrKey) &&
      typedDefaults[attrKey] === value,
  );
}

function sortRecord(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) out[key] = value[key];
  return out;
}

function canonicalizeNode(value: unknown): unknown {
  if (Array.isArray(value)) {
    return expandParagraphImages(coalesceCanonicalText(value.map(canonicalizeNode)));
  }
  if (!value || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const nodeOrMarkType =
    typeof source.type === "string" ? source.type : undefined;
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(source)) {
    if (key === "attrs" && raw && typeof raw === "object" && !Array.isArray(raw)) {
      const attrs: Record<string, unknown> = {};
      for (const [attrKey, attrValue] of Object.entries(
        raw as Record<string, unknown>,
      )) {
        // ProseMirror 会补全 schema 默认值，序列化时多出来的默认值或空字符串/tight 不算改动
        if (
          attrValue === "" ||
          attrKey === "tight" ||
          isSchemaDefaultAttr(nodeOrMarkType, attrKey, attrValue)
        ) {
          continue;
        }
        attrs[attrKey] = canonicalizeNode(attrValue);
      }
      if (Object.keys(attrs).length > 0) out.attrs = sortRecord(attrs);
      continue;
    }
    if (key === "marks" && Array.isArray(raw)) {
      const marks = raw
        .map((mark) => canonicalizeNode(mark) as Record<string, unknown>)
        .sort((left, right) =>
          JSON.stringify(left).localeCompare(JSON.stringify(right)),
        );
      // schema 优先级会重排 marks，顺序不同不算改动
      if (marks.length > 0) out.marks = marks;
      continue;
    }
    if (key === "content" && Array.isArray(raw)) {
      const children = expandParagraphImages(
        coalesceCanonicalText(raw.map(canonicalizeNode)),
      );
      if (children.length > 0) out.content = children;
      continue;
    }
    out[key] = canonicalizeNode(raw);
  }
  return sortRecord(out);
}

/** 合并相邻、marks 完全等价的文本节点；丢掉空文本节点。 */
function coalesceCanonicalText(items: unknown[]): unknown[] {
  const result: unknown[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      result.push(item);
      continue;
    }
    const node = item as Record<string, unknown>;
    if (node.type !== "text") {
      result.push(node);
      continue;
    }
    const text = typeof node.text === "string" ? node.text : "";
    if (text.length === 0) continue;
    const previous = result[result.length - 1] as Record<string, unknown> | undefined;
    if (
      previous &&
      previous.type === "text" &&
      JSON.stringify(previous.marks ?? null) === JSON.stringify(node.marks ?? null)
    ) {
      result[result.length - 1] = {
        ...previous,
        text: `${String(previous.text || "")}${text}`,
      };
      continue;
    }
    result.push(node);
  }
  return result;
}

function isEmptyParagraph(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const record = node as Record<string, unknown>;
  return (
    record.type === "paragraph" &&
    !record.attrs &&
    (!Array.isArray(record.content) || record.content.length === 0)
  );
}

/**
 * 语义等价比较：忽略序列化噪音（默认属性、marks 顺序、相邻文本节点拆分、
 * 末尾自动补的空段落），但任何真实文字 / 属性变化仍然算不同。
 * 用于「草稿是否值得提示」「这次改动是否需要落盘」这类判断。
 */
export function isEquivalentDocumentContent(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    const left = canonicalizeNode(JSON.parse(a)) as Record<string, unknown>;
    const right = canonicalizeNode(JSON.parse(b)) as Record<string, unknown>;
    const stripTrailingBlank = (node: Record<string, unknown>) => {
      const content = node?.content;
      if (!Array.isArray(content)) return;
      while (content.length > 0 && isEmptyParagraph(content[content.length - 1])) {
        content.pop();
      }
    };
    stripTrailingBlank(left);
    stripTrailingBlank(right);
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return (
      a.replace(/\r\n/g, "\n").trimEnd() === b.replace(/\r\n/g, "\n").trimEnd()
    );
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
function expandParagraphImages(items: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const item of items) {
    if (
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      (item as Record<string, unknown>).type === "paragraph" &&
      Array.isArray((item as Record<string, unknown>).content)
    ) {
      const children = (item as Record<string, unknown>).content as unknown[];
      if (
        children.some(
          (c) =>
            c &&
            typeof c === "object" &&
            !Array.isArray(c) &&
            (c as Record<string, unknown>).type === "image",
        )
      ) {
        let textBuf: unknown[] = [];
        const flushText = () => {
          if (textBuf.length > 0) {
            out.push({
              ...(item as Record<string, unknown>),
              content: textBuf,
            });
            textBuf = [];
          }
        };
        for (const c of children) {
          if (
            c &&
            typeof c === "object" &&
            !Array.isArray(c) &&
            (c as Record<string, unknown>).type === "image"
          ) {
            flushText();
            out.push(c);
          } else {
            textBuf.push(c);
          }
        }
        flushText();
        continue;
      }
    }
    out.push(item);
  }
  return out;
}

export function preservesOriginal(
  original: unknown,
  normalized: unknown,
): boolean {
  if (Array.isArray(original)) {
    if (!Array.isArray(normalized)) return false;
    const origCoalesced = expandParagraphImages(
      coalesceAdjacentTextNodes(original),
    );
    const normCoalesced = expandParagraphImages(
      coalesceAdjacentTextNodes(normalized),
    );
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
      // Allow ProseMirror to omit harmless empty arrays/objects/strings or null defaults
      if (value === null || value === undefined || value === "") {
        return (
          !Object.prototype.hasOwnProperty.call(current, key) ||
          current[key] == null ||
          current[key] === ""
        );
      }
      if (key === "tight" && typeof value === "boolean") {
        return true;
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

const HARMLESS_IGNORED_ATTRS = new Set(["tight"]);

/**
 * 检查文档 JSON 是否包含当前编辑器 schema 无法识别的节点类型、Mark 类型或未知非空属性。
 * 相比逐节点结构比对，能避免 Markdown 导入/规整（如列表内图片拆分、默认属性补齐）导致的误报。
 */
export function hasUnsupportedSchemaContent(
  doc: unknown,
  schema: Schema,
): boolean {
  const checkNode = (node: unknown): boolean => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return false;
    const rec = node as Record<string, unknown>;
    const typeName = typeof rec.type === "string" ? rec.type : "";
    if (!typeName) return true;
    const nodeType = schema.nodes[typeName];
    if (!nodeType) return true;

    if (rec.attrs && typeof rec.attrs === "object" && !Array.isArray(rec.attrs)) {
      const allowedAttrs = nodeType.spec.attrs || {};
      for (const [key, val] of Object.entries(
        rec.attrs as Record<string, unknown>,
      )) {
        if (val === null || val === undefined || val === "") continue;
        if (HARMLESS_IGNORED_ATTRS.has(key)) continue;
        if (!Object.prototype.hasOwnProperty.call(allowedAttrs, key)) {
          return true;
        }
      }
    }

    if (Array.isArray(rec.marks)) {
      for (const m of rec.marks) {
        if (!m || typeof m !== "object" || Array.isArray(m)) return true;
        const mRec = m as Record<string, unknown>;
        const markName = typeof mRec.type === "string" ? mRec.type : "";
        const markType = markName ? schema.marks[markName] : undefined;
        if (!markType) return true;
        if (
          mRec.attrs &&
          typeof mRec.attrs === "object" &&
          !Array.isArray(mRec.attrs)
        ) {
          const allowedMarkAttrs = markType.spec.attrs || {};
          for (const [key, val] of Object.entries(
            mRec.attrs as Record<string, unknown>,
          )) {
            if (val === null || val === undefined || val === "") continue;
            if (!Object.prototype.hasOwnProperty.call(allowedMarkAttrs, key)) {
              return true;
            }
          }
        }
      }
    }

    if (Array.isArray(rec.content)) {
      for (const child of rec.content) {
        if (checkNode(child)) return true;
      }
    }
    return false;
  };

  return checkNode(doc);
}
