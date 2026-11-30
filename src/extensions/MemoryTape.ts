import { Mark, mergeAttributes, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  loadTapeSettings,
  type TapeClickCycle,
} from "../tapeSettings";

export type TapeMode = "cover" | "transparent" | "cloze";
export type TapeColor = "cream" | "mist" | "sage" | "pink";
export type TapePeekState = "" | "cloze" | "full";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    memoryTape: {
      setMemoryTape: (mode?: TapeMode, color?: TapeColor) => ReturnType;
      toggleMemoryTape: (mode?: TapeMode, color?: TapeColor) => ReturnType;
      unsetMemoryTape: () => ReturnType;
    };
  }
}

export const TAPE_MODE_META: ReadonlyArray<{
  mode: TapeMode;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  {
    mode: "cover",
    label: "全遮胶带",
    shortLabel: "全遮",
    desc: "完全盖住，单击秒透",
  },
  {
    mode: "transparent",
    label: "透明胶带",
    shortLabel: "透明",
    desc: "和纸质感，重点盯看",
  },
  {
    mode: "cloze",
    label: "随机提示",
    shortLabel: "随机",
    desc: "随机露字，完形填空",
  },
];

export const TAPE_COLOR_META: ReadonlyArray<{
  color: TapeColor;
  label: string;
  desc: string;
  swatch: string;
}> = [
  { color: "cream", label: "奶白", desc: "温润纸感", swatch: "#EDE4D3" },
  { color: "mist", label: "雾灰", desc: "沉静低扰", swatch: "#DFE4EC" },
  { color: "sage", label: "鼠尾草绿", desc: "护眼重点", swatch: "#D7EAE0" },
  { color: "pink", label: "樱雾粉", desc: "易错高频", swatch: "#F5DDE4" },
];

const clozePluginKey = new PluginKey("memoryTapeCloze");

