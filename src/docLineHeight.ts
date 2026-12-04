/**
 * 正文行距的唯一数据源。
 *
 * 桌面端「设置 → 编辑器排版」与 Android 端「我 → 编辑器」共用同一份数据：
 * 1. localStorage 持久化（qingji.doc-line-height）
 * 2. 广播 qingji:doc-line-height-change 事件，让已打开的编辑器即时跟随
 * 3. 直接写 CSS 变量 --qj-doc-line-height，零闪烁、不需要重渲染正文
 *
 * 以前行距只由 11 套排版风格各自硬编码，设置面板的预览文案却写着
 * 「看清行距与字号」——承诺了但没有控件。这里把行距变成用户可调项。
 */

export type DocLineHeight = "tight" | "normal" | "relaxed" | "loose";

export const DOC_LINE_HEIGHT_KEY = "qingji.doc-line-height";
export const DOC_LINE_HEIGHT_CHANGE_EVENT = "qingji:doc-line-height-change";

export const DOC_LINE_HEIGHT_OPTIONS: ReadonlyArray<{
  value: DocLineHeight;
  label: string;
  desc: string;
  ratio: number;
}> = [
  {
    value: "tight",
    label: "紧凑",
    desc: "信息密度高，适合清单与短句",
    ratio: 1.5,
  },
  {
    value: "normal",
    label: "标准",
    desc: "日常写作的默认行距",
    ratio: 1.65,
  },
  {
    value: "relaxed",
    label: "舒展",
    desc: "长文精读更轻松，段落呼吸感更强",
    ratio: 1.8,
  },
  {
    value: "loose",
    label: "宽松",
    desc: "最大留白，适合屏幕演示与校对",
    ratio: 2,
  },
];

export function normalizeDocLineHeight(value: unknown): DocLineHeight {
  return value === "tight" ||
    value === "relaxed" ||
    value === "loose"
    ? value
    : "normal";
}

export function docLineHeightRatio(value: DocLineHeight): number {
  return (
    DOC_LINE_HEIGHT_OPTIONS.find((o) => o.value === value)?.ratio ?? 1.65
  );
}

export function loadDocLineHeight(): DocLineHeight {
  try {
    if (typeof localStorage === "undefined") return "normal";
    return normalizeDocLineHeight(localStorage.getItem(DOC_LINE_HEIGHT_KEY));
  } catch {
    return "normal";
  }
}

export function applyDocLineHeight(value: DocLineHeight): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  // 「标准」等于各排版风格自己的默认行距，不接管；其余档位才由变量覆盖风格硬编码值
  if (value === "normal") {
    root.removeAttribute("data-qj-line-height");
    root.style.removeProperty("--qj-doc-line-height");
    return;
  }
  root.setAttribute("data-qj-line-height", "custom");
  root.style.setProperty(
    "--qj-doc-line-height",
    String(docLineHeightRatio(value)),
  );
}

export function saveDocLineHeight(value: DocLineHeight): void {
  const next = normalizeDocLineHeight(value);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DOC_LINE_HEIGHT_KEY, next);
    }
  } catch {
    // ignore storage errors
  }
  applyDocLineHeight(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(DOC_LINE_HEIGHT_CHANGE_EVENT, { detail: next }),
    );
  }
}

/** 订阅行距变化，返回取消订阅函数。 */
export function subscribeDocLineHeight(
  handler: (value: DocLineHeight) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<DocLineHeight>).detail;
    handler(normalizeDocLineHeight(detail));
  };
  window.addEventListener(DOC_LINE_HEIGHT_CHANGE_EVENT, listener);
  return () =>
    window.removeEventListener(DOC_LINE_HEIGHT_CHANGE_EVENT, listener);
}
