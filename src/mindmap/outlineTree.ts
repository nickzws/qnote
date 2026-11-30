import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/** 超过此可见节点数时，首次切入导图自动折叠深层分支以保持流畅 */
export const MINDMAP_SOFT_VISIBLE_LIMIT = 120;
/** 单块大纲允许切换导图的硬上限，防止超大文档拖慢渲染 */
export const MINDMAP_HARD_NODE_LIMIT = 500;

export type MindMapLayoutMode = "right" | "both";
export type OutlineViewMode = "outline" | "mindmap";

export type OutlineAttachment =
  | {
      kind: "image";
      src: string;
      alt: string;
    }
  | {
      kind: "code";
      language: string;
      lines: number;
      text: string;
    }
  | {
      kind: "table";
      rows: number;
      cols: number;
      previewRows: string[][];
    };

export type OutlineTreeNode = {
  /** Stable path key within the outline block, e.g. "0", "0.2.1" */
  id: string;
  /** Absolute ProseMirror position of this outlineItem in editor.state.doc */
  pos: number;
  /** Node size of this outlineItem */
  nodeSize: number;
  /** Depth inside this outline block (0 = top-level item) */
  depth: number;
  /** ProseMirror JSON of the first paragraph (title with inline marks) */
  titleJson: JSONContent;
  /** Plain text fallback of the title */
  plainText: string;
  /** Whether children are collapsed */
  collapsed: boolean;
  /** Total descendant count (even when collapsed) */
  descendantCount: number;
  /** Embedded rich media attachments (images, code blocks, tables) */
  attachments: OutlineAttachment[];
  /** Nested child items */
  children: OutlineTreeNode[];
};

export type OutlineTreeStats = {
  totalNodes: number;
  visibleNodes: number;
  maxDepth: number;
};

function extractAttachments(itemNode: ProseMirrorNode): OutlineAttachment[] {
  const attachments: OutlineAttachment[] = [];
  for (let i = 1; i < itemNode.childCount; i++) {
    const child = itemNode.child(i);
    if (child.type.name === "outlineList") continue;
    if (child.type.name === "image") {
      const src = String(child.attrs.src || "");
      if (src) {
        attachments.push({
          kind: "image",
          src,
          alt: String(child.attrs.alt || ""),
        });
      }
    } else if (child.type.name === "codeBlock") {
      const text = child.textContent || "";
      const lines = text ? text.split("\n").length : 1;
      attachments.push({
        kind: "code",
        language: String(child.attrs.language || "代码"),
        lines,
        text,
      });
    } else if (child.type.name === "table") {
      const previewRows: string[][] = [];
      let cols = 0;
      child.forEach((row) => {
        if (row.type.name !== "tableRow") return;
        const cells: string[] = [];
        row.forEach((cell) => {
          cells.push(cell.textContent.trim());
        });
        if (cells.length > cols) cols = cells.length;
        previewRows.push(cells);
      });
      attachments.push({
        kind: "table",
        rows: previewRows.length,
        cols,
        previewRows,
      });
    }
  }
  return attachments;
}

/**
 * 将一个顶层 outlineList 节点提取为轻量的思维导图树结构 + 统计信息。
 * 纯函数 O(N)，平时编辑大纲时不调用，仅在导图视图下按需计算。
 */
