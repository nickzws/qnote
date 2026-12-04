import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  Baseline,
  Bold,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code,
  CornerDownRight,
  Eraser,
  FileText,
  Italic,
  Link2,
  MessageSquarePlus,
  PanelRight,
  Plus,
  RemoveFormatting,
  Sigma,
  Strikethrough,
  Underline as UnderlineIcon,
} from "lucide-react";
import {
  TAPE_COLOR_META,
  TAPE_MODE_META,
  type TapeColor,
  type TapeMode,
} from "../extensions/MemoryTape";
import { renderLatexPreview } from "../extensions/MathFormula";
import { HIGHLIGHT_TIERS } from "../highlights";
import {
  UNDERLINE_TIERS,
  UNDERLINE_COLOR_SWATCHES,
} from "../underlines";
import type { UnderlineStyle, UnderlineThickness } from "../extensions/Underline";
import {
  formatRecentToolbarActionLabel,
  isRecentToolbarActionAllowed,
  loadRecentToolbarAction,
  saveRecentToolbarAction,
  type RecentToolbarAction,
} from "../recentToolbarAction";

export type RecentFormatPreset = {
  kind: "highlight" | "text";
  value: string;
  label: string;
};

const RECENT_STORAGE_KEY = "qingji.recent-text-styles.v2";
const MAX_RECENT_PRESETS = 3;
const RECITE_MORE_EXPANDED_KEY = "qingji.recite-toolbar-expanded.v1";
const LAST_TAPE_MODE_KEY = "qingji.last-tape-mode.v1";

function readReciteMoreExpanded(): boolean {
  try {
    return localStorage.getItem(RECITE_MORE_EXPANDED_KEY) === "1";
  } catch {
    return false;
  }
}

function readLastTapeMode(): TapeMode {
  try {
    const raw = localStorage.getItem(LAST_TAPE_MODE_KEY);
    if (raw === "cover" || raw === "transparent" || raw === "cloze") return raw;
  } catch {
    /* ignore */
  }
  return "cover";
}

function resolveContiguousMarkRange(
  editor: Editor,
  pos: number,
  markName: string,
): { from: number; to: number; attrs: Record<string, any> } | null {
  const { doc, schema } = editor.state;
  const markType = schema.marks[markName];
  if (!markType) return null;
  const clamped = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(clamped);
  const parentStart = $pos.start();
  let targetOffset = -1;
  let targetEnd = -1;
  let targetAttrs: Record<string, any> | null = null;

  $pos.parent.forEach((child, offset) => {
    const from = parentStart + offset;
    const to = from + child.nodeSize;
    const mark = child.isText ? markType.isInSet(child.marks) : null;
    if (mark && clamped >= from && clamped <= to) {
      targetOffset = from;
      targetEnd = to;
      targetAttrs = mark.attrs;
    }
  });
  if (targetOffset < 0 || !targetAttrs) return null;

  // Expand left/right across contiguous text nodes carrying the same mark
  let from = targetOffset;
  let to = targetEnd;
  const spans: Array<{ from: number; to: number; has: boolean }> = [];
  $pos.parent.forEach((child, offset) => {
    const f = parentStart + offset;
    const t = f + child.nodeSize;
    spans.push({
      from: f,
      to: t,
      has: child.isText && Boolean(markType.isInSet(child.marks)),
    });
  });
  const idx = spans.findIndex((s) => s.from === targetOffset && s.to === targetEnd);
  if (idx >= 0) {
    for (let i = idx - 1; i >= 0 && spans[i].has && spans[i].to === from; i--) {
      from = spans[i].from;
    }
    for (let i = idx + 1; i < spans.length && spans[i].has && spans[i].from === to; i++) {
      to = spans[i].to;
    }
  }
  return { from, to, attrs: targetAttrs };
}

const DEFAULT_RECENT_PRESETS: RecentFormatPreset[] = HIGHLIGHT_TIERS.map(
  (tier) => ({
    kind: "highlight",
    value: tier.bg,
    label: `${tier.label} · ${tier.desc}`,
  }),
);

const TEXT_SWATCHES_ROW_1 = [
  { label: "墨色文字", value: "#1D241F" },
  { label: "浅灰文字", value: "#8C939A" },
  { label: "深灰文字", value: "#4B524E" },
  { label: "赭棕文字", value: "#8B4513" },
  { label: "橙红文字", value: "#E86A17" },
  { label: "姜黄文字", value: "#D4A017" },
];

const TEXT_SWATCHES_ROW_2 = [
  { label: "深绿文字", value: "#1E7B4E" },
  { label: "海蓝文字", value: "#1677CC" },
  { label: "靛蓝文字", value: "#4651C8" },
  { label: "紫罗兰文字", value: "#7C3AED" },
  { label: "洋红文字", value: "#C026A0" },
  { label: "朱红文字", value: "#DC2626" },
];

const SOFT_BG_SWATCHES = [
  { label: "浅灰高亮", value: "#F1F3F2" },
  { label: "银灰高亮", value: "#E2E5E3" },
  { label: "暖褐高亮", value: "#EFE0D6" },
  { label: "杏桃高亮", value: "#FBE5D4" },
  { label: "暖黄高亮", value: "#FEF3C7" },
  { label: "鼠尾草绿高亮", value: "#EBF4EB" },
  { label: "雾蓝高亮", value: "#EBF3FA" },
  { label: "淡靛高亮", value: "#E8EAFA" },
  { label: "淡紫高亮", value: "#F3ECFA" },
  { label: "浅粉高亮", value: "#FBEBF5" },
  { label: "柔红高亮", value: "#FDECEC" },
];

const FLUORESCENT_BG_SWATCHES = [
  { label: "荧光黄高亮", value: "#FEF08A" },
  { label: "荧光青绿高亮", value: "#D9F99D" },
  { label: "荧光薄荷高亮", value: "#A7F3D0" },
  { label: "荧光冰蓝高亮", value: "#A5F3FC" },
  { label: "荧光粉紫高亮", value: "#F5D0FE" },
  { label: "荧光淡蓝紫高亮", value: "#C7D2FE" },
];

function loadRecentPresets(): RecentFormatPreset[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return DEFAULT_RECENT_PRESETS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_RECENT_PRESETS;
    const valid = parsed
      .filter(
        (item): item is RecentFormatPreset =>
          item &&
          (item.kind === "highlight" || item.kind === "text") &&
          typeof item.value === "string" &&
          typeof item.label === "string",
      )
      .slice(0, MAX_RECENT_PRESETS);
    return valid.length > 0 ? valid : DEFAULT_RECENT_PRESETS;
  } catch {
    return DEFAULT_RECENT_PRESETS;
  }
}

export function pushRecentPreset(
  current: RecentFormatPreset[],
  next: RecentFormatPreset,
): RecentFormatPreset[] {
  const key = `${next.kind}:${next.value.toLowerCase()}`;
  const deduped = current.filter(
    (item) => `${item.kind}:${item.value.toLowerCase()}` !== key,
  );
  return [next, ...deduped].slice(0, MAX_RECENT_PRESETS);
}

