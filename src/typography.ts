/**
 * 轻记内容页与问答排版字体系统（Craft 风格，macOS 与 Android 共用）。
 *
 * 支持：
 * 1. 多套精选字体样式（含「现代黑体 · 问答同款」、柔和无衬线、书卷衬线、温润圆体、等宽极客）
 * 2. 默认正文字号（14px ～ 18px）
 * 3. 默认正文颜色（跟随主题或自定义墨色）
 * 4. 通过 CSS 变量实时同步到所有正文页与问答块，零闪烁、零额外依赖。
 */

export type EditorFontPresetId = "modern" | "sans" | "serif" | "rounded" | "mono";

export type EditorFontPreset = {
  id: EditorFontPresetId;
  name: string;
  desc: string;
  sample: string;
  fontFamily: string;
};

export const EDITOR_FONT_PRESETS: ReadonlyArray<EditorFontPreset> = [
  {
    id: "modern",
    name: "现代黑体",
    desc: "问答同款 · 清晰通透",
    sample: "Aa 轻盈清晰",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif',
  },
  {
    id: "sans",
    name: "柔和无衬线",
    desc: "经典默认 · 舒适耐读",
    sample: "Aa 自然柔和",
    fontFamily:
      '"Inter", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", -apple-system, sans-serif',
  },
  {
    id: "serif",
    name: "书卷衬线",
    desc: "纸感宋体 · 长文沉浸",
    sample: "Aa 温润书卷",
    fontFamily:
      '"New York", "Songti SC", "Noto Serif SC", "STSong", Georgia, serif',
  },
  {
    id: "rounded",
    name: "温润圆体",
    desc: "柔和边角 · 轻松随笔",
    sample: "Aa 亲切圆润",
    fontFamily:
      '"SF Pro Rounded", "Hiragino Maru Gothic ProN", "PingFang SC", "Microsoft YaHei", ui-rounded, sans-serif',
  },
  {
    id: "mono",
    name: "等宽极客",
    desc: "结构分明 · 笔记与代码",
    sample: "Aa 结构清晰",
    fontFamily:
      '"SF Mono", "JetBrains Mono", ui-monospace, "PingFang SC", "Noto Sans SC", monospace',
  },
];

export const DEFAULT_FONT_SIZE_OPTIONS = [14, 15, 16, 17, 18] as const;

export const INLINE_FONT_SIZE_OPTIONS: ReadonlyArray<{
  label: string;
  value: string | null;
}> = [
  { label: "小", value: "13px" },
  { label: "标准", value: null },
  { label: "偏大", value: "17px" },
  { label: "大", value: "20px" },
  { label: "特大", value: "24px" },
];

export const DEFAULT_TEXT_COLOR_PRESETS: ReadonlyArray<{
  label: string;
  value: string;
  swatch: string;
}> = [
  { label: "跟随主题", value: "", swatch: "linear-gradient(135deg, #181A20 50%, #E5E7EB 50%)" },
  { label: "深邃纯黑", value: "#111827", swatch: "#111827" },
  { label: "经典墨绿", value: "#2B332C", swatch: "#2B332C" },
  { label: "柔和炭灰", value: "#374151", swatch: "#374151" },
  { label: "书卷暖褐", value: "#3F342A", swatch: "#3F342A" },
  { label: "深夜海蓝", value: "#1E3A5F", swatch: "#1E3A5F" },
];

export const BLOCK_TEXT_COLOR_SWATCHES: ReadonlyArray<{
  label: string;
  value: string;
}> = [
  { label: "默认色", value: "" },
  { label: "深灰", value: "#4B524E" },
  { label: "赭棕", value: "#8B4513" },
  { label: "橙红", value: "#E86A17" },
  { label: "深绿", value: "#1E7B4E" },
  { label: "海蓝", value: "#1677CC" },
  { label: "紫罗兰", value: "#7C3AED" },
  { label: "朱红", value: "#DC2626" },
];

export type EditorTypographySettings = {
  fontPreset: EditorFontPresetId;
  fontSize: number;
  textColor: string;
};

const STORAGE_KEY = "qingji.editor-typography.v1";

export function defaultEditorTypography(): EditorTypographySettings {
  return {
    fontPreset: "modern",
    fontSize: 15,
    textColor: "",
  };
}

export function loadEditorTypography(): EditorTypographySettings {
  const fallback = defaultEditorTypography();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<EditorTypographySettings>;
    const fontPreset = EDITOR_FONT_PRESETS.some((p) => p.id === parsed.fontPreset)
      ? (parsed.fontPreset as EditorFontPresetId)
      : fallback.fontPreset;
    const sizeNum = Number(parsed.fontSize);
    const fontSize =
      Number.isFinite(sizeNum) && sizeNum >= 12 && sizeNum <= 24
        ? Math.round(sizeNum)
        : fallback.fontSize;
    const textColor =
      typeof parsed.textColor === "string" ? parsed.textColor.trim() : "";
    return { fontPreset, fontSize, textColor };
  } catch {
    return fallback;
  }
}

export function saveEditorTypography(settings: EditorTypographySettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
  applyEditorTypography(settings);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("qingji:typography-change", { detail: settings }),
    );
  }
}

export function applyEditorTypography(settings: EditorTypographySettings): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const preset =
    EDITOR_FONT_PRESETS.find((p) => p.id === settings.fontPreset) ||
    EDITOR_FONT_PRESETS[0];
  root.style.setProperty("--qj-doc-font-family", preset.fontFamily);
  root.style.setProperty("--qj-doc-font-size", `${settings.fontSize}px`);
  if (settings.textColor) {
    root.style.setProperty("--qj-doc-text-color", settings.textColor);
  } else {
    root.style.removeProperty("--qj-doc-text-color");
  }
  root.dataset.editorFont = preset.id;
}
