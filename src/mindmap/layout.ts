import type { MindMapLayoutMode, OutlineTreeNode } from "./outlineTree";

export type PositionedNode = {
  id: string;
  node: OutlineTreeNode | null; // null = 虚拟根节点（当顶层有多个并列项时）
  label: string;
  isVirtualRoot: boolean;
  side: "center" | "right" | "left";
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  parentId: string | null;
  branchIndex: number;
};

export type LayoutEdge = {
  id: string;
  fromId: string;
  toId: string;
  path: string;
  branchIndex: number;
};

export type MindMapLayoutResult = {
  nodes: PositionedNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

const H_GAP = 38;
const V_GAP = 18;
const PADDING = 48;
const MAX_NODE_WIDTH = 340;
const MIN_NODE_WIDTH = 64;

let measureCtx: CanvasRenderingContext2D | null | undefined;
function getMeasureContext(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  if (typeof document === "undefined") {
    measureCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    measureCtx = canvas.getContext("2d");
  } catch {
    measureCtx = null;
  }
  return measureCtx;
}

/** 精确测量文本视觉宽度（浏览器内用 Canvas 2D 实测，SSR/测试环境自动降级估算），避免短词误换行 */
function measureTextWidth(text: string, depth: number): number {
  const ctx = getMeasureContext();
  if (ctx) {
    const fontWeight = depth <= 1 ? "600" : "400";
    const fontSize = depth === 0 ? 15 : depth === 1 ? 13.5 : 13;
    ctx.font = `${fontWeight} ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif`;
    return Math.ceil(ctx.measureText(text).width);
  }
  const charUnit = depth === 0 ? 16 : depth === 1 ? 14.5 : 13.5;
  const asciiUnit = depth === 0 ? 10.5 : depth === 1 ? 9.5 : 8.5;
  let rawWidth = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    rawWidth += code > 255 ? charUnit : asciiUnit;
  }
  return Math.ceil(rawWidth);
}

function estimateTextSize(
  text: string,
  depth: number,
  attachmentCount: number,
  hasImage: boolean,
): { width: number; height: number } {
  const clean = text.trim() || "空节点";
  const rawWidth = measureTextWidth(clean, depth);

  const padX = depth === 0 ? 38 : depth === 1 ? 30 : 18;
  const safety = 8;
  const width = Math.max(
    MIN_NODE_WIDTH,
    Math.min(MAX_NODE_WIDTH, Math.ceil(rawWidth + padX + safety)),
  );
  const innerWidth = Math.max(40, width - padX - 2);
  const lines = Math.max(1, Math.ceil(rawWidth / innerWidth));
  const lineHeight = depth === 0 ? 22 : depth === 1 ? 20 : 20;
  const padY = depth === 0 ? 18 : depth === 1 ? 14 : 10;

  let extraHeight = 0;
  if (hasImage) extraHeight += 76;
  const badgeCount = attachmentCount - (hasImage ? 1 : 0);
  if (badgeCount > 0) extraHeight += 28;

  const height = lines * lineHeight + padY + extraHeight;
  return { width, height };
}

type InternalNode = {
  id: string;
  source: OutlineTreeNode | null;
  label: string;
  isVirtualRoot: boolean;
  depth: number;
  width: number;
  height: number;
  subtreeHeight: number;
  children: InternalNode[];
  branchIndex: number;
};

function buildInternalNode(
  node: OutlineTreeNode,
  depth: number,
  branchIndex: number,
): InternalNode {
  const hasImage = node.attachments.some((a) => a.kind === "image");
  const { width, height } = estimateTextSize(
    node.plainText,
    depth,
    node.attachments.length,
    hasImage,
  );
  const visibleChildren = node.collapsed
    ? []
    : node.children.map((child, idx) =>
        buildInternalNode(
          child,
          depth + 1,
          depth === 0 ? idx : branchIndex,
        ),
      );

  return {
    id: node.id,
    source: node,
    label: node.plainText,
    isVirtualRoot: false,
    depth,
    width,
    height,
    subtreeHeight: height,
    children: visibleChildren,
    branchIndex,
  };
}

