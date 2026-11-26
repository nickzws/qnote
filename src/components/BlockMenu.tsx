import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { ChevronRight, GripVertical, Plus } from "lucide-react";
import {
  moveBlockByIndex,
  moveBlockToEdge,
  moveCurrentBlock,
  moveListItemByIndex,
} from "../moveBlock";

const HANDLE_HEIGHT = 26;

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
  item?: ListItemTarget;
  listEl?: HTMLElement;
};

export function BlockControls({
  editor,
  containerRef,
  editable,
  onOpenInsertMenu,
}: {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
  editable: boolean;
  onOpenInsertMenu?: (
    pos: number,
    coords: { top: number; left: number },
  ) => void;
}) {
  const [hovered, setHovered] = useState<HoveredBlock | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<HoveredBlock | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [formatSubOpen, setFormatSubOpen] = useState(false);
  const [dragState, setDragState] = useState<{
    fromIndex: number;
    dropIndex: number;
    indicatorTop: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dragMovedRef = useRef(false);
  const handleHoveredRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isScrollingRef = useRef(false);
  const scrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastMouseRef = useRef<{
    clientY: number;
    target: EventTarget | null;
  } | null>(null);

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
      return {
        index,
        pos,
        size: doc.child(index).nodeSize,
        top,
        left: rect.left - containerRect.left,
        height: rect.height,
        handleTop: top + 2,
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

    const scrollParent = container.closest(".document");
    const onScroll = () => {
      isScrollingRef.current = true;
      if (!menuOpen) setHovered(null);
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = setTimeout(() => {
        isScrollingRef.current = false;
      }, 140);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (menuOpen || isScrollingRef.current) return;
      clearHideTimer();
      if (handleHoveredRef.current) return;
      lastMouseRef.current = { clientY: e.clientY, target: e.target };
      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        if (menuOpen || isScrollingRef.current || handleHoveredRef.current)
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
      if (menuOpen) return;
      clearHideTimer();
      hideTimerRef.current = setTimeout(() => {
        if (!handleHoveredRef.current && !menuOpen) {
          setHovered(null);
        }
      }, 160);
    };

    container.addEventListener("mousemove", onMouseMove, { passive: true });
    container.addEventListener("mouseleave", onMouseLeave);
    scrollParent?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearHideTimer();
      if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      container.removeEventListener("mousemove", onMouseMove);
      container.removeEventListener("mouseleave", onMouseLeave);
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
  if (!editable || !active || !editor || editor.isDestroyed) return null;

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
    safeNodeAt(active.item ? active.item.pos : active.pos);
  const activeStart = () => (active.item ? active.item.pos : active.pos);

  const deleteActive = () => {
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

  const applyFormat = (kind: string) => {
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
              attrs: { title: t, collapsed: false },
              content: [{ type: "paragraph" }],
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
    closeAll();
  };

  const deleteBlock = () => {
    if (!activeNode()) return closeAll();
    deleteActive();
    closeAll();
  };

  const currentNode = safeNodeAt(active.item ? active.item.pos : active.pos);
  if (!currentNode) return null;
  const innerNode = active.item ? currentNode.firstChild : null;
  const currentType = innerNode ? innerNode.type.name : currentNode.type.name;
  const currentLevel = innerNode
    ? innerNode.attrs?.level
    : currentNode.attrs?.level;
  const isEmptyParagraph =
    !active.item &&
    currentType === "paragraph" &&
    currentNode.content.size === 0;

  const onHandleEnter = () => {
    handleHoveredRef.current = true;
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  };
  const onHandleLeave = () => {
    handleHoveredRef.current = false;
    if (!menuOpen) {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => {
        if (!handleHoveredRef.current && !menuOpen) setHovered(null);
      }, 160);
    }
  };

  return (
    <>
      {selectedBlock && (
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
      {isEmptyParagraph && onOpenInsertMenu && !menuOpen && !selectedBlock ? (
        <button
          type="button"
          className="qj-block-handle qj-block-add-btn"
          style={{ top: active.top, left: active.left - 32 }}
          aria-label="插入内容块"
          title="点击插入内容块或格式（相当于输入 /）"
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
          style={{ top: active.handleTop, left: active.left - 32 }}
          aria-label="块操作手柄"
          title="拖动排序或点击打开块菜单"
          onMouseEnter={onHandleEnter}
          onMouseLeave={onHandleLeave}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const container = containerRef.current;
            if (!container) return;
            const startY = e.clientY;
            const fromIndex = active.index;
            const fromItem = active.item?.index ?? null;
            const listEl = active.listEl ?? null;
            dragMovedRef.current = false;

            const computeDrop = (clientY: number) => {
              const containerRect = container.getBoundingClientRect();
              if (fromItem !== null && listEl) {
                const items = Array.from(listEl.children).filter(
                  (child): child is HTMLElement =>
                    child instanceof HTMLElement && child.tagName === "LI",
                );
                if (!items.length) return null;
                let dropIndex = items.length;
                let indicatorTop =
                  items[items.length - 1].getBoundingClientRect().bottom -
                  containerRect.top;
                for (let i = 0; i < items.length; i++) {
                  const rect = items[i].getBoundingClientRect();
                  if (clientY < rect.top + rect.height / 2) {
                    dropIndex = i;
                    indicatorTop = rect.top - containerRect.top;
                    break;
                  }
                }
                return { dropIndex, indicatorTop };
              }
              const prose = container.querySelector(".ProseMirror");
              if (!prose) return null;
              const children = Array.from(prose.children);
              if (!children.length) return null;
              let dropIndex = children.length;
              let indicatorTop =
                (
                  children[children.length - 1] as HTMLElement
                ).getBoundingClientRect().bottom - containerRect.top;
              for (let i = 0; i < children.length; i++) {
                const rect = (
                  children[i] as HTMLElement
                ).getBoundingClientRect();
                const mid = rect.top + rect.height / 2;
                if (clientY < mid) {
                  dropIndex = i;
                  indicatorTop = rect.top - containerRect.top;
                  break;
                }
              }
              return { dropIndex, indicatorTop };
            };

            const onMove = (ev: MouseEvent) => {
              if (!dragMovedRef.current && Math.abs(ev.clientY - startY) < 5) {
                return;
              }
              dragMovedRef.current = true;
              setMenuOpen(false);
              setFormatSubOpen(false);
              const drop = computeDrop(ev.clientY);
              if (drop) {
                setDragState({
                  fromIndex,
                  dropIndex: drop.dropIndex,
                  indicatorTop: drop.indicatorTop,
                });
              }
            };

            const onUp = (ev: MouseEvent) => {
              window.removeEventListener("mousemove", onMove);
              window.removeEventListener("mouseup", onUp);
              if (dragMovedRef.current) {
                const drop = computeDrop(ev.clientY);
                if (drop) {
                  let targetIndex = drop.dropIndex;
                  if (fromItem !== null) {
                    if (targetIndex > fromItem) targetIndex -= 1;
                    if (targetIndex !== fromItem) {
                      moveListItemByIndex(
                        editor,
                        active.pos,
                        fromItem,
                        targetIndex,
                      );
                    }
                  } else {
                    if (targetIndex > fromIndex) targetIndex -= 1;
                    if (targetIndex !== fromIndex) {
                      moveBlockByIndex(editor, fromIndex, targetIndex);
                    }
                  }
                }
                setDragState(null);
                setSelectedBlock(null);
              }
            };

            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
          }}
          onClick={() => {
            if (dragMovedRef.current) {
              dragMovedRef.current = false;
              return;
            }
            setSelectedBlock(active);
            setMenuOpen((v) => !v);
            setFormatSubOpen(false);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setSelectedBlock(active);
            setMenuOpen(true);
            setFormatSubOpen(false);
          }}
        >
          <GripVertical size={18} />
        </button>
      )}

      {dragState && (
        <div
          className="qj-block-drop-indicator"
          style={{ top: dragState.indicatorTop }}
          aria-hidden="true"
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
            <button
              type="button"
              role="menuitem"
              className={formatSubOpen ? "active" : ""}
              onMouseEnter={() => setFormatSubOpen(true)}
              onClick={() => setFormatSubOpen(!formatSubOpen)}
            >
              <span>格式</span>
              <ChevronRight size={14} />
            </button>
            <button type="button" role="menuitem" onClick={deleteBlock}>
              删除块
            </button>
          </div>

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
                清除格式
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h1")}
              >
                {currentType === "heading" && currentLevel === 1 ? "✓  " : ""}
                标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h2")}
              >
                {currentType === "heading" && currentLevel === 2 ? "✓  " : ""}
                副标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h3")}
              >
                {currentType === "heading" && currentLevel === 3 ? "✓  " : ""}
                中标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h4")}
              >
                {currentType === "heading" && currentLevel === 4 ? "✓  " : ""}
                小标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("paragraph")}
              >
                {currentType === "paragraph" ? "✓  " : ""}正文
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("list")}
              >
                {currentType === "bulletList" ? "✓  " : ""}列表
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("ordered-list")}
              >
                {currentType === "orderedList" ? "✓  " : ""}编号列表
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("task-list")}
              >
                {currentType === "taskList" ? "✓  " : ""}任务列表
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("code")}
              >
                {currentType === "codeBlock" ? "✓  " : ""}代码块
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("quote")}
              >
                {currentType === "blockquote" ? "✓  " : ""}引用
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("toggle")}
              >
                {currentType === "toggleBlock" ? "✓  " : ""}折叠块
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("qa")}
              >
                {currentType === "qaBlock" ? "✓  " : ""}问答块
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
