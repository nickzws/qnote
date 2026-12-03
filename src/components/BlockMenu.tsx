import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { Check, ChevronRight, GripVertical, Plus } from "lucide-react";
import {
  computeAutoScrollDelta,
  computeBlockDropTarget,
  resolveTargetIndex,
  type DropCalculation,
} from "../blockDrag";
import {
  moveBlockByIndex,
  moveBlockToEdge,
  moveCurrentBlock,
  moveListItemByIndex,
} from "../moveBlock";
import {
  autoFitTableAtPos,
  distributeTableColumnsEvenly,
  resetTableColumnWidthsAtPos,
  setTableAllAlign,
} from "../tableOperations";
import {
  BLOCK_TEXT_COLOR_SWATCHES,
  INLINE_FONT_SIZE_OPTIONS,
} from "../typography";

const HANDLE_HEIGHT = 26;
const DRAG_THRESHOLD_PX = 4;

function createDragGhostClone(sourceEl: HTMLElement): HTMLElement {
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.classList.remove("qj-block-dragging-source", "qj-block-just-dropped");
  clone.removeAttribute("id");
  clone.removeAttribute("contenteditable");
  clone.style.margin = "0";
  clone.style.opacity = "1";
  clone.style.pointerEvents = "none";
  for (const el of Array.from(clone.querySelectorAll("*"))) {
    el.removeAttribute("id");
    el.removeAttribute("contenteditable");
    if (
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLButtonElement ||
      el instanceof HTMLSelectElement
    ) {
      el.disabled = true;
      el.tabIndex = -1;
    }
  }
  return clone;
}

type FormatItem = {
  id: string;
  label: string;
  active: (type: string, level?: number) => boolean;
};
const FORMAT_ITEMS: FormatItem[] = [
  { id: "h1", label: "标题", active: (t, l) => t === "heading" && l === 1 },
  { id: "h2", label: "副标题", active: (t, l) => t === "heading" && l === 2 },
  { id: "h3", label: "中标题", active: (t, l) => t === "heading" && l === 3 },
  { id: "h4", label: "小标题", active: (t, l) => t === "heading" && l === 4 },
  { id: "paragraph", label: "正文", active: (t) => t === "paragraph" },
  { id: "list", label: "无序列表", active: (t) => t === "bulletList" },
  { id: "ordered-list", label: "编号列表", active: (t) => t === "orderedList" },
  { id: "task-list", label: "任务清单", active: (t) => t === "taskList" },
  { id: "outline-list", label: "大纲笔记", active: (t) => t === "outlineList" },
  { id: "code", label: "代码块", active: (t) => t === "codeBlock" },
  { id: "quote", label: "引用", active: (t) => t === "blockquote" },
  { id: "toggle", label: "折叠块", active: (t) => t === "toggleBlock" },
  { id: "qa", label: "问答块", active: (t) => t === "qaBlock" },
];

function FormatCheck({ active }: { active: boolean }) {
  return (
    <span className="qj-format-check" aria-hidden="true">
      {active ? <Check size={13} strokeWidth={2.4} /> : null}
    </span>
  );
}

type ListItemTarget = {
  index: number;
  pos: number;
  size: number;
  count: number;
};

type HoveredBlock = {
  index: number;
  pos: number;
  size: number;
  top: number;
  left: number;
  height: number;
  handleTop: number;
  el?: HTMLElement;
  item?: ListItemTarget;
  listEl?: HTMLElement;
};

type DragVisualState = {
  fromIndex: number;
  dropIndex: number;
  indicatorTop: number;
  indicatorLeft: number;
  indicatorWidth: number;
  isNoOp: boolean;
  ghostWidth: number;
  initialX: number;
  initialY: number;
};