function measureSubtree(node: InternalNode): number {
  if (node.children.length === 0) {
    node.subtreeHeight = node.height;
    return node.subtreeHeight;
  }
  let sum = 0;
  for (let i = 0; i < node.children.length; i++) {
    sum += measureSubtree(node.children[i]);
    if (i > 0) sum += V_GAP;
  }
  node.subtreeHeight = Math.max(node.height, sum);
  return node.subtreeHeight;
}

/** 幕布风格圆角折线连接器（水平出线 -> 圆角竖脊 -> 水平入线） */
function mubuElbowPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): string {
  const dy = y2 - y1;
  const dx = x2 - x1;
  if (Math.abs(dy) < 1.5) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const dirX = dx >= 0 ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;
  const midX = x1 + dx * 0.44;
  const r = Math.min(7, Math.abs(dy) / 2, Math.abs(midX - x1), Math.abs(x2 - midX));
  return [
    `M ${x1} ${y1}`,
    `L ${midX - dirX * r} ${y1}`,
    `Q ${midX} ${y1} ${midX} ${y1 + dirY * r}`,
    `L ${midX} ${y2 - dirY * r}`,
    `Q ${midX} ${y2} ${midX + dirX * r} ${y2}`,
    `L ${x2} ${y2}`,
  ].join(" ");
}

/**
 * 纯函数 O(N) 树布局引擎：
 * - `right`：经典向右逻辑结构图（默认，最适合嵌入混合文章阅读）
 * - `both`：经典双向思维导图（主干居中，一级分支左右均衡分布）
 */
