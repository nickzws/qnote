import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  Baseline,
  Bold,
  ChevronDown,
  Code,
  Eraser,
  Italic,
  Link2,
  Plus,
  RemoveFormatting,
  Strikethrough,
  Underline as UnderlineIcon,
} from "lucide-react";
import { renderLatexPreview } from "../extensions/MathFormula";
import { HIGHLIGHT_TIERS } from "../highlights";
import {
  UNDERLINE_TIERS,
  UNDERLINE_COLOR_SWATCHES,
} from "../underlines";
import type { UnderlineStyle, UnderlineThickness } from "../extensions/Underline";

export type RecentFormatPreset = {
  kind: "highlight" | "text";
  value: string;
  label: string;
};

const RECENT_STORAGE_KEY = "qingji.recent-text-styles.v2";
const MAX_RECENT_PRESETS = 3;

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
  isQingji,
  editable,
  highlightOnly = false,
  onOpenLink,
  formulaOpen,
  formulaLatex,
  onFormulaLatexChange,
  onOpenFormula,
  onCloseFormula,
  onApplyFormula,
}: {
  editor: Editor;
  isQingji: boolean;
  editable: boolean;
  /** 锁定时只保留高亮标记能力，不打开完整格式工具栏 */
  highlightOnly?: boolean;
  onOpenLink: () => void;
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
  const [toolbarWidth, setToolbarWidth] = useState(0);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const rangeRef = useRef<{ from: number; to: number } | null>(null);
  const [lockedHighlight, setLockedHighlight] = useState("");
  const [colorExpanded, setColorExpanded] = useState(false);
  const [underlineExpanded, setUnderlineExpanded] = useState(false);
  const [recentPresets, setRecentPresets] =
    useState<RecentFormatPreset[]>(loadRecentPresets);
  const [hoveredPresetLabel, setHoveredPresetLabel] = useState<string | null>(
    null,
  );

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
    },
    [UNDERLINE_RECENT_KEY, MAX_UNDERLINE_RECENT],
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
      if (closePanel) setColorExpanded(false);
    },
    [
      editor,
      recordRecent,
      highlightOnly,
      lockedHighlight,
      applyLockedHighlight,
    ],
  );

  // Cmd/Ctrl + Shift + H applies the most recently used highlight/color format
  useEffect(() => {
    if (!editable || !isQingji) return;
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
  }, [editable, isQingji, editor, recentPresets, applyPreset]);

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
      const range = resolveRange();
      // 锁定模式没有输入焦点，只要求存在高亮选区
      if (!range || (!highlightOnly && !editor.isFocused)) {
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
        )
          return;
        // 优先用原生选区首行的字形矩形，避免 line-height 留白把工具栏顶得太高
        let anchorTop = Math.min(from.top, to.top);
        let anchorBottom = Math.max(from.bottom, to.bottom);
        let centerX = (from.left + to.right) / 2;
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

    const handleBlur = () => {
      if (formulaOpen || colorExpanded || underlineExpanded || highlightOnly) return;
      setCoords(null);
      rangeRef.current = null;
      setHoveredPresetLabel(null);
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

    editor.on("selectionUpdate", update);
    editor.on("blur", handleBlur);
    window.addEventListener("scroll", scheduleUpdate, true);
    window.addEventListener("resize", scheduleUpdate);
    if (highlightOnly) {
      document.addEventListener("selectionchange", update);
      document.addEventListener("mouseup", update);
      document.addEventListener("keyup", update);
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      editor.off("selectionUpdate", update);
      editor.off("blur", handleBlur);
      window.removeEventListener("scroll", scheduleUpdate, true);
      window.removeEventListener("resize", scheduleUpdate);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("mouseup", update);
      document.removeEventListener("keyup", update);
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

  // 工具栏实际宽度随按钮数量变化，测量后用于贴边夹紧
  useLayoutEffect(() => {
    if (!coords) return;
    const width = toolbarRef.current?.offsetWidth ?? 0;
    if (width > 0 && width !== toolbarWidth) setToolbarWidth(width);
  }, [coords, toolbarWidth]);

  if (!editable || (!coords && !formulaOpen)) return null;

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
            {/* First item: 3 recently used highlight/color formats */}
            {isQingji && (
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
                        title={preset.label}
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
                  title="更多文字颜色与高亮"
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
                    title="清除高亮"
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
                {isQingji && (
                  <>
                    {UNDERLINE_TIERS.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        title={`${tier.label} · ${tier.desc}`}
                        aria-label={`下划线：${tier.label}`}
                        aria-pressed={
                          ulActive && currentUlColor === tier.color.toLowerCase()
                        }
                        className="qj-bubble-ul-tier"
                        onClick={() => {
                          editor
                            .chain()
                            .focus()
                            .setMark("underline", {
                              color: tier.color,
                              style: "solid",
                              thickness: "normal",
                            })
                            .run();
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
                      title="下划线"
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
                      title="更多下划线设置"
                      aria-label="展开下划线设置面板"
                      aria-expanded={underlineExpanded}
                      onClick={() => {
                        setColorExpanded(false);
                        setUnderlineExpanded((v) => !v);
                      }}
                    >
                      <ChevronDown size={11} />
                    </button>
                  </>
                )}
                <span className="qj-bubble-sep" aria-hidden="true" />
              </>
            )}

            {!highlightOnly && (
              <>
                <button
                  type="button"
                  title="加粗"
                  aria-label="加粗"
                  className={editor.isActive("bold") ? "active" : ""}
                  onClick={() => editor.chain().focus().toggleBold().run()}
                >
                  <Bold size={17} />
                </button>
                <button
                  type="button"
                  title="斜体"
                  aria-label="斜体"
                  className={editor.isActive("italic") ? "active" : ""}
                  onClick={() => editor.chain().focus().toggleItalic().run()}
                >
                  <Italic size={17} />
                </button>
                <button
                  type="button"
                  title="删除线"
                  aria-label="删除线"
                  className={editor.isActive("strike") ? "active" : ""}
                  onClick={() => editor.chain().focus().toggleStrike().run()}
                >
                  <Strikethrough size={17} />
                </button>
                {isQingji && !highlightOnly && (
                  <>
                    <button
                      type="button"
                      title="下划线"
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
                      title="更多下划线设置"
                      aria-label="展开下划线设置面板"
                      aria-expanded={underlineExpanded}
                      onClick={() => {
                        setColorExpanded(false);
                        setUnderlineExpanded((v) => !v);
                      }}
                    >
                      <ChevronDown size={11} />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title="行内代码"
                  aria-label="行内代码"
                  className={editor.isActive("code") ? "active" : ""}
                  onClick={() => editor.chain().focus().toggleCode().run()}
                >
                  <Code size={17} />
                </button>
                <button
                  type="button"
                  title="链接"
                  aria-label="添加链接"
                  className={editor.isActive("link") ? "active" : ""}
                  onClick={onOpenLink}
                >
                  <Link2 size={17} />
                </button>
                {isQingji && (
                  <button
                    type="button"
                    title="插入公式"
                    aria-label="插入公式"
                    className="qj-bubble-formula-btn"
                    onClick={onOpenFormula}
                  >
                    √x
                  </button>
                )}
                <button
                  type="button"
                  title="清除文字格式"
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
          </div>

          {hoveredPresetLabel && !colorExpanded && (
            <div className="qj-bubble-hover-hint" aria-live="polite">
              {hoveredPresetLabel}
            </div>
          )}

          {/* Rich Color & Highlight Dropdown Panel */}
          {colorExpanded && isQingji && (
            <div
              className="qj-color-panel"
              role="dialog"
              aria-label="文字颜色与高亮面板"
            >
              <div className="qj-cp-section">
                <div className="qj-cp-head">
                  <span>推荐层级高亮</span>
                  <kbd>⌘+Shift+H</kbd>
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
          {underlineExpanded && isQingji && (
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
        </div>
      )}

      {formulaOpen && isQingji && (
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
            <small>LaTeX</small>
          </div>
          <input
            className="qj-formula-input"
            aria-label="LaTeX 公式"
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
    </>
  );

  if (typeof document === "undefined") return overlay;
  return createPortal(overlay, document.body);
}
