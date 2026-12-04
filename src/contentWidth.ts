/**
 * 正文页宽（窄 / 标准 / 宽）的唯一数据源。
 *
 * 桌面端编辑器格式栏、桌面端「设置 → 编辑器排版」、Android 端「我 → 编辑器」
 * 三处都要读写同一个宽度，这里统一负责：
 * 1. localStorage 持久化（沿用 qingji.content-width，兼容历史数据）
 * 2. 广播 qingji:content-width-change 事件，让已打开的编辑器即时跟随设置变化
 */

export type ContentWidth = "narrow" | "standard" | "wide";

export const CONTENT_WIDTH_KEY = "qingji.content-width";
export const CONTENT_WIDTH_CHANGE_EVENT = "qingji:content-width-change";

export const CONTENT_WIDTH_OPTIONS: ReadonlyArray<{
  value: ContentWidth;
  label: string;
  desc: string;
}> = [
  {
    value: "narrow",
    label: "窄",
    desc: "两侧留白较多，适合专注阅读文字",
  },
  {
    value: "standard",
    label: "标准",
    desc: "日常写作与混合排版的默认宽度",
  },
  {
    value: "wide",
    label: "宽",
    desc: "适合包含宽表格或多栏色块的页面",
  },
];

export function normalizeContentWidth(value: unknown): ContentWidth {
  return value === "narrow" || value === "wide" ? value : "standard";
}

export function loadContentWidth(): ContentWidth {
  try {
    if (typeof localStorage === "undefined") return "standard";
    return normalizeContentWidth(localStorage.getItem(CONTENT_WIDTH_KEY));
  } catch {
    return "standard";
  }
}

export function saveContentWidth(width: ContentWidth): void {
  const next = normalizeContentWidth(width);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CONTENT_WIDTH_KEY, next);
    }
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CONTENT_WIDTH_CHANGE_EVENT, { detail: next }),
    );
  }
}

/** 订阅页宽变化，返回取消订阅函数。 */
export function subscribeContentWidth(
  handler: (width: ContentWidth) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<ContentWidth>).detail;
    handler(normalizeContentWidth(detail));
  };
  window.addEventListener(CONTENT_WIDTH_CHANGE_EVENT, listener);
  return () => window.removeEventListener(CONTENT_WIDTH_CHANGE_EVENT, listener);
}
