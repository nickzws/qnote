import { useMemo, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plus, X } from "lucide-react";

export const TAB_HUES = [
  "blue",
  "violet",
  "teal",
  "amber",
  "rose",
  "indigo",
] as const;

export type TabHue = (typeof TAB_HUES)[number];
export type TabTaskState = "done" | "todo" | "none";

/** 根据标签索引与内部任务完成度生成稳态色相与任务语义状态，避免重渲染闪烁 */
export function resolveTabVisualMeta(
  idx: number,
  done: number,
  total: number,
): { hue: TabHue; taskState: TabTaskState } {
  const safeIdx = Math.abs(Math.floor(idx));
  const hue = TAB_HUES[safeIdx % TAB_HUES.length];
  const taskState: TabTaskState =
    total <= 0 ? "none" : done >= total ? "done" : "todo";
  return { hue, taskState };
}

function countTasksInNode(node: ProseMirrorNode): { done: number; total: number } {
  let done = 0;
  let total = 0;
  node.descendants((child) => {
    if (child.type.name === "taskItem") {
      total += 1;
      if (child.attrs?.checked) done += 1;
    }
  });
  return { done, total };
}

function TabGroupView({
  node,
  updateAttributes,
  editor,
  getPos,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const tabCount = node.childCount;
  const rawActive = Number(node.attrs.activeIndex) || 0;
  const activeIndex = Math.max(0, Math.min(rawActive, Math.max(0, tabCount - 1)));
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const tabsMeta = useMemo(() => {
    const list: { title: string; done: number; total: number }[] = [];
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      const { done, total } = countTasksInNode(child);
      list.push({
        title: String(child.attrs?.title || `标签 ${i + 1}`),
        done,
        total,
      });
    }
    return list;
  }, [node]);

  const setActive = (idx: number) => {
    if (idx === activeIndex) return;
    if (editable) {
      updateAttributes({ activeIndex: idx });
    }
  };

  const commitRename = (idx: number) => {
    setEditingIdx(null);
    if (!editable || typeof getPos !== "function") return;
    const basePos = getPos();
    if (typeof basePos !== "number") return;
    const nextTitle = draftTitle.trim() || `标签 ${idx + 1}`;
    let offset = basePos + 1;
    for (let i = 0; i < idx && i < node.childCount; i++) {
      offset += node.child(i).nodeSize;
    }
    const target = node.child(idx);
    if (!target || target.attrs?.title === nextTitle) return;
    const tr = editor.state.tr.setNodeMarkup(offset, undefined, {
      ...target.attrs,
      title: nextTitle,
    });
    editor.view.dispatch(tr);
  };

  const addTab = () => {
    if (!editable || typeof getPos !== "function") return;
    const basePos = getPos();
    if (typeof basePos !== "number") return;
    const insertPos = basePos + node.nodeSize - 1;
    const nextIdx = node.childCount;
    const panelType = editor.schema.nodes.tabPanel;
    const taskListType = editor.schema.nodes.taskList;
    const taskItemType = editor.schema.nodes.taskItem;
    const paraType = editor.schema.nodes.paragraph;
    if (!panelType || !paraType) return;

    // 如果现有标签页里含任务清单，新建标签页也默认带上待办清单
    const hasTasks = tabsMeta.some((t) => t.total > 0);
    const inner =
      hasTasks && taskListType && taskItemType
        ? taskListType.create(null, [
            taskItemType.create({ checked: false }, [paraType.create()]),
          ])
        : paraType.create();
    const newPanel = panelType.create({ title: `标签 ${nextIdx + 1}` }, [inner]);
    const tr = editor.state.tr
      .insert(insertPos, newPanel)
      .setNodeMarkup(basePos, undefined, {
        ...node.attrs,
        activeIndex: nextIdx,
      });
    editor.view.dispatch(tr);
  };

  const removeTab = (idx: number) => {
    if (!editable || node.childCount <= 1 || typeof getPos !== "function") return;
    const basePos = getPos();
    if (typeof basePos !== "number") return;
    let offset = basePos + 1;
    for (let i = 0; i < idx; i++) {
      offset += node.child(i).nodeSize;
    }
    const target = node.child(idx);
    const nextActive = Math.max(
      0,
      Math.min(activeIndex >= idx && activeIndex > 0 ? activeIndex - 1 : activeIndex, node.childCount - 2),
    );
    const tr = editor.state.tr
      .delete(offset, offset + target.nodeSize)
      .setNodeMarkup(basePos, undefined, {
        ...node.attrs,
        activeIndex: nextActive,
      });
    editor.view.dispatch(tr);
  };

  return (
    <NodeViewWrapper
      className="qj-tab-group"
      data-tab-group=""
      data-active-tab={activeIndex}
      style={{ ["--qj-active-tab" as string]: activeIndex }}
    >
      <div className="qj-tab-group-bar" role="tablist" contentEditable={false}>
        <div className="qj-tab-group-tabs">
          {tabsMeta.map((tab, idx) => {
            const isActive = idx === activeIndex;
            const isEditing = editingIdx === idx;
            const { hue, taskState } = resolveTabVisualMeta(
              idx,
              tab.done,
              tab.total,
            );
            return (
              <div
                key={idx}
                className={"qj-tab-group-tab" + (isActive ? " is-active" : "")}
                data-tab-hue={hue}
                data-task-state={taskState}
              >
                {isEditing ? (
                  <input
                    type="text"
                    className="qj-tab-group-rename"
                    value={draftTitle}
                    autoFocus
                    onMouseDown={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") commitRename(idx);
                      if (e.key === "Escape") setEditingIdx(null);
                    }}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onBlur={() => commitRename(idx)}
                  />
                ) : (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className="qj-tab-group-tab-btn"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setActive(idx)}
                    onDoubleClick={() => {
                      if (!editable) return;
                      setEditingIdx(idx);
                      setDraftTitle(tab.title);
                    }}
                  >
                    <span className="qj-tab-group-tab-label">{tab.title}</span>
                    {tab.total > 0 && (
                      <span
                        className={
                          "qj-tab-group-tab-count" +
                          (tab.done === tab.total ? " is-done" : " is-todo")
                        }
                        data-task-state={taskState}
                      >
                        {tab.done}/{tab.total}
                      </span>
                    )}
                  </button>
                )}
                {editable && tabCount > 1 && !isEditing && (
                  <button
                    type="button"
                    className="qj-tab-group-tab-del"
                    aria-label={`删除标签 ${tab.title}`}
                    title="删除此标签页"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeTab(idx);
                    }}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {editable && (
          <button
            type="button"
            className="qj-tab-group-add"
            title="新增标签页"
            aria-label="新增标签页"
            onMouseDown={(e) => e.preventDefault()}
            onClick={addTab}
          >
            <Plus size={14} />
          </button>
        )}
      </div>
      <NodeViewContent className="qj-tab-group-panels" />
    </NodeViewWrapper>
  );
}

export const TabPanel = Node.create({
  name: "tabPanel",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      title: {
        default: "标签 1",
        parseHTML: (el) => el.getAttribute("data-tab-title") || "标签 1",
        renderHTML: (attrs) => ({ "data-tab-title": attrs.title || "标签 1" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-tab-panel]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-tab-panel": "",
        class: "qj-tab-panel",
      }),
      0,
    ];
  },

  renderMarkdown(node, helpers) {
    const title = String(node.attrs?.title || "").trim() || "标签";
    const body = helpers.renderChildren(node.content || []).trim();
    return `### ${title}\n\n${body}`;
  },
});

export const TabGroup = Node.create({
  name: "tabGroup",
  group: "block",
  content: "tabPanel+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      activeIndex: {
        default: 0,
        parseHTML: (el) => Number(el.getAttribute("data-active-tab")) || 0,
        renderHTML: (attrs) => ({
          "data-active-tab": String(Number(attrs.activeIndex) || 0),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-tab-group]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-tab-group": "",
        class: "qj-tab-group",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TabGroupView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qj-tab-group-bar"));
      },
    });
  },

  renderMarkdown(node, helpers) {
    const panels = Array.isArray(node.content) ? node.content : [];
    return panels
      .map((panel) => {
        const title = String(panel.attrs?.title || "").trim() || "标签";
        const body = helpers.renderChildren(panel.content || []).trim();
        return `### ${title}\n\n${body}`;
      })
      .join("\n\n");
  },
});
