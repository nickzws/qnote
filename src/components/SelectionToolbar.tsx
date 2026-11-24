import { useCallback, useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import {
  Baseline,
  Bold,
  ChevronDown,
  Code,
  Italic,
  Link2,
  Plus,
  RemoveFormatting,
  Strikethrough,
} from "lucide-react";
import { renderLatexPreview } from "../extensions/MathFormula";
import { HIGHLIGHT_TIERS } from "../highlights";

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

export function loadRecentPresets(): RecentFormatPreset[] {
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
  onOpenLink: () => void;
  formulaOpen: boolean;
  formulaLatex: string;
  onFormulaLatexChange: (value: string) => void;
  onOpenFormula: () => void;
  onCloseFormula: () => void;
  onApplyFormula: () => void;
}) {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null,
  );
  const [colorExpanded, setColorExpanded] = useState(false);
  const [recentPresets, setRecentPresets] =
    useState<RecentFormatPreset[]>(loadRecentPresets);
  const [hoveredPresetLabel, setHoveredPresetLabel] = useState<string | null>(
    null,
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

  const applyPreset = useCallback(
    (preset: RecentFormatPreset, closePanel = false) => {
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
    [editor, recordRecent],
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
      setColorExpanded(false);
      return;
    }

    const update = () => {
      const { selection } = editor.state;
      if (selection.empty || !editor.isFocused) {
        if (!formulaOpen) {
          setCoords(null);
          setColorExpanded(false);
          setHoveredPresetLabel(null);
        }
        return;
      }
      try {
        const from = editor.view.coordsAtPos(selection.from);
        const to = editor.view.coordsAtPos(selection.to);
        if (
          !from ||
          !to ||
          (from.top === 0 && from.left === 0 && to.top === 0)
        )
          return;
        const centerX = (from.left + to.right) / 2;
        const top = Math.max(56, Math.min(from.top, to.top) - 54);
        const left = Math.max(220, Math.min(window.innerWidth - 220, centerX));
        setCoords({ top, left });
      } catch {
        setCoords(null);
      }
    };

    const handleBlur = () => {
      if (!formulaOpen && !colorExpanded) {
        setCoords(null);
        setHoveredPresetLabel(null);
      }
    };

    editor.on("selectionUpdate", update);
    editor.on("blur", handleBlur);
    return () => {
      editor.off("selectionUpdate", update);
      editor.off("blur", handleBlur);
    };
  }, [editor, editable, formulaOpen, colorExpanded]);

  if (!editable || (!coords && !formulaOpen)) return null;

  const anchorTop = coords?.top ?? 180;
  const anchorLeft = coords?.left ?? window.innerWidth / 2;
  const currentHighlight = String(
    editor.getAttributes("highlight").color || "",
  ).toLowerCase();
  const currentTextColor = String(
    editor.getAttributes("textStyle").color || "",
  ).toLowerCase();

  return (
    <>
      {coords && (
        <div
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
                  {recentPresets.map((preset) => {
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
                  onClick={() => setColorExpanded((v) => !v)}
                >
                  <Baseline size={16} />
                  <ChevronDown size={11} />
                </button>
                <span className="qj-bubble-sep" aria-hidden="true" />
              </>
            )}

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
                  {recentPresets.map((preset) => (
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
                      editor.chain().focus().unsetHighlightColor().run();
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
}