const CLOZE_KEEP_CHAR_RE = /[\s，。、；：！？,.;:!?()（）【】《》“”"'\-—]/;

/**
 * 计算每个字符是否需要被遮盖（true = 遮盖，false = 露出提示字）。
 * 固定保留首字与标点符号，其余字符按确定性哈希约保留 28% 作为回忆锚点。
 */
export function computeClozeMask(text: string, seed = 7): boolean[] {
  const chars = Array.from(text);
  if (chars.length <= 2) {
    return chars.map((ch, i) => i !== 0 && !CLOZE_KEEP_CHAR_RE.test(ch));
  }

  let hash = seed * 2654435761;
  return chars.map((ch, idx) => {
    if (CLOZE_KEEP_CHAR_RE.test(ch)) return false;
    if (idx === 0) return false;
    hash = Math.imul(hash ^ ch.charCodeAt(0) ^ (idx + 17), 0x01000193) >>> 0;
    return hash % 100 >= 28;
  });
}

/**
 * Deterministically picks ~28% of visible characters to show as retrieval cues
 * for "cloze" (完形填空) mode, always keeping punctuation and the first char.
 */
export function buildClozeHintText(text: string, seed = 7): string {
  const chars = Array.from(text);
  const mask = computeClozeMask(text, seed);
  return chars.map((ch, idx) => (mask[idx] ? "＿" : ch)).join("");
}

/** 计算单击胶带时的下一个偷看阶段。 */
export function nextTapePeek(
  current: TapePeekState,
  click: TapeClickCycle,
): TapePeekState {
  if (click === "ladder") {
    if (current === "") return "cloze";
    if (current === "cloze") return "full";
    return "";
  }
  return current === "full" ? "" : "full";
}

export const MemoryTape = Mark.create({
  name: "memoryTape",
  priority: 1050,
  excludes: "",

  addAttributes() {
    return {
      mode: {
        default: "cover" as TapeMode,
        parseHTML: (el) => {
          const raw = el.getAttribute("data-memory-tape");
          if (raw === "transparent" || raw === "cloze" || raw === "cover") {
            return raw;
          }
          return "cover";
        },
        renderHTML: (attrs) => ({
          "data-memory-tape": attrs.mode || "cover",
        }),
      },
      color: {
        default: "cream" as TapeColor,
        parseHTML: (el) => {
          const raw = el.getAttribute("data-tape-color");
          if (raw === "mist" || raw === "sage" || raw === "pink" || raw === "cream") {
            return raw;
          }
          return "cream";
        },
        renderHTML: (attrs) => ({
          "data-tape-color": attrs.color || "cream",
        }),
      },
      seed: {
        default: 7,
        parseHTML: (el) => {
          const n = Number(el.getAttribute("data-tape-seed"));
          return Number.isFinite(n) && n > 0 ? n : 7;
        },
        renderHTML: (attrs) => ({
          "data-tape-seed": String(attrs.seed || 7),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-memory-tape]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "qj-memory-tape" }),
      0,
    ];
  },

  addCommands() {
    return {
      setMemoryTape:
        (mode: TapeMode = "cover", color: TapeColor = "cream") =>
        ({ commands }) => {
          const seed = Math.floor(Math.random() * 89) + 11;
          return commands.setMark(this.name, { mode, color, seed });
        },
      toggleMemoryTape:
        (mode: TapeMode = "cover", color?: TapeColor) =>
        ({ editor, commands }) => {
          const current = editor.getAttributes(this.name) as {
            mode?: TapeMode;
            color?: TapeColor;
          };
          const nextColor = color || current.color || "cream";
          if (
            editor.isActive(this.name) &&
            current.mode === mode &&
            (!color || current.color === color)
          ) {
            return commands.unsetMark(this.name);
          }
          const seed = Math.floor(Math.random() * 89) + 11;
          return commands.setMark(this.name, { mode, color: nextColor, seed });
        },
      unsetMemoryTape:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: clozePluginKey,
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isText || !node.text) return;
              const tapeMark = node.marks.find(
                (m) => m.type.name === "memoryTape",
              );
              const hasHlOrUl =
                !tapeMark &&
                node.marks.some(
                  (m) => m.type.name === "highlight" || m.type.name === "underline",
                );
              if (!tapeMark && !hasHlOrUl) return;

              const seed = tapeMark
                ? Number(tapeMark.attrs.seed) || 7
                : ((pos % 89) + 11);
              const chars = Array.from(node.text);
              const mask = computeClozeMask(node.text, seed);
              // 按连续被遮盖字符区间生成内联装饰，天然支持多行换行与嵌套加粗/高亮/划线
              let codeUnitOffset = 0;
              let runStart = -1;
              for (let i = 0; i < chars.length; i++) {
                const len = chars[i].length;
                if (mask[i]) {
                  if (runStart < 0) runStart = codeUnitOffset;
                } else if (runStart >= 0) {
                  decos.push(
                    Decoration.inline(pos + runStart, pos + codeUnitOffset, {
                      class: "qj-cloze-hide",
                    }),
                  );
                  runStart = -1;
                }
                codeUnitOffset += len;
              }
              if (runStart >= 0) {
                decos.push(
                  Decoration.inline(pos + runStart, pos + codeUnitOffset, {
                    class: "qj-cloze-hide",
                  }),
                );
              }
            });
            return decos.length > 0
              ? DecorationSet.create(state.doc, decos)
              : DecorationSet.empty;
          },
          handleClick(_view, _pos, event) {
            const target = event.target as HTMLElement | null;
            if (!target) return false;
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
              return false;
            }
            const settings = loadTapeSettings();
            // 1. 优先命中记忆胶带
            let interactiveEl: HTMLElement | null =
              target.closest<HTMLElement>("[data-memory-tape]");
            if (interactiveEl) {
              const mode = interactiveEl.getAttribute("data-memory-tape");
              if (mode !== "cover" && mode !== "cloze") {
                interactiveEl = null;
              }
            }
            // 2. 其次命中开启了遮盖视图的高亮或划线
            if (!interactiveEl) {
              const hlEl = target.closest<HTMLElement>("mark");
              if (
                hlEl &&
                hlEl.closest('[data-hl-mask="cover"], [data-hl-mask="cloze"]')
              ) {
                interactiveEl = hlEl;
              }
            }
            if (!interactiveEl) {
              const ulEl = target.closest<HTMLElement>(
                "span.qj-underline, u[data-underline]",
              );
              if (
                ulEl &&
                ulEl.closest('[data-ul-mask="cover"], [data-ul-mask="cloze"]')
              ) {
                interactiveEl = ulEl;
              }
            }
            if (!interactiveEl) return false;

            const rawPeek = interactiveEl.getAttribute("data-tape-peek");
            const currentPeek: TapePeekState =
              rawPeek === "full" || rawPeek === "cloze" ? rawPeek : "";
            const next = nextTapePeek(currentPeek, settings.click);
            if (next) {
              interactiveEl.setAttribute("data-tape-peek", next);
            } else {
              interactiveEl.removeAttribute("data-tape-peek");
            }
            return false;
          },
        },
      }),
    ];
  },
});