export function extractOutlineTree(
  listNode: ProseMirrorNode,
  listPos: number,
): { roots: OutlineTreeNode[]; stats: OutlineTreeStats } {
  let totalNodes = 0;
  let visibleNodes = 0;
  let maxDepth = 0;

  function walkList(
    node: ProseMirrorNode,
    containerPos: number,
    depth: number,
    prefix: string,
    parentVisible: boolean,
  ): OutlineTreeNode[] {
    const items: OutlineTreeNode[] = [];
    let cursor = containerPos + 1;

    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      const itemPos = cursor;
      cursor += child.nodeSize;

      if (child.type.name !== "outlineItem") continue;

      totalNodes += 1;
      if (parentVisible) visibleNodes += 1;
      if (depth > maxDepth) maxDepth = depth;

      const id = prefix ? `${prefix}.${i}` : `${i}`;
      const collapsed = Boolean(child.attrs.collapsed);
      const firstChild = child.childCount > 0 ? child.child(0) : null;
      const titleJson: JSONContent =
        firstChild && firstChild.type.name === "paragraph"
          ? firstChild.toJSON()
          : { type: "paragraph" };
      const plainText = firstChild ? firstChild.textContent : "";

      const attachments = extractAttachments(child);

      // Walk nested outlineList(s) inside this outlineItem
      const children: OutlineTreeNode[] = [];
      let childOffset = itemPos + 1;
      for (let j = 0; j < child.childCount; j++) {
        const sub = child.child(j);
        if (sub.type.name === "outlineList") {
          const nested = walkList(
            sub,
            childOffset,
            depth + 1,
            id,
            parentVisible && !collapsed,
          );
          children.push(...nested);
        }
        childOffset += sub.nodeSize;
      }

      const descendantCount = children.reduce(
        (sum, c) => sum + 1 + c.descendantCount,
        0,
      );

      items.push({
        id,
        pos: itemPos,
        nodeSize: child.nodeSize,
        depth,
        titleJson,
        plainText,
        collapsed,
        descendantCount,
        attachments,
        children,
      });
    }

    return items;
  }

  const roots = walkList(listNode, listPos, 0, "", true);
  return {
    roots,
    stats: { totalNodes, visibleNodes, maxDepth },
  };
}

/** 更新指定 outlineItem 的首段标题（保留富文本 marks），单次 Transaction 可撤销 */
export function updateOutlineItemTitle(
  editor: Editor,
  itemPos: number,
  paragraphJson: JSONContent,
): boolean {
  const { state, view } = editor;
  const itemNode = state.doc.nodeAt(itemPos);
  if (!itemNode || itemNode.type.name !== "outlineItem") return false;
  if (itemNode.childCount === 0) return false;

  const firstChild = itemNode.child(0);
  const paraPos = itemPos + 1;
  const safeJson: JSONContent = {
    type: "paragraph",
    attrs: firstChild.attrs,
    content: Array.isArray(paragraphJson.content) ? paragraphJson.content : [],
  };
  const nextPara = state.schema.nodeFromJSON(safeJson);
  const tr = state.tr.replaceWith(paraPos, paraPos + firstChild.nodeSize, nextPara);
  view.dispatch(tr);
  return true;
}

/** 切换指定 outlineItem 的折叠状态 */
export function toggleOutlineItemCollapsed(
  editor: Editor,
  itemPos: number,
  nextCollapsed?: boolean,
): boolean {
  const { state, view } = editor;
  const itemNode = state.doc.nodeAt(itemPos);
  if (!itemNode || itemNode.type.name !== "outlineItem") return false;
  const target =
    typeof nextCollapsed === "boolean"
      ? nextCollapsed
      : !Boolean(itemNode.attrs.collapsed);
  if (Boolean(itemNode.attrs.collapsed) === target) return true;
  const tr = state.tr.setNodeMarkup(itemPos, undefined, {
    ...itemNode.attrs,
    collapsed: target,
  });
  view.dispatch(tr);
  return true;
}

/** 批量折叠大纲块内 depth >= minDepth 且拥有子节点的项（用于大纲过大时的自动护栏） */
export function collapseOutlineItemsFromDepth(
  editor: Editor,
  listPos: number,
  minDepth: number,
): number {
  const { state, view } = editor;
  const listNode = state.doc.nodeAt(listPos);
  if (!listNode || listNode.type.name !== "outlineList") return 0;

  const { roots } = extractOutlineTree(listNode, listPos);
  const tr = state.tr;
  let count = 0;

  const visit = (nodes: OutlineTreeNode[]) => {
    for (const n of nodes) {
      if (n.depth >= minDepth && n.children.length > 0 && !n.collapsed) {
        const cur = tr.doc.nodeAt(n.pos);
        if (cur && cur.type.name === "outlineItem") {
          tr.setNodeMarkup(n.pos, undefined, { ...cur.attrs, collapsed: true });
          count += 1;
        }
      }
      visit(n.children);
    }
  };
  visit(roots);

  if (count > 0) {
    view.dispatch(tr);
  }
  return count;
}

