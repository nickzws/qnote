import type { Editor } from "@tiptap/core";
import type { ExtraContextAction } from "./contextMenuGuard";
import type { TapeColor, TapeMode } from "./extensions/MemoryTape";

const DEFAULT_HIGHLIGHT_COLOR = "#fff3b0";
const DEFAULT_UNDERLINE_COLOR = "#2563eb";

const TAPE_ICON_SVG =
  '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M8 7v10M16 7v10"/>';
const TAPE_CLEAR_ICON_SVG =
  '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/>';
const HIGHLIGHT_ICON_SVG =
  '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>';
const UNDERLINE_ICON_SVG =
  '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" y1="20" x2="20" y2="20"/>';
const ANNOTATION_ICON_SVG =
  '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="9" y1="10" x2="15" y2="10"/><line x1="12" y1="7" x2="12" y2="13"/>';

export type EditorTextRange = { from: number; to: number };

/** 解析编辑器当前选区（兼容只读/锁定复习态下的浏览器原生选区）。 */
export function resolveEditorSelectionRange(
  editor: Editor | null,
): EditorTextRange | null {
  if (!editor || editor.isDestroyed) return null;
  const { from, to } = editor.state.selection;
  if (to > from) return { from, to };

  if (typeof window === "undefined" || typeof window.getSelection !== "function") {
    return null;
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const dom = editor.view?.dom;
  if (!dom || !dom.contains(range.startContainer) || !dom.contains(range.endContainer)) {
    return null;
  }
  try {
    const a = editor.view.posAtDOM(range.startContainer, range.startOffset);
    const b = editor.view.posAtDOM(range.endContainer, range.endOffset);
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    return end > start ? { from: start, to: end } : null;
  } catch {
    return null;
  }
}

/** 统计文档中高亮与划线的连续片段数量。 */
export function countEditorHighlightAndUnderline(editor: Editor | null): {
  highlightCount: number;
  underlineCount: number;
} {
  if (!editor || editor.isDestroyed) {
    return { highlightCount: 0, underlineCount: 0 };
  }
  let highlightCount = 0;
  let underlineCount = 0;
  let inHl = false;
  let inUl = false;
  editor.state.doc.descendants((node) => {
    if (!node.isText) {
      inHl = false;
      inUl = false;
      return;
    }
    const hasHl = node.marks.some((m) => m.type.name === "highlight");
    const hasUl = node.marks.some((m) => m.type.name === "underline");
    if (hasHl && !inHl) highlightCount += 1;
    inHl = hasHl;
    if (hasUl && !inUl) underlineCount += 1;
    inUl = hasUl;
  });
  return { highlightCount, underlineCount };
}

function applyTapeModeToRange(
  editor: Editor,
  range: EditorTextRange,
  mode: TapeMode | null,
  color: TapeColor = "cream",
  onChanged?: () => void,
): void {
  if (editor.isDestroyed) return;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return;
  const { tr } = editor.state;
  tr.removeMark(range.from, range.to, markType);
  if (mode) {
    const seed = Math.floor(Math.random() * 89) + 11;
    tr.addMark(range.from, range.to, markType.create({ mode, color, seed }));
  }
  editor.view.dispatch(tr);
  onChanged?.();
}

function toggleMarkInRange(
  editor: Editor,
  range: EditorTextRange,
  markName: "highlight" | "underline",
  currentlyActive: boolean,
  attrs: Record<string, unknown>,
  onChanged?: () => void,
): void {
  if (editor.isDestroyed) return;
  const markType = editor.schema.marks[markName];
  if (!markType) return;
  const { tr } = editor.state;
  tr.removeMark(range.from, range.to, markType);
  if (!currentlyActive) {
    tr.addMark(range.from, range.to, markType.create(attrs));
  }
  editor.view.dispatch(tr);
  onChanged?.();
}

/**
 * 为所有支持高亮 / 划线 / 记忆胶带的编辑器构造统一的右键选区操作项。
 */
export function buildSelectionMarkContextActions(
  editor: Editor | null,
  options: {
    canHighlight?: boolean;
    tapeColor?: TapeColor;
    onChanged?: () => void;
    onAddAnnotation?: () => void;
  } = {},
): ExtraContextAction[] {
  const {
    canHighlight = true,
    tapeColor = "cream",
    onChanged,
    onAddAnnotation,
  } = options;
  if (!editor || editor.isDestroyed || !canHighlight) return [];

  const range = resolveEditorSelectionRange(editor);
  if (!range || range.to <= range.from) return [];

  const actions: ExtraContextAction[] = [];
  const { memoryTape, highlight, underline } = editor.schema.marks;

  let hasTape = false;
  let activeTapeMode: TapeMode | null = null;
  let hasHighlight = false;
  let hasUnderline = false;

  editor.state.doc.nodesBetween(range.from, range.to, (node) => {
    if (!node.isText) return true;
    for (const m of node.marks) {
      if (memoryTape && m.type === memoryTape) {
        hasTape = true;
        if (!activeTapeMode) {
          activeTapeMode = (m.attrs?.mode as TapeMode) || "cover";
        }
      } else if (highlight && m.type === highlight) {
        hasHighlight = true;
      } else if (underline && m.type === underline) {
        hasUnderline = true;
      }
    }
    return true;
  });

  if (memoryTape) {
    actions.push(
      {
        id: "tape-cover",
        label: activeTapeMode === "cover" ? "胶带 · 全遮（已贴）" : "贴胶带 · 全遮",
        iconSvg: TAPE_ICON_SVG,
        onSelect: () => applyTapeModeToRange(editor, range, "cover", tapeColor, onChanged),
      },
      {
        id: "tape-transparent",
        label:
          activeTapeMode === "transparent" ? "胶带 · 透明（已贴）" : "贴胶带 · 透明",
        iconSvg: TAPE_ICON_SVG,
        onSelect: () =>
          applyTapeModeToRange(editor, range, "transparent", tapeColor, onChanged),
      },
      {
        id: "tape-cloze",
        label: activeTapeMode === "cloze" ? "胶带 · 随机（已贴）" : "贴胶带 · 随机提示",
        iconSvg: TAPE_ICON_SVG,
        onSelect: () => applyTapeModeToRange(editor, range, "cloze", tapeColor, onChanged),
      },
    );
    if (hasTape) {
      actions.push({
        id: "tape-clear",
        label: "撕掉胶带",
        iconSvg: TAPE_CLEAR_ICON_SVG,
        onSelect: () => applyTapeModeToRange(editor, range, null, tapeColor, onChanged),
      });
    }
  }

  if (highlight) {
    actions.push({
      id: "toggle-highlight",
      label: hasHighlight ? "取消高亮" : "重点高亮",
      iconSvg: HIGHLIGHT_ICON_SVG,
      onSelect: () =>
        toggleMarkInRange(
          editor,
          range,
          "highlight",
          hasHighlight,
          { color: DEFAULT_HIGHLIGHT_COLOR },
          onChanged,
        ),
    });
  }

  if (underline) {
    actions.push({
      id: "toggle-underline",
      label: hasUnderline ? "取消下划线" : "下划线",
      iconSvg: UNDERLINE_ICON_SVG,
      onSelect: () =>
        toggleMarkInRange(
          editor,
          range,
          "underline",
          hasUnderline,
          { color: DEFAULT_UNDERLINE_COLOR, style: "solid", thickness: "normal" },
          onChanged,
        ),
    });
  }

  if (onAddAnnotation) {
    actions.push({
      id: "add-annotation",
      label: "添加备注",
      iconSvg: ANNOTATION_ICON_SVG,
      onSelect: () => onAddAnnotation(),
    });
  }

  return actions;
}