export function SelectionToolbar({
  editor,
  isQNote,
  editable,
  highlightOnly = false,
  reciteMode = false,
  onOpenLink,
  onAddAnnotation,
  onSinkToSubpage,
  onConvertLinkToCard,
  onOpenLinkInRight,
  formulaOpen,
  formulaLatex,
  onFormulaLatexChange,
  onOpenFormula,
  onCloseFormula,
  onApplyFormula,
}: {
  editor: Editor;
  isQNote: boolean;
  editable: boolean;
  /** 锁定时只保留高亮标记能力，不打开完整格式工具栏 */
  highlightOnly?: boolean;
  /** 背诵模块模式：默认折叠次要工具，展开/收起状态持久化记忆 */
  reciteMode?: boolean;
  onOpenLink: () => void;
  onAddAnnotation?: () => void;
  onSinkToSubpage?: () => void;
  onConvertLinkToCard?: (href: string, title: string) => void;
  onOpenLinkInRight?: (href: string) => void;
  formulaOpen: boolean;
  formulaLatex: string;
  onFormulaLatexChange: (value: string) => void;
  onOpenFormula: () => void;
  onCloseFormula: () => void;
  onApplyFormula: () => void;
}) {
  const [coords, setCoords] = useState<{
    top: number;
    centerX: number;
    boundLeft: number;
    boundRight: number;
  } | null>(null);
  const [reciteMoreExpanded, setReciteMoreExpanded] = useState<boolean>(
    readReciteMoreExpanded,
  );
  const [markPill, setMarkPill] = useState<{
    from: number;
    to: number;
    kind: "highlight" | "underline";
    highlightColor?: string;
    top: number;
    centerX: number;
  } | null>(null);
  const markPillRef = useRef<HTMLDivElement | null>(null);
  const [toolbarWidth, setToolbarWidth] = useState(0);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const rangeRef = useRef<{ from: number; to: number } | null>(null);
  // Cmd/Ctrl+A 全选时抑制悬浮格式工具栏弹出，避免遮挡阅读或打断复制/删除操作
  const selectAllSuppressedRef = useRef(false);
  const contextMenuSuppressedRef = useRef(false);
  const [lockedHighlight, setLockedHighlight] = useState("");
  const [colorExpanded, setColorExpanded] = useState(false);
  const [underlineExpanded, setUnderlineExpanded] = useState(false);
  const [tapeExpanded, setTapeExpanded] = useState(false);
  const [tapeColor, setTapeColor] = useState<TapeColor>("cream");
  const [recentPresets, setRecentPresets] =
    useState<RecentFormatPreset[]>(loadRecentPresets);
  const [hoveredPresetLabel, setHoveredPresetLabel] = useState<string | null>(
    null,
  );
  const [displayedRecentAction, setDisplayedRecentAction] =
    useState<RecentToolbarAction | null>(() =>
      loadRecentToolbarAction("desktop"),
    );
  const pendingRecentActionRef = useRef<RecentToolbarAction | null>(
    displayedRecentAction,
  );
  const recordRecentAction = useCallback((action: RecentToolbarAction) => {
    pendingRecentActionRef.current = action;
    saveRecentToolbarAction("desktop", action);
  }, []);
  const isToolbarOpen = Boolean(coords);
  useEffect(() => {
    setDisplayedRecentAction(pendingRecentActionRef.current);
  }, [isToolbarOpen]);

  // --- Underline recent presets ---
  const UNDERLINE_RECENT_KEY = "qingji.recent-underlines.v1";
  const MAX_UNDERLINE_RECENT = 2;
  type UnderlineRecent = {
    color: string;
    style: UnderlineStyle;
    thickness: UnderlineThickness;
  };
  const loadUnderlineRecent = useCallback((): UnderlineRecent[] => {
    try {
      const raw = localStorage.getItem(UNDERLINE_RECENT_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (r: any) => r?.color && typeof r.color === "string",
      ).slice(0, MAX_UNDERLINE_RECENT);
    } catch {
      return [];
    }
  }, []);
  const underlineRecentRef = useRef<UnderlineRecent[]>(
    loadUnderlineRecent(),
  );
  const recordUnderlineRecent = useCallback(
    (next: UnderlineRecent) => {
      const current = underlineRecentRef.current;
      const deduped = current.filter(
        (r) =>
          !(
            r.color.toLowerCase() === next.color.toLowerCase() &&
            r.style === next.style &&
            r.thickness === next.thickness
          ),
      );
      const updated = [next, ...deduped].slice(0, MAX_UNDERLINE_RECENT);
      underlineRecentRef.current = updated;
      try {
        localStorage.setItem(UNDERLINE_RECENT_KEY, JSON.stringify(updated));
      } catch {
        // ignore
      }
      recordRecentAction({
        kind: "underline",
        color: next.color || "#161922",
        style: next.style,
        thickness: next.thickness,
      });
    },
    [UNDERLINE_RECENT_KEY, MAX_UNDERLINE_RECENT, recordRecentAction],
  );

  const recordRecent = useCallback((preset: RecentFormatPreset) => {
    setRecentPresets((prev) => {
      const updated = pushRecentPreset(prev, preset);
      try {
        localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
  }, []);

  // 锁定状态下也允许给选区加下划线（与高亮一致，直接派发事务）
  const [lockedUnderline, setLockedUnderline] = useState<
    UnderlineRecent & { active: boolean }
  >({ active: false, color: "", style: "solid", thickness: "normal" });

  const resolveRange = useCallback((): { from: number; to: number } | null => {
    const { selection } = editor.state;
    if (!highlightOnly) {
      return selection.empty
        ? null
        : { from: selection.from, to: selection.to };
    }
    // 锁定状态下以浏览器原生选区为准，ProseMirror 的选区可能不同步
    try {
      const domSelection = window.getSelection();
      if (
        domSelection &&
        domSelection.rangeCount > 0 &&
        !domSelection.isCollapsed
      ) {
        const range = domSelection.getRangeAt(0);
        const view = editor.view;
        if (
          view.dom.contains(range.startContainer) &&
          view.dom.contains(range.endContainer)
        ) {
          const start = view.posAtDOM(range.startContainer, range.startOffset);
          const end = view.posAtDOM(range.endContainer, range.endOffset);
          if (start !== end) {
            return { from: Math.min(start, end), to: Math.max(start, end) };
          }
        }
      }
    } catch {
      // 选区跨节点时 posAtDOM 可能失败，直接忽略
    }
    return selection.empty
      ? null
      : { from: selection.from, to: selection.to };
  }, [editor, highlightOnly]);

  const colorAtRange = useCallback(
    (from: number, to: number) => {
      const markType = editor.state.schema.marks.highlight;
      if (!markType) return "";
      let color = "";
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (!node.isText) return true;
        const mark = markType.isInSet(node.marks);
        if (mark?.attrs.color) {
          color = String(mark.attrs.color).toLowerCase();
          return false;
        }
        return true;
      });
      return color;
    },
    [editor],
  );

  const applyLockedHighlight = useCallback(
    (range: { from: number; to: number }, value: string | null) => {
      const markType = editor.state.schema.marks.highlight;
      if (!markType) return;
      const tr = editor.state.tr;
      if (value === null) {
        tr.removeMark(range.from, range.to, markType);
      } else {
        tr.addMark(range.from, range.to, markType.create({ color: value }));
      }
      editor.view.dispatch(tr);
    },
    [editor],
  );

  const underlineAtRange = useCallback(
    (from: number, to: number): UnderlineRecent & { active: boolean } => {
      const empty: UnderlineRecent & { active: boolean } = {
        active: false,
        color: "",
        style: "solid",
        thickness: "normal",
      };
      const markType = editor.state.schema.marks.underline;
      if (!markType) return empty;
      let found = empty;
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (!node.isText) return true;
        const mark = markType.isInSet(node.marks);
        if (mark) {
          found = {
            active: true,
            color: String(mark.attrs.color || ""),
            style: mark.attrs.style === "wavy" ? "wavy" : "solid",
            thickness: mark.attrs.thickness === "bold" ? "bold" : "normal",
          };
          return false;
        }
        return true;
      });
      return found;
    },
    [editor],
  );

  const applyLockedUnderline = useCallback(
    (
      range: { from: number; to: number } | null,
      attrs: UnderlineRecent | null,
    ) => {
      if (!range) return;
      const markType = editor.state.schema.marks.underline;
      if (!markType) return;
      const tr = editor.state.tr;
      if (attrs === null) {
        tr.removeMark(range.from, range.to, markType);
      } else {
        tr.addMark(
          range.from,
          range.to,
          markType.create({
            color: attrs.color || null,
            style: attrs.style,
            thickness: attrs.thickness,
          }),
        );
      }
      editor.view.dispatch(tr);
      setLockedUnderline(
        attrs
          ? { active: true, ...attrs }
          : { active: false, color: "", style: "solid", thickness: "normal" },
      );
    },
    [editor],
  );

  const applyUnderline = useCallback(
    (attrs: UnderlineRecent) => {
      if (highlightOnly) {
        applyLockedUnderline(rangeRef.current, attrs);
      } else {
        editor
          .chain()
          .focus()
          .setMark("underline", {
            color: attrs.color || null,
            style: attrs.style,
            thickness: attrs.thickness,
          })
          .run();
      }
      recordUnderlineRecent(attrs);
    },
    [editor, highlightOnly, applyLockedUnderline, recordUnderlineRecent],
  );

  const clearUnderline = useCallback(() => {
    if (highlightOnly) {
      applyLockedUnderline(rangeRef.current, null);
    } else {
      editor.chain().focus().unsetMark("underline").run();
    }
  }, [editor, highlightOnly, applyLockedUnderline]);

  const toggleUnderline = useCallback(() => {
    const preset = underlineRecentRef.current[0];
    const fallback: UnderlineRecent = {
      color: preset?.color ?? "#161922",
      style: preset?.style ?? "solid",
      thickness: preset?.thickness ?? "normal",
    };
    if (highlightOnly) {
      if (lockedUnderline.active) clearUnderline();
      else applyUnderline(fallback);
      return;
    }
    if (editor.isActive("underline")) clearUnderline();
    else applyUnderline(fallback);
  }, [
    editor,
    highlightOnly,
    lockedUnderline.active,
    applyUnderline,
    clearUnderline,
  ]);

  const applyPreset = useCallback(
    (preset: RecentFormatPreset, closePanel = false) => {
      if (highlightOnly) {
        if (preset.kind !== "highlight") return;
        const range = rangeRef.current;
        if (!range) return;
        applyLockedHighlight(
          range,
          lockedHighlight === preset.value.toLowerCase() ? null : preset.value,
        );
        setLockedHighlight(
          lockedHighlight === preset.value.toLowerCase()
            ? ""
            : preset.value.toLowerCase(),
        );
        recordRecent(preset);
        if (closePanel) setColorExpanded(false);
        return;
      }
      if (preset.kind === "highlight") {
        const currentHl = String(
          editor.getAttributes("highlight").color || "",
        ).toLowerCase();
        if (currentHl === preset.value.toLowerCase()) {
          editor.chain().focus().unsetHighlightColor().run();
        } else {
          editor.chain().focus().setHighlightColor(preset.value).run();
        }
      } else {
        const currentColor = String(
          editor.getAttributes("textStyle").color || "",
        ).toLowerCase();
        if (currentColor === preset.value.toLowerCase()) {
          editor.chain().focus().unsetColor().run();
        } else {
          editor.chain().focus().setColor(preset.value).run();
        }
      }
      recordRecent(preset);
      recordRecentAction(
        preset.kind === "highlight"
          ? { kind: "highlight", color: preset.value, label: preset.label }
          : { kind: "textColor", color: preset.value, label: preset.label },
      );
      if (closePanel) setColorExpanded(false);
    },
    [
      editor,
      recordRecent,
      recordRecentAction,
      highlightOnly,
      lockedHighlight,
      applyLockedHighlight,
    ],
  );

  // Cmd/Ctrl + Shift + H applies the most recently used highlight/color format
  useEffect(() => {
    if (!editable || !isQNote) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "h"
      ) {
        if (editor.state.selection.empty || !editor.isFocused) return;
        e.preventDefault();
        const topPreset = recentPresets[0];
        if (topPreset) applyPreset(topPreset, false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editable, isQNote, editor, recentPresets, applyPreset]);

  useEffect(() => {
    if (!editable) {
      setCoords(null);
      rangeRef.current = null;
      setColorExpanded(false);
      setUnderlineExpanded(false);
      return;
    }

    const clear = () => {
      if (formulaOpen) return;
      setCoords(null);
      rangeRef.current = null;
      setColorExpanded(false);
      setUnderlineExpanded(false);
      setHoveredPresetLabel(null);
      if (highlightOnly) setLockedHighlight("");
    };

    const update = () => {
      if (selectAllSuppressedRef.current || contextMenuSuppressedRef.current) {
        clear();
        return;
      }
      let range: { from: number; to: number } | null = null;
      try {
        // 编辑器尚未挂载时 editor.state / view 会抛错，静默收起即可
        range = resolveRange();
        // 锁定模式没有输入焦点，只要求存在高亮选区
        if (!range || (!highlightOnly && !editor.isFocused)) {
          clear();
          return;
        }
      } catch {
        clear();
        return;
      }
      try {
        const from = editor.view.coordsAtPos(range.from);
        const to = editor.view.coordsAtPos(range.to);
        if (
          !from ||
          !to ||
          (from.top === 0 && from.left === 0 && to.top === 0)
        ) {
          clear();
          return;
        }
        // 优先用原生选区首行的字形矩形，避免 line-height 留白把工具栏顶得太高
        // 超长选区（如全选万字长文）跳过 getClientRects()，防止 WKWebView 同步计算上百行矩形导致卡死
        let anchorTop = Math.min(from.top, to.top);
        let anchorBottom = Math.max(from.bottom, to.bottom);
        let centerX = (from.left + to.right) / 2;
        if (range.to - range.from <= 400) {
          try {
            const domSelection = window.getSelection();
            if (domSelection && domSelection.rangeCount > 0 && !domSelection.isCollapsed) {
              const domRange = domSelection.getRangeAt(0);
              if (editor.view.dom.contains(domRange.startContainer)) {
                const rects = domRange.getClientRects();
                let first: DOMRect | null = null;
                for (let i = 0; i < rects.length; i += 1) {
                  if (rects[i].width > 0 && rects[i].height > 0) {
                    first = rects[i];
                    break;
                  }
                }
                if (!first) {
                  const bound = domRange.getBoundingClientRect();
                  if (bound.width > 0 && bound.height > 0) first = bound;
                }
                if (first) {
                  anchorTop = first.top;
                  anchorBottom = first.bottom;
                  centerX = first.left + first.width / 2;
                }
              }
            }
          } catch {
            // 原生选区不可用时退回 ProseMirror 坐标
          }
        }
        // 紧贴选区上方 4px；上方空间不够时翻到选区下方
        const above = anchorTop - 44;
        const below = anchorBottom + 6;
        const top = above >= 56 ? above : below;
        // 工具栏不能越过当前编辑区的左边界（侧栏 / 分屏目录的分隔线）
        const boundEl = (editor.view.dom.closest(".document") ||
          editor.view.dom.closest(".paper-sheet") ||
          editor.view.dom.parentElement) as HTMLElement | null;
        const bounds = boundEl?.getBoundingClientRect();
        const boundLeft = bounds?.left ?? 0;
        const boundRight = bounds?.right ?? window.innerWidth;
        rangeRef.current = range;
        setCoords((prev) =>
          prev &&
          prev.top === top &&
          prev.centerX === centerX &&
          prev.boundLeft === boundLeft &&
          prev.boundRight === boundRight
            ? prev
            : { top, centerX, boundLeft, boundRight },
        );
        if (highlightOnly) {
          setLockedHighlight(colorAtRange(range.from, range.to));
          setLockedUnderline(underlineAtRange(range.from, range.to));
        }
      } catch {
        clear();
      }
    };

    const handleBlur = (props?: { event?: FocusEvent }) => {
      if (formulaOpen || highlightOnly) return;
      const related = props?.event?.relatedTarget as Node | null | undefined;
      if (related && toolbarRef.current?.contains(related)) return;
      clear();
    };

    const onDocPointerDown = (e: PointerEvent) => {
      if (e.button === 2) {
        contextMenuSuppressedRef.current = true;
        clear();
        setMarkPill(null);
        return;
      }
      const target = e.target as Node | null;
      if (!target) return;
      if (toolbarRef.current?.contains(target)) return;
      if (!editor.view.dom.contains(target)) {
        clear();
      }
    };

    const onContextMenu = () => {
      contextMenuSuppressedRef.current = true;
      clear();
      setMarkPill(null);
    };

    // 滚动或窗口尺寸变化时让浮层继续贴着选区
    let raf = 0;
    const scheduleUpdate = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        update();
      });
    };

    const onKeyDownSelectAll = (e: KeyboardEvent) => {
      const lower = e.key.toLowerCase();
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        !e.altKey &&
        lower === "a"
      ) {
        selectAllSuppressedRef.current = true;
        clear();
      } else if (selectAllSuppressedRef.current) {
        // 全选后紧接按 ⌘ / ⌘C / ⌘X 复制或剪切时继续保持静默，不弹出选区工具栏也不测量长选区
        if (
          e.key === "Meta" ||
          e.key === "Control" ||
          e.key === "Shift" ||
          e.key === "Alt" ||
          ((e.metaKey || e.ctrlKey) && (lower === "c" || lower === "x"))
        ) {
          return;
        }
        selectAllSuppressedRef.current = false;
      }
      if (
        contextMenuSuppressedRef.current &&
        e.key !== "Meta" &&
        e.key !== "Control" &&
        e.key !== "Shift" &&
        e.key !== "Alt"
      ) {
        contextMenuSuppressedRef.current = false;
      }
    };
    const onPointerResetSelectAll = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (selectAllSuppressedRef.current) {
        selectAllSuppressedRef.current = false;
      }
      if (contextMenuSuppressedRef.current) {
        contextMenuSuppressedRef.current = false;
      }
    };

    // 光标每移动一次都会触发 selectionUpdate，其中含多次强制布局读取；
    // 合并到下一帧执行，避免连续打字 / 方向键时反复回流。
    editor.on("selectionUpdate", scheduleUpdate);
    editor.on("blur", handleBlur);
    document.addEventListener("pointerdown", onDocPointerDown, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("keydown", onKeyDownSelectAll, true);
    window.addEventListener("mousedown", onPointerResetSelectAll, true);
    window.addEventListener("scroll", scheduleUpdate, true);
    window.addEventListener("resize", scheduleUpdate);
    if (highlightOnly) {
      document.addEventListener("selectionchange", scheduleUpdate);
      document.addEventListener("mouseup", scheduleUpdate);
      document.addEventListener("keyup", scheduleUpdate);
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      editor.off("selectionUpdate", scheduleUpdate);
      editor.off("blur", handleBlur);
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("keydown", onKeyDownSelectAll, true);
      window.removeEventListener("mousedown", onPointerResetSelectAll, true);
      window.removeEventListener("scroll", scheduleUpdate, true);
      window.removeEventListener("resize", scheduleUpdate);
      document.removeEventListener("selectionchange", scheduleUpdate);
      document.removeEventListener("mouseup", scheduleUpdate);
      document.removeEventListener("keyup", scheduleUpdate);
    };
  }, [
    editor,
    editable,
    formulaOpen,
    colorExpanded,
    highlightOnly,
    resolveRange,
    colorAtRange,
    underlineAtRange,
  ]);

  const toggleReciteMore = useCallback(() => {
    setReciteMoreExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RECITE_MORE_EXPANDED_KEY, next ? "1" : "0");
        window.dispatchEvent(
          new CustomEvent("qingji-recite-toolbar-sync", { detail: next }),
        );
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!reciteMode) return;
    const onSync = (e: Event) => {
      const next = Boolean((e as CustomEvent<boolean>).detail);
      setReciteMoreExpanded(next);
    };
    window.addEventListener("qingji-recite-toolbar-sync", onSync);
    return () => window.removeEventListener("qingji-recite-toolbar-sync", onSync);
  }, [reciteMode]);

  const hasTapeSupport = Boolean(editor.schema.marks.memoryTape);
  const applyMemoryTape = useCallback(
    (mode: TapeMode | null) => {
      const markType = editor.schema.marks.memoryTape;
      if (!markType) return;
      if (mode) {
        try {
          localStorage.setItem(LAST_TAPE_MODE_KEY, mode);
        } catch {
          /* ignore */
        }
        recordRecentAction({ kind: "tape", mode, color: tapeColor });
      }
      if (highlightOnly) {
        const range = rangeRef.current;
        if (!range || range.to <= range.from) return;
        const { tr } = editor.state;
        tr.removeMark(range.from, range.to, markType);
        if (mode) {
          const seed = Math.floor(Math.random() * 89) + 11;
          tr.addMark(
            range.from,
            range.to,
            markType.create({ mode, color: tapeColor, seed }),
          );
        }
        editor.view.dispatch(tr);
        setTapeExpanded(false);
        return;
      }
      if (mode) {
        editor.chain().focus().setMemoryTape(mode, tapeColor).run();
      } else {
        editor.chain().focus().unsetMemoryTape().run();
      }
      setTapeExpanded(false);
    },
    [editor, highlightOnly, tapeColor, recordRecentAction],
  );

  // ⌘/Ctrl + Shift + M：一键贴/撕记忆胶带（自动记住上次选用的样式）
  useEffect(() => {
    if (!editable || !hasTapeSupport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "m"
      ) {
        const range = resolveRange();
        if (!range || range.to <= range.from) return;
        e.preventDefault();
        rangeRef.current = range;
        const markType = editor.schema.marks.memoryTape;
        let hasExisting = false;
        if (markType) {
          editor.state.doc.nodesBetween(range.from, range.to, (node) => {
            if (node.isText && markType.isInSet(node.marks)) {
              hasExisting = true;
              return false;
            }
            return true;
          });
        }
        applyMemoryTape(hasExisting ? null : readLastTapeMode());
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editable, hasTapeSupport, editor, resolveRange, applyMemoryTape]);

  // 点击已高亮 / 已下划线片段：免划选直接弹出微浮层（改色、一键清除）。
  // 胶带不在这里弹层：左键只负责秒切偷看状态，换色 / 换态 / 撕掉统一走
  // 右键（桌面）或长按（手机）呼出的胶带快捷气泡，避免背诵时按钮挡住上下文。
  useEffect(() => {
    if (!editable || !isQNote) {
      setMarkPill(null);
      return;
    }
    const dom = editor.view.dom;
    const onClick = (e: MouseEvent) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        setMarkPill(null);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (!target || !dom.contains(target)) return;
      const tapeEl = target.closest("[data-memory-tape]") as HTMLElement | null;
      if (tapeEl) {
        setMarkPill(null);
        return;
      }
      const markEl = target.closest("mark") as HTMLElement | null;
      const ulEl = target.closest("u") as HTMLElement | null;
      const hitEl = markEl || ulEl;
      if (!hitEl || !dom.contains(hitEl)) {
        setMarkPill(null);
        return;
      }
      try {
        const hitPos = editor.view.posAtCoords({ left: e.clientX, top: e.clientY });
        const pos = hitPos?.pos ?? editor.view.posAtDOM(hitEl, 0);
        const kind: "highlight" | "underline" = markEl
          ? "highlight"
          : "underline";
        const markName = kind === "highlight" ? "highlight" : "underline";
        const resolved = resolveContiguousMarkRange(editor, pos, markName);
        if (!resolved || resolved.to <= resolved.from) return;
        const rect = hitEl.getBoundingClientRect();
        const above = rect.top - 42;
        const below = rect.bottom + 8;
        const top = above >= 56 ? above : below;
        const centerX = Math.max(
          140,
          Math.min(window.innerWidth - 140, rect.left + rect.width / 2),
        );
        setMarkPill({
          from: resolved.from,
          to: resolved.to,
          kind,
          highlightColor:
            kind === "highlight"
              ? String(resolved.attrs.color || "").toLowerCase()
              : undefined,
          top,
          centerX,
        });
      } catch {
        setMarkPill(null);
      }
    };
    const onDismiss = (e: Event) => {
      if (
        e.type === "mousedown" &&
        markPillRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setMarkPill(null);
    };
    const onSelectionChange = () => {
      if (!editor.state.selection.empty) setMarkPill(null);
    };
    dom.addEventListener("click", onClick);
    editor.on("selectionUpdate", onSelectionChange);
    window.addEventListener("mousedown", onDismiss, true);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("keydown", onDismiss, true);
    return () => {
      dom.removeEventListener("click", onClick);
      editor.off("selectionUpdate", onSelectionChange);
      window.removeEventListener("mousedown", onDismiss, true);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("keydown", onDismiss, true);
    };
  }, [editable, isQNote, editor]);

  // 工具栏实际宽度随按钮数量变化，测量后用于贴边夹紧
  useLayoutEffect(() => {
    if (!coords) return;
    const width = toolbarRef.current?.offsetWidth ?? 0;
    if (width > 0 && width !== toolbarWidth) setToolbarWidth(width);
  }, [coords, toolbarWidth, reciteMoreExpanded]);

  if (!editable || (!coords && !formulaOpen && !markPill)) return null;

  const anchorTop = coords?.top ?? 180;
  // 左边界优先：宽度超出编辑区时仍保证不越过左侧分隔线
  const toolbarHalf = (toolbarWidth > 0 ? toolbarWidth : 240) / 2;
  const edgeGap = 8;
  const minCenter = (coords?.boundLeft ?? 0) + edgeGap + toolbarHalf;
  const maxCenter = Math.min(
    window.innerWidth - edgeGap - toolbarHalf,
    (coords?.boundRight ?? window.innerWidth) - edgeGap - toolbarHalf,
  );
  const anchorLeft = coords
    ? Math.min(Math.max(coords.centerX, minCenter), Math.max(minCenter, maxCenter))
    : window.innerWidth / 2;
  const currentHighlight = highlightOnly
    ? lockedHighlight
    : String(editor.getAttributes("highlight").color || "").toLowerCase();
  const currentTextColor = String(
    editor.getAttributes("textStyle").color || "",
  ).toLowerCase();
  const ulAttrs = highlightOnly
    ? lockedUnderline
    : editor.getAttributes("underline");
  const currentUlColor = String(ulAttrs.color || "").toLowerCase();
  const currentUlStyle: UnderlineStyle =
    ulAttrs.style === "wavy" ? "wavy" : "solid";
  const currentUlThickness: UnderlineThickness =
    ulAttrs.thickness === "bold" ? "bold" : "normal";
  const ulActive = highlightOnly
    ? lockedUnderline.active
    : editor.isActive("underline");
  const visibleRecentPresets = highlightOnly
    ? recentPresets.filter((preset) => preset.kind === "highlight")
    : recentPresets;

  // 编辑器容器带 contain: layout，会让 position: fixed 相对容器定位；
  // 用 portal 挂到 body，浮层才真正贴着视口里的选区。
  const overlay = (
    <>
      {coords && (
        <div
          ref={toolbarRef}
          className="qj-bubble-toolbar"
          style={{ top: anchorTop, left: anchorLeft }}
          role="toolbar"
          aria-label="文字选择工具栏"
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).tagName !== "INPUT") {
              e.preventDefault();
            }
          }}
        >
          <div className="qj-bubble-actions">
            {/* 固定首位「最近使用」镜像槽位：下次打开工具栏时更新，不在点击瞬间跳位 */}
            {isRecentToolbarActionAllowed(displayedRecentAction, {
              highlightOnly,
              isQNote,
              hasTapeSupport,
              hasAnnotation: Boolean(onAddAnnotation),
            }) && (() => {
              const action = displayedRecentAction;
              const label = formatRecentToolbarActionLabel(action);
              const isSlotActive =
                (action.kind === "bold" && editor.isActive("bold")) ||
                (action.kind === "italic" && editor.isActive("italic")) ||
                (action.kind === "strike" && editor.isActive("strike")) ||
                (action.kind === "code" && editor.isActive("code")) ||
                (action.kind === "link" && editor.isActive("link")) ||
                (action.kind === "annotation" && editor.isActive("annotation")) ||
                (action.kind === "highlight" &&
                  currentHighlight === action.color.toLowerCase()) ||
                (action.kind === "textColor" &&
                  currentTextColor === action.color.toLowerCase()) ||
                (action.kind === "underline" &&
                  ulActive &&
                  currentUlColor === action.color.toLowerCase() &&
                  currentUlStyle === action.style &&
                  currentUlThickness === action.thickness) ||
                (action.kind === "tape" &&
                  editor.isActive("memoryTape", { mode: action.mode }));

              const handleRecentClick = () => {
                if (action.kind === "highlight") {
                  applyPreset(
                    {
                      kind: "highlight",
                      value: action.color,
                      label: action.label || "高亮",
                    },
                    false,
                  );
                } else if (action.kind === "textColor") {
                  applyPreset(
                    {
                      kind: "text",
                      value: action.color,
                      label: action.label || "文字颜色",
                    },
                    false,
                  );
                } else if (action.kind === "underline") {
                  if (isSlotActive) {
                    clearUnderline();
                  } else {
                    applyUnderline({
                      color: action.color,
                      style: action.style,
                      thickness: action.thickness,
                    });
                  }
                } else if (action.kind === "tape") {
                  applyMemoryTape(isSlotActive ? null : action.mode);
                } else if (action.kind === "bold") {
                  editor.chain().focus().toggleBold().run();
                  recordRecentAction({ kind: "bold" });
                } else if (action.kind === "italic") {
                  editor.chain().focus().toggleItalic().run();
                  recordRecentAction({ kind: "italic" });
                } else if (action.kind === "strike") {
                  editor.chain().focus().toggleStrike().run();
                  recordRecentAction({ kind: "strike" });
                } else if (action.kind === "code") {
                  editor.chain().focus().toggleCode().run();
                  recordRecentAction({ kind: "code" });
                } else if (action.kind === "link") {
                  recordRecentAction({ kind: "link" });
                  setCoords(null);
                  rangeRef.current = null;
                  setColorExpanded(false);
                  setUnderlineExpanded(false);
                  onOpenLink();
                } else if (action.kind === "annotation") {
                  recordRecentAction({ kind: "annotation" });
                  setCoords(null);
                  rangeRef.current = null;
                  setColorExpanded(false);
                  setUnderlineExpanded(false);
                  onAddAnnotation?.();
                } else if (action.kind === "formula") {
                  recordRecentAction({ kind: "formula" });
                  onOpenFormula();
                }
              };

              let content: React.ReactNode = null;
              if (action.kind === "highlight") {
                content = (
                  <span
                    className="qj-bubble-recent-slot-swatch is-bg"
                    style={{ backgroundColor: action.color }}
                  >
                    A
                  </span>
                );
              } else if (action.kind === "textColor") {
                content = (
                  <span
                    className="qj-bubble-recent-slot-swatch is-text"
                    style={{ color: action.color }}
                  >
                    A
                  </span>
                );
              } else if (action.kind === "underline") {
                content = (
                  <span
                    style={{
                      color: action.color,
                      textDecorationLine: "underline",
                      textDecorationStyle: action.style,
                      textDecorationColor: action.color,
                      textDecorationThickness:
                        action.thickness === "bold" ? "2px" : "1.5px",
                      textUnderlineOffset: 2,
                      fontWeight: 700,
                      fontSize: 13,
                    }}
                  >
                    A
                  </span>
                );
              } else if (action.kind === "tape") {
                content = (
                  <span
                    className={`qj-tape-dot is-${action.mode}`}
                    aria-hidden="true"
                  />
                );
              } else if (action.kind === "bold") {
                content = <Bold size={16} />;
              } else if (action.kind === "italic") {
                content = <Italic size={16} />;
              } else if (action.kind === "strike") {
                content = <Strikethrough size={16} />;
              } else if (action.kind === "code") {
                content = <Code size={16} />;
              } else if (action.kind === "link") {
                content = <Link2 size={16} />;
              } else if (action.kind === "annotation") {
                content = <MessageSquarePlus size={15} />;
              } else if (action.kind === "formula") {
                content = <Sigma size={15} />;
              }

              return (
                <>
                  <button
                    type="button"
                    className={
                      "qj-bubble-recent-slot " + (isSlotActive ? "active" : "")
                    }
                    title={`最近使用：${label}（点击直接套用）`}
                    aria-label={`最近使用：${label}`}
                    onClick={handleRecentClick}
                  >
                    {content}
                  </button>
                  <span className="qj-bubble-sep" aria-hidden="true" />
                </>
              );
            })()}
            {/* First item: 3 recently used highlight/color formats */}
            {isQNote && (
              <>
                <div
                  className="qj-bubble-recent-group"
                  role="group"
                  aria-label="最近使用的 3 种高亮格式"
                >
                  {visibleRecentPresets.map((preset) => {
                    const isActive =
                      preset.kind === "highlight"
                        ? currentHighlight === preset.value.toLowerCase()
                        : currentTextColor === preset.value.toLowerCase();
                    return (
                      <button
                        key={`${preset.kind}-${preset.value}`}
                        type="button"
                        className={
                          "qj-bubble-recent-swatch " +
                          (preset.kind === "highlight" ? "is-bg " : "is-text ") +
                          (isActive ? "active" : "")
                        }
                        title={`${preset.label}：点击套用此常用色彩格式`}
                        aria-label={preset.label}
                        style={
                          preset.kind === "highlight"
                            ? { backgroundColor: preset.value }
                            : { color: preset.value }
                        }
                        onMouseEnter={() => setHoveredPresetLabel(preset.label)}
                        onMouseLeave={() => setHoveredPresetLabel(null)}
                        onClick={() => applyPreset(preset, false)}
                      >
                        <span>A</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className={
                    "qj-bubble-color-trigger " +
                    (colorExpanded ? "active" : "")
                  }
                  title="文字颜色与高亮（⌘⇧H）：展开选择字体色、柔和或荧光高亮色"
                  aria-label="展开颜色与高亮面板"
                  aria-expanded={colorExpanded}
                  onClick={() => {
                    setUnderlineExpanded(false);
                    setColorExpanded((v) => !v);
                  }}
                >
                  <Baseline size={16} />
                  <ChevronDown size={11} />
                </button>
                {highlightOnly && (
                  <button
                    type="button"
                    title="清除高亮：移除选中文字的背景高亮标记"
                    aria-label="清除高亮"
                    disabled={!lockedHighlight}
                    onClick={() => {
                      const range = rangeRef.current;
                      if (!range) return;
                      applyLockedHighlight(range, null);
                      setLockedHighlight("");
                    }}
                  >
                    <Eraser size={16} />
                  </button>
                )}
                {isQNote && (
                  <>
                    {UNDERLINE_TIERS.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        title={`${tier.label}下划线：${tier.desc}（点击立即划线）`}
                        aria-label={`下划线：${tier.label}`}
                        aria-pressed={
                          ulActive && currentUlColor === tier.color.toLowerCase()
                        }
                        className="qj-bubble-ul-tier"
                        onClick={() => {
                          if (highlightOnly) {
                            const range = rangeRef.current;
                            const markType = editor.schema.marks.underline;
                            if (!range || !markType) return;
                            const { tr } = editor.state;
                            tr.removeMark(range.from, range.to, markType);
                            tr.addMark(
                              range.from,
                              range.to,
                              markType.create({
                                color: tier.color,
                                style: "solid",
                                thickness: "normal",
                              }),
                            );
                            editor.view.dispatch(tr);
                          } else {
                            editor
                              .chain()
                              .focus()
                              .setMark("underline", {
                                color: tier.color,
                                style: "solid",
                                thickness: "normal",
                              })
                              .run();
                          }
                          recordUnderlineRecent({
                            color: tier.color,
                            style: "solid",
                            thickness: "normal",
                          });
                        }}
                      >
                        <span
                          className="qj-bubble-ul-tier-a"
                          style={{
                            color: tier.color,
                            textDecoration: `underline ${tier.color}`,
                            textDecorationThickness: "2px",
                          }}
                        >
                          A
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      title="下划线（⌘U）：为选中文字添加或取消下划线"
                      aria-label="下划线"
                      aria-pressed={ulActive}
                      className={ulActive ? "active" : ""}
                      onClick={toggleUnderline}
                    >
                      <UnderlineIcon size={17} />
                    </button>
                    <button
                      type="button"
                      className={
                        "qj-bubble-color-trigger " +
                        (underlineExpanded ? "active" : "")
                      }
                      title="下划线样式：展开设置线型（细实/粗实/波浪）、颜色与重要等级"
                      aria-label="展开下划线设置面板"
                      aria-expanded={underlineExpanded}
                      onClick={() => {
                        setColorExpanded(false);
                        setTapeExpanded(false);
                        setUnderlineExpanded((v) => !v);
                      }}
                    >
                      <ChevronDown size={11} />
                    </button>
                  </>
                )}
                {hasTapeSupport && (
                  <>
                    <span className="qj-bubble-sep" aria-hidden="true" />
                    <div
                      className="qj-bubble-tape-group"
                      role="group"
                      aria-label="记忆胶带（⌘⇧M）"
                    >
                      {TAPE_MODE_META.map((item) => {
                        const isActiveTape =
                          editor.isActive("memoryTape", { mode: item.mode });
                        return (
                          <button
                            key={item.mode}
                            type="button"
                            className={
                              `qj-bubble-tape-chip is-${item.mode}` +
                              (isActiveTape ? " active" : "")
                            }
                            title={`${item.label}（⌘⇧M）：${item.desc}`}
                            data-tooltip={`${item.label}（⌘⇧M）：${item.desc}`}
                            aria-label={item.label}
                            aria-pressed={isActiveTape}
                            onClick={() =>
                              applyMemoryTape(isActiveTape ? null : item.mode)
                            }
                          >
                            <span
                              className={`qj-tape-dot is-${item.mode}`}
                              aria-hidden="true"
                            />
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        className="qj-bubble-tape-clear"
                        title="撕掉胶带：移除选区内的记忆遮盖胶带"
                        aria-label="撕掉胶带"
                        onClick={() => applyMemoryTape(null)}
                      >
                        <Eraser size={14} />
                      </button>
                    </div>
                  </>
                )}
                <span className="qj-bubble-sep" aria-hidden="true" />
              </>
            )}

            {!highlightOnly && (
              <>
                <button
                  type="button"
                  title="加粗（⌘B）：加粗强调选中文字"
                  aria-label="加粗"
                  className={editor.isActive("bold") ? "active" : ""}
                  onClick={() => {
                    editor.chain().focus().toggleBold().run();
                    recordRecentAction({ kind: "bold" });
                  }}
                >
                  <Bold size={17} />
                </button>
                {(!reciteMode || reciteMoreExpanded) && (
                  <>
                    <button
                      type="button"
                      title="斜体（⌘I）：将选中文字设为斜体样式"
                      aria-label="斜体"
                      className={editor.isActive("italic") ? "active" : ""}
                      onClick={() => {
                        editor.chain().focus().toggleItalic().run();
                        recordRecentAction({ kind: "italic" });
                      }}
                    >
                      <Italic size={17} />
                    </button>
                    <button
                      type="button"
                      title="删除线（⌘⇧X）：为选中文字添加中间横线"
                      aria-label="删除线"
                      className={editor.isActive("strike") ? "active" : ""}
                      onClick={() => {
                        editor.chain().focus().toggleStrike().run();
                        recordRecentAction({ kind: "strike" });
                      }}
                    >
                      <Strikethrough size={17} />
                    </button>
                    <button
                      type="button"
                      title="行内代码（⌘E）：用等宽代码样式标出命令或关键词"
                      aria-label="行内代码"
                      className={editor.isActive("code") ? "active" : ""}
                      onClick={() => {
                        editor.chain().focus().toggleCode().run();
                        recordRecentAction({ kind: "code" });
                      }}
                    >
                      <Code size={17} />
                    </button>
                <button
                  type="button"
                  title="添加或编辑链接（⌘K）：为选中文字关联网页或笔记链接"
                  aria-label="添加链接"
                  className={editor.isActive("link") ? "active" : ""}
                  onClick={() => {
                    recordRecentAction({ kind: "link" });
                    setCoords(null);
                    rangeRef.current = null;
                    setColorExpanded(false);
                    setUnderlineExpanded(false);
                    onOpenLink();
                  }}
                >
                  <Link2 size={17} />
                </button>
                {isQNote && onAddAnnotation && (
                  <button
                    type="button"
                    title="添加备注：对选中内容写一条旁注，并显示在右侧备注栏"
                    aria-label="添加备注"
                    className={editor.isActive("annotation") ? "active" : ""}
                    onClick={() => {
                      recordRecentAction({ kind: "annotation" });
                      setCoords(null);
                      rangeRef.current = null;
                      setColorExpanded(false);
                      setUnderlineExpanded(false);
                      onAddAnnotation();
                    }}
                  >
                    <MessageSquarePlus size={16} />
                  </button>
                )}
                {isQNote && (() => {
                  const activeHref = editor.isActive("link")
                    ? String(editor.getAttributes("link")?.href || "")
                    : "";
                  const isSubpageHref =
                    Boolean(activeHref) &&
                    !/^[a-z][a-z\d+.-]*:/i.test(activeHref) &&
                    (activeHref.includes("subpages/") || activeHref.endsWith(".qn"));
                  if (isSubpageHref && (onOpenLinkInRight || onConvertLinkToCard)) {
                    const { from, to } = editor.state.selection;
                    const selectedLabel = editor.state.doc
                      .textBetween(from, to, " ")
                      .trim();
                    return (
                      <>
                        {onOpenLinkInRight && (
                          <button
                            type="button"
                            title="右侧并排打开：在右边分栏打开此子页面对照浏览"
                            aria-label="在右边栏打开子页"
                            onClick={() => onOpenLinkInRight(activeHref)}
                          >
                            <PanelRight size={16} />
                          </button>
                        )}
                        {onConvertLinkToCard && (
                          <button
                            type="button"
                            title="转为页面卡片：将普通链接切换为可预览的卡片形式"
                            aria-label="切换为页面卡片"
                            onClick={() =>
                              onConvertLinkToCard(activeHref, selectedLabel)
                            }
                          >
                            <FileText size={16} />
                          </button>
                        )}
                      </>
                    );
                  }
                  if (onSinkToSubpage) {
                    return (
                      <button
                        type="button"
                        title="下沉为子页：将选中内容抽离成独立子页面并保留跳转入口"
                        aria-label="下沉为子页"
                        onClick={onSinkToSubpage}
                      >
                        <CornerDownRight size={16} />
                      </button>
                    );
                  }
                  return null;
                })()}
                {isQNote && (
                  <button
                    type="button"
                    title="插入公式：把选中文字转为 LaTeX 数学公式"
                    aria-label="插入公式"
                    className="qj-bubble-formula-btn"
                    onClick={() => {
                      recordRecentAction({ kind: "formula" });
                      onOpenFormula();
                    }}
                  >
                    <Sigma size={16} />
                  </button>
                )}
                <span className="qj-bubble-sep" aria-hidden="true" />
                <button
                  type="button"
                  title="清除格式：一键移除选中文字的加粗、颜色、高亮与下划线"
                  aria-label="清除文字格式"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .unsetAllMarks()
                      .unsetColor()
                      .unsetHighlightColor()
                      .run();
                    setColorExpanded(false);
                  }}
                >
                  <RemoveFormatting size={16} />
                </button>
                  </>
                )}
                {reciteMode && (
                  <button
                    type="button"
                    className={
                      "qj-bubble-more-toggle" +
                      (reciteMoreExpanded ? " is-expanded" : "")
                    }
                    title={
                      reciteMoreExpanded
                        ? "收起次要格式工具（记住此状态）"
                        : "展开更多格式工具（斜体、代码、链接、公式等）"
                    }
                    aria-label={
                      reciteMoreExpanded ? "收起更多格式" : "展开更多格式"
                    }
                    aria-expanded={reciteMoreExpanded}
                    onClick={toggleReciteMore}
                  >
                    {reciteMoreExpanded ? (
                      <ChevronLeft size={14} />
                    ) : (
                      <ChevronRight size={14} />
                    )}
                  </button>
                )}
              </>
            )}
          </div>

          {hoveredPresetLabel && !colorExpanded && (
            <div className="qj-bubble-hover-hint" aria-live="polite">
              {hoveredPresetLabel}
            </div>
          )}

          {/* Rich Color & Highlight Dropdown Panel */}
          {colorExpanded && isQNote && (
            <div
              className="qj-color-panel"
              role="dialog"
              aria-label="文字颜色与高亮面板"
            >
              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>推荐层级高亮</span>
                  <kbd>⌘⇧H</kbd>
                </div>
                <div className="qj-cp-tier-list">
                  {HIGHLIGHT_TIERS.map((tier) => {
                    const isActive =
                      currentHighlight === tier.bg.toLowerCase();
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        className={
                          "qj-cp-tier-pill " + (isActive ? "active" : "")
                        }
                        style={{
                          backgroundColor: tier.bg,
                          color: tier.accent,
                        }}
                        title={`${tier.label} · ${tier.desc}`}
                        onClick={() =>
                          applyPreset(
                            {
                              kind: "highlight",
                              value: tier.bg,
                              label: `${tier.label} · ${tier.desc}`,
                            },
                            true,
                          )
                        }
                      >
                        <span
                          className="qj-cp-tier-dot"
                          style={{ backgroundColor: tier.accent }}
                        />
                        <span>{tier.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>最近使用</span>
                </div>
                <div className="qj-cp-recent-row">
                  {visibleRecentPresets.map((preset) => (
                    <button
                      key={`panel-${preset.kind}-${preset.value}`}
                      type="button"
                      className={
                        "qj-cp-swatch " +
                        (preset.kind === "text" ? "is-text" : "is-bg")
                      }
                      title={preset.label}
                      style={
                        preset.kind === "highlight"
                          ? { backgroundColor: preset.value }
                          : { color: preset.value }
                      }
                      onClick={() => applyPreset(preset, true)}
                    >
                      {preset.kind === "text" ? "A" : ""}
                    </button>
                  ))}
                </div>
              </div>

              {!highlightOnly && (
              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>文字颜色</span>
                </div>
                <div className="qj-cp-grid">
                  {[...TEXT_SWATCHES_ROW_1, ...TEXT_SWATCHES_ROW_2].map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className={
                        "qj-cp-swatch is-text " +
                        (currentTextColor === s.value.toLowerCase()
                          ? "active"
                          : "")
                      }
                      title={s.label}
                      aria-label={s.label}
                      style={{ color: s.value }}
                      onClick={() =>
                        applyPreset(
                          { kind: "text", value: s.value, label: s.label },
                          true,
                        )
                      }
                    >
                      A
                    </button>
                  ))}
                </div>
              </div>
              )}

              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>背景色</span>
                </div>
                <div className="qj-cp-grid">
                  <button
                    type="button"
                    className={
                      "qj-cp-default-btn " + (!currentHighlight ? "active" : "")
                    }
                    title="清除背景高亮"
                    onClick={() => {
                      if (highlightOnly) {
                        const range = rangeRef.current;
                        if (range) applyLockedHighlight(range, null);
                        setLockedHighlight("");
                      } else {
                        editor.chain().focus().unsetHighlightColor().run();
                      }
                      setColorExpanded(false);
                    }}
                  >
                    默认
                  </button>
                  {SOFT_BG_SWATCHES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className={
                        "qj-cp-swatch is-bg " +
                        (currentHighlight === s.value.toLowerCase()
                          ? "active"
                          : "")
                      }
                      title={s.label}
                      aria-label={s.label}
                      style={{ backgroundColor: s.value }}
                      onClick={() =>
                        applyPreset(
                          { kind: "highlight", value: s.value, label: s.label },
                          true,
                        )
                      }
                    />
                  ))}
                </div>
              </div>

              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>荧光背景色</span>
                </div>
                <div className="qj-cp-grid">
                  {FLUORESCENT_BG_SWATCHES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className={
                        "qj-cp-swatch is-bg " +
                        (currentHighlight === s.value.toLowerCase()
                          ? "active"
                          : "")
                      }
                      title={s.label}
                      aria-label={s.label}
                      style={{ backgroundColor: s.value }}
                      onClick={() =>
                        applyPreset(
                          { kind: "highlight", value: s.value, label: s.label },
                          true,
                        )
                      }
                    />
                  ))}
                </div>
              </div>

              <div className="qj-cp-custom-row">
                {!highlightOnly && (
                <label className="qj-cp-custom-picker" title="自定义文字颜色">
                  <span>自定义文字色</span>
                  <span className="qj-cp-plus">
                    <Plus size={12} />
                  </span>
                  <input
                    type="color"
                    defaultValue="#2F5D46"
                    onChange={(e) =>
                      applyPreset(
                        {
                          kind: "text",
                          value: e.target.value,
                          label: `自定义文字 (${e.target.value})`,
                        },
                        false,
                      )
                    }
                  />
                </label>
                )}
                <label className="qj-cp-custom-picker" title="自定义背景高亮色">
                  <span>自定义背景色</span>
                  <span className="qj-cp-plus">
                    <Plus size={12} />
                  </span>
                  <input
                    type="color"
                    defaultValue="#FEF08A"
                    onChange={(e) =>
                      applyPreset(
                        {
                          kind: "highlight",
                          value: e.target.value,
                          label: `自定义高亮 (${e.target.value})`,
                        },
                        false,
                      )
                    }
                  />
                </label>
              </div>
            </div>
          )}

          {/* Underline Settings Dropdown Panel */}
          {underlineExpanded && isQNote && (
            <div
              className="qj-color-panel"
              role="dialog"
              aria-label="下划线设置面板"
              style={{ minWidth: 260 }}
            >
              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>推荐层级</span>
                </div>
                <div className="qj-cp-tier-list">
                  {UNDERLINE_TIERS.map((tier) => {
                    const isActive =
                      currentUlColor === tier.color.toLowerCase() &&
                      currentUlStyle === "solid" &&
                      currentUlThickness === "normal";
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        className={
                          "qj-cp-tier-pill " + (isActive ? "active" : "")
                        }
                        style={{
                          backgroundColor: `${tier.color}1A`,
                          color: tier.color,
                        }}
                        title={`${tier.label} · ${tier.desc}`}
                        onClick={() =>
                          applyUnderline({
                            color: tier.color,
                            style: "solid",
                            thickness: "normal",
                          })
                        }
                      >
                        <span
                          className="qj-cp-tier-dot"
                          style={{ backgroundColor: tier.color }}
                        />
                        <span>{tier.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>线条样式</span>
                </div>
                <div
                  style={{
                    display: "flex",
                    gap: 6,
                    padding: 4,
                    background: "var(--bg-panel, #f0f2f5)",
                    borderRadius: 8,
                  }}
                >
                  {(
                    [
                      { key: "solid-normal" as const, label: "细实线", preview: "— — —" },
                      { key: "solid-bold" as const, label: "粗实线", preview: "———" },
                      { key: "wavy-normal" as const, label: "波浪线", preview: "～～～" },
                    ]
                  ).map((opt) => {
                    const [style, thickness] = opt.key.split("-") as [
                      UnderlineStyle,
                      UnderlineThickness,
                    ];
                    const isActive =
                      currentUlStyle === style && currentUlThickness === thickness;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        title={opt.label}
                        aria-label={opt.label}
                        className={isActive ? "active" : ""}
                        style={{
                          flex: 1,
                          padding: "6px 8px",
                          border: "1px solid",
                          borderColor: isActive
                            ? "var(--ink)"
                            : "transparent",
                          borderRadius: 6,
                          background: isActive ? "#fff" : "transparent",
                          cursor: "pointer",
                          fontSize: 13,
                          color: "var(--ink)",
                          fontWeight: 500,
                        }}
                        onClick={() =>
                          applyUnderline({
                            color: String(ulAttrs.color || "#161922"),
                            style,
                            thickness,
                          })
                        }
                      >
                        {opt.preview}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>颜色</span>
                </div>
                <div className="qj-cp-grid">
                  <button
                    type="button"
                    className={
                      "qj-cp-default-btn " +
                      (!currentUlColor ? "active" : "")
                    }
                    title="清除下划线颜色"
                    onClick={() =>
                      applyUnderline({
                        color: "",
                        style: currentUlStyle,
                        thickness: currentUlThickness,
                      })
                    }
                  >
                    默认
                  </button>
                  {UNDERLINE_COLOR_SWATCHES.map((s) => (
                    <button
                      key={s.value}
                      type="button"
                      className={
                        "qj-cp-swatch is-text " +
                        (currentUlColor === s.value.toLowerCase()
                          ? "active"
                          : "")
                      }
                      title={s.label}
                      aria-label={s.label}
                      style={{ color: s.value }}
                      onClick={() =>
                        applyUnderline({
                          color: s.value,
                          style: currentUlStyle,
                          thickness: currentUlThickness,
                        })
                      }
                    >
                      <span
                        style={{
                          textDecoration: `underline ${s.value}`,
                          textDecorationThickness: "2px",
                          color: s.value,
                          fontWeight: 500,
                        }}
                      >
                        A
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="qj-cp-custom-row">
                <label
                  className="qj-cp-custom-picker"
                  title="自定义下划线颜色"
                >
                  <span>自定义下划线色</span>
                  <span className="qj-cp-plus">
                    <Plus size={12} />
                  </span>
                  <input
                    type="color"
                    defaultValue={UNDERLINE_TIERS[0].color}
                    onChange={(e) =>
                      applyUnderline({
                        color: e.target.value,
                        style: currentUlStyle,
                        thickness: currentUlThickness,
                      })
                    }
                  />
                </label>
                {ulActive && (
                  <button
                    type="button"
                    className="qj-btn-secondary"
                    title="清除下划线"
                    aria-label="清除下划线"
                    style={{
                      padding: "6px 10px",
                      fontSize: 12,
                      border: "1px solid var(--border)",
                      borderRadius: 6,
                      background: "transparent",
                      color: "var(--muted)",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                    }}
                    onClick={() => {
                      clearUnderline();
                      setUnderlineExpanded(false);
                    }}
                  >
                    <Eraser size={12} />
                    清除
                  </button>
                )}
              </div>
            </div>
          )}

          {tapeExpanded && hasTapeSupport && (
            <div
              className="qj-bubble-tape-panel"
              role="menu"
              aria-label="记忆胶带样式"
            >
              <div className="qj-tape-color-row" role="group" aria-label="胶带颜色">
                {TAPE_COLOR_META.map((c) => (
                  <button
                    key={c.color}
                    type="button"
                    title={c.label}
                    aria-label={`选择胶带颜色 ${c.label}`}
                    className={
                      "qj-tape-qb-dot" + (tapeColor === c.color ? " active" : "")
                    }
                    style={{ background: c.swatch }}
                    onClick={() => setTapeColor(c.color)}
                  />
                ))}
              </div>
              {TAPE_MODE_META.map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  role="menuitem"
                  className={`qj-tape-pick-btn is-${item.mode}`}
                  onClick={() => applyMemoryTape(item.mode)}
                >
                  <span className={`qj-tape-pick-swatch is-${item.mode}`} />
                  <span className="qj-tape-pick-copy">
                    <strong>{item.label}</strong>
                    <small>{item.desc}</small>
                  </span>
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                className="qj-tape-pick-btn is-clear"
                onClick={() => applyMemoryTape(null)}
              >
                <Eraser size={14} />
                <span>撕掉胶带</span>
              </button>
            </div>
          )}
        </div>
      )}

      {formulaOpen && isQNote && (
        <div
          className="qj-formula-popover"
          style={{
            top: Math.min(window.innerHeight - 240, anchorTop + 52),
            left: Math.max(210, Math.min(window.innerWidth - 210, anchorLeft)),
          }}
          role="dialog"
          aria-label="输入公式"
        >
          <div className="qj-formula-head">
            <span>输入公式</span>
            <small>公式语法</small>
          </div>
          <input
            className="qj-formula-input"
            aria-label="公式表达式"
            autoFocus
            value={formulaLatex}
            placeholder="例如：E = mc^2"
            onChange={(e) => onFormulaLatexChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onApplyFormula();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onCloseFormula();
              }
            }}
          />
          <div className="qj-formula-preview" aria-live="polite">
            {renderLatexPreview(formulaLatex) || "公式预览"}
          </div>
          <div className="qj-formula-actions">
            <button
              type="button"
              className="qj-btn-secondary"
              onClick={onCloseFormula}
            >
              取消
            </button>
            <button
              type="button"
              className="qj-btn-primary"
              disabled={!formulaLatex.trim()}
              onClick={onApplyFormula}
            >
              插入
            </button>
          </div>
        </div>
      )}
      {!coords && !formulaOpen && markPill && (
        <div
          ref={markPillRef}
          className="qj-mark-quick-pill"
          style={{ top: markPill.top, left: markPill.centerX }}
          role="toolbar"
          aria-label="快速修改标记"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="qj-bubble-recent-group">
            {HIGHLIGHT_TIERS.map((tier) => {
              const active =
                markPill.kind === "highlight" &&
                markPill.highlightColor === tier.bg.toLowerCase();
              return (
                <button
                  key={tier.id}
                  type="button"
                  className={
                    "qj-bubble-recent-swatch is-bg " + (active ? "active" : "")
                  }
                  style={{ backgroundColor: tier.bg }}
                  title={
                    active
                      ? `取消「${tier.label}」高亮：移除这段文字的高亮`
                      : `设为「${tier.label}」高亮：${tier.desc}`
                  }
                  onClick={() => {
                    const markType = editor.schema.marks.highlight;
                    if (!markType) return;
                    const { tr } = editor.state;
                    if (active) {
                      tr.removeMark(markPill.from, markPill.to, markType);
                    } else {
                      tr.addMark(
                        markPill.from,
                        markPill.to,
                        markType.create({ color: tier.bg }),
                      );
                    }
                    editor.view.dispatch(tr);
                    setMarkPill(null);
                  }}
                >
                  <span>A</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="qj-bubble-tape-clear"
            title={
              markPill.kind === "highlight"
                ? "清除高亮：移除该段文字的高亮背景"
                : "清除下划线：移除该段文字的下划线标记"
            }
            onClick={() => {
              const markName =
                markPill.kind === "highlight" ? "highlight" : "underline";
              const markType = editor.schema.marks[markName];
              if (!markType) return;
              const { tr } = editor.state;
              tr.removeMark(markPill.from, markPill.to, markType);
              editor.view.dispatch(tr);
              setMarkPill(null);
            }}
          >
            <Eraser size={14} />
          </button>
        </div>
      )}
    </>
  );

  if (typeof document === "undefined") return overlay;
  return createPortal(overlay, document.body);
}
