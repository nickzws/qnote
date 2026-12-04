import type { JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import type { NoteAnnotation } from "./annotations";

export type EditorStyle =
  | "default"
  | "compact"
  | "editorial"
  | "craft"
  | "warm"
  | "academic"
  | "typewriter"
  | "wechat"
  | "notion"
  | "ink"
  | "handbook";

export type EditorStyleOption = {
  value: EditorStyle;
  label: string;
  desc: string;
  accent: string;
  /** 分组：11 套平铺时挑不出常用的，按用途分组后好找 */
  group: EditorStyleGroup;
};

export type EditorStyleGroup = "reading" | "writing" | "tech" | "publish";

export const EDITOR_STYLE_GROUPS: ReadonlyArray<{
  value: EditorStyleGroup;
  label: string;
  desc: string;
}> = [
  { value: "reading", label: "阅读", desc: "长文精读与沉浸阅读" },
  { value: "writing", label: "写作", desc: "日常写作与手记草稿" },
  { value: "tech", label: "技术", desc: "代码、清单与结构化内容" },
  { value: "publish", label: "发布", desc: "对外发布与长图排版" },
];

export const EDITOR_STYLE_OPTIONS: EditorStyleOption[] = [
  {
    value: "default",
    label: "默认",
    desc: "舒适的中文阅读排版与手记质感",
    accent: "#2563eb",
    group: "writing",
  },
  {
    value: "compact",
    label: "紧凑",
    desc: "高密度排版与紧凑段落节奏",
    accent: "#3370ff",
    group: "writing",
  },
  {
    value: "editorial",
    label: "书卷",
    desc: "杂志衬线精读风，舒展行距适合长文",
    accent: "#8b5cf6",
    group: "reading",
  },
  {
    value: "craft",
    label: "卡片",
    desc: "轻模块质感，圆润块级与柔和微影",
    accent: "#0ea5e9",
    group: "reading",
  },
  {
    value: "warm",
    label: "暖纸",
    desc: "温润米白护眼纸感，适合长时间写作",
    accent: "#d97706",
    group: "reading",
  },
  {
    value: "academic",
    label: "学术",
    desc: "自动章节编号（1. / 1.1），严谨条理",
    accent: "#0f766e",
    group: "tech",
  },
  {
    value: "typewriter",
    label: "打字机",
    desc: "等宽手稿风，极简灰阶适合技术草稿",
    accent: "#475569",
    group: "tech",
  },
  {
    value: "wechat",
    label: "公众号",
    desc: "微信长文排版感，翡翠点缀与卡片引用",
    accent: "#07c160",
    group: "publish",
  },
  {
    value: "notion",
    label: "极简",
    desc: "清爽无框风，极低视觉噪音",
    accent: "#374151",
    group: "tech",
  },
  {
    value: "ink",
    label: "墨韵",
    desc: "东方宣纸留白与竖线雅致标题韵味",
    accent: "#4f6d7a",
    group: "reading",
  },
  {
    value: "handbook",
    label: "蓝图",
    desc: "青蓝结构精读风，默认苹方黑体 15px、渐变章节条与深色代码块",
    accent: "#007d9c",
    group: "publish",
  },
];

const VALID_EDITOR_STYLES = new Set<string>(
  EDITOR_STYLE_OPTIONS.map((o) => o.value),
);
/**
 * 当前 .qn 文档格式版本。写盘时一律写这个值（encodeDocument / Rust 侧），
 * 读盘时由 migrateDocument 把老版本阶梯式升级上来。
 */
export const CURRENT_DOCUMENT_VERSION = 2;

export type QNoteDocument = {
  format: "qingji";
  /** 历史版本联合类型：migrate 内部需要能表示 v1，升到 v2 后老文件仍可读。 */
  version: 1 | 2;
  content: JSONContent;
  style?: { textColor?: string; [key: string]: unknown };
  annotations?: Record<string, NoteAnnotation>;
  [key: string]: unknown;
};
export const emptyDocument = (): QNoteDocument => ({
  format: "qingji",
  version: CURRENT_DOCUMENT_VERSION,
  content: { type: "doc", content: [{ type: "paragraph" }] },
});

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
 * v1 → v2 升级。
 *
 * v2 相对 v1 没有结构变更：批注（顶层 `annotations` 字典 + 节点上的 `annotationId`
 * 外键）在 v1 时代就已经可选落地，所以这里**只升版本号、不改任何字段**。
 *
 * 幂等且无损：
 * - 不覆盖、不丢弃任何既有字段（`annotations` / `style` / 任何靠索引签名透传的
 *   自定义扩展字段都原样保留）；
 * - 只补 `format` 默认值并把 `version` 写成 2，重复执行结果不变。
 */
function migrateV1ToV2(
  doc: Partial<QNoteDocument> & { version?: number },
): QNoteDocument {
  return {
    ...doc,
    format: "qingji",
    version: CURRENT_DOCUMENT_VERSION,
  } as QNoteDocument;
}

/**
 * 格式迁移入口：阶梯式逐级升级。
 *
 * 以后加 v3 时在这里补 `case 2: current = migrateV2ToV3(current);`（继续 fallthrough
 * 到下一个 case），并新增对应的 migrateV2ToV3 —— 老文件才不会一升级就打不开。
 *
 * ⚠️ 每一级 case 都必须显式存在并 fallthrough 到 `case CURRENT_DOCUMENT_VERSION`，
 * 否则老版本文件会掉进 default 报「格式不受支持或已损坏」。
 */
export function migrateDocument(value: unknown): QNoteDocument {
  if (!value || typeof value !== "object") {
    throw new Error("不是有效的 QNote 文件");
  }
  let current = value as Partial<QNoteDocument> & { version?: number };
  switch (current.version) {
    case 1:
      current = migrateV1ToV2(current);
    // fallthrough
    case CURRENT_DOCUMENT_VERSION:
      return current as QNoteDocument;
    default:
      if (typeof current.version === "number" && current.version > CURRENT_DOCUMENT_VERSION) {
        throw new Error(
          `QNote 文件版本 ${current.version} 高于当前应用支持的版本 ${CURRENT_DOCUMENT_VERSION}，请升级应用后再打开`,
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
  original?: Partial<QNoteDocument>,
): string {
  return (
    JSON.stringify(
      {
        ...original,
        format: "qingji",
        version: CURRENT_DOCUMENT_VERSION,
        content,
      } satisfies QNoteDocument,
      null,
      2,
    ) + "\n"
  );
}
export function readEditorStyle(value: string | null): EditorStyle {
  if (value && VALID_EDITOR_STYLES.has(value)) {
    return value as EditorStyle;
  }
  return "default";
}

/**
 * 一次性迁移排版风格的历史取值：旧版本只存过「默认」和一种紧凑排版，
 * 非当前合法风格的历史值统一升级成 compact。
 */
export function migrateEditorStyleStorage(): void {
  try {
    const raw = localStorage.getItem("qingji.editor-style");
    if (raw !== null && !VALID_EDITOR_STYLES.has(raw)) {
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
 * 版本号与 format 标记不属于内容，迁移前后的文件不该被判成「有改动」。
 *
 * ⚠️ 只剥离**文档对象顶层**的 `version` / `format`，绝不递归：节点 attrs 里
 * 如果恰好有叫 version 的属性，必须照常参与比较。
 */
function stripEnvelopeKeys(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const { version: _v, format: _f, ...rest } = value as Record<string, unknown>;
  return rest;
}

/**
 * 语义比较两份已编码的内容：键顺序、可选属性等序列化差异不算改动。
 * 用于「草稿是否真的包含未保存的修改」与「目录笔记要不要重写」这类判断，
 * 避免编辑器重新序列化后误判成“有改动”。
 */
export function isSameDocumentContent(a: string, b: string): boolean {
  if (a === b) return true;
  try {
    return sameJsonValue(
      stripEnvelopeKeys(JSON.parse(a)),
      stripEnvelopeKeys(JSON.parse(b)),
    );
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
    const left = canonicalizeNode(stripEnvelopeKeys(JSON.parse(a))) as Record<string, unknown>;
    const right = canonicalizeNode(stripEnvelopeKeys(JSON.parse(b))) as Record<string, unknown>;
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
