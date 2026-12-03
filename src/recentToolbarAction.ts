import type { TapeColor, TapeMode } from "./extensions/MemoryTape";

export type RecentToolbarAction =
  | { kind: "bold" }
  | { kind: "italic" }
  | { kind: "strike" }
  | { kind: "code" }
  | { kind: "highlight"; color: string; label?: string }
  | { kind: "textColor"; color: string; label?: string }
  | {
      kind: "underline";
      color: string;
      style: "solid" | "wavy";
      thickness: "normal" | "bold";
      label?: string;
    }
  | { kind: "tape"; mode: TapeMode; color: TapeColor; label?: string }
  | { kind: "link" }
  | { kind: "formula" }
  | { kind: "annotation" }
  | { kind: "heading"; level: number }
  | { kind: "taskList" }
  | { kind: "bulletList" }
  | { kind: "outlineList" }
  | { kind: "blockquote" }
  | { kind: "codeBlock" }
  | { kind: "table" }
  | { kind: "callout" }
  | { kind: "qa" };

export type RecentToolbarScope = "desktop" | "mobile";

const STORAGE_KEYS: Record<RecentToolbarScope, string> = {
  desktop: "qingji.recent-toolbar-action.desktop.v1",
  mobile: "qingji.recent-toolbar-action.mobile.v1",
};

const VALID_KINDS = new Set<RecentToolbarAction["kind"]>([
  "bold",
  "italic",
  "strike",
  "code",
  "highlight",
  "textColor",
  "underline",
  "tape",
  "link",
  "formula",
  "annotation",
  "heading",
  "taskList",
  "bulletList",
  "outlineList",
  "blockquote",
  "codeBlock",
  "table",
  "callout",
  "qa",
]);

export function loadRecentToolbarAction(
  scope: RecentToolbarScope,
): RecentToolbarAction | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS[scope]);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RecentToolbarAction> | null;
    if (!parsed || typeof parsed.kind !== "string") return null;
    if (!VALID_KINDS.has(parsed.kind as RecentToolbarAction["kind"])) return null;
    if (
      (parsed.kind === "highlight" || parsed.kind === "textColor") &&
      typeof (parsed as { color?: unknown }).color !== "string"
    ) {
      return null;
    }
    if (
      parsed.kind === "underline" &&
      typeof (parsed as { color?: unknown }).color !== "string"
    ) {
      return null;
    }
    if (
      parsed.kind === "tape" &&
      typeof (parsed as { mode?: unknown }).mode !== "string"
    ) {
      return null;
    }
    return parsed as RecentToolbarAction;
  } catch {
    return null;
  }
}

export function saveRecentToolbarAction(
  scope: RecentToolbarScope,
  action: RecentToolbarAction,
): void {
  try {
    localStorage.setItem(STORAGE_KEYS[scope], JSON.stringify(action));
  } catch {
    /* ignore */
  }
}

export function formatRecentToolbarActionLabel(
  action: RecentToolbarAction,
): string {
  switch (action.kind) {
    case "bold":
      return "加粗";
    case "italic":
      return "斜体";
    case "strike":
      return "删除线（中划线）";
    case "code":
      return "行内代码";
    case "highlight":
      return action.label || "高亮";
    case "textColor":
      return action.label || "文字颜色";
    case "underline": {
      if (action.label) return action.label;
      if (action.style === "wavy") return "波浪下划线";
      if (action.thickness === "bold") return "粗下划线";
      return "下划线";
    }
    case "tape": {
      if (action.label) return action.label;
      if (action.mode === "cloze") return "部分遮盖胶带";
      if (action.mode === "transparent") return "透明胶带";
      return "全遮胶带";
    }
    case "link":
      return "链接";
    case "formula":
      return "公式";
    case "annotation":
      return "备注";
    case "heading":
      return `标题 H${action.level}`;
    case "taskList":
      return "任务清单";
    case "bulletList":
      return "无序列表";
    case "outlineList":
      return "大纲笔记";
    case "blockquote":
      return "引用";
    case "codeBlock":
      return "代码块";
    case "table":
      return "插入表格";
    case "callout":
      return "提示块";
    case "qa":
      return "问答块";
  }
}

export function isRecentToolbarActionAllowed(
  action: RecentToolbarAction | null,
  opts: {
    highlightOnly?: boolean;
    isQNote?: boolean;
    hasTapeSupport?: boolean;
    hasAnnotation?: boolean;
  },
): action is RecentToolbarAction {
  if (!action) return false;
  if (opts.highlightOnly) {
    if (action.kind === "tape") return Boolean(opts.hasTapeSupport);
    return action.kind === "highlight" || action.kind === "underline";
  }
  if (!opts.isQNote) {
    return (
      action.kind === "bold" ||
      action.kind === "italic" ||
      action.kind === "strike" ||
      action.kind === "code" ||
      action.kind === "link" ||
      action.kind === "heading" ||
      action.kind === "taskList" ||
      action.kind === "bulletList" ||
      action.kind === "blockquote" ||
      action.kind === "codeBlock"
    );
  }
  if (action.kind === "tape" && !opts.hasTapeSupport) return false;
  if (action.kind === "annotation" && !opts.hasAnnotation) return false;
  return true;
}
