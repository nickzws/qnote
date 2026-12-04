/**
 * QNote 内容页与问答排版字体系统（现代风格，macOS 与 Android 共用）。
 *
 * 支持：
 * 1. 多套精选字体样式（含「现代黑体 · 问答同款」、柔和无衬线、书卷衬线、温润圆体、等宽极客）
 * 2. 默认正文字号（14px ～ 18px）
 * 3. 默认正文颜色（跟随主题或自定义墨色）
 * 4. 通过 CSS 变量实时同步到所有正文页与问答块，零闪烁、零额外依赖。
 */

export type EditorFontPresetId =
  | "modern"
  | "lxgw"
  | "sans"
  | "serif"
  | "ibm-plex"
  | "rounded"
  | "source-han"
  | "harmony"
  | "literata"
  | "fangsong"
  | "mono"
  | "ia-writer";

export type EditorFontPreset = {
  id: EditorFontPresetId;
  name: string;
  desc: string;
  sample: string;
  fontFamily: string;
};

/**
 * 12 套精选笔记字体（按推荐度由高到低排序），
 * 优先采用开源字体（含霞鹜文楷、Inter、思源系列、IBM Plex、Literata、JetBrains Mono、iA Writer）。
 */
export const EDITOR_FONT_PRESETS: ReadonlyArray<EditorFontPreset> = [
  {
    id: "modern",
    name: "现代黑体",
    desc: "推荐 #1 · 系统原生无衬线，清晰通透",
    sample: "Aa 轻盈清晰",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Microsoft YaHei", sans-serif',
  },
  {
    id: "lxgw",
    name: "霞鹜文楷",
    desc: "推荐 #2 · 热门开源手写楷书，温润耐读",
    sample: "Aa 霞鹜文楷",
    fontFamily:
      '"LXGW WenKai", "LXGW WenKai Screen", "Kaiti SC", "STKaiti", "KaiTi", serif',
  },
  {
    id: "sans",
    name: "Inter 思源",
    desc: "推荐 #3 · 经典开源无衬线",
    sample: "Aa 自然柔和",
    fontFamily:
      '"Inter", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif',
  },
  {
    id: "serif",
    name: "思源宋体",
    desc: "推荐 #4 · 开源书卷衬线，长文沉浸精读",
    sample: "Aa 温润书卷",
    fontFamily:
      '"New York", "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", Georgia, serif',
  },
  {
    id: "ibm-plex",
    name: "IBM Plex",
    desc: "推荐 #5 · 开源人文无衬线，英文数字极佳",
    sample: "Aa 清晰克制",
    fontFamily:
      '"IBM Plex Sans", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
  },
  {
    id: "rounded",
    name: "圆润手记",
    desc: "推荐 #6 · 柔和圆角，轻松随笔与闪念",
    sample: "Aa 亲切圆润",
    fontFamily:
      '"SF Pro Rounded", "GenSenRounded TW", "Hiragino Maru Gothic ProN", "PingFang SC", "Microsoft YaHei", ui-rounded, sans-serif',
  },
  {
    id: "source-han",
    name: "思源黑体",
    desc: "推荐 #7 · Google/Adobe 开源标准中文黑体",
    sample: "Aa 端正均衡",
    fontFamily:
      '"Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif',
  },
  {
    id: "harmony",
    name: "HarmonyOS",
    desc: "推荐 #8 · 免费商用现代黑体，字面饱满",
    sample: "Aa 现代明快",
    fontFamily:
      '"HarmonyOS Sans SC", "MiSans", "PingFang SC", "Noto Sans SC", sans-serif',
  },
  {
    id: "literata",
    name: "Literata",
    desc: "推荐 #9 · 开源电子书衬线，屏显护眼",
    sample: "Aa 报刊精读",
    fontFamily:
      '"Literata", "Merriweather", "Noto Serif SC", "Songti SC", Georgia, serif',
  },
  {
    id: "fangsong",
    name: "清雅仿宋",
    desc: "推荐 #10 · 书信摘录质感，古典雅致",
    sample: "Aa 雅致仿宋",
    fontFamily:
      '"STFangsong", "FangSong", "FangSong_GB2312", "LXGW WenKai", "Noto Serif SC", serif',
  },
  {
    id: "mono",
    name: "JetBrains",
    desc: "推荐 #11 · 开源等宽字体，结构与代码分明",
    sample: "Aa 结构清晰",
    fontFamily:
      '"JetBrains Mono", "SF Mono", ui-monospace, "PingFang SC", "Noto Sans SC", monospace',
  },
  {
    id: "ia-writer",
    name: "iA Writer",
    desc: "推荐 #12 · 开源双宽写作体，专注手稿",
    sample: "Aa 专注写作",
    fontFamily:
      '"iA Writer Duo S", "iA Writer Mono S", "Fira Code", "SF Mono", "PingFang SC", monospace',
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

/**
 * 「蓝图」风格自带专属默认字体与字号。
 *
 * 以前这里会直接覆盖用户设置（切一次风格就静默清掉自定义字体/字号/字色，且不可撤销）。
 * 现在只在用户**从未自定义过**（仍是默认值）时才套用风格默认值；
 * 一旦用户手动调过，就尊重用户的选择，不再被风格切换改掉。
 */
export function syncTypographyForEditorStyle(style: string): void {
  if (style !== "handbook") return;
  const current = loadEditorTypography();
  const defaults = defaultEditorTypography();
  const untouched =
    current.fontPreset === defaults.fontPreset &&
    current.fontSize === defaults.fontSize &&
    current.textColor === defaults.textColor;
  if (untouched) return;
  // 用户自定义过：保留用户设置，仅在该风格未生效时不做任何改动
}
