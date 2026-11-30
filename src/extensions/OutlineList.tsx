import { useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Network, X } from "lucide-react";
import {
  MINDMAP_HARD_NODE_LIMIT,
  MINDMAP_SOFT_VISIBLE_LIMIT,
  collapseOutlineItemsFromDepth,
  extractOutlineTree,
  type MindMapLayoutMode,
  type OutlineViewMode,
} from "../mindmap/outlineTree";
import { MindMapView } from "../mindmap/MindMapView";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    outlineList: {
      toggleOutlineList: () => ReturnType;
    };
  }
}

/**
 * 顶层大纲块容器视图：
 * 仅顶层 outlineList 挂载此 React 壳子（每个大纲块 1 个实例），
 * 所有嵌套 outlineList 和 outlineItem 均为纯原生 DOM，保证千级节点零卡顿。
 */
function OutlineBlockView({
  node,
  getPos,
  updateAttributes,
  editor,
}: NodeViewProps) {
  const viewMode: OutlineViewMode =
    node.attrs.viewMode === "mindmap" ? "mindmap" : "outline";
  const layoutMode: MindMapLayoutMode =
    node.attrs.layout === "both" ? "both" : "right";
  const editable = editor.isEditable;
  const [notice, setNotice] = useState<string | null>(null);
  const [limitWarning, setLimitWarning] = useState<string | null>(null);

  const pos = typeof getPos === "function" ? getPos() : -1;

  const handleOpenMindMap = () => {
    setLimitWarning(null);
    if (typeof pos !== "number" || pos < 0) return;
    const { stats } = extractOutlineTree(node, pos);
    if (stats.totalNodes > MINDMAP_HARD_NODE_LIMIT) {
      setLimitWarning(
        `当前大纲块共 ${stats.totalNodes} 个节点（超过 ${MINDMAP_HARD_NODE_LIMIT} 上限），建议拆分为多个大纲块后再切换思维导图，以保持流畅。`,
      );
      return;
    }
    if (stats.visibleNodes > MINDMAP_SOFT_VISIBLE_LIMIT && editable) {
      const folded = collapseOutlineItemsFromDepth(editor, pos, 2);
      if (folded > 0) {
        setNotice(
          `当前展开节点较多（${stats.visibleNodes} 个），已自动收起深层分支以保持流畅，可点击节点旁的 +N 按需展开。`,
        );
      }
    }
    updateAttributes({ viewMode: "mindmap" });
  };

  return (
    <NodeViewWrapper
      className={`qj-outline-block ${viewMode === "mindmap" ? "is-mindmap" : "is-outline"}`}
      data-outline-block=""
      data-view-mode={viewMode}
    >
      {viewMode === "outline" && (
        <div className="qj-outline-head" contentEditable={false}>
          <button
            type="button"
            className="qj-outline-mode-btn"
            title="一键切换为幕布风格思维导图"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleOpenMindMap}
          >
            <Network size={13} />
            <span>思维导图</span>
          </button>
        </div>
      )}

      {limitWarning && viewMode === "outline" && (
        <div className="qj-mm-notice is-warn" contentEditable={false}>
          <span>{limitWarning}</span>
          <button
            type="button"
            className="qj-mm-notice-close"
            aria-label="关闭提示"
            onClick={() => setLimitWarning(null)}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* 保持 NodeViewContent 始终挂载，切导图时仅用 CSS 隐藏，保证 ProseMirror 选区与撤销栈完全无损 */}
      <NodeViewContent
        className={`qj-outline-list is-root ${viewMode === "mindmap" ? "is-hidden" : ""}`}
        data-outline-list=""
      />

      {viewMode === "mindmap" && typeof pos === "number" && pos >= 0 && (
        <MindMapView
          editor={editor}
          listNode={node}
          listPos={pos}
          editable={editable}
          layoutMode={layoutMode}
          notice={notice}
          onDismissNotice={() => setNotice(null)}
          onChangeLayout={(next) => updateAttributes({ layout: next })}
          onSwitchToOutline={() => updateAttributes({ viewMode: "outline" })}
        />
      )}
    </NodeViewWrapper>
  );
}