export function BlockControls({
  editor,
  containerRef,
  editable,
  onOpenInsertMenu,
  onSinkBlock,
  onAnnotateBlock,
}: {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
  editable: boolean;
  onOpenInsertMenu?: (
    pos: number,
    coords: { top: number; left: number },
  ) => void;
  onSinkBlock?: (pos: number) => void;
  onAnnotateBlock?: (pos: number) => void;
}) {
  const [hovered, setHovered] = useState<HoveredBlock | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<HoveredBlock | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [formatSubOpen, setFormatSubOpen] = useState(false);
  const [tableSubOpen, setTableSubOpen] = useState(false);
  const [dragState, setDragState] = useState<DragVisualState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dragMovedRef = useRef(false);
  const isDraggingRef = useRef(false);
  const ghostElRef = useRef<HTMLDivElement | null>(null);
  const ghostCloneRef = useRef<HTMLElement | null>(null);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const handleHoveredRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScrollingRef = useRef(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastMouseRef = useRef<{
    clientY: number;
    target: EventTarget | null;
  } | null>(null);

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
    };
  }, []);

  const safeNodeAt = (pos: number) => {
    if (!editor || editor.isDestroyed) return null;
    const size = editor.state?.doc?.content?.size ?? 0;
    if (pos < 0 || pos >= size) return null;
    try {
      return editor.state.doc.nodeAt(pos);
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (!editable) {
      setHovered(null);
      setSelectedBlock(null);
      setMenuOpen(false);
      setFormatSubOpen(false);
    }
  }, [editable]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const onDocUpdate = () => {
      const size = editor.state?.doc?.content?.size ?? 0;
      setHovered((prev) => (prev && prev.pos >= size ? null : prev));
      setSelectedBlock((prev) => (prev && prev.pos >= size ? null : prev));
    };
    editor.on("update", onDocUpdate);
    return () => {
      editor.off("update", onDocUpdate);
    };
  }, [editor]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !editable || !editor || editor.isDestroyed) return;

    const clearHideTimer = () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const isTextLikeBlock = (el: HTMLElement) => {
      const tag = el.tagName;
      return (
        tag === "P" ||
        tag === "H1" ||
        tag === "H2" ||
        tag === "H3" ||
        tag === "H4" ||
        tag === "H5" ||
        tag === "H6" ||
        tag === "BLOCKQUOTE"
      );
    };

    const buildBlock = (
      index: number,
      el: HTMLElement,
      containerRect: DOMRect,
    ): HoveredBlock | null => {
      const doc = editor.state.doc;
      if (index < 0 || index >= doc.childCount) return null;
      let pos = 0;
      for (let i = 0; i < index; i++) {
        pos += doc.child(i).nodeSize;
      }
      const rect = el.getBoundingClientRect();
      const top = rect.top - containerRect.top;
      const handleTop = isTextLikeBlock(el)
        ? handleTopForFirstLine(el, containerRect)
        : top + 4;
      return {
        index,
        pos,
        size: doc.child(index).nodeSize,
        top,
        left: rect.left - containerRect.left,
        height: rect.height,
        handleTop,
        el,
      };
    };

    const isListElement = (el: HTMLElement) =>
      el.tagName === "OL" || el.tagName === "UL";

    const directListItems = (listEl: HTMLElement): HTMLElement[] =>
      Array.from(listEl.children).filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && child.tagName === "LI",
      );

    // 手柄与列表项第一行文字垂直居中
    const handleTopForFirstLine = (el: HTMLElement, containerRect: DOMRect) => {
      try {
        const range = document.createRange();
        range.selectNodeContents(el);
        const rects = Array.from(range.getClientRects()).filter(
          (rect) => rect.height > 0,
        );
        if (rects.length) {
          const first = rects[0];
          return (
            first.top - containerRect.top + (first.height - HANDLE_HEIGHT) / 2
          );
        }
      } catch {
        /* fall through to element rect */
      }
      const rect = el.getBoundingClientRect();
      return (
        rect.top -
        containerRect.top +
        Math.max(0, (rect.height - HANDLE_HEIGHT) / 2)
      );
    };

    const withListItem = (
      block: HoveredBlock,
      listEl: HTMLElement,
      li: HTMLElement,
      containerRect: DOMRect,
    ): HoveredBlock => {
      const listNode = safeNodeAt(block.pos);
      const itemIndex = directListItems(listEl).indexOf(li);
      if (!listNode || itemIndex < 0 || itemIndex >= listNode.childCount) {
        return block;
      }
      let pos = block.pos + 1;
      for (let i = 0; i < itemIndex; i++) {
        pos += listNode.child(i).nodeSize;
      }
      const itemNode = listNode.child(itemIndex);
      const liRect = li.getBoundingClientRect();
      return {
        ...block,
        top: liRect.top - containerRect.top,
        height: liRect.height,
        handleTop: handleTopForFirstLine(li, containerRect),
        el: li,
        item: {
          index: itemIndex,
          pos,
          size: itemNode.nodeSize,
          count: listNode.childCount,
        },
        listEl,
      };
    };

    const pickListItemAtY = (
      listEl: HTMLElement,
      clientY: number,
    ): HTMLElement | null => {
      const items = directListItems(listEl);
      if (!items.length) return null;
      for (const item of items) {
        const rect = item.getBoundingClientRect();
        if (clientY >= rect.top && clientY <= rect.bottom) return item;
      }
      let nearest: HTMLElement | null = null;
      let best = Infinity;
      for (const item of items) {
        const rect = item.getBoundingClientRect();
        const distance =
          clientY < rect.top ? rect.top - clientY : clientY - rect.bottom;
        if (distance < best) {
          best = distance;
          nearest = item;
        }
      }
      return nearest;
    };

    const findBlockAt = (
      clientY: number,
      target: EventTarget | null,
    ): HoveredBlock | null => {
      if (!editor || editor.isDestroyed) return null;
      const prose = container.querySelector(".ProseMirror");
      if (!prose) return null;
      const children = prose.children;
      const count = Math.min(children.length, editor.state.doc.childCount);
      if (count === 0) return null;
      const containerRect = container.getBoundingClientRect();

      // Fast O(1) path: direct DOM ancestor inside .ProseMirror
      if (target instanceof HTMLElement && prose.contains(target)) {
        let el: HTMLElement | null = target;
        while (el && el.parentElement !== prose) {
          el = el.parentElement;
        }
        if (el) {
          const index = Array.prototype.indexOf.call(children, el);
          if (index >= 0 && index < count) {
            const block = buildBlock(index, el, containerRect);
            if (block && isListElement(el)) {
              const li = target.closest("li");
              if (li && el.contains(li)) {
                const direct = directListItems(el).find((item) =>
                  item.contains(li),
                );
                if (direct) {
                  return withListItem(block, el, direct, containerRect);
                }
              }
            }
            return block;
          }
        }
      }

      // Fallback O(log N) binary search when pointer is in the gutter margin
      let lo = 0;
      let hi = count - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const el = children[mid] as HTMLElement;
        const rect = el.getBoundingClientRect();
        if (clientY < rect.top - 6) {
          hi = mid - 1;
        } else if (clientY > rect.bottom + 6) {
          lo = mid + 1;
        } else {
          const block = buildBlock(mid, el, containerRect);
          if (!block) return null;
          if (isListElement(el)) {
            const li = pickListItemAtY(el, clientY);
            if (li) return withListItem(block, el, li, containerRect);
          }
          return block;
        }
      }
      return null;
    };

    const scrollParent = container.closest(".document") as HTMLElement | null;
    const hoverRoot = scrollParent ?? container;
    const onScroll = () => {
      if (isDraggingRef.current) return;
      isScrollingRef.current = true;
      if (!menuOpen) setHovered(null);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        isScrollingRef.current = false;
      }, 140);
    };

    const scheduleHide = () => {
      if (menuOpen || isDraggingRef.current || handleHoveredRef.current) return;
      if (hideTimerRef.current) return;
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        if (!handleHoveredRef.current && !menuOpen && !isDraggingRef.current) {
          setHovered(null);
        }
      }, 180);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (menuOpen || isScrollingRef.current || isDraggingRef.current) return;
      if (handleHoveredRef.current) {
        clearHideTimer();
        return;
      }
      const containerRect = container.getBoundingClientRect();
      const inEditorBand =
        e.clientX >= containerRect.left - 56 &&
        e.clientX <= containerRect.right + 16 &&
        e.clientY >= containerRect.top - 12 &&
        e.clientY <= containerRect.bottom + 12;
      if (!inEditorBand) {
        scheduleHide();
        return;
      }
      clearHideTimer();
      lastMouseRef.current = { clientY: e.clientY, target: e.target };
      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        if (
          menuOpen ||
          isScrollingRef.current ||
          handleHoveredRef.current ||
          isDraggingRef.current
        )
          return;
        const last = lastMouseRef.current;
        if (!last) return;
        const block = findBlockAt(last.clientY, last.target);
        if (block) {
          setHovered((prev) =>
            prev &&
            prev.index === block.index &&
            prev.pos === block.pos &&
            prev.item?.index === block.item?.index &&
            Math.abs(prev.top - block.top) < 1
              ? prev
              : block,
          );
        }
      });
    };
    const onMouseLeave = () => {
      if (menuOpen || isDraggingRef.current) return;
      scheduleHide();
    };

    hoverRoot.addEventListener("mousemove", onMouseMove, { passive: true });
    hoverRoot.addEventListener("mouseleave", onMouseLeave);
    scrollParent?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearHideTimer();
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      hoverRoot.removeEventListener("mousemove", onMouseMove);
      hoverRoot.removeEventListener("mouseleave", onMouseLeave);
      scrollParent?.removeEventListener("scroll", onScroll);
    };
  }, [containerRef, editor, editable, menuOpen]);

  useEffect(() => {
    if (!menuOpen && !selectedBlock) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) return;
      setMenuOpen(false);
      setFormatSubOpen(false);
      setSelectedBlock(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        setFormatSubOpen(false);
        setSelectedBlock(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen, selectedBlock]);

  const active = selectedBlock ?? hovered;
  if (!editable || (!active && !dragState) || !editor || editor.isDestroyed)
    return null;

  const focusBlock = (block: HoveredBlock) => {
    try {
      const size = editor.state.doc.content.size;
      const base = block.item ? block.item.pos + 2 : block.pos + 1;
      const inside = Math.max(0, Math.min(base, size));
      editor.chain().focus().setTextSelection(inside).run();
    } catch {
      /* ignore stale pos */
    }
  };

  const closeAll = () => {
    setMenuOpen(false);
    setFormatSubOpen(false);
    setSelectedBlock(null);
  };

  // 悬停在有序/无序列表项上时，手柄只作用于该项；其它块仍作用于整个顶层块
  const activeNode = () =>
    active ? safeNodeAt(active.item ? active.item.pos : active.pos) : null;
  const activeStart = () =>
    active ? (active.item ? active.item.pos : active.pos) : 0;

  const deleteActive = () => {
    if (!active) return;
    const node = activeNode();
    if (!node) return;
    if (active.item) {
      const from = active.item.count <= 1 ? active.pos : active.item.pos;
      const to =
        active.item.count <= 1
          ? active.pos + active.size
          : active.item.pos + node.nodeSize;
      editor.chain().focus().deleteRange({ from, to }).run();
    } else {
      editor
        .chain()
        .focus()
        .deleteRange({ from: active.pos, to: active.pos + node.nodeSize })
        .run();
    }
  };

  const copyBlock = () => {
    const node = activeNode();
    if (node && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(node.textContent).catch(() => {});
    }
    closeAll();
  };

  const cutBlock = () => {
    const node = activeNode();
    if (!node) return closeAll();
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(node.textContent).catch(() => {});
    }
    deleteActive();
    closeAll();
  };

  const duplicateBlock = () => {
    const node = activeNode();
    if (!node) return closeAll();
    editor
      .chain()
      .focus()
      .insertContentAt(activeStart() + node.nodeSize, node.toJSON())
      .run();
    closeAll();
  };

  const pasteAfterBlock = async () => {
    if (!active) return closeAll();
    try {
      const clip = await navigator.clipboard?.readText();
      const node = activeNode();
      if (clip && node) {
        editor
          .chain()
          .focus()
          .insertContentAt(
            activeStart() + node.nodeSize,
            active.item
              ? {
                  type: node.type.name,
                  ...(node.type.name === "taskItem"
                    ? { attrs: { checked: false } }
                    : {}),
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: clip }],
                    },
                  ],
                }
              : {
                  type: "paragraph",
                  content: [{ type: "text", text: clip }],
                },
          )
          .run();
      }
    } catch {
      /* Clipboard read may be unavailable in restricted contexts. */
    }
    closeAll();
  };

  const moveActiveBlock = (kind: "up" | "down" | "top" | "bottom") => {
    const target = selectedBlock ?? active;
    if (!target) return closeAll();
    if (target.item) {
      const count = target.item.count;
      const from = target.item.index;
      const to =
        kind === "top"
          ? 0
          : kind === "bottom"
            ? count - 1
            : Math.max(0, Math.min(count - 1, from + (kind === "up" ? -1 : 1)));
      if (to !== from) moveListItemByIndex(editor, target.pos, from, to);
      closeAll();
      return;
    }
    focusBlock(target);
    if (kind === "up") moveCurrentBlock(editor, -1);
    else if (kind === "down") moveCurrentBlock(editor, 1);
    else moveBlockToEdge(editor, kind);
    closeAll();
  };

  const selectHoveredBlockContent = (): boolean => {
    if (!active) return false;
    const node = activeNode();
    if (!node || node.nodeSize <= 2) return false;
    const basePos = active.item ? active.item.pos : active.pos;
    const from = Math.min(basePos + 1, editor.state.doc.content.size);
    const to = Math.max(from, Math.min(basePos + node.nodeSize - 1, editor.state.doc.content.size));
    editor.chain().focus().setTextSelection({ from, to }).run();
    return true;
  };

  const applyFormat = (kind: string) => {
    if (!active) return closeAll();
    focusBlock(active);
    const chain = editor.chain().focus();
    if (kind === "clear") chain.clearNodes().unsetAllMarks().run();
    else if (kind === "h1") chain.setHeading({ level: 1 }).run();
    else if (kind === "h2") chain.setHeading({ level: 2 }).run();
    else if (kind === "h3") chain.setHeading({ level: 3 }).run();
    else if (kind === "h4") chain.setHeading({ level: 4 }).run();
    else if (kind === "paragraph") chain.setParagraph().run();
    else if (kind === "list") chain.toggleBulletList().run();
    else if (kind === "ordered-list") chain.toggleOrderedList().run();
    else if (kind === "task-list") chain.toggleTaskList().run();
    else if (kind === "outline-list") chain.toggleOutlineList().run();
    else if (kind === "code") chain.toggleCodeBlock().run();
    else if (kind === "quote") chain.toggleBlockquote().run();
    else if (kind === "toggle") {
      const node = activeNode();
      const t = node ? node.textContent.trim() : "";
      if (node) {
        const from = active.item ? active.item.pos + 1 : active.pos;
        const to = active.item
          ? active.item.pos + node.nodeSize - 1
          : active.pos + node.nodeSize;
        editor
          .chain()
          .focus()
          .insertContentAt(
            { from, to },
            {
              type: "toggleBlock",
              attrs: { collapsed: false },
              // 标题就是首段：原块文字直接变成折叠块的标题
              content: [
                t
                  ? { type: "paragraph", content: [{ type: "text", text: t }] }
                  : { type: "paragraph" },
              ],
            },
          )
          .run();
      }
    } else if (kind === "qa") {
      const node = activeNode();
      const q = node ? node.textContent.trim() : "";
      if (node) {
        const from = active.item ? active.item.pos + 1 : active.pos;
        const to = active.item
          ? active.item.pos + node.nodeSize - 1
          : active.pos + node.nodeSize;
        // 问答块内不允许再嵌套问答：若当前块在问答内部，则把新问答插入到外层问答之后
        const $pos = editor.state.doc.resolve(
          Math.min(editor.state.doc.content.size, Math.max(0, from)),
        );
        let outerQaEnd = -1;
        for (let d = $pos.depth; d >= 1; d -= 1) {
          if ($pos.node(d).type.name === "qaBlock") {
            outerQaEnd = $pos.after(d);
            break;
          }
        }
        if (outerQaEnd >= 0) {
          editor
            .chain()
            .focus()
            .insertContentAt(outerQaEnd, {
              type: "qaBlock",
              attrs: { question: q, collapsed: false },
              content: [{ type: "paragraph" }],
            })
            .run();
        } else {
          editor
            .chain()
            .focus()
            .insertContentAt(
              { from, to },
              {
                type: "qaBlock",
                attrs: { question: q, collapsed: false },
                content: [{ type: "paragraph" }],
              },
            )
            .run();
        }
      }
    }
    closeAll();
  };

  const deleteBlock = () => {
    if (!activeNode()) return closeAll();
    deleteActive();
    closeAll();
  };

  const currentNode = active
    ? safeNodeAt(active.item ? active.item.pos : active.pos)
    : null;
  if (!currentNode && !dragState) return null;
  const innerNode = active?.item && currentNode ? currentNode.firstChild : null;
  const currentType = innerNode
    ? innerNode.type.name
    : (currentNode?.type.name ?? "paragraph");
  const currentLevel = innerNode
    ? innerNode.attrs?.level
    : currentNode?.attrs?.level;
  const isEmptyParagraph =
    Boolean(active) &&
    !active?.item &&
    currentType === "paragraph" &&
    (currentNode?.content.size ?? 0) === 0;

  const onHandleEnter = () => {
    handleHoveredRef.current = true;
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };
  const onHandleLeave = () => {
    handleHoveredRef.current = false;
    if (!menuOpen && !isDraggingRef.current) {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        if (!handleHoveredRef.current && !menuOpen && !isDraggingRef.current) {
          setHovered(null);
        }
      }, 180);
    }
  };

  const computeSafeHandleLeft = (blockLeft: number) => {
    const ideal = blockLeft - 32;
    const container = containerRef.current;
    if (!container) return ideal;
    const clipParent = container.closest(".document") as HTMLElement | null;
    if (!clipParent) return ideal;
    const containerLeft = container.getBoundingClientRect().left;
    const clipLeft = clipParent.getBoundingClientRect().left;
    const minLeft = clipLeft - containerLeft + 4;
    return Math.max(ideal, minLeft);
  };
  const safeHandleLeft = active ? computeSafeHandleLeft(active.left) : 0;

  const renderGhostContent = (host: HTMLDivElement | null) => {
    if (!host || !ghostCloneRef.current) return;
    if (host.firstChild !== ghostCloneRef.current) {
      host.replaceChildren(ghostCloneRef.current);
    }
  };

  return (
    <>
      {selectedBlock && !dragState && (
        <div
          className="qj-block-selection-bg"
          aria-hidden="true"
          style={{
            top: selectedBlock.top - 5,
            left: selectedBlock.left - 8,
            height: selectedBlock.height + 10,
            right: -8,
          }}
        />
      )}
      {active && !dragState && (
        isEmptyParagraph && onOpenInsertMenu && !menuOpen && !selectedBlock ? (
          <button
            type="button"
            className="qj-block-handle qj-block-add-btn"
            style={{ top: active.handleTop, left: safeHandleLeft }}
            aria-label="插入内容块"
            title="插入内容块：点击在当前空行插入标题、列表、表格、问答块等"
            onMouseEnter={onHandleEnter}
            onMouseLeave={onHandleLeave}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onClick={(e) => {
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const menuH = 300;
              const spaceBelow = window.innerHeight - rect.bottom;
              const top =
                spaceBelow >= menuH + 16
                  ? rect.bottom + 6
                  : Math.max(16, rect.top - menuH - 6);
              const left = Math.max(
                16,
                Math.min(window.innerWidth - 260, rect.right + 8),
              );
              onOpenInsertMenu(active.pos, { top, left });
            }}
          >
            <Plus size={18} strokeWidth={2.2} />
          </button>
        ) : (
          <button
            type="button"
            className={"qj-block-handle " + (selectedBlock ? "selected" : "")}
            style={{ top: active.handleTop, left: safeHandleLeft }}
            aria-label="块操作手柄"
            title="块操作菜单：按住拖动调整顺序，或点击转换格式、加备注、删除"
            onMouseEnter={onHandleEnter}
            onMouseLeave={onHandleLeave}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              const container = containerRef.current;
              if (!container) return;

              const startX = e.clientX;
              const startY = e.clientY;
              const fromIndex = active.index;
              const fromItem = active.item?.index ?? null;
              const listEl = active.listEl ?? null;
              const listPos = active.pos;
              const sourceIndex = fromItem !== null ? fromItem : fromIndex;
              const scrollParent = container.closest(
                ".document",
              ) as HTMLElement | null;

              const getSiblings = (): HTMLElement[] => {
                if (fromItem !== null && listEl) {
                  return Array.from(listEl.children).filter(
                    (child): child is HTMLElement =>
                      child instanceof HTMLElement && child.tagName === "LI",
                  );
                }
                const prose = container.querySelector(".ProseMirror");
                if (!prose) return [];
                return Array.from(prose.children).filter(
                  (child): child is HTMLElement => child instanceof HTMLElement,
                );
              };

              const sourceEl = active.el ?? getSiblings()[sourceIndex] ?? null;
              dragMovedRef.current = false;

              let cleanedUp = false;
              let lastDrop: DropCalculation | null = null;
              let pointerX = startX;
              let pointerY = startY;
              let ghostWidth = 360;
              let autoScrollRaf: number | null = null;

              const computeGhostCoords = (cx: number, cy: number) => {
                const maxLeft = Math.max(12, window.innerWidth - ghostWidth - 12);
                const x = Math.max(12, Math.min(maxLeft, cx - 18));
                const y = Math.max(8, Math.min(window.innerHeight - 36, cy - 18));
                return { x, y };
              };

              const positionGhost = (cx: number, cy: number) => {
                const ghostEl = ghostElRef.current;
                if (!ghostEl) return;
                const { x, y } = computeGhostCoords(cx, cy);
                ghostEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
              };

              const computeDropAt = (clientY: number): DropCalculation | null => {
                const siblings = getSiblings();
                if (!siblings.length) return null;
                const containerRect = container.getBoundingClientRect();
                const rects = siblings.map((el) => el.getBoundingClientRect());
                return computeBlockDropTarget(
                  rects,
                  containerRect,
                  clientY,
                  sourceIndex,
                );
              };

              const syncDropState = (drop: DropCalculation) => {
                const changed =
                  !lastDrop ||
                  lastDrop.dropIndex !== drop.dropIndex ||
                  lastDrop.isNoOp !== drop.isNoOp ||
                  Math.abs(lastDrop.indicatorTop - drop.indicatorTop) >= 0.5 ||
                  Math.abs(lastDrop.indicatorLeft - drop.indicatorLeft) >= 0.5 ||
                  Math.abs(lastDrop.indicatorWidth - drop.indicatorWidth) >= 0.5;
                if (!changed) return;
                lastDrop = drop;
                const { x, y } = computeGhostCoords(pointerX, pointerY);
                setDragState({
                  fromIndex: sourceIndex,
                  dropIndex: drop.dropIndex,
                  indicatorTop: drop.indicatorTop,
                  indicatorLeft: drop.indicatorLeft,
                  indicatorWidth: drop.indicatorWidth,
                  isNoOp: drop.isNoOp,
                  ghostWidth,
                  initialX: x,
                  initialY: y,
                });
              };

              const tickAutoScroll = () => {
                if (!isDraggingRef.current || cleanedUp) {
                  autoScrollRaf = null;
                  return;
                }
                positionGhost(pointerX, pointerY);
                if (scrollParent) {
                  const rect = scrollParent.getBoundingClientRect();
                  const delta = computeAutoScrollDelta(
                    pointerY,
                    rect.top,
                    rect.bottom,
                  );
                  if (delta !== 0) {
                    const prevScrollTop = scrollParent.scrollTop;
                    scrollParent.scrollTop += delta;
                    if (scrollParent.scrollTop !== prevScrollTop) {
                      const drop = computeDropAt(pointerY);
                      if (drop) syncDropState(drop);
                    }
                  }
                }
                autoScrollRaf = requestAnimationFrame(tickAutoScroll);
              };

              const flashLandedBlock = (targetIndex: number) => {
                requestAnimationFrame(() => {
                  let landedEl: HTMLElement | null = null;
                  if (fromItem !== null) {
                    const prose = container.querySelector(".ProseMirror");
                    const currentList = prose?.children[fromIndex] as
                      | HTMLElement
                      | undefined;
                    if (currentList) {
                      const items = Array.from(currentList.children).filter(
                        (child): child is HTMLElement =>
                          child instanceof HTMLElement &&
                          child.tagName === "LI",
                      );
                      landedEl = items[targetIndex] ?? null;
                    }
                  } else {
                    const prose = container.querySelector(".ProseMirror");
                    const child = prose?.children[targetIndex];
                    landedEl = child instanceof HTMLElement ? child : null;
                  }
                  if (!landedEl) return;
                  landedEl.classList.remove("qj-block-just-dropped");
                  // Force reflow so rapid consecutive drops replay the settle animation
                  void landedEl.offsetWidth;
                  landedEl.classList.add("qj-block-just-dropped");
                  setTimeout(() => {
                    landedEl?.classList.remove("qj-block-just-dropped");
                  }, 480);
                });
              };

              const finishDrag = (commit: boolean, finalY?: number) => {
                if (cleanedUp) return;
                cleanedUp = true;
                activeDragCleanupRef.current = null;
                if (autoScrollRaf !== null) {
                  cancelAnimationFrame(autoScrollRaf);
                  autoScrollRaf = null;
                }
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
                window.removeEventListener("keydown", onKeyDown, true);
                window.removeEventListener("blur", onBlur);
                document.body.classList.remove("qj-is-dragging-block");
                sourceEl?.classList.remove("qj-block-dragging-source");

                const wasDragging = isDraggingRef.current;
                isDraggingRef.current = false;
                ghostCloneRef.current = null;

                if (wasDragging) {
                  if (commit) {
                    const drop = computeDropAt(finalY ?? pointerY);
                    if (drop && !drop.isNoOp) {
                      const targetIndex = resolveTargetIndex(
                        sourceIndex,
                        drop.dropIndex,
                      );
                      if (targetIndex !== sourceIndex) {
                        const moved =
                          fromItem !== null
                            ? moveListItemByIndex(
                                editor,
                                listPos,
                                fromItem,
                                targetIndex,
                              )
                            : moveBlockByIndex(editor, fromIndex, targetIndex);
                        if (moved) {
                          flashLandedBlock(targetIndex);
                        }
                      }
                    }
                  }
                  setDragState(null);
                  setSelectedBlock(null);
                  setHovered(null);
                }
              };

              const startDrag = (ev: MouseEvent) => {
                dragMovedRef.current = true;
                isDraggingRef.current = true;
                setMenuOpen(false);
                setFormatSubOpen(false);
                setSelectedBlock(null);
                document.body.classList.add("qj-is-dragging-block");

                if (sourceEl) {
                  const sourceRect = sourceEl.getBoundingClientRect();
                  ghostWidth = Math.max(
                    180,
                    Math.min(540, Math.round(sourceRect.width + 44)),
                  );
                  ghostCloneRef.current = createDragGhostClone(sourceEl);
                  sourceEl.classList.add("qj-block-dragging-source");
                }

                pointerX = ev.clientX;
                pointerY = ev.clientY;
                const drop = computeDropAt(ev.clientY);
                if (drop) {
                  syncDropState(drop);
                }
                autoScrollRaf = requestAnimationFrame(tickAutoScroll);
              };

              const onMove = (ev: MouseEvent) => {
                pointerX = ev.clientX;
                pointerY = ev.clientY;
                if (!isDraggingRef.current) {
                  if (
                    Math.hypot(ev.clientX - startX, ev.clientY - startY) <
                    DRAG_THRESHOLD_PX
                  ) {
                    return;
                  }
                  startDrag(ev);
                  return;
                }
                if (ev.buttons === 0) {
                  finishDrag(true, ev.clientY);
                  return;
                }
                positionGhost(ev.clientX, ev.clientY);
                const drop = computeDropAt(ev.clientY);
                if (drop) {
                  syncDropState(drop);
                }
              };

              const onUp = (ev: MouseEvent) => {
                finishDrag(true, ev.clientY);
              };

              const onKeyDown = (ev: KeyboardEvent) => {
                if (ev.key === "Escape" && isDraggingRef.current) {
                  ev.preventDefault();
                  ev.stopPropagation();
                  finishDrag(false);
                }
              };

              const onBlur = () => {
                if (isDraggingRef.current) {
                  finishDrag(false);
                }
              };

              activeDragCleanupRef.current = () => finishDrag(false);
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
              window.addEventListener("keydown", onKeyDown, true);
              window.addEventListener("blur", onBlur);
            }}
            onClick={() => {
              if (dragMovedRef.current) {
                dragMovedRef.current = false;
                return;
              }
              const targetPos = active.item ? active.item.pos : active.pos;
              const targetNode = editor.state.doc.nodeAt(targetPos);
              // 单击块手柄：立刻选中整块文本并聚焦编辑器，让划选工具栏（标黄/下划线/胶带/撕掉胶带）立即浮出
              if (targetNode && targetNode.content.size > 0) {
                const from = targetPos + 1;
                const to = targetPos + targetNode.nodeSize - 1;
                if (to > from) {
                  editor
                    .chain()
                    .focus()
                    .setTextSelection({ from, to })
                    .run();
                }
              }
              const alreadySelected =
                selectedBlock &&
                (selectedBlock.item ? selectedBlock.item.pos : selectedBlock.pos) ===
                  targetPos;
              setSelectedBlock(active);
              // 第一次点块手柄直接选中整块并弹出上方工具栏；再点一次或右键打开完整块菜单
              setMenuOpen(Boolean(alreadySelected) ? !menuOpen : false);
              setFormatSubOpen(false);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setSelectedBlock(active);
              setMenuOpen(true);
              setFormatSubOpen(false);
            }}
          >
            <GripVertical size={20} />
          </button>
        )
      )}

      {dragState && (
        <div
          className={
            "qj-block-drop-indicator" + (dragState.isNoOp ? " is-noop" : "")
          }
          style={{
            left: dragState.indicatorLeft,
            width: dragState.indicatorWidth,
            transform: `translate3d(0, ${dragState.indicatorTop}px, 0)`,
          }}
          aria-hidden="true"
        />
      )}

      {dragState &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={ghostElRef}
            className="qj-block-drag-ghost"
            style={{
              width: dragState.ghostWidth,
              transform: `translate3d(${dragState.initialX}px, ${dragState.initialY}px, 0)`,
            }}
            aria-hidden="true"
          >
            <span className="qj-block-drag-ghost-grip">
              <GripVertical size={15} />
            </span>
            <div
              ref={renderGhostContent}
              className="qj-block-drag-ghost-content"
            />
          </div>,
          document.body,
        )}

      {menuOpen && selectedBlock && (
        <BlockMenuViewportClamp
          menuRef={menuRef}
          baseTop={selectedBlock.top + 28}
          baseLeft={Math.max(0, selectedBlock.left)}
        />
      )}
      {menuOpen && selectedBlock && (
        <div
          ref={menuRef}
          className="qj-block-menu-wrap"
          style={{
            top: selectedBlock.top + 28,
            left: Math.max(0, selectedBlock.left),
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="qj-context-menu" role="menu" aria-label="块操作菜单">
            {onAnnotateBlock && active && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetPos = active.item ? active.item.pos : active.pos;
                  onAnnotateBlock(targetPos);
                  closeAll();
                }}
              >
                添加备注
              </button>
            )}
            <button type="button" role="menuitem" onClick={copyBlock}>
              复制
            </button>
            <button type="button" role="menuitem" onClick={cutBlock}>
              剪切
            </button>
            <button type="button" role="menuitem" onClick={duplicateBlock}>
              创建副本
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => void pasteAfterBlock()}
            >
              粘贴
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => moveActiveBlock("up")}
            >
              向上移动
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => moveActiveBlock("down")}
            >
              向下移动
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => moveActiveBlock("top")}
            >
              移动到顶部
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => moveActiveBlock("bottom")}
            >
              移动到底部
            </button>
            {currentType === "table" && (
              <button
                type="button"
                role="menuitem"
                className={tableSubOpen ? "active" : ""}
                onMouseEnter={() => {
                  setTableSubOpen(true);
                  setFormatSubOpen(false);
                }}
                onClick={() => {
                  setTableSubOpen(!tableSubOpen);
                  setFormatSubOpen(false);
                }}
              >
                <span>表格设置</span>
                <ChevronRight size={14} />
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className={formatSubOpen ? "active" : ""}
              onMouseEnter={() => {
                setFormatSubOpen(true);
                setTableSubOpen(false);
              }}
              onClick={() => {
                setFormatSubOpen(!formatSubOpen);
                setTableSubOpen(false);
              }}
            >
              <span>格式</span>
              <ChevronRight size={14} />
            </button>
            {onSinkBlock && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetPos = selectedBlock.pos;
                  setMenuOpen(false);
                  setFormatSubOpen(false);
                  onSinkBlock(targetPos);
                }}
              >
                下沉为子页
              </button>
            )}
            {Boolean(
              editor.schema.marks.highlight ||
                editor.schema.marks.underline ||
                editor.schema.marks.memoryTape,
            ) && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetPos = selectedBlock.item
                    ? selectedBlock.item.pos
                    : selectedBlock.pos;
                  const node = editor.state.doc.nodeAt(targetPos);
                  if (node) {
                    const from = targetPos;
                    const to = targetPos + node.nodeSize;
                    const { tr, schema } = editor.state;
                    if (schema.marks.highlight) {
                      tr.removeMark(from, to, schema.marks.highlight);
                    }
                    if (schema.marks.underline) {
                      tr.removeMark(from, to, schema.marks.underline);
                    }
                    if (schema.marks.memoryTape) {
                      tr.removeMark(from, to, schema.marks.memoryTape);
                    }
                    editor.view.dispatch(tr);
                  }
                  setMenuOpen(false);
                  setFormatSubOpen(false);
                }}
              >
                清除本块复习标记
              </button>
            )}
            <button type="button" role="menuitem" onClick={deleteBlock}>
              删除块
            </button>
          </div>

          {tableSubOpen && currentType === "table" && (
            <div
              className="qj-format-submenu"
              role="menu"
              aria-label="表格设置子菜单"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  autoFitTableAtPos(editor, selectedBlock.pos, "narrow");
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>自适应列宽 · 紧凑</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  autoFitTableAtPos(editor, selectedBlock.pos, "standard");
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>自适应列宽 · 标准</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  autoFitTableAtPos(editor, selectedBlock.pos, "wide");
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>自适应列宽 · 宽松</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  distributeTableColumnsEvenly(editor, selectedBlock.pos);
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>平均分配列宽</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  resetTableColumnWidthsAtPos(editor, selectedBlock.pos);
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>重置列宽</span>
              </button>
              <div className="qj-menu-sep" role="separator" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setTableAllAlign(editor, selectedBlock.pos, "left");
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>整表左对齐</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setTableAllAlign(editor, selectedBlock.pos, "center");
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>整表居中对齐</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setTableAllAlign(editor, selectedBlock.pos, "right");
                  setMenuOpen(false);
                  setTableSubOpen(false);
                }}
              >
                <span>整表右对齐</span>
              </button>
            </div>
          )}

          {formatSubOpen && (
            <div
              className="qj-format-submenu"
              role="menu"
              aria-label="格式子菜单"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("clear")}
              >
                <FormatCheck active={false} />
                <span>清除格式</span>
              </button>
              <div className="qj-menu-sep" role="separator" />
              {FORMAT_ITEMS.map((item) => {
                const active = item.active(currentType, currentLevel);
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    className={active ? "active" : ""}
                    onClick={() => applyFormat(item.id)}
                  >
                    <FormatCheck active={active} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
              <div className="qj-menu-sep" role="separator" />
              <div className="qj-block-format-extra">
                <span className="qj-block-format-label">字号</span>
                <div className="qj-block-size-pills">
                  {INLINE_FONT_SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      className="qj-block-size-pill"
                      onClick={() => {
                        if (!selectHoveredBlockContent()) return;
                        if (opt.value) {
                          editor.chain().focus().setFontSize(opt.value).run();
                        } else {
                          editor.chain().focus().unsetFontSize().run();
                        }
                        closeAll();
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="qj-block-format-extra">
                <span className="qj-block-format-label">字色</span>
                <div className="qj-block-color-dots">
                  {BLOCK_TEXT_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.label}
                      type="button"
                      title={swatch.label}
                      aria-label={`文字颜色 ${swatch.label}`}
                      className={
                        "qj-block-color-dot" + (!swatch.value ? " is-default" : "")
                      }
                      style={
                        swatch.value ? { background: swatch.value } : undefined
                      }
                      onClick={() => {
                        if (!selectHoveredBlockContent()) return;
                        if (swatch.value) {
                          editor.chain().focus().setColor(swatch.value).run();
                        } else {
                          editor.chain().focus().unsetColor().run();
                        }
                        closeAll();
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

function BlockMenuViewportClamp({
  menuRef,
  baseTop,
  baseLeft,
}: {
  menuRef: React.RefObject<HTMLDivElement | null>;
  baseTop: number;
  baseLeft: number;
}) {
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const clamp = () => {
      el.style.top = `${baseTop}px`;
      el.style.left = `${baseLeft}px`;
      const mainMenu = el.querySelector<HTMLElement>(".qj-context-menu");
      const maxH = Math.max(120, window.innerHeight - 16);
      if (mainMenu) {
        mainMenu.style.maxHeight = `${maxH}px`;
        mainMenu.style.overflowY = "auto";
      }
      const rect = el.getBoundingClientRect();
      let nextTop = baseTop;
      let nextLeft = baseLeft;
      if (rect.bottom > window.innerHeight - 8) {
        nextTop -= rect.bottom - (window.innerHeight - 8);
      }
      if (rect.top + (nextTop - baseTop) < 8) {
        nextTop += 8 - (rect.top + (nextTop - baseTop));
      }
      if (rect.right > window.innerWidth - 8) {
        nextLeft -= rect.right - (window.innerWidth - 8);
      }
      if (rect.left + (nextLeft - baseLeft) < 8) {
        nextLeft += 8 - (rect.left + (nextLeft - baseLeft));
      }
      el.style.top = `${nextTop}px`;
      el.style.left = `${nextLeft}px`;
    };
    clamp();
    window.addEventListener("resize", clamp);
    return () => window.removeEventListener("resize", clamp);
  }, [menuRef, baseTop, baseLeft]);
  return null;
}