/** 找到文档中某个位置所在的连续记忆胶带范围与属性。 */
export function resolveTapeRangeAt(
  editor: Editor | null,
  pos: number,
): { from: number; to: number; attrs: Record<string, unknown> } | null {
  if (!editor || editor.isDestroyed) return null;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return null;
  const size = editor.state.doc.content.size;
  const safe = Math.max(0, Math.min(pos, size));
  const $pos = editor.state.doc.resolve(safe);
  const parent = $pos.parent;
  const parentStart = $pos.start();
  let targetIdx = -1;
  let offset = 0;
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    const childStart = parentStart + offset;
    const childEnd = childStart + child.nodeSize;
    if (safe >= childStart && safe <= childEnd) {
      if (markType.isInSet(child.marks)) {
        targetIdx = i;
        break;
      }
    }
    offset += child.nodeSize;
  }
  if (targetIdx < 0) return null;

  let startIdx = targetIdx;
  while (startIdx > 0 && markType.isInSet(parent.child(startIdx - 1).marks)) {
    startIdx--;
  }
  let endIdx = targetIdx;
  while (
    endIdx + 1 < parent.childCount &&
    markType.isInSet(parent.child(endIdx + 1).marks)
  ) {
    endIdx++;
  }
  let from = parentStart;
  for (let i = 0; i < startIdx; i++) from += parent.child(i).nodeSize;
  let to = from;
  for (let i = startIdx; i <= endIdx; i++) to += parent.child(i).nodeSize;
  const mark = markType.isInSet(parent.child(targetIdx).marks);
  return {
    from,
    to,
    attrs: (mark?.attrs as Record<string, unknown>) || {
      mode: "cover",
      color: "cream",
      seed: 7,
    },
  };
}

/** 按范围更新记忆胶带的颜色或模式。 */
export function updateTapeRange(
  editor: Editor | null,
  from: number,
  to: number,
  patch: { mode?: TapeMode; color?: TapeColor },
): boolean {
  if (!editor || editor.isDestroyed || to <= from) return false;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return false;
  const { tr } = editor.state;
  let changed = false;
  editor.state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    const existing = node.marks.find((m) => m.type === markType);
    if (!existing) return;
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.nodeSize);
    tr.removeMark(start, end, markType);
    tr.addMark(
      start,
      end,
      markType.create({
        ...existing.attrs,
        ...(patch.mode ? { mode: patch.mode } : {}),
        ...(patch.color ? { color: patch.color } : {}),
      }),
    );
    changed = true;
  });
  if (changed) {
    editor.view.dispatch(tr);
    resetAllTapePeeks(editor.view.dom as HTMLElement);
  }
  return changed;
}

/** 移除指定范围内的记忆胶带。 */
export function removeTapeRange(
  editor: Editor | null,
  from: number,
  to: number,
): boolean {
  if (!editor || editor.isDestroyed || to <= from) return false;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return false;
  const { tr } = editor.state;
  tr.removeMark(from, to, markType);
  editor.view.dispatch(tr);
  return true;
}

