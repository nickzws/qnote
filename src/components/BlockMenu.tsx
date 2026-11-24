import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { ChevronRight, GripVertical } from "lucide-react";
import { moveCurrentBlock } from "../moveBlock";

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
}: {
  editor: Editor;
  containerRef: React.RefObject<HTMLDivElement | null>;
  editable: boolean;
}) {
  const [hovered, setHovered] = useState<HoveredBlock | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<HoveredBlock | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [formatSubOpen, setFormatSubOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!editable) {
      setHovered(null);
      setSelectedBlock(null);
      setMenuOpen(false);
      setFormatSubOpen(false);
    }
  }, [editable]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !editable) return;

    const findBlockAt = (clientY: number): HoveredBlock | null => {
      const prose = container.querySelector(".ProseMirror");
      if (!prose) return null;
      const containerRect = container.getBoundingClientRect();
      const children = Array.from(prose.children);
      let pos = 0;
      for (let i = 0; i < children.length && i < editor.state.doc.childCount; i++) {
        const node = editor.state.doc.child(i);
        const el = children[i] as HTMLElement;
        const rect = el.getBoundingClientRect();
        if (clientY >= rect.top - 6 && clientY <= rect.bottom + 6) {
          return {
            index: i,
            pos,
            size: node.nodeSize,
            top: rect.top - containerRect.top,
            left: rect.left - containerRect.left,
            height: rect.height,
          };
        }
        pos += node.nodeSize;
      }
      return null;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (menuOpen) return;
      const block = findBlockAt(e.clientY);
      setHovered(block);
    };
    const onMouseLeave = () => {
      if (!menuOpen) setHovered(null);
    };

    container.addEventListener("mousemove", onMouseMove);
    container.addEventListener("mouseleave", onMouseLeave);
    return () => {
      container.removeEventListener("mousemove", onMouseMove);
      container.removeEventListener("mouseleave", onMouseLeave);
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
  if (!editable || !active) return null;

  const focusBlock = (block: HoveredBlock) => {
    const inside = Math.min(block.pos + 1, editor.state.doc.content.size);
    editor.chain().focus().setTextSelection(inside).run();
  };

  const closeAll = () => {
    setMenuOpen(false);
    setFormatSubOpen(false);
    setSelectedBlock(null);
  };

  const copyBlock = () => {
    const node = editor.state.doc.nodeAt(active.pos);
    if (node && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(node.textContent).catch(() => {});
    }
    closeAll();
  };

  const cutBlock = () => {
    const node = editor.state.doc.nodeAt(active.pos);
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
    const node = editor.state.doc.nodeAt(active.pos);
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
      if (clip) {
        editor
          .chain()
          .focus()
          .insertContentAt(active.pos + active.size, {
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
    else if (kind === "qa") {
      const node = editor.state.doc.nodeAt(active.pos);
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
    const node = editor.state.doc.nodeAt(active.pos);
    if (!node) return closeAll();
    editor
      .chain()
      .focus()
      .deleteRange({ from: active.pos, to: active.pos + node.nodeSize })
      .run();
    closeAll();
  };

  const currentNode = editor.state.doc.nodeAt(active.pos);
  const currentType = currentNode?.type.name;
  const currentLevel = currentNode?.attrs?.level;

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
      <button
        type="button"
        className={"qj-block-handle " + (selectedBlock ? "selected" : "")}
        style={{ top: active.top + 2, left: active.left - 24 }}
        aria-label="块操作手柄"
        title="点击选中并打开块菜单"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setSelectedBlock(active);
          setMenuOpen(true);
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
              上移块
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
              下移块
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
