import { useEffect, useState } from "react";

export type TapeHoverMode = "transparent" | "cloze" | "off";
export type TapeClickCycle = "toggle" | "ladder";
export type ReviewMaskMode = "transparent" | "cloze" | "cover";

export type TapeSettings = {
  /** 鼠标悬停在已盖住的胶带上时的效果 */
  hover: TapeHoverMode;
  /** 单击胶带时的状态循环 */
  click: TapeClickCycle;
  /** 高亮文字的复习遮盖视图模式（不修改原文档） */
  highlightMask: ReviewMaskMode;
  /** 划线文字的复习遮盖视图模式（不修改原文档） */
  underlineMask: ReviewMaskMode;
};

const STORAGE_KEY = "qingji.tape-settings.v1";
const CHANGE_EVENT = "qingji:tape-settings";

export const DEFAULT_TAPE_SETTINGS: TapeSettings = {
  hover: "transparent",
  click: "toggle",
  highlightMask: "transparent",
  underlineMask: "transparent",
};

function normalizeMaskMode(raw: unknown): ReviewMaskMode {
  return raw === "cover" || raw === "cloze" ? raw : "transparent";
}

function normalize(raw: unknown): TapeSettings {
  const value = (raw || {}) as Partial<TapeSettings>;
  return {
    hover:
      value.hover === "cloze" || value.hover === "off"
        ? value.hover
        : "transparent",
    click: value.click === "ladder" ? "ladder" : "toggle",
    highlightMask: normalizeMaskMode(value.highlightMask),
    underlineMask: normalizeMaskMode(value.underlineMask),
  };
}

export function loadTapeSettings(): TapeSettings {
  if (typeof window === "undefined") return { ...DEFAULT_TAPE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TAPE_SETTINGS };
    return normalize(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_TAPE_SETTINGS };
  }
}

export function saveTapeSettings(patch: Partial<TapeSettings>): TapeSettings {
  const next = normalize({ ...loadTapeSettings(), ...patch });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* 忽略隐私模式下的写入失败 */
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
  }
  return next;
}

export function subscribeTapeSettings(fn: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => fn();
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

/** 读取胶带设置，并在设置变化时自动刷新。 */
export function useTapeSettings(): TapeSettings {
  const [settings, setSettings] = useState<TapeSettings>(() =>
    loadTapeSettings(),
  );
  useEffect(() => subscribeTapeSettings(() => setSettings(loadTapeSettings())), []);
  return settings;
}

export const TAPE_HOVER_OPTIONS: ReadonlyArray<{
  value: TapeHoverMode;
  label: string;
  desc: string;
}> = [
  {
    value: "transparent",
    label: "悬停变透明",
    desc: "鼠标移上去立刻看清全文，挪开自动盖回（推荐）",
  },
  {
    value: "cloze",
    label: "悬停随机提示",
    desc: "只露出约 28% 的提示字，适合先回忆再看答案",
  },
  {
    value: "off",
    label: "关闭悬停",
    desc: "完全靠点击控制，避免鼠标路过时误看",
  },
];

export const TAPE_CLICK_OPTIONS: ReadonlyArray<{
  value: TapeClickCycle;
  label: string;
  desc: string;
}> = [
  {
    value: "toggle",
    label: "两态秒切",
    desc: "全遮 ↔ 透明，点一下立刻切换，永不需要点第二下",
  },
  {
    value: "ladder",
    label: "三阶背诵",
    desc: "全遮 → 随机提示 → 透明 → 全遮，逐步加深回忆",
  },
];
