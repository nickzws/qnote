import { useEffect, useState, type CSSProperties } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { CheckCircle2 } from "lucide-react";

export type ProgressScope = "document" | "section";

export type TaskStats = {
  done: number;
  total: number;
};

export type SectionTaskInfo = {
  headingPos: number;
  headingLevel: number;
  headingTitle: string;
  done: number;
  total: number;
  tasks: { pos: number; text: string; checked: boolean }[];
};

/** 是否为嵌套在其它任务项内部的子任务（进度只统计一级任务）。 */
function isNestedTaskItem(
  doc: ProseMirrorNode,
  pos: number,
): boolean {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.name === "taskItem") return true;
  }
  return false;
}

/**
 * Compute task stats for a progress bar block at `nodePos`.
 * Only top-level task items are counted; nested sub-tasks are ignored.
 * - "document": all top-level taskItems in the entire document.
 * - "section": all top-level taskItems within the nearest preceding heading section
 *   (until the next heading of same or higher level, i.e. level <= sectionLevel).
 */
export function countTasksForScope(
  doc: ProseMirrorNode,
  nodePos: number | undefined,
  scope: ProgressScope,
): TaskStats {
  let done = 0;
  let total = 0;

  if (scope === "document" || nodePos === undefined) {
    doc.descendants((node, pos) => {
      if (node.type.name === "taskItem" && !isNestedTaskItem(doc, pos)) {
        total += 1;
        if (node.attrs.checked) done += 1;
      }
      return true;
    });
    return { done, total };
  }

  // Locate the enclosing heading section for `nodePos`
  let sectionStart = 0;
  let sectionLevel: number | null = null;
  let sectionEnd = doc.content.size;

  const headings: { pos: number; level: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      headings.push({ pos, level: Number(node.attrs.level) || 1 });
      return false;
    }
    return true;
  });

  for (const h of headings) {
    if (h.pos < nodePos) {
      sectionStart = h.pos;
      sectionLevel = h.level;
    } else if (h.pos > nodePos) {
      if (sectionLevel === null || h.level <= sectionLevel) {
        sectionEnd = h.pos;
        break;
      }
    }
  }

  doc.descendants((node, pos) => {
    if (
      pos >= sectionStart &&
      pos < sectionEnd &&
      node.type.name === "taskItem" &&
      !isNestedTaskItem(doc, pos)
    ) {
      total += 1;
      if (node.attrs.checked) done += 1;
    }
    return true;
  });

  return { done, total };
}

/**
 * Compute per-heading section task breakdowns for the document outline and sidebar task overview.
 * Each heading covers all taskItems from its position until the next heading of same or higher level.
 */
export function computeSectionTaskStats(doc: ProseMirrorNode): SectionTaskInfo[] {
  const headings: { pos: number; level: number; title: string }[] = [];
  const tasks: {
    pos: number;
    text: string;
    checked: boolean;
    nested: boolean;
  }[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      headings.push({
        pos,
        level: Number(node.attrs.level) || 1,
        title: node.textContent.trim() || "未命名标题",
      });
      return false;
    }
    if (node.type.name === "taskItem") {
      tasks.push({
        pos,
        text: node.textContent.trim(),
        checked: Boolean(node.attrs.checked),
        nested: isNestedTaskItem(doc, pos),
      });
    }
    return true;
  });

  return headings.map((h, idx) => {
    let endPos = doc.content.size;
    for (let j = idx + 1; j < headings.length; j++) {
      if (headings[j].level <= h.level) {
        endPos = headings[j].pos;
        break;
      }
    }
    const sectionTasks = tasks.filter((t) => t.pos > h.pos && t.pos < endPos);
    const topLevelTasks = sectionTasks.filter((t) => !t.nested);
    const done = topLevelTasks.filter((t) => t.checked).length;
    return {
      headingPos: h.pos,
      headingLevel: h.level,
      headingTitle: h.title,
      done,
      total: topLevelTasks.length,
      tasks: sectionTasks.map(({ pos, text, checked }) => ({
        pos,
        text,
        checked,
      })),
    };
  });
}

function TodoProgressBarView({
  editor,
  node,
  getPos,
  updateAttributes,
  selected,
}: NodeViewProps) {
  const title = String(node.attrs.title || "本节任务进度");
  const editable = editor.isEditable;

  const compute = () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    return countTasksForScope(editor.state.doc, pos, "section");
  };

  const [stats, setStats] = useState<TaskStats>(compute);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      const next = compute();
      // 输入过程中避免无意义的整块重渲染
      setStats((prev) =>
        prev.done === next.done && prev.total === next.total ? prev : next,
      );
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 260);
    };
    refresh();
    editor.on("update", schedule);
    return () => {
      clearTimeout(timer);
      editor.off("update", schedule);
    };
  }, [editor, getPos]);

  const pct =
    stats.total > 0 ? Math.round((stats.done / stats.total) * 100) : 0;
  const allDone = stats.total > 0 && stats.done >= stats.total;
  const empty = stats.total === 0;
  // 任务较少时在进度线上按任务切分刻度，一眼看出还剩几项
  const segmented = stats.total > 1 && stats.total <= 12;
  const trackStyle = segmented
    ? ({ "--qj-progress-seg": `${100 / stats.total}%` } as CSSProperties)
    : undefined;

  return (
    <NodeViewWrapper
      className={
        "qj-progress-block " +
        (allDone ? "is-complete " : "") +
        (empty ? "is-empty " : "") +
        (selected ? "is-selected" : "")
      }
      data-todo-progress-bar=""
      contentEditable={false}
    >
      <div className="qj-progress-top">
        {editable ? (
          <input
            type="text"
            className="qj-progress-title-input"
            value={title}
            aria-label="进度条标题"
            onChange={(e) => updateAttributes({ title: e.target.value })}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          />
        ) : (
          <span className="qj-progress-title">{title}</span>
        )}
        <div className="qj-progress-right">
          <span className="qj-progress-stat">
            {allDone ? (
              <>
                <CheckCircle2 size={13} />
                <span>
                  全部完成 · {stats.done} / {stats.total}
                </span>
              </>
            ) : empty ? (
              "本节暂无任务"
            ) : (
              <>
                <span className="qj-progress-count">
                  {stats.done}
                  <span className="qj-progress-count-sep">/</span>
                  {stats.total}
                </span>
                <span className="qj-progress-pct">{pct}%</span>
              </>
            )}
          </span>
        </div>
      </div>
      <div
        className="qj-progress-track"
        style={trackStyle}
        data-segments={segmented ? "" : undefined}
        aria-hidden="true"
      >
        <div
          className="qj-progress-fill"
          style={{ width: `${pct}%` }}
        />
      </div>
    </NodeViewWrapper>
  );
}

export const TodoProgressBar = Node.create({
  name: "todoProgressBar",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      title: {
        default: "本节任务进度",
        parseHTML: (el) => el.getAttribute("data-title") || "本节任务进度",
        renderHTML: (attrs) => ({ "data-title": attrs.title || "本节任务进度" }),
      },
      scope: {
        default: "section",
        parseHTML: () => "section",
        renderHTML: () => ({ "data-scope": "section" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-todo-progress-bar]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-todo-progress-bar": "" }),
    ];
  },

  renderMarkdown(node) {
    const title = String(node.attrs?.title || "任务进度");
    const scopeLabel = node.attrs?.scope === "section" ? "本节" : "本文";
    return `> [${scopeLabel}进度] ${title}\n\n`;
  },

  addNodeView() {
    return ReactNodeViewRenderer(TodoProgressBarView);
  },
});