/** 大纲块容器节点（支持与 bulletList / orderedList / taskList 无损互转） */
export const OutlineList = Node.create({
  name: "outlineList",
  group: "block list",
  content: "outlineItem+",

  addAttributes() {
    return {
      viewMode: {
        default: "outline",
        parseHTML: (el) =>
          el.getAttribute("data-view-mode") === "mindmap"
            ? "mindmap"
            : "outline",
        renderHTML: (attrs) => ({
          "data-view-mode": attrs.viewMode === "mindmap" ? "mindmap" : "outline",
        }),
      },
      layout: {
        default: "right",
        parseHTML: (el) =>
          el.getAttribute("data-layout") === "both" ? "both" : "right",
        renderHTML: (attrs) => ({
          "data-layout": attrs.layout === "both" ? "both" : "right",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "ul[data-outline-list]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "ul",
      mergeAttributes(HTMLAttributes, {
        "data-outline-list": "",
        class: "qj-outline-list",
      }),
      0,
    ];
  },

  renderMarkdown(node, helpers) {
    const items = node.content || [];
    return (
      items
        .map((child) => helpers.renderChildren([child]).trimEnd())
        .filter(Boolean)
        .join("\n") + "\n\n"
    );
  },

  addCommands() {
    return {
      toggleOutlineList:
        () =>
        ({ commands }) =>
          commands.toggleList(this.name, "outlineItem", true),
    };
  },

  addNodeView() {
    const reactRenderer = ReactNodeViewRenderer(OutlineBlockView);
    return (props) => {
      const pos = typeof props.getPos === "function" ? props.getPos() : undefined;
      if (
        typeof pos === "number" &&
        pos >= 0 &&
        pos <= props.editor.state.doc.content.size
      ) {
        const $pos = props.editor.state.doc.resolve(pos);
        if ($pos.parent.type.name === "outlineItem") {
          const ul = document.createElement("ul");
          ul.className = "qj-outline-list is-nested";
          ul.setAttribute("data-outline-list", "");
          return { dom: ul, contentDOM: ul };
        }
      }
      return reactRenderer(props);
    };
  },
});

function hasNestedOutlineList(node: { childCount: number; child: (i: number) => { type: { name: string } } }): boolean {
  for (let i = 0; i < node.childCount; i++) {
    if (node.child(i).type.name === "outlineList") return true;
  }
  return false;
}

/**
 * 大纲条目节点：
 * 使用纯原生 DOM NodeView（零 React 子树），支持圆点折叠、CSS 竖向引导线、
 * Tab/Shift+Tab 缩进、Enter 新建、Mod+. 折叠，并允许内嵌图片/代码块/表格。
 */
export const OutlineItem = Node.create({
  name: "outlineItem",
  content: "paragraph block*",
  defining: true,

  addAttributes() {
    return {
      collapsed: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-collapsed") === "true",
        renderHTML: (attrs) => ({
          "data-collapsed": attrs.collapsed ? "true" : "false",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "li[data-outline-item]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "li",
      mergeAttributes(HTMLAttributes, {
        "data-outline-item": "",
        class: "qj-outline-item",
      }),
      0,
    ];
  },

  renderMarkdown(node, helpers) {
    const children = node.content || [];
    const lines: string[] = [];
    children.forEach((child, index) => {
      const rendered = helpers.renderChildren([child]).trimEnd();
      if (!rendered) return;
      if (index === 0) {
        lines.push(`- ${rendered}`);
      } else {
        lines.push(
          rendered
            .split("\n")
            .map((line) => (line ? `  ${line}` : ""))
            .join("\n"),
        );
      }
    });
    return lines.join("\n");
  },

  addKeyboardShortcuts() {
    return {
      Enter: () => this.editor.commands.splitListItem(this.name),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      "Shift-Tab": () => this.editor.commands.liftListItem(this.name),
      "Mod-.": () => {
        const { state, view } = this.editor;
        const { $from } = state.selection;
        for (let d = $from.depth; d >= 1; d--) {
          const n = $from.node(d);
          if (n.type.name === this.name) {
            if (!hasNestedOutlineList(n)) return false;
            const pos = $from.before(d);
            view.dispatch(
              state.tr.setNodeMarkup(pos, undefined, {
                ...n.attrs,
                collapsed: !Boolean(n.attrs.collapsed),
              }),
            );
            return true;
          }
        }
        return false;
      },
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const li = document.createElement("li");
      li.className = "qj-outline-item";
      li.setAttribute("data-outline-item", "");

      const gutter = document.createElement("span");
      gutter.className = "qj-outline-gutter";
      gutter.contentEditable = "false";

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "qj-outline-bullet";
      toggleBtn.setAttribute("tabindex", "-1");

      const dot = document.createElement("span");
      dot.className = "qj-outline-dot";
      toggleBtn.appendChild(dot);

      gutter.appendChild(toggleBtn);

      const content = document.createElement("div");
      content.className = "qj-outline-content";

      li.appendChild(gutter);
      li.appendChild(content);

      let currentNode = node;

      const syncDom = (targetNode: typeof node) => {
        const hasKids = hasNestedOutlineList(targetNode);
        const collapsed = Boolean(targetNode.attrs.collapsed);
        li.classList.toggle("has-children", hasKids);
        li.classList.toggle("is-collapsed", hasKids && collapsed);
        li.setAttribute("data-collapsed", collapsed ? "true" : "false");
        toggleBtn.title = hasKids
          ? collapsed
            ? "展开子节点"
            : "收起子节点"
          : "大纲节点";
        toggleBtn.setAttribute(
          "aria-label",
          hasKids ? (collapsed ? "展开子节点" : "收起子节点") : "大纲节点",
        );
      };

      syncDom(currentNode);

      const onMouseDown = (e: MouseEvent) => {
        e.preventDefault();
      };

      const onClick = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!hasNestedOutlineList(currentNode)) return;
        const pos = typeof getPos === "function" ? getPos() : undefined;
        if (typeof pos !== "number") return;
        const next = !Boolean(currentNode.attrs.collapsed);
        if (editor.isEditable) {
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...currentNode.attrs,
              collapsed: next,
            }),
          );
        } else {
          // 只读模式下也允许临时展开/收起查看
          li.classList.toggle("is-collapsed", next);
        }
      };

      toggleBtn.addEventListener("mousedown", onMouseDown);
      toggleBtn.addEventListener("click", onClick);

      return {
        dom: li,
        contentDOM: content,
        update(updatedNode) {
          if (updatedNode.type.name !== "outlineItem") return false;
          currentNode = updatedNode;
          syncDom(updatedNode);
          return true;
        },
        destroy() {
          toggleBtn.removeEventListener("mousedown", onMouseDown);
          toggleBtn.removeEventListener("click", onClick);
        },
      };
    };
  },
});
