import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { ChevronRight, GripVertical, Plus } from "lucide-react";
import {
  moveBlockByIndex,
  moveBlockToEdge,
  moveCurrentBlock,
} from "../moveBlock";

type HoveredBlock = {
  index: number;
  pos: number;
  size: number;
  top: number;
  left: number;
  height: number;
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
  const lastMouseRef = useRef<{ clientY: number; target: EventTarget | null } | null>(null);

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
      prose: Element,
      index: number,
      el: HTMLElement,
    ): HoveredBlock | null => {
      const doc = editor.state.doc;
      if (index < 0 || index >= doc.childCount) return null;
      let pos = 0;
      for (let i = 0; i < index; i++) {
        pos += doc.child(i).nodeSize;
      }
      const containerRect = container.getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      return {
        index,
        pos,
        size: doc.child(index).nodeSize,
        top: rect.top - containerRect.top,
        left: rect.left - containerRect.left,
        height: rect.height,
      };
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

      // Fast O(1) path: direct DOM ancestor inside .ProseMirror
      if (target instanceof HTMLElement && prose.contains(target)) {
        let el: HTMLElement | null = target;
        while (el && el.parentElement !== prose) {
          el = el.parentElement;
        }
        if (el) {
          const index = Array.prototype.indexOf.call(children, el);
          if (index >= 0 && index < count) {
            return buildBlock(prose, index, el);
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
          return buildBlock(prose, mid, el);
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
        if (menuOpen || isScrollingRef.current || handleHoveredRef.current) return;
        const last = lastMouseRef.current;
        if (!last) return;
        const block = findBlockAt(last.clientY, last.target);
        if (block) {
          setHovered((prev) =>
            prev && prev.index === block.index && prev.pos === block.pos && Math.abs(prev.top - block.top) < 1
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
      const inside = Math.max(0, Math.min(block.pos + 1, size));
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

  const copyBlock = () => {
    const node = safeNodeAt(active.pos);
    if (node && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(node.textContent).catch(() => {});
    }
    closeAll();
  };

  const cutBlock = () => {
    const node = safeNodeAt(active.pos);
    if (!node) return closeAll();
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(node.textContent).catch(() => {});
    }
    editor
      .chain()
      .focus()
      .deleteRange({ from: active.pos, to: active.pos + node.nodeSize })
      .run();
    closeAll();
  };

  const duplicateBlock = () => {
    const node = safeNodeAt(active.pos);
    if (!node) return closeAll();
    editor
      .chain()
      .focus()
      .insertContentAt(active.pos + node.nodeSize, node.toJSON())
      .run();
    closeAll();
  };

  const pasteAfterBlock = async () => {
    try {
      const clip = await navigator.clipboard?.readText();
      const node = safeNodeAt(active.pos);
      if (clip && node) {
        editor
          .chain()
          .focus()
          .insertContentAt(active.pos + node.nodeSize, {
            type: "paragraph",
            content: [{ type: "text", text: clip }],
          })
          .run();
      }
    } catch {
      /* Clipboard read may be unavailable in restricted contexts. */
    }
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
      const node = safeNodeAt(active.pos);
      const t = node ? node.textContent.trim() : "";
      if (node) {
        editor
          .chain()
          .focus()
          .insertContentAt(
            { from: active.pos, to: active.pos + node.nodeSize },
            {
              type: "toggleBlock",
              attrs: { title: t, collapsed: false },
              content: [{ type: "paragraph" }],
            },
          )
          .run();
      }
    } else if (kind === "qa") {
      const node = safeNodeAt(active.pos);
      const q = node ? node.textContent.trim() : "";
      if (node) {
        editor
          .chain()
          .focus()
          .insertContentAt(
            { from: active.pos, to: active.pos + node.nodeSize },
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
    const node = safeNodeAt(active.pos);
    if (!node) return closeAll();
    editor
      .chain()
      .focus()
      .deleteRange({ from: active.pos, to: active.pos + node.nodeSize })
      .run();
    closeAll();
  };

  const currentNode = safeNodeAt(active.pos);
  if (!currentNode) return null;
  const currentType = currentNode.type.name;
  const currentLevel = currentNode.attrs?.level;
  const isEmptyParagraph =
    currentType === "paragraph" && currentNode.content.size === 0;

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
        style={{ top: active.top + 2, left: active.left - 28 }}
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
          dragMovedRef.current = false;

          const computeDrop = (clientY: number) => {
            const prose = container.querySelector(".ProseMirror");
            if (!prose) return null;
            const containerRect = container.getBoundingClientRect();
            const children = Array.from(prose.children);
            if (!children.length) return null;
            let dropIndex = children.length;
            let indicatorTop =
              (children[children.length - 1] as HTMLElement).getBoundingClientRect()
                .bottom - containerRect.top;
            for (let i = 0; i < children.length; i++) {
              const rect = (children[i] as HTMLElement).getBoundingClientRect();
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
                if (targetIndex > fromIndex) targetIndex -= 1;
                if (targetIndex !== fromIndex) {
                  moveBlockByIndex(editor, fromIndex, targetIndex);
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
        <GripVertical size={15} />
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
              onClick={() => {
                focusBlock(selectedBlock);
                moveCurrentBlock(editor, -1);
                closeAll();
              }}
            >
              向上移动
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                focusBlock(selectedBlock);
                moveCurrentBlock(editor, 1);
                closeAll();
              }}
            >
              向下移动
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                focusBlock(selectedBlock);
                moveBlockToEdge(editor, "top");
                closeAll();
              }}
            >
              移动到顶部
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                focusBlock(selectedBlock);
                moveBlockToEdge(editor, "bottom");
                closeAll();
              }}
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
            <div className="qj-format-submenu" role="menu" aria-label="格式子菜单">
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
                {currentType === "heading" && currentLevel === 1 ? "✓  " : ""}标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h2")}
              >
                {currentType === "heading" && currentLevel === 2 ? "✓  " : ""}副标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h3")}
              >
                {currentType === "heading" && currentLevel === 3 ? "✓  " : ""}中标题
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => applyFormat("h4")}
              >
                {currentType === "heading" && currentLevel === 4 ? "✓  " : ""}小标题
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
                {currentType === "taskList" ? "✓  " : ""}待办列表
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
