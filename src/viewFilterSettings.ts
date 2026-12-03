import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";

export type ViewHideStyle = "collapse" | "placeholder";
export type ViewFilterMemoryScope = "per-note" | "global";
export type ViewFilterMode = "hide" | "only";

export type ViewFilterPrefs = {
  hideStyle: ViewHideStyle;
  memoryScope: ViewFilterMemoryScope;
};

export type ViewFilterState = {
  mode: ViewFilterMode;
  hideHighlight: boolean;
  hideUnderline: boolean;
  hideTape: boolean;
  hideStrike: boolean;
  hideDoneTasks: boolean;
};

export const VIEW_FILTER_KEYS = [
  "hideHighlight",
  "hideUnderline",
  "hideTape",
  "hideStrike",
  "hideDoneTasks",
] as const;

export type ViewFilterKey = (typeof VIEW_FILTER_KEYS)[number];

export type ViewFilterCounts = {
  highlight: number;
  underline: number;
  tape: number;
  strike: number;
  doneTasks: number;
};

const PREFS_KEY = "qingji.view-filter.prefs.v1";
const GLOBAL_STATE_KEY = "qingji.view-filter.global.v1";
const NOTE_STATE_PREFIX = "qingji.view-filter.note.v1:";
const PREFS_EVENT = "qingji:view-filter-prefs";
const STATE_EVENT = "qingji:view-filter-state";

export const DEFAULT_VIEW_FILTER_PREFS: ViewFilterPrefs = {
  hideStyle: "collapse",
  memoryScope: "per-note",
};

export const EMPTY_VIEW_FILTER_STATE: ViewFilterState = {
  mode: "hide",
  hideHighlight: false,
  hideUnderline: false,
  hideTape: false,
  hideStrike: false,
  hideDoneTasks: false,
};

function normalizePrefs(raw: unknown): ViewFilterPrefs {
  const v = (raw || {}) as Partial<ViewFilterPrefs>;
  return {
    hideStyle: v.hideStyle === "placeholder" ? "placeholder" : "collapse",
    memoryScope: v.memoryScope === "global" ? "global" : "per-note",
  };
}

function normalizeState(raw: unknown): ViewFilterState {
  const v = (raw || {}) as Partial<ViewFilterState>;
  return {
    mode: v.mode === "only" ? "only" : "hide",
    hideHighlight: Boolean(v.hideHighlight),
    hideUnderline: Boolean(v.hideUnderline),
    hideTape: Boolean(v.hideTape),
    hideStrike: Boolean(v.hideStrike),
    hideDoneTasks: Boolean(v.hideDoneTasks),
  };
}

export function loadViewFilterPrefs(): ViewFilterPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_VIEW_FILTER_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    return raw ? normalizePrefs(JSON.parse(raw)) : { ...DEFAULT_VIEW_FILTER_PREFS };
  } catch {
    return { ...DEFAULT_VIEW_FILTER_PREFS };
  }
}

export function saveViewFilterPrefs(
  patch: Partial<ViewFilterPrefs>,
): ViewFilterPrefs {
  const next = normalizePrefs({ ...loadViewFilterPrefs(), ...patch });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent(PREFS_EVENT, { detail: next }));
  }
  return next;
}

export function useViewFilterPrefs(): ViewFilterPrefs {
  const [prefs, setPrefs] = useState<ViewFilterPrefs>(() =>
    loadViewFilterPrefs(),
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = () => setPrefs(loadViewFilterPrefs());
    window.addEventListener(PREFS_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(PREFS_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return prefs;
}

function stateStorageKey(
  notePath: string,
  scope: ViewFilterMemoryScope,
): string {
  return scope === "global"
    ? GLOBAL_STATE_KEY
    : `${NOTE_STATE_PREFIX}${notePath || "__global__"}`;
}

export function loadViewFilterState(
  notePath: string,
  scope: ViewFilterMemoryScope,
): ViewFilterState {
  if (typeof window === "undefined") return { ...EMPTY_VIEW_FILTER_STATE };
  try {
    const raw = window.localStorage.getItem(stateStorageKey(notePath, scope));
    return raw ? normalizeState(JSON.parse(raw)) : { ...EMPTY_VIEW_FILTER_STATE };
  } catch {
    return { ...EMPTY_VIEW_FILTER_STATE };
  }
}

export function saveViewFilterState(
  notePath: string,
  scope: ViewFilterMemoryScope,
  next: ViewFilterState,
): ViewFilterState {
  const normalized = normalizeState(next);
  if (typeof window !== "undefined") {
    try {
      const key = stateStorageKey(notePath, scope);
      if (countActiveFilters(normalized) === 0) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, JSON.stringify(normalized));
      }
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent(STATE_EVENT));
  }
  return normalized;
}

export function countActiveFilters(state: ViewFilterState): number {
  let n = 0;
  if (state.hideHighlight) n++;
  if (state.hideUnderline) n++;
  if (state.hideTape) n++;
  if (state.hideStrike) n++;
  if (state.hideDoneTasks) n++;
  return n;
}

export function areAllFiltersSelected(state: ViewFilterState): boolean {
  return VIEW_FILTER_KEYS.every((k) => state[k]);
}

export function setAllFilters(
  mode: ViewFilterMode,
  checked: boolean,
): ViewFilterState {
  return {
    mode,
    hideHighlight: checked,
    hideUnderline: checked,
    hideTape: checked,
    hideStrike: checked,
    hideDoneTasks: checked,
  };
}

export function countViewFilterTargets(editor: Editor | null): ViewFilterCounts {
  const counts: ViewFilterCounts = {
    highlight: 0,
    underline: 0,
    tape: 0,
    strike: 0,
    doneTasks: 0,
  };
  if (!editor || editor.isDestroyed) return counts;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "taskItem" && node.attrs?.checked === true) {
      counts.doneTasks += 1;
    }
    if (node.isText && node.marks.length > 0) {
      for (const mark of node.marks) {
        if (mark.type.name === "highlight") counts.highlight += 1;
        else if (mark.type.name === "underline") counts.underline += 1;
        else if (mark.type.name === "memoryTape") counts.tape += 1;
        else if (mark.type.name === "strike") counts.strike += 1;
      }
    }
    return true;
  });
  return counts;
}

export const VIEW_HIDE_STYLE_OPTIONS: ReadonlyArray<{
  value: ViewHideStyle;
  label: string;
  desc: string;
}> = [
  {
    value: "collapse",
    label: "彻底隐藏（不留空行）",
    desc: "隐藏被过滤的标记与整段/已完成待办，页面最清爽",
  },
  {
    value: "placeholder",
    label: "保留极小 ··· 占位",
    desc: "隐藏正文但保留极淡 ··· 提示，避免误以为内容丢失",
  },
];

export const VIEW_MEMORY_SCOPE_OPTIONS: ReadonlyArray<{
  value: ViewFilterMemoryScope;
  label: string;
  desc: string;
}> = [
  {
    value: "per-note",
    label: "按单篇笔记记住",
    desc: "每篇笔记独立保存隐藏状态，切到其他笔记不互相影响",
  },
  {
    value: "global",
    label: "全局生效",
    desc: "所有笔记共用同一套隐藏开关，切换笔记自动保持当前过滤",
  },
];
