import { useEffect, useState, type CSSProperties } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import { QjProgressDot } from "../components/QjProgressDot";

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

type TaskIndexEntry = {
  pos: number;
  text: string;
  checked: boolean;
  nested: boolean;
};
type HeadingIndexEntry = { pos: number; level: number; title: string };
export type TaskIndex = {
  headings: HeadingIndexEntry[];
  tasks: TaskIndexEntry[];
};

/**
 * 每次事务都会产生新的 doc 对象，按 doc 缓存一次索引：
 * 多个进度条、目录、任务概览共用同一次全文档遍历，不再各自扫一遍。
 */
const taskIndexCache = new WeakMap<ProseMirrorNode, TaskIndex>();
export function buildTaskIndex(doc: ProseMirrorNode): TaskIndex {
  const cached = taskIndexCache.get(doc);
  if (cached) return cached;
  const headings: HeadingIndexEntry[] = [];
  const tasks: TaskIndexEntry[] = [];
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
  const index: TaskIndex = { headings, tasks };
  taskIndexCache.set(doc, index);
  return index;
}

function sectionBounds(
  headings: HeadingIndexEntry[],
  docSize: number,
  nodePos: number,
): { sectionStart: number; sectionEnd: number } {
  let sectionStart = 0;
  let sectionLevel: number | null = null;
  let sectionEnd = docSize;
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
  return { sectionStart, sectionEnd };
}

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
  index?: TaskIndex,
): TaskStats {
  if (index) {
    const topLevel = index.tasks.filter((task) => !task.nested);
    if (scope === "document" || nodePos === undefined) {
      return {
        done: topLevel.filter((task) => task.checked).length,
        total: topLevel.length,
      };
    }
    const { sectionStart, sectionEnd } = sectionBounds(
      index.headings,
      doc.content.size,
      nodePos,
    );
    const inSection = topLevel.filter(
      (task) => task.pos >= sectionStart && task.pos < sectionEnd,
    );
    return {
      done: inSection.filter((task) => task.checked).length,
      total: inSection.length,
    };
  }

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
  const headings: { pos: number; level: number; title: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      headings.push({
        pos,
        level: Number(node.attrs.level) || 1,
        title: "",
      });
      return false;
    }
    return true;
  });
  const { sectionStart, sectionEnd } = sectionBounds(
    headings,
    doc.content.size,
    nodePos,
  );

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
export function computeSectionTaskStats(
  doc: ProseMirrorNode,
  index: TaskIndex = buildTaskIndex(doc),
): SectionTaskInfo[] {
  const { headings, tasks } = index;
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

/**
 * 仅统计紧跟在当前进度条下方的连续待办任务列表（taskList）。
 * 一旦遇到任何其他类型的块（段落、标题、引用、分割线等），立刻停止，
 * 后续再出现的待办任务不再关联到当前进度条。
 */
export function countFollowingContiguousTasks(
  doc: ProseMirrorNode,
  nodePos: number | undefined,
): TaskStats {
  if (nodePos === undefined || nodePos < 0 || nodePos > doc.content.size) {
    return { done: 0, total: 0 };
  }
  const $pos = doc.resolve(nodePos);
  const parent = $pos.parent;
  const myIndex = $pos.index();
  let done = 0;
  let total = 0;
  for (let i = myIndex + 1; i < parent.childCount; i += 1) {
    const child = parent.child(i);
    if (child.type.name !== "taskList") {
      break;
    }
    for (let j = 0; j < child.childCount; j += 1) {
      const item = child.child(j);
      if (item.type.name === "taskItem") {
        total += 1;
        if (item.attrs.checked) done += 1;
      }
    }
  }
  return { done, total };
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
  const [collapsed, setCollapsed] = useState(false);

  const compute = () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    return countFollowingContiguousTasks(editor.state.doc, pos);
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

  return (
    <NodeViewWrapper
      className={
        "qj-progress-block " +
        (allDone ? "is-complete " : "") +
        (empty ? "is-empty " : "") +
        (collapsed ? "is-collapsed " : "") +
        (selected ? "is-selected" : "")
      }
      data-todo-progress-bar=""
      contentEditable={false}
    >
      <div className="qj-progress-top">
        <div className="qj-progress-head-left">
          <button
            type="button"
            className="qj-progress-collapse-btn"
            aria-label={collapsed ? "展开进度详情" : "折叠进度详情"}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? (
              <ChevronRight size={12} />
            ) : (
              <ChevronDown size={12} />
            )}
          </button>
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
        </div>
        <div className="qj-progress-right">
          {!empty && (
            <QjProgressDot
              pct={pct}
              size="default"
              complete={allDone}
              title={`${stats.done} / ${stats.total} · ${pct}%`}
            />
          )}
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
                {!collapsed && (
                  <span className="qj-progress-pct">{pct}%</span>
                )}
              </>
            )}
          </span>
        </div>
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
