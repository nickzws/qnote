import { useEffect, useState } from "react";
import type { Node as PMNode } from "@tiptap/pm/model";

export type AnnotationDisplayMode = "compact" | "standard";
export type AnnotationColor = "crimson" | "blue" | "green" | "amber" | "violet";

export type NoteAnnotation = {
  id: string;
  text: string;
  quote?: string;
  images?: string[];
  targetKind: "inline" | "block" | "image";
  color?: AnnotationColor;
  createdAt: number;
  updatedAt: number;
};

export type OrderedAnnotationAnchor = {
  id: string;
  index: number;
  pos: number;
  endPos: number;
  quote: string;
  kind: "inline" | "block" | "image";
  color: AnnotationColor;
};

const MODE_STORAGE_KEY = "qingji.annotation-mode.v1";
const MODE_CHANGE_EVENT = "qingji:annotation-mode";

export const ANNOTATION_COLORS: ReadonlyArray<{
  id: AnnotationColor;
  label: string;
  hex: string;
}> = [
  { id: "crimson", label: "朱砂红", hex: "#dc4c4c" },
  { id: "blue", label: "晴空蓝", hex: "#2563eb" },
  { id: "green", label: "苔藓绿", hex: "#16a34a" },
  { id: "amber", label: "琥珀橙", hex: "#d97706" },
  { id: "violet", label: "柔紫", hex: "#7c3aed" },
];

export function pickNextAnnotationColor(existingCount: number): AnnotationColor {
  const idx = Math.abs(Math.floor(existingCount)) % ANNOTATION_COLORS.length;
  return ANNOTATION_COLORS[idx].id;
}

export const ANNOTATION_MODE_OPTIONS: ReadonlyArray<{
  value: AnnotationDisplayMode;
  label: string;
  desc: string;
}> = [
  {
    value: "compact",
    label: "简约模式",
    desc: "语文课本注释风：右上角显示 ①②③ 圆圈角标，悬停预览，点击展开右栏",
  },
  {
    value: "standard",
    label: "标准模式",
    desc: "Word 审阅连线风：柔和红框标出内容，并以引线直连右侧备注卡片",
  },
];

export function normalizeAnnotationColor(raw: unknown): AnnotationColor {
  if (
    raw === "amber" ||
    raw === "blue" ||
    raw === "green" ||
    raw === "violet"
  ) {
    return raw;
  }
  return "crimson";
}

export function loadAnnotationMode(): AnnotationDisplayMode {
  if (typeof window === "undefined") return "compact";
  try {
    return window.localStorage.getItem(MODE_STORAGE_KEY) === "standard"
      ? "standard"
      : "compact";
  } catch {
    return "compact";
  }
}

export function saveAnnotationMode(
  mode: AnnotationDisplayMode,
): AnnotationDisplayMode {
  const next: AnnotationDisplayMode =
    mode === "standard" ? "standard" : "compact";
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      /* 忽略隐私模式写入失败 */
    }
    window.dispatchEvent(new CustomEvent(MODE_CHANGE_EVENT, { detail: next }));
  }
  return next;
}

export function useAnnotationMode(): [
  AnnotationDisplayMode,
  (mode: AnnotationDisplayMode) => void,
] {
  const [mode, setMode] = useState<AnnotationDisplayMode>(() =>
    loadAnnotationMode(),
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = () => setMode(loadAnnotationMode());
    window.addEventListener(MODE_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(MODE_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return [mode, saveAnnotationMode];
}

/** 1–20 使用带圈数字 ①–⑳（语文课本注释风格），超过 20 使用 (21) */
export function formatCircledNumber(n: number): string {
  if (n >= 1 && n <= 20) {
    return String.fromCodePoint(0x245f + n);
  }
  return `(${n})`;
}

export function createAnnotationId(): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `an_${Date.now().toString(36)}_${rand}`;
}

export function formatAnnotationTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  const pad = (v: number) => String(v).padStart(2, "0");
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 提取所有行内与块级/图片备注锚点：
 * - 若传入 annotations 字典，严格按 createdAt 升序（最先写的永远是 ①，不随新增乱序）
 * - 否则按文档出现顺序分配 1-based 序号
 */
export function collectOrderedAnnotationAnchors(
  doc: PMNode,
  annotations?: Record<string, NoteAnnotation>,
): OrderedAnnotationAnchor[] {
  const map = new Map<string, OrderedAnnotationAnchor>();
  const ordered: OrderedAnnotationAnchor[] = [];

  doc.descendants((node, pos) => {
    const blockId =
      typeof node.attrs?.annotationId === "string"
        ? node.attrs.annotationId.trim()
        : "";
    if (blockId && !map.has(blockId)) {
      const isImage =
        node.type.name === "image" || node.type.name === "imageGrid";
      const quote = isImage
        ? String(node.attrs?.alt || "").trim() || "图片"
        : node.textContent.trim().slice(0, 60);
      const entry: OrderedAnnotationAnchor = {
        id: blockId,
        index: ordered.length + 1,
        pos,
        endPos: pos + node.nodeSize,
        quote,
        kind: isImage ? "image" : "block",
        color: normalizeAnnotationColor(
          annotations?.[blockId]?.color ?? node.attrs?.annotationColor,
        ),
      };
      map.set(blockId, entry);
      ordered.push(entry);
    }

    if (node.isText && node.marks.length > 0) {
      for (const mark of node.marks) {
        if (mark.type.name !== "annotation") continue;
        const id = String(mark.attrs?.annotationId || "").trim();
        if (!id) continue;
        const existing = map.get(id);
        const text = node.text || "";
        if (existing) {
          existing.endPos = Math.max(existing.endPos, pos + node.nodeSize);
          if (existing.quote.length < 60 && text) {
            existing.quote = (existing.quote + text).slice(0, 60);
          }
        } else {
          const entry: OrderedAnnotationAnchor = {
            id,
            index: ordered.length + 1,
            pos,
            endPos: pos + node.nodeSize,
            quote: text.slice(0, 60),
            kind: "inline",
            color: normalizeAnnotationColor(
              annotations?.[id]?.color ?? mark.attrs?.color,
            ),
          };
          map.set(id, entry);
          ordered.push(entry);
        }
      }
    }
    return true;
  });

  if (annotations) {
    ordered.sort((a, b) => {
      const ta = annotations[a.id]?.createdAt ?? Number.MAX_SAFE_INTEGER;
      const tb = annotations[b.id]?.createdAt ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return a.pos - b.pos;
    });
    ordered.forEach((item, idx) => {
      item.index = idx + 1;
    });
  }

  return ordered;
}