/** 为指定 outlineItem 添加一个子项（如原本折叠会自动展开），返回新子项的估算位置 */
export function addChildOutlineItem(
  editor: Editor,
  itemPos: number,
): { newItemPos: number } | null {
  const { state, view } = editor;
  const itemNode = state.doc.nodeAt(itemPos);
  if (!itemNode || itemNode.type.name !== "outlineItem") return null;

  const outlineListType = state.schema.nodes.outlineList;
  const outlineItemType = state.schema.nodes.outlineItem;
  const paragraphType = state.schema.nodes.paragraph;
  if (!outlineListType || !outlineItemType || !paragraphType) return null;

  const newItem = outlineItemType.create(
    { collapsed: false },
    paragraphType.create(),
  );

  const tr = state.tr;
  if (itemNode.attrs.collapsed) {
    tr.setNodeMarkup(itemPos, undefined, {
      ...itemNode.attrs,
      collapsed: false,
    });
  }

  // 查找已有的嵌套 outlineList
  let nestedListPos: number | null = null;
  let nestedListNode: ProseMirrorNode | null = null;
  let offset = itemPos + 1;
  for (let i = 0; i < itemNode.childCount; i++) {
    const child = itemNode.child(i);
    if (child.type.name === "outlineList") {
      nestedListPos = offset;
      nestedListNode = child;
    }
    offset += child.nodeSize;
  }

  let insertPos: number;
  if (nestedListPos !== null && nestedListNode !== null) {
    insertPos = nestedListPos + nestedListNode.nodeSize - 1;
    tr.insert(insertPos, newItem);
  } else {
    const newList = outlineListType.create({}, newItem);
    const endOfItem = itemPos + itemNode.nodeSize - 1;
    tr.insert(endOfItem, newList);
    insertPos = endOfItem + 1;
  }

  view.dispatch(tr);
  return { newItemPos: insertPos };
}

/** 在指定 outlineItem 后添加一个同级节点 */
export function addSiblingOutlineItem(
  editor: Editor,
  itemPos: number,
): { newItemPos: number } | null {
  const { state, view } = editor;
  const itemNode = state.doc.nodeAt(itemPos);
  if (!itemNode || itemNode.type.name !== "outlineItem") return null;

  const outlineItemType = state.schema.nodes.outlineItem;
  const paragraphType = state.schema.nodes.paragraph;
  if (!outlineItemType || !paragraphType) return null;

  const newItem = outlineItemType.create(
    { collapsed: false },
    paragraphType.create(),
  );
  const insertPos = itemPos + itemNode.nodeSize;
  const tr = state.tr.insert(insertPos, newItem);
  view.dispatch(tr);
  return { newItemPos: insertPos };
}

/**
 * 删除指定 outlineItem。
 * 若是父列表里唯一的子项：
 * - 若父列表是嵌套列表，连带移除空的嵌套 outlineList；
 * - 若父列表是顶层大纲块，则保留一个空节点（避免破坏整个大纲块）。
 */
export function deleteOutlineItem(editor: Editor, itemPos: number): boolean {
  const { state, view } = editor;
  const itemNode = state.doc.nodeAt(itemPos);
  if (!itemNode || itemNode.type.name !== "outlineItem") return false;

  const $pos = state.doc.resolve(itemPos);
  const parentList = $pos.parent;
  if (parentList.type.name !== "outlineList") return false;

  if (parentList.childCount === 1) {
    const parentListPos = $pos.before($pos.depth);
    const $listPos = state.doc.resolve(parentListPos);
    if ($listPos.parent.type.name === "outlineItem") {
      // 嵌套列表只剩这一个节点：删掉整个嵌套列表
      const tr = state.tr.delete(
        parentListPos,
        parentListPos + parentList.nodeSize,
      );
      view.dispatch(tr);
      return true;
    }
    // 顶层唯一节点：清空内容并折叠重置，而不是删空整个块
    const paragraphType = state.schema.nodes.paragraph;
    const outlineItemType = state.schema.nodes.outlineItem;
    if (!paragraphType || !outlineItemType) return false;
    const emptyItem = outlineItemType.create(
      { collapsed: false },
      paragraphType.create(),
    );
    const tr = state.tr.replaceWith(
      itemPos,
      itemPos + itemNode.nodeSize,
      emptyItem,
    );
    view.dispatch(tr);
    return true;
  }

  const tr = state.tr.delete(itemPos, itemPos + itemNode.nodeSize);
  view.dispatch(tr);
  return true;
}
