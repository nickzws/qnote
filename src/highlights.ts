import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { QAItem } from "./folderDirectory";

export type HighlightEntry = {
  id: string;
  text: string;
  color: string;
  pos?: number;
  sectionKey: string;
  sectionTitle: string;
  sectionPath: string;
  sectionPos?: number;
};

export type HighlightSectionGroup = {
  sectionKey: string;
  sectionTitle: string;
  sectionPath: string;
  sectionPos?: number;
  headingLevel?: number;
  items: HighlightEntry[];
};

export type HighlightExtractionResult = {
  totalCount: number;
  hiddenParagraphCount: number;
  groups: HighlightSectionGroup[];
  headingCounts: Record<string, number>;
  headingPosCounts: Record<number, number>;
};

export type HighlightTierId = "critical" | "important" | "normal";

export type HighlightTierSpec = {
  id: HighlightTierId;
  label: string;
  desc: string;
  bg: string;
  accent: string;
};

/** 3-tier semantic highlight palette aligned with Qingji's calm paper aesthetic. */
export const HIGHLIGHT_TIERS: HighlightTierSpec[] = [
  {
    id: "critical",
    label: "非常重要",
    desc: "核心结论 / 必背重点",
    bg: "#FCE4E4",
    accent: "#C25E4C",
  },
  {
    id: "important",
    label: "重要",
    desc: "关键论点 / 高频考点",
    bg: "#FEF0C7",
    accent: "#B4690E",
  },
  {
    id: "normal",
    label: "一般",
    desc: "补充参考 / 顺手标记",
    bg: "#E6F2EA",
    accent: "#2F5D46",
  },
];

export function matchHighlightTier(color: string): HighlightTierSpec | null {
  const norm = color.trim().toLowerCase();
  return HIGHLIGHT_TIERS.find((t) => t.bg.toLowerCase() === norm) || null;
}

const DEFAULT_HIGHLIGHT_COLOR = HIGHLIGHT_TIERS[1].bg;

function normalizeColor(raw: unknown): string {
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return DEFAULT_HIGHLIGHT_COLOR;
}

type HeadingStackEntry = {
  level: number;
  title: string;
  pos?: number;
};

function updateHeadingStack(
  stack: HeadingStackEntry[],
  level: number,
  title: string,
  pos?: number,
) {
  while (stack.length > 0 && stack[stack.length - 1].level >= level) {
    stack.pop();
  }
  stack.push({ level, title, pos });
}

function currentSectionInfo(stack: HeadingStackEntry[]): {
  key: string;
  title: string;
  path: string;
  pos?: number;
  level?: number;
} {
  if (stack.length === 0) {
    return {
      key: "__intro__",
      title: "导语",
      path: "导语",
      pos: undefined,
      level: 0,
    };
  }
  const top = stack[stack.length - 1];
  const path = stack.map((h) => h.title).join("  ›  ");
  return {
    key: top.pos !== undefined ? `pos:${top.pos}` : `path:${path}`,
    title: top.title,
    path,
    pos: top.pos,
    level: top.level,
  };
}

