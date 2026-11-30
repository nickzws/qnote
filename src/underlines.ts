import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export type UnderlineEntry = {
  id: string;
  text: string;
  color: string;
  style: "solid" | "wavy";
  thickness: "normal" | "bold";
  pos?: number;
  /** 划线在正文中的起止位置（含行内代码） */
  from?: number;
  to?: number;
  sectionKey: string;
  sectionTitle: string;
  sectionPath: string;
  sectionPos?: number;
  blockKind?: string;
};

export type UnderlineSectionGroup = {
  sectionKey: string;
  sectionTitle: string;
  sectionPath: string;
  sectionPos?: number;
  headingLevel?: number;
  items: UnderlineEntry[];
};

export type UnderlineExtractionResult = {
  totalCount: number;
  groups: UnderlineSectionGroup[];
};

export type UnderlineTierId = "critical" | "emphasis" | "normal";

export type UnderlineTierSpec = {
  id: UnderlineTierId;
  label: string;
  desc: string;
  color: string;
};

/** 3-tier semantic underline palette: 直接用前景色，避免和浅色背景高亮混淆。 */
export const UNDERLINE_TIERS: UnderlineTierSpec[] = [
  {
    id: "critical",
    label: "醒目红线",
    desc: "核心任务 / 必须跟进",
    color: "#DC2626",
  },
  {
    id: "emphasis",
    label: "深墨强调",
    desc: "关键论点 / 高频考点",
    color: "#161922",
  },
  {
    id: "normal",
    label: "灰线辅助",
    desc: "补充参考 / 顺手标记",
    color: "#647082",
  },
];

export function matchUnderlineTier(
  color: string,
): UnderlineTierSpec | null {
  const norm = color.trim().toLowerCase();
  return (
    UNDERLINE_TIERS.find((t) => t.color.toLowerCase() === norm) || null
  );
}

const DEFAULT_UNDERLINE_COLOR = UNDERLINE_TIERS[0].color;

function normalizeColor(raw: unknown): string {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return DEFAULT_UNDERLINE_COLOR;
}

type HeadingStackEntry = { level: number; title: string; pos: number };

function updateHeadingStack(
  stack: HeadingStackEntry[],
  level: number,
  title: string,
  pos: number,
) {
  while (stack.length > 0 && stack[stack.length - 1].level >= level) {
    stack.pop();
  }
  stack.push({ level, title, pos });
}

function currentSectionInfo(stack: HeadingStackEntry[]) {
  const last = stack[stack.length - 1];
  if (!last) {
    return {
      key: "root",
      title: "正文",
      path: "正文",
      level: 0,
      pos: undefined as number | undefined,
    };
  }
  return {
    key: `h${last.level}-${last.pos}`,
    title: last.title || "未命名标题",
    path: last.title || "未命名标题",
    level: last.level,
    pos: last.pos,
  };
}

/**
 * 下划线抽取器：
 *  - 跨 block 容器（paragraph / codeBlock / blockquote / callout / listItem 内的段落…）
 *    独立扫描，保证代码块里的下划线不会被跳过；
 *  - 同一 block 内同属性的多段下划线会拼接（中间只有空白/换行的视为同一段）；
 *  - 跨 block 自然 flush，不会把代码块里的和正文里的合并。
 */