/** 获取当前文档记忆胶带的统一模式；若存在多种模式混用则返回 "mixed"，无胶带返回 null。 */
export function getUniformMemoryTapeMode(
  editor: Editor | null,
): TapeMode | "mixed" | null {
  if (!editor || editor.isDestroyed) return null;
  let found: TapeMode | "mixed" | null = null;
  editor.state.doc.descendants((node) => {
    if (found === "mixed" || !node.isText) return;
    const mark = node.marks.find((m) => m.type.name === "memoryTape");
    if (!mark) return;
    const mode: TapeMode =
      mark.attrs.mode === "transparent" || mark.attrs.mode === "cloze"
        ? mark.attrs.mode
        : "cover";
    if (found === null) found = mode;
    else if (found !== mode) found = "mixed";
  });
  return found;
}

export type TapeSummaryItem = {
  id: string;
  text: string;
  mode: TapeMode;
  color: TapeColor;
  seed: number;
  pos: number;
  blockKind?: string;
};

export type TapeSectionGroup = {
  sectionKey: string;
  sectionTitle: string;
  sectionPath: string;
  sectionPos?: number;
  items: TapeSummaryItem[];
};

export type TapeExtractionResult = {
  totalCount: number;
  groups: TapeSectionGroup[];
};

/** 抽取文档内所有记忆胶布/胶带条目（按章节分组），供「仅看胶布」与「胶布对照」使用。 */
export function extractMemoryTapesFromDoc(
  doc: ProseMirrorNode,
): TapeExtractionResult {
  const stack: Array<{ level: number; title: string; pos?: number }> = [];
  const groupsMap = new Map<string, TapeSectionGroup>();
  let totalCount = 0;

  const currentSec = () => {
    if (stack.length === 0) {
      return {
        key: "__intro__",
        title: "导语",
        path: "导语",
        pos: undefined as number | undefined,
      };
    }
    const top = stack[stack.length - 1];
    const path = stack.map((h) => h.title).join("  ›  ");
    return {
      key: top.pos !== undefined ? `pos:${top.pos}` : `path:${path}`,
      title: top.title,
      path,
      pos: top.pos,
    };
  };

  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const title = node.textContent.trim() || "未命名标题";
      const level = Number(node.attrs.level) || 1;
      while (stack.length > 0 && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
      stack.push({ level, title, pos });
      return false;
    }

    if (node.isTextblock) {
      const sec = currentSec();
      let runText = "";
      let runMode: TapeMode = "cover";
      let runColor: TapeColor = "cream";
      let runSeed = 7;
      let runPos = pos;

      const flush = () => {
        const trimmed = runText.trim();
        if (trimmed) {
          totalCount += 1;
          let group = groupsMap.get(sec.key);
          if (!group) {
            group = {
              sectionKey: sec.key,
              sectionTitle: sec.title,
              sectionPath: sec.path,
              sectionPos: sec.pos,
              items: [],
            };
            groupsMap.set(sec.key, group);
          }
          group.items.push({
            id: `tape-${totalCount}-${runPos}`,
            text: trimmed,
            mode: runMode,
            color: runColor,
            seed: runSeed,
            pos: runPos,
            blockKind: node.type.name,
          });
        }
        runText = "";
      };

      node.descendants((child, childOffset) => {
        if (child.isText) {
          const mark = child.marks.find((m) => m.type.name === "memoryTape");
          if (mark) {
            const m: TapeMode =
              mark.attrs.mode === "transparent" || mark.attrs.mode === "cloze"
                ? mark.attrs.mode
                : "cover";
            const c: TapeColor =
              mark.attrs.color === "mist" ||
              mark.attrs.color === "sage" ||
              mark.attrs.color === "pink"
                ? mark.attrs.color
                : "cream";
            const s = Number(mark.attrs.seed) || 7;
            if (!runText) {
              runMode = m;
              runColor = c;
              runSeed = s;
              runPos = pos + 1 + childOffset;
            }
            runText += child.text || "";
          } else {
            flush();
          }
        } else if (child.type.name === "hardBreak") {
          if (runText) runText += "\n";
        } else {
          flush();
        }
        return false;
      });
      flush();
      return false;
    }

    return true;
  });

  return {
    totalCount,
    groups: Array.from(groupsMap.values()),
  };
}

