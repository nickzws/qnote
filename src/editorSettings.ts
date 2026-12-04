/**
 * 编辑器「保存与恢复」相关偏好的唯一数据源。
 *
 * 这些能力代码里早就有了（自动保存、草稿兜底、历史版本、字数统计），
 * 但以前全是硬编码，用户既看不到也改不了。这里把它们变成可调项：
 * 1. localStorage 持久化
 * 2. 广播 qingji:editor-settings-change 事件，让已打开的编辑器即时跟随
 *
 * 每一项都有明确上下限：调大草稿保留会占用 localStorage，
 * 调小会丢兜底，所以不给「无限」这种档位。
 */

export type EditorSettings = {
  /** 正文字幕是否显示「N 字 · 预计阅读 M 分钟」 */
  showWordCount: boolean;
  /** 停止输入后多久落盘（毫秒） */
  autosaveDelayMs: number;
  /** 停止输入后多久写本地草稿（毫秒） */
  draftDelayMs: number;
  /** 本地草稿保留天数 */
  draftKeepDays: number;
};

export const EDITOR_SETTINGS_KEY = "qingji.editor-settings.v1";
export const EDITOR_SETTINGS_CHANGE_EVENT = "qingji:editor-settings-change";

export const AUTOSAVE_DELAY_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
  desc: string;
}> = [
  { value: 400, label: "更快", desc: "停止输入 0.4 秒就落盘，磁盘读写更频繁" },
  { value: 700, label: "标准", desc: "停止输入 0.7 秒后落盘，推荐" },
  { value: 1500, label: "更省", desc: "停止输入 1.5 秒后落盘，减少磁盘写入" },
  { value: 3000, label: "最省", desc: "停止输入 3 秒后落盘，适合长文连续输入" },
];

export const DRAFT_KEEP_DAYS_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
  desc: string;
}> = [
  { value: 1, label: "1 天", desc: "只保留最近的草稿，省空间" },
  { value: 7, label: "7 天", desc: "默认，一周内都能找回" },
  { value: 30, label: "30 天", desc: "保留更久，占用更多本地存储" },
];

export function defaultEditorSettings(): EditorSettings {
  return {
    showWordCount: true,
    autosaveDelayMs: 700,
    draftDelayMs: 400,
    draftKeepDays: 7,
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeEditorSettings(value: unknown): EditorSettings {
  const fallback = defaultEditorSettings();
  if (!value || typeof value !== "object") return fallback;
  const raw = value as Partial<EditorSettings>;
  return {
    showWordCount:
      typeof raw.showWordCount === "boolean"
        ? raw.showWordCount
        : fallback.showWordCount,
    autosaveDelayMs: clampInt(raw.autosaveDelayMs, 200, 5000, fallback.autosaveDelayMs),
    draftDelayMs: clampInt(raw.draftDelayMs, 100, 3000, fallback.draftDelayMs),
    draftKeepDays: clampInt(raw.draftKeepDays, 1, 90, fallback.draftKeepDays),
  };
}

export function loadEditorSettings(): EditorSettings {
  try {
    if (typeof localStorage === "undefined") return defaultEditorSettings();
    const raw = localStorage.getItem(EDITOR_SETTINGS_KEY);
    if (!raw) return defaultEditorSettings();
    return normalizeEditorSettings(JSON.parse(raw));
  } catch {
    return defaultEditorSettings();
  }
}

export function saveEditorSettings(patch: Partial<EditorSettings>): EditorSettings {
  const next = normalizeEditorSettings({
    ...loadEditorSettings(),
    ...patch,
  });
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(EDITOR_SETTINGS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(EDITOR_SETTINGS_CHANGE_EVENT, { detail: next }),
    );
  }
  return next;
}

/** 订阅设置变化，返回取消订阅函数。 */
export function subscribeEditorSettings(
  handler: (settings: EditorSettings) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<EditorSettings>).detail;
    handler(normalizeEditorSettings(detail));
  };
  window.addEventListener(EDITOR_SETTINGS_CHANGE_EVENT, listener);
  return () =>
    window.removeEventListener(EDITOR_SETTINGS_CHANGE_EVENT, listener);
}