export function extractHighlightsFromDoc(
  doc: ProseMirrorNode,
): HighlightExtractionResult {
  const stack: HeadingStackEntry[] = [];
  const groupsMap = new Map<string, HighlightSectionGroup>();
  const headingCounts: Record<string, number> = {};
  const headingPosCounts: Record<number, number> = {};
  let totalCount = 0;
  let hiddenParagraphCount = 0;

  const pushHighlight = (
    text: string,
    color: string,
    pos: number,
    sec: ReturnType<typeof currentSectionInfo>,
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
      id: `hl-${totalCount}-${pos}`,
      text: trimmed,
      color,
      pos,
      sectionKey: sec.key,
      sectionTitle: sec.title,
      sectionPath: sec.path,
      sectionPos: sec.pos,
    });
    headingCounts[sec.title] = (headingCounts[sec.title] || 0) + 1;
    if (sec.pos !== undefined) {
      headingPosCounts[sec.pos] = (headingPosCounts[sec.pos] || 0) + 1;
    }
  };

  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const title = node.textContent.trim() || "未命名标题";
      const level = Number(node.attrs.level) || 1;
      updateHeadingStack(stack, level, title, pos);
      return false;
    }

    if (node.type.name === "qaBlock") {
      const qDoc = node.attrs?.questionDoc as JSONContent | null | undefined;
      if (qDoc && qDoc.type === "doc" && Array.isArray(qDoc.content)) {
        const sec = currentSectionInfo(stack);
        for (const para of qDoc.content) {
          if (!Array.isArray(para.content)) continue;
          let runText = "";
          let runColor = "";
          let gapText = "";
          const flushQRun = () => {
            if (runText.trim()) {
              pushHighlight(runText, runColor, pos, sec);
            }
            runText = "";
            runColor = "";
            gapText = "";
          };
          for (const child of para.content) {
            if (child.type === "text") {
              const marks = Array.isArray(child.marks) ? child.marks : [];
              const hlMark = marks.find((m) => m.type === "highlight");
              if (hlMark) {
                const color = normalizeColor(
                  (hlMark.attrs as Record<string, unknown> | undefined)?.color,
                );
                if (runText && runColor !== color) flushQRun();
                if (!runText) runColor = color;
                runText += gapText + (child.text || "");
                gapText = "";
              } else if (marks.some((m) => m.type === "code")) {
                if (runText) gapText += child.text || "";
              } else {
                flushQRun();
              }
            } else if (child.type === "hardBreak") {
              if (runText) runText += "\n";
            } else {
              flushQRun();
            }
          }
          flushQRun();
        }
      }
      // 继续递归扫描问答块的答案正文
      return true;
    }

    if (
      node.type.name === "paragraph" ||
      node.type.name === "blockquote" ||
      node.type.name === "callout"
    ) {
      if (node.type.name !== "paragraph") {
        // Recurse into children paragraphs of blockquote / callout
        return true;
      }
      const sec = currentSectionInfo(stack);
      let foundInPara = false;
      let runText = "";
      let runColor = "";
      let runPos = pos;
      let gapText = "";

      const flushRun = () => {
        if (runText.trim()) {
          pushHighlight(runText, runColor, runPos, sec);
          foundInPara = true;
        }
        runText = "";
        runColor = "";
        gapText = "";
      };

      node.descendants((child, childOffset) => {
        if (child.isText) {
          const hlMark = child.marks.find((m) => m.type.name === "highlight");
          if (hlMark) {
            const color = normalizeColor(hlMark.attrs?.color);
            if (runText && runColor !== color) {
              flushRun();
            }
            if (!runText) {
              runColor = color;
              runPos = pos + 1 + childOffset;
            }
            // 行内代码等排他 mark 不携带高亮，但视觉上仍属于同一段连续高亮
            runText += gapText + (child.text || "");
            gapText = "";
          } else if (
            child.marks.some(
              (m) =>
                m.type.name === "code" ||
                Boolean((m.type.spec as { code?: boolean }).code),
            )
          ) {
            if (runText) gapText += child.text || "";
          } else {
            flushRun();
          }
        } else if (child.type.name === "hardBreak") {
          if (runText) runText += "\n";
        } else {
          flushRun();
        }
        return false;
      });
      flushRun();

      if (!foundInPara && node.textContent.trim().length > 0) {
        hiddenParagraphCount += 1;
      }
      return false;
    }

    return true;
  });

  return {
    totalCount,
    hiddenParagraphCount,
    groups: Array.from(groupsMap.values()),
    headingCounts,
    headingPosCounts,
  };
}