/** 统计当前文档中记忆胶带的数量。 */
export function countMemoryTapes(editor: Editor | null): number {
  if (!editor || editor.isDestroyed) return 0;
  let count = 0;
  let inTape = false;
  editor.state.doc.descendants((node) => {
    if (!node.isText) {
      inTape = false;
      return;
    }
    const hasTape = node.marks.some((m) => m.type.name === "memoryTape");
    if (hasTape && !inTape) {
      count += 1;
      inTape = true;
    } else if (!hasTape) {
      inTape = false;
    }
  });
  return count;
}

/** 一键将当前文档中的所有记忆胶带统一切换为指定颜色。 */
export function setAllMemoryTapeColor(
  editor: Editor | null,
  color: TapeColor,
): number {
  if (!editor || editor.isDestroyed) return 0;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return 0;
  const { tr } = editor.state;
  let changed = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const existing = node.marks.find((m) => m.type === markType);
    if (!existing) return;
    tr.removeMark(pos, pos + node.nodeSize, markType);
    tr.addMark(
      pos,
      pos + node.nodeSize,
      markType.create({ ...existing.attrs, color }),
    );
    changed += 1;
  });
  if (changed > 0) {
    editor.view.dispatch(tr);
  }
  return changed;
}

/** 一键将当前文档中的所有记忆胶带统一切换为「全盖 / 全透 / 全随机」。 */
export function setAllMemoryTapesMode(
  editor: Editor | null,
  mode: TapeMode,
): number {
  if (!editor || editor.isDestroyed) return 0;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return 0;
  const { tr } = editor.state;
  let changed = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    const existing = node.marks.find((m) => m.type === markType);
    if (!existing) return;
    const from = pos;
    const to = pos + node.nodeSize;
    tr.removeMark(from, to, markType);
    tr.addMark(from, to, markType.create({ ...existing.attrs, mode }));
    changed += 1;
  });
  if (changed > 0) {
    editor.view.dispatch(tr);
    resetAllTapePeeks(editor.view.dom as HTMLElement);
  }
  return changed;
}

/** 智能挖空：一键将当前文档中已有的「高亮」或「加粗」重点批量贴上记忆胶带。 */
export function convertHighlightsAndBoldToTape(
  editor: Editor | null,
  mode: TapeMode = "cover",
  color: TapeColor = "cream",
): number {
  if (!editor || editor.isDestroyed) return 0;
  const markType = editor.schema.marks.memoryTape;
  if (!markType) return 0;
  const { tr } = editor.state;
  let added = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!node.isText || !node.text?.trim()) return;
    const hasTape = node.marks.some((m) => m.type === markType);
    if (hasTape) return;
    const isEmphasis = node.marks.some(
      (m) => m.type.name === "highlight" || m.type.name === "bold",
    );
    if (!isEmphasis) return;
    const seed = ((pos * 13 + 7) % 89) + 11;
    tr.addMark(
      pos,
      pos + node.nodeSize,
      markType.create({ mode, color, seed }),
    );
    added += 1;
  });
  if (added > 0) {
    editor.view.dispatch(tr);
  }
  return added;
}

/** 渐进式逐条揭开：按阅读顺序揭开容器内下一条仍处于遮盖/完形填空状态的胶带。 */
export function revealNextTapeInContainer(
  container: HTMLElement | null,
): boolean {
  if (!container) return false;
  const tapes = Array.from(
    container.querySelectorAll<HTMLElement>(
      '[data-memory-tape="cover"]:not([data-tape-peek="full"]), [data-memory-tape="cloze"]:not([data-tape-peek="full"])',
    ),
  );
  if (tapes.length === 0) return false;
  const next = tapes[0];
  next.setAttribute("data-tape-peek", "full");
  next.scrollIntoView({ behavior: "smooth", block: "nearest" });
  return true;
}

/** 复位容器内所有临时偷看的胶带、高亮与划线。 */
export function resetAllTapePeeks(container: HTMLElement | null): void {
  if (!container) return;
  container
    .querySelectorAll<HTMLElement>(
      "[data-memory-tape][data-tape-peek], mark[data-tape-peek], u[data-tape-peek]",
    )
    .forEach((el) => el.removeAttribute("data-tape-peek"));
}

/** 兼容旧引用别名，避免 Vite 热更新或缓存模块报导入名缺失。 */
export const clearAllTapePeeks = resetAllTapePeeks;