export function extractUnderlinesFromDoc(
  doc: ProseMirrorNode,
): UnderlineExtractionResult {
  const stack: HeadingStackEntry[] = [];
  const groupsMap = new Map<string, UnderlineSectionGroup>();
  let totalCount = 0;

  const pushUnderline = (
    text: string,
    attrs: {
      color: string;
      style: "solid" | "wavy";
      thickness: "normal" | "bold";
    },
    pos: number,
    sec: ReturnType<typeof currentSectionInfo>,
    blockKind?: string,
    from?: number,
    to?: number,
  ) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    totalCount += 1;
    let group = groupsMap.get(sec.key);
    if (!group) {
      group = {
        sectionKey: sec.key,
        sectionTitle: sec.title,
        sectionPath: sec.path,
        sectionPos: sec.pos,
        headingLevel: sec.level,
        items: [],
      };
      groupsMap.set(sec.key, group);
    }
    group.items.push({
      id: `ul-${totalCount}-${pos}`,
      text: trimmed,
      color: attrs.color,
      style: attrs.style,
      thickness: attrs.thickness,
      pos,
      from,
      to,
      sectionKey: sec.key,
      sectionTitle: sec.title,
      sectionPath: sec.path,
      sectionPos: sec.pos,
      blockKind,
    });
  };

  type Run = {
    text: string;
    color: string;
    style: "solid" | "wavy";
    thickness: "normal" | "bold";
    pos: number;
    from: number;
    to: number;
    gap: string;
  };

  const scanBlockNode = (
    node: ProseMirrorNode,
    blockPos: number,
    sec: ReturnType<typeof currentSectionInfo>,
  ) => {
    const run: Run = {
      text: "",
      color: "",
      style: "solid",
      thickness: "normal",
      pos: blockPos,
      from: blockPos,
      to: blockPos,
      gap: "",
    };

    const flushRun = () => {
      if (run.text.trim()) {
        pushUnderline(
          run.text,
          { color: run.color, style: run.style, thickness: run.thickness },
          run.pos,
          sec,
          node.type.name,
          run.from,
          run.to,
        );
      }
      run.text = "";
      run.color = "";
      run.style = "solid";
      run.thickness = "normal";
      run.from = blockPos;
      run.to = blockPos;
      run.gap = "";
    };

    node.descendants((child, childOffset) => {
      if (child.isText) {
        const ulMark = child.marks.find((m) => m.type.name === "underline");
        if (ulMark) {
          const color = normalizeColor(ulMark.attrs?.color);
          const style: "solid" | "wavy" =
            ulMark.attrs?.style === "wavy" ? "wavy" : "solid";
          const thickness: "normal" | "bold" =
            ulMark.attrs?.thickness === "bold" ? "bold" : "normal";

          // 同一个 textblock 内，如果属性变了，先 flush 之前的
          if (
            run.text &&
            (run.color !== color ||
              run.style !== style ||
              run.thickness !== thickness)
          ) {
            flushRun();
          }
          const textFrom = blockPos + 1 + childOffset;
          const textTo = textFrom + child.nodeSize;
          if (!run.text) {
            run.color = color;
            run.style = style;
            run.thickness = thickness;
            run.pos = textFrom;
            run.from = textFrom;
          }
          run.to = textTo;
          run.text += run.gap + (child.text || "");
          run.gap = "";
        } else if (run.text) {
          // 非下划线打断：空白/换行 → 合并，有实质文本 → flush
          if (child.text) {
            if (/^\s+$/.test(child.text)) {
              run.gap += child.text;
            } else {
              flushRun();
            }
          }
        }
      }
    });

    flushRun();
  };

  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const title = node.textContent.trim() || "未命名标题";
      const level = Number(node.attrs.level) || 1;
      updateHeadingStack(stack, level, title, pos);
      return false;
    }

    if (node.type.name === "qaBlock") {
      const qDoc = node.attrs?.questionDoc as
        | { type?: string; content?: Array<{ content?: Array<{ type?: string; text?: string; marks?: Array<{ type: string; attrs?: Record<string, unknown> }> }> }> }
        | null
        | undefined;
      if (qDoc && qDoc.type === "doc" && Array.isArray(qDoc.content)) {
        const sec = currentSectionInfo(stack);
        for (const para of qDoc.content) {
          if (!Array.isArray(para.content)) continue;
          let text = "";
          let color = "";
          let style: "solid" | "wavy" = "solid";
          let thickness: "normal" | "bold" = "normal";
          let gap = "";
          const flushQRun = () => {
            if (text.trim()) {
              pushUnderline(
                text,
                { color, style, thickness },
                pos,
                sec,
                "qaQuestion",
              );
            }
            text = "";
            color = "";
            style = "solid";
            thickness = "normal";
            gap = "";
          };
          for (const child of para.content) {
            if (child.type === "text") {
              const marks = Array.isArray(child.marks) ? child.marks : [];
              const ulMark = marks.find((m) => m.type === "underline");
              if (ulMark) {
                const c = normalizeColor(ulMark.attrs?.color);
                const s: "solid" | "wavy" =
                  ulMark.attrs?.style === "wavy" ? "wavy" : "solid";
                const t: "normal" | "bold" =
                  ulMark.attrs?.thickness === "bold" ? "bold" : "normal";
                if (text && (color !== c || style !== s || thickness !== t)) {
                  flushQRun();
                }
                if (!text) {
                  color = c;
                  style = s;
                  thickness = t;
                }
                text += gap + (child.text || "");
                gap = "";
              } else if (text && child.text) {
                if (/^\s+$/.test(child.text)) gap += child.text;
                else flushQRun();
              }
            } else {
              flushQRun();
            }
          }
          flushQRun();
        }
      }
      return true;
    }

    // 容器节点只负责继续向下遍历：它们内部的 textblock 会自己调
    // scanBlockNode。若容器也扫一遍，同一条划线会被统计两次
    // （列表项、表格单元格、引用块都曾因此重复计数）。
    if (
      node.type.name === "blockquote" ||
      node.type.name === "callout" ||
      node.type.name === "listItem" ||
      node.type.name === "tableCell"
    ) {
      return true;
    }

    // textblock（paragraph / codeBlock / heading 之外的文本块）扫一次即可，
    // scanBlockNode 已经递归处理了它的全部后代文本。
    if (node.isTextblock || node.type.name === "codeBlock") {
      const sec = currentSectionInfo(stack);
      scanBlockNode(node, pos, sec);
      return false;
    }

    // 其他 block 节点（如 bulletList / orderedList / table / callout 本身）
    // 让后代节点继续进来
    return true;
  });

  const groups = Array.from(groupsMap.values()).sort((a, b) => {
    const ap = a.sectionPos ?? 0;
    const bp = b.sectionPos ?? 0;
    return ap - bp;
  });

  return { totalCount, groups };
}

/** 下划线专用的文字色 swatches——颜色要够深够醒目，不像高亮用浅色底。 */
export const UNDERLINE_COLOR_SWATCHES = [
  { label: "醒目红", value: "#DC2626" },
  { label: "墨黑", value: "#161922" },
  { label: "深红棕", value: "#9F1239" },
  { label: "朱红", value: "#E8491D" },
  { label: "橙红", value: "#EA580C" },
  { label: "赭棕", value: "#8B4513" },
  { label: "深墨绿", value: "#1E7B4E" },
  { label: "海蓝", value: "#1677CC" },
  { label: "靛蓝", value: "#4651C8" },
  { label: "紫罗兰", value: "#7C3AED" },
  { label: "深灰", value: "#4B524E" },
  { label: "浅灰", value: "#647082" },
];
