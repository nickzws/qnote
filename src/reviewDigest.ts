import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

export type ReviewMarkScope = "highlight" | "underline" | "tape" | "all";

export const REVIEW_SCOPE_LABEL: Record<ReviewMarkScope, string> = {
  highlight: "高亮摘录",
  underline: "划线摘录",
  tape: "胶布摘录",
  all: "精华提炼",
};

function matchesScope(markName: string, scope: ReviewMarkScope): boolean {
  if (scope === "highlight") return markName === "highlight";
  if (scope === "underline") return markName === "underline";
  if (scope === "tape") return markName === "memoryTape";
  return (
    markName === "highlight" ||
    markName === "underline" ||
    markName === "memoryTape"
  );
}

const PRESERVED_MARKS = new Set([
  "highlight",
  "underline",
  "memoryTape",
  "bold",
  "italic",
  "strike",
  "code",
  "textStyle",
]);

/**
 * 按原文从上到下的阅读顺序抽取高亮/划线/胶布，自动按原文章节分组，
 * 同一段内多种标记智能合并去重，完整保留原有视觉样式（高亮色/下划线/胶布）。
 */
export function buildReviewDigestDoc(
  doc: ProseMirrorNode,
  sourceTitle: string,
  scope: ReviewMarkScope,
): { doc: JSONContent; count: number } {
  type SectionBucket = {
    key: string;
    level: number;
    title: string;
    paragraphs: JSONContent[][];
  };

  const sections: SectionBucket[] = [];
  const sectionMap = new Map<string, SectionBucket>();
  let currentHeadingKey = "__intro__";
  let currentHeadingTitle = "导语";
  let currentHeadingLevel = 2;

  const ensureSection = (): SectionBucket => {
    let sec = sectionMap.get(currentHeadingKey);
    if (!sec) {
      sec = {
        key: currentHeadingKey,
        level: currentHeadingLevel,
        title: currentHeadingTitle,
        paragraphs: [],
      };
      sectionMap.set(currentHeadingKey, sec);
      sections.push(sec);
    }
    return sec;
  };

  let count = 0;

  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      const title = node.textContent.trim() || "未命名标题";
      const level = Math.min(3, Math.max(2, Number(node.attrs.level) || 2));
      currentHeadingKey = `h:${pos}`;
      currentHeadingTitle = title;
      currentHeadingLevel = level;
      return false;
    }

    if (node.type.name === "qaBlock") {
      const q = String(node.attrs.question || "").trim() || "未命名问答";
      currentHeadingKey = `qa:${pos}`;
      currentHeadingTitle = `问：${q}`;
      currentHeadingLevel = 2;
      // 继续向下遍历 qaBlock 内部答案段落
      return true;
    }

    if (node.isTextblock) {
      // 将同一段落内连续命中的文本片段合并为紧凑行内节点，相邻段落之间不重复
      const runs: JSONContent[][] = [];
      let currentRun: JSONContent[] = [];

      const flushRun = () => {
        if (currentRun.length > 0) {
          const textLen = currentRun
            .map((n) => String(n.text || ""))
            .join("")
            .trim().length;
          if (textLen > 0) {
            runs.push(currentRun);
            count += 1;
          }
          currentRun = [];
        }
      };

      node.descendants((child) => {
        if (!child.isText || !child.text) return;
        const hasTarget = child.marks.some((m) =>
          matchesScope(m.type.name, scope),
        );
        if (!hasTarget) {
          flushRun();
          return;
        }
        const marks = child.marks
          .filter((m) => PRESERVED_MARKS.has(m.type.name))
          .map((m) => ({
            type: m.type.name,
            ...(Object.keys(m.attrs || {}).length > 0 ? { attrs: m.attrs } : {}),
          }));
        currentRun.push({
          type: "text",
          text: child.text,
          ...(marks.length > 0 ? { marks } : {}),
        });
      });
      flushRun();

      if (runs.length > 0) {
        const sec = ensureSection();
        for (const r of runs) {
          sec.paragraphs.push(r);
        }
      }
      return false;
    }
    return true;
  });

  const label = REVIEW_SCOPE_LABEL[scope];
  const today = new Date().toISOString().slice(0, 10);
  const contentBlocks: JSONContent[] = [
    {
      type: "heading",
      attrs: { level: 1 },
      content: [{ type: "text", text: `${sourceTitle} - ${label}` }],
    },
    {
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: `摘录自《${sourceTitle}》 · 共 ${count} 处 · ${today}`,
            },
          ],
        },
      ],
    },
  ];

  for (const sec of sections) {
    if (sec.paragraphs.length === 0) continue;
    if (!(sec.key === "__intro__" && sections.length === 1)) {
      contentBlocks.push({
        type: "heading",
        attrs: { level: sec.level },
        content: [{ type: "text", text: sec.title }],
      });
    }
    contentBlocks.push({
      type: "bulletList",
      content: sec.paragraphs.map((inlineNodes) => ({
        type: "listItem",
        content: [
          {
            type: "paragraph",
            content: inlineNodes,
          },
        ],
      })),
    });
  }

  return {
    doc: {
      type: "doc",
      content: contentBlocks,
    },
    count,
  };
}

/**
 * 单事务清除整篇文档中的指定复习标记（支持 ⌘Z 一步全部撤回）。
 */
export function clearReviewMarksInEditor(
  editor: Editor,
  scope: ReviewMarkScope,
): number {
  if (editor.isDestroyed) return 0;
  const { doc, schema, tr } = editor.state;
  const targets = [
    ...(scope === "highlight" || scope === "all"
      ? [schema.marks.highlight]
      : []),
    ...(scope === "underline" || scope === "all"
      ? [schema.marks.underline]
      : []),
    ...(scope === "tape" || scope === "all"
      ? [schema.marks.memoryTape]
      : []),
  ].filter(Boolean);

  if (targets.length === 0) return 0;

  let cleared = 0;
  doc.descendants((node, pos) => {
    if (!node.isText || node.marks.length === 0) return;
    for (const markType of targets) {
      const matched = node.marks.find(
        (m) => m.type === markType || m.type.name === markType.name,
      );
      if (matched) {
        tr.removeMark(pos, pos + node.nodeSize, matched.type);
        cleared += 1;
      }
    }
  });

  if (cleared > 0) {
    editor.view.dispatch(tr);
  }
  return cleared;
}