export function layoutMindMap(
  roots: OutlineTreeNode[],
  mode: MindMapLayoutMode = "right",
  virtualRootLabel = "大纲主题",
): MindMapLayoutResult {
  if (roots.length === 0) {
    return {
      nodes: [],
      edges: [],
      width: 240,
      height: 120,
      minX: 0,
      minY: 0,
      maxX: 240,
      maxY: 120,
    };
  }

  let root: InternalNode;
  if (roots.length === 1) {
    root = buildInternalNode(roots[0], 0, 0);
  } else {
    const size = estimateTextSize(virtualRootLabel, 0, 0, false);
    root = {
      id: "__virtual_root__",
      source: null,
      label: virtualRootLabel,
      isVirtualRoot: true,
      depth: 0,
      width: size.width,
      height: size.height,
      subtreeHeight: size.height,
      children: roots.map((r, idx) => buildInternalNode(r, 1, idx)),
      branchIndex: 0,
    };
  }

  const positioned: PositionedNode[] = [];
  const edges: LayoutEdge[] = [];

  const placeSubtree = (
    node: InternalNode,
    parentId: string | null,
    parentAnchorX: number,
    parentAnchorY: number,
    x: number,
    centerY: number,
    side: "center" | "right" | "left",
  ) => {
    const topY = centerY - node.height / 2;
    positioned.push({
      id: node.id,
      node: node.source,
      label: node.label,
      isVirtualRoot: node.isVirtualRoot,
      side,
      x,
      y: topY,
      width: node.width,
      height: node.height,
      depth: node.depth,
      parentId,
      branchIndex: node.branchIndex,
    });

    const nodeAnchorY = node.depth >= 2 ? topY + node.height : centerY;

    if (parentId !== null) {
      const targetX = side === "left" ? x + node.width : x;
      edges.push({
        id: `${parentId}->${node.id}`,
        fromId: parentId,
        toId: node.id,
        path: mubuElbowPath(parentAnchorX, parentAnchorY, targetX, nodeAnchorY),
        branchIndex: node.branchIndex,
      });
    }

    if (node.children.length === 0) return;

    const totalChildrenHeight =
      node.children.reduce((s, c) => s + c.subtreeHeight, 0) +
      Math.max(0, node.children.length - 1) * V_GAP;

    let cursorY = centerY - totalChildrenHeight / 2;
    const anchorX = side === "left" ? x : x + node.width;

    for (const child of node.children) {
      let childCenterY = cursorY + child.subtreeHeight / 2;
      // 单一子节点且为下划线样式时，让子节点下划线与父锚点平齐，连线笔直无小折弯
      if (node.children.length === 1 && child.depth >= 2 && child.children.length === 0) {
        childCenterY = nodeAnchorY - child.height / 2;
      }
      const childX =
        side === "left" ? x - H_GAP - child.width : x + node.width + H_GAP;
      placeSubtree(
        child,
        node.id,
        anchorX,
        nodeAnchorY,
        childX,
        childCenterY,
        side === "center" ? "right" : side,
      );
      cursorY += child.subtreeHeight + V_GAP;
    }
  };

  if (mode === "right" || root.children.length <= 1) {
    measureSubtree(root);
    placeSubtree(root, null, 0, 0, 0, 0, "center");
  } else {
    // 双向均衡分布：按子树高度贪心分配到右/左两侧，视觉最平衡
    root.children.forEach((child) => measureSubtree(child));
    const rightChildren: InternalNode[] = [];
    const leftChildren: InternalNode[] = [];
    let rightH = 0;
    let leftH = 0;

    for (const child of root.children) {
      if (rightH <= leftH) {
        rightChildren.push(child);
        rightH += child.subtreeHeight + V_GAP;
      } else {
        leftChildren.push(child);
        leftH += child.subtreeHeight + V_GAP;
      }
    }

    // 放置居中根节点
    const rootX = -root.width / 2;
    const rootY = -root.height / 2;
    positioned.push({
      id: root.id,
      node: root.source,
      label: root.label,
      isVirtualRoot: root.isVirtualRoot,
      side: "center",
      x: rootX,
      y: rootY,
      width: root.width,
      height: root.height,
      depth: 0,
      parentId: null,
      branchIndex: 0,
    });

    const placeSide = (children: InternalNode[], side: "right" | "left") => {
      if (children.length === 0) return;
      const totalH =
        children.reduce((s, c) => s + c.subtreeHeight, 0) +
        Math.max(0, children.length - 1) * V_GAP;
      let cursorY = -totalH / 2;
      const anchorX = side === "right" ? rootX + root.width : rootX;

      for (const child of children) {
        const childCenterY = cursorY + child.subtreeHeight / 2;
        const childX =
          side === "right"
            ? rootX + root.width + H_GAP
            : rootX - H_GAP - child.width;
        placeSubtree(
          child,
          root.id,
          anchorX,
          0,
          childX,
          childCenterY,
          side,
        );
        cursorY += child.subtreeHeight + V_GAP;
      }
    };

    placeSide(rightChildren, "right");
    placeSide(leftChildren, "left");
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of positioned) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }

  // 平移坐标系，让所有坐标从 PADDING 起步，方便 SVG 和 HTML 对齐
  const shiftX = PADDING - minX;
  const shiftY = PADDING - minY;
  for (const n of positioned) {
    n.x += shiftX;
    n.y += shiftY;
  }
  const shiftedEdges = edges.map((e) => {
    const from = positioned.find((p) => p.id === e.fromId)!;
    const to = positioned.find((p) => p.id === e.toId)!;
    const x1 = to.side === "left" ? from.x : from.x + from.width;
    const y1 = from.depth >= 2 ? from.y + from.height : from.y + from.height / 2;
    const x2 = to.side === "left" ? to.x + to.width : to.x;
    const y2 = to.depth >= 2 ? to.y + to.height : to.y + to.height / 2;
    return {
      ...e,
      path: mubuElbowPath(x1, y1, x2, y2),
    };
  });

  const width = Math.ceil(maxX - minX + PADDING * 2);
  const height = Math.ceil(maxY - minY + PADDING * 2);

  return {
    nodes: positioned,
    edges: shiftedEdges,
    width,
    height,
    minX: 0,
    minY: 0,
    maxX: width,
    maxY: height,
  };
}