function extractHighlightsFromJsonNodes(
  nodes: JSONContent[],
): HighlightExtractionResult {
  const stack: HeadingStackEntry[] = [];
  const groupsMap = new Map<string, HighlightSectionGroup>();
  const headingCounts: Record<string, number> = {};
  let totalCount = 0;
  let hiddenParagraphCount = 0;

  const pushHighlight = (
    text: string,
    color: string,
    sec: ReturnType<typeof currentSectionInfo>,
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
        headingLevel: sec.level,
        items: [],
      };
      groupsMap.set(sec.key, group);
    }
    group.items.push({
      id: `hl-json-${totalCount}`,
      text: trimmed,
      color,
      sectionKey: sec.key,
      sectionTitle: sec.title,
      sectionPath: sec.path,
    });
    headingCounts[sec.title] = (headingCounts[sec.title] || 0) + 1;
  };

  const getPlainText = (node: JSONContent): string => {
    if (node.type === "text") return node.text || "";
    if (!Array.isArray(node.content)) return "";
    return node.content.map(getPlainText).join("");
  };

  const walk = (list: JSONContent[]) => {
    for (const node of list) {
      if (node.type === "heading") {
        const title = getPlainText(node).trim() || "未命名标题";
        const level = Number(node.attrs?.level) || 1;
        updateHeadingStack(stack, level, title);
        continue;
      }
      if (node.type === "paragraph") {
        const sec = currentSectionInfo(stack);
        let foundInPara = false;
        let runText = "";
        let runColor = "";
        let gapText = "";
        const flushRun = () => {
          if (runText.trim()) {
            pushHighlight(runText, runColor, sec);
            foundInPara = true;
          }
          runText = "";
          runColor = "";
          gapText = "";
        };
        for (const child of node.content || []) {
          if (child.type === "text") {
            const hlMark = (child.marks || []).find(
              (m) => m.type === "highlight",
            );
            if (hlMark) {
              const color = normalizeColor(hlMark.attrs?.color);
              if (runText && runColor !== color) flushRun();
              if (!runText) runColor = color;
              runText += gapText + (child.text || "");
              gapText = "";
            } else if (
              (child.marks || []).some((m) => m.type === "code")
            ) {
              if (runText) gapText += child.text || "";
            } else {
              flushRun();
            }
          } else if (child.type === "hardBreak") {
            if (runText) runText += "\n";
          } else {
            flushRun();
          }
        }
        flushRun();
        if (!foundInPara && getPlainText(node).trim().length > 0) {
          hiddenParagraphCount += 1;
        }
        continue;
      }
      if (Array.isArray(node.content)) {
        walk(node.content);
      }
    }
  };

  walk(nodes);

  return {
    totalCount,
    hiddenParagraphCount,
    groups: Array.from(groupsMap.values()),
    headingCounts,
    headingPosCounts: {},
  };
}

function extractHighlightsFromMarkdown(
  markdown: string,
): HighlightExtractionResult {
  const stack: HeadingStackEntry[] = [];
  const groupsMap = new Map<string, HighlightSectionGroup>();
  const headingCounts: Record<string, number> = {};
  let totalCount = 0;
  let hiddenParagraphCount = 0;

  const pushHighlight = (
    text: string,
    color: string,
    sec: ReturnType<typeof currentSectionInfo>,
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
        headingLevel: sec.level,
        items: [],
      };
      groupsMap.set(sec.key, group);
    }
    group.items.push({
      id: `hl-md-${totalCount}`,
      text: trimmed,
      color,
      sectionKey: sec.key,
      sectionTitle: sec.title,
      sectionPath: sec.path,
    });
    headingCounts[sec.title] = (headingCounts[sec.title] || 0) + 1;
  };

  const lines = markdown.split(/\r?\n/);
  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      updateHeadingStack(stack, headingMatch[1].length, headingMatch[2].trim());
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed) continue;

    const sec = currentSectionInfo(stack);
    let found = false;

    // Match ==highlighted==
    const eqRegex = /==([^=\n]+)==/g;
    let m: RegExpExecArray | null;
    while ((m = eqRegex.exec(line)) !== null) {
      pushHighlight(m[1], DEFAULT_HIGHLIGHT_COLOR, sec);
      found = true;
    }

    // Match <mark ...>highlighted</mark>
    const markRegex = /<mark([^>]*)>([\s\S]*?)<\/mark>/gi;
    while ((m = markRegex.exec(line)) !== null) {
      const attrStr = m[1] || "";
      const colorMatch =
        attrStr.match(/data-highlight=["']([^"']+)["']/i) ||
        attrStr.match(/background(?:-color)?:\s*([^;"']+)/i);
      const color = normalizeColor(colorMatch?.[1]);
      const inner = m[2].replace(/<[^>]+>/g, "");
      pushHighlight(inner, color, sec);
      found = true;
    }

    if (!found) {
      hiddenParagraphCount += 1;
    }
  }

  return {
    totalCount,
    hiddenParagraphCount,
    groups: Array.from(groupsMap.values()),
    headingCounts,
    headingPosCounts: {},
  };
}

export function extractHighlightsFromAnswer(
  item: QAItem,
): HighlightExtractionResult {
  if (Array.isArray(item.answerContent) && item.answerContent.length > 0) {
    const fromJson = extractHighlightsFromJsonNodes(item.answerContent);
    if (fromJson.totalCount > 0 || !item.answer) {
      return fromJson;
    }
  }
  return extractHighlightsFromMarkdown(item.answer || "");
}
