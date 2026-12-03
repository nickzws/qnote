import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { computeAdaptiveMenuPosition } from "../menuPosition";
import type { Editor } from "@tiptap/core";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Eraser,
  Maximize2,
  Rows3,
  Columns3,
  RotateCcw,
  Scissors,
  Sigma,
  Table2,
  Trash2,
} from "lucide-react";
import {
  autoFitColumnWidths,
  clearCellContent,
  clearCellStyle,
  moveColumn,
  moveRow,
  pasteCellsText,
  resetColumnWidths,
  selectedCellsText,
  setColumnAlign,
} from "../tableOperations";

const MENU_WIDTH = 196;
const SUBMENU_WIDTH = 172;

type Position = { top: number; left: number };

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function MenuItem({
  icon,
  label,
  danger,
  onClick,
  className,
  expanded,
  onHover,
}: {
  icon: React.ReactNode;
  label: string;
  danger?: boolean;
  onClick?: () => void;
  className?: string;
  expanded?: boolean;
  onHover?: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={
        "qj-table-menu-item" +
        (danger ? " is-danger" : "") +
        (className ? " " + className : "")
      }
      aria-expanded={expanded}
      onMouseEnter={onHover}
      onClick={onClick}
    >
      <span className="qj-table-menu-icon">{icon}</span>
      <span className="qj-table-menu-label">{label}</span>
      {expanded !== undefined && <ChevronRight size={14} />}
    </button>
  );
}

export function TableCellMenu({
  editor,
  position,
  onClose,
  onInsertFormula,
}: {
  editor: Editor;
  position: Position;
  onClose: () => void;
  onInsertFormula: () => void;
}) {
  const [openSub, setOpenSub] = useState<"edit" | "align" | "fit" | null>(
    null,
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const [menuError, setMenuError] = useState("");
  const [menuPos, setMenuPos] = useState(() => ({
    left: Math.max(8, Math.min(position.left, window.innerWidth - MENU_WIDTH - 8)),
    top: Math.max(8, position.top),
    maxHeight: Math.max(120, window.innerHeight - 16),
  }));

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const mainMenu = el.querySelector<HTMLElement>(".qj-table-menu");
      const rect = (mainMenu || el).getBoundingClientRect();
      const next = computeAdaptiveMenuPosition({
        anchorX: position.left,
        anchorY: position.top,
        menuWidth: rect.width || MENU_WIDTH,
        menuHeight: Math.max(
          mainMenu?.scrollHeight || 0,
          rect.height || 260,
        ),
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
      setMenuPos((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.maxHeight === next.maxHeight
          ? prev
          : next,
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [position.left, position.top]);

  // 用实际渲染位置判断子菜单方向，原始 left 在右边缘会被 clamp，
  // 拿它算会把子菜单翻到错误的一侧。
  const submenuOnLeft =
    menuPos.left + MENU_WIDTH + 6 + SUBMENU_WIDTH > window.innerWidth;

  useEffect(() => {
    // 键盘用户打开菜单后，焦点必须落在菜单里而不是留在编辑器正文。
    wrapRef.current?.querySelector<HTMLElement>("button")?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const run = (action: () => void) => {
    try {
      action();
      onClose();
    } catch (reason) {
      // 事件处理器里的异常不会进 ErrorBoundary；就地提示，避免
      // 「菜单消失、什么都没发生」这种静默失败。
      setMenuError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const copy = () => {
    void writeClipboard(selectedCellsText(editor));
    return true;
  };

  const cut = () => {
    const text = selectedCellsText(editor);
    const captured = editor;
    const doc = editor.state.doc;
    const selection = editor.state.selection;
    void writeClipboard(text).then((ok) => {
      // 剪贴板 Promise 完成时，用户可能已点了别的单元格或换了笔记。
      // 文档/选区任一变化都不再清空，否则会清错内容。
      if (!ok || captured.isDestroyed) return;
      if (captured.state.doc !== doc || !captured.state.selection.eq(selection)) {
        return;
      }
      clearCellContent(captured);
    });
    return true;
  };

  const paste = () => {
    const captured = editor;
    const doc = editor.state.doc;
    const selection = editor.state.selection;
    void (async () => {
      let text = "";
      try {
        text = (await navigator.clipboard?.readText()) ?? "";
      } catch {
        text = "";
      }
      if (!text || captured.isDestroyed) return;
      if (captured.state.doc !== doc || !captured.state.selection.eq(selection)) {
        return;
      }
      if (!pasteCellsText(captured, text)) {
        captured.chain().focus().insertContent(text).run();
      }
    })();
    return true;
  };

  const rowItems = [
    {
      icon: <Rows3 size={15} />,
      label: "插入行",
      action: () => editor.chain().focus().addRowAfter().run(),
    },
    {
      icon: <Columns3 size={15} />,
      label: "插入列",
      action: () => editor.chain().focus().addColumnAfter().run(),
    },
    {
      icon: <ArrowUp size={15} />,
      label: "向上移动行",
      action: () => moveRow(editor, -1),
    },
    {
      icon: <ArrowDown size={15} />,
      label: "向下移动行",
      action: () => moveRow(editor, 1),
    },
    {
      icon: <ArrowLeft size={15} />,
      label: "向左移动列",
      action: () => moveColumn(editor, -1),
    },
    {
      icon: <ArrowRight size={15} />,
      label: "向右移动列",
      action: () => moveColumn(editor, 1),
    },
  ];

  return (
    <div
      ref={wrapRef}
      className="qj-table-menu-wrap"
      style={{ top: menuPos.top, left: menuPos.left }}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div
        className="qj-table-menu"
        role="menu"
        aria-label="表格操作菜单"
        style={{
          width: MENU_WIDTH,
          maxHeight: menuPos.maxHeight,
          overflowY: "auto",
        }}
      >
        <div className="qj-table-menu-group">
          <MenuItem
            icon={<Table2 size={15} />}
            label="编辑表格"
            expanded={openSub === "edit"}
            className={openSub === "edit" ? "active" : ""}
            onHover={() => setOpenSub("edit")}
            onClick={() => setOpenSub(openSub === "edit" ? null : "edit")}
          />
          {openSub === "edit" && (
            <div
              className={
                "qj-table-submenu" + (submenuOnLeft ? " flip-left" : "")
              }
              role="menu"
              aria-label="编辑表格"
              style={{ width: SUBMENU_WIDTH }}
            >
              {rowItems.map((item) => (
                <MenuItem
                  key={item.label}
                  icon={item.icon}
                  label={item.label}
                  onClick={() => run(item.action)}
                />
              ))}
              <div className="qj-table-menu-sep" />
              <MenuItem
                icon={<Trash2 size={15} />}
                label="删除行"
                danger
                onClick={() =>
                  run(() => editor.chain().focus().deleteRow().run())
                }
              />
              <MenuItem
                icon={<Trash2 size={15} />}
                label="删除列"
                danger
                onClick={() =>
                  run(() => editor.chain().focus().deleteColumn().run())
                }
              />
            </div>
          )}
        </div>
        <div className="qj-table-menu-sep" />
        <MenuItem
          icon={<Sigma size={15} />}
          label="插入公式"
          onClick={() => run(() => onInsertFormula())}
        />
        <div className="qj-table-menu-sep" />
        <MenuItem
          icon={<Scissors size={15} />}
          label="剪切"
          onClick={() => run(cut)}
        />
        <MenuItem icon={<Copy size={15} />} label="复制" onClick={() => run(copy)} />
        <MenuItem
          icon={<ClipboardPaste size={15} />}
          label="粘贴"
          onClick={() => run(paste)}
        />
        <div className="qj-table-menu-sep" />
        <MenuItem
          icon={<RotateCcw size={15} />}
          label="重置列大小"
          onClick={() => run(() => resetColumnWidths(editor))}
        />
        <div className="qj-table-menu-group">
          <MenuItem
            icon={<Maximize2 size={15} />}
            label="宽度自适应"
            expanded={openSub === "fit"}
            className={openSub === "fit" ? "active" : ""}
            onHover={() => setOpenSub("fit")}
            onClick={() => setOpenSub(openSub === "fit" ? null : "fit")}
          />
          {openSub === "fit" && (
            <div
              className={
                "qj-table-submenu" + (submenuOnLeft ? " flip-left" : "")
              }
              role="menu"
              aria-label="宽度自适应"
              style={{ width: SUBMENU_WIDTH }}
            >
              <MenuItem
                icon={<Columns3 size={15} />}
                label="窄"
                onClick={() =>
                  run(() => autoFitColumnWidths(editor, "narrow"))
                }
              />
              <MenuItem
                icon={<Table2 size={15} />}
                label="标准"
                onClick={() =>
                  run(() => autoFitColumnWidths(editor, "standard"))
                }
              />
              <MenuItem
                icon={<Maximize2 size={15} />}
                label="宽"
                onClick={() => run(() => autoFitColumnWidths(editor, "wide"))}
              />
            </div>
          )}
        </div>
        <div className="qj-table-menu-sep" />
        <div className="qj-table-menu-group">
          <MenuItem
            icon={<AlignLeft size={15} />}
            label="列对齐"
            expanded={openSub === "align"}
            className={openSub === "align" ? "active" : ""}
            onHover={() => setOpenSub("align")}
            onClick={() => setOpenSub(openSub === "align" ? null : "align")}
          />
          {openSub === "align" && (
            <div
              className={
                "qj-table-submenu" + (submenuOnLeft ? " flip-left" : "")
              }
              role="menu"
              aria-label="列对齐"
              style={{ width: SUBMENU_WIDTH }}
            >
              <MenuItem
                icon={<AlignLeft size={15} />}
                label="左对齐"
                onClick={() => run(() => setColumnAlign(editor, "left"))}
              />
              <MenuItem
                icon={<AlignCenter size={15} />}
                label="居中"
                onClick={() => run(() => setColumnAlign(editor, "center"))}
              />
              <MenuItem
                icon={<AlignRight size={15} />}
                label="右对齐"
                onClick={() => run(() => setColumnAlign(editor, "right"))}
              />
            </div>
          )}
        </div>
        <div className="qj-table-menu-sep" />
        <MenuItem
          icon={<Eraser size={15} />}
          label="清除单元格样式"
          onClick={() => run(() => clearCellStyle(editor))}
        />
        <MenuItem
          icon={<Trash2 size={15} />}
          label="清除单元格内容"
          danger
          onClick={() => run(() => clearCellContent(editor))}
        />
        {menuError && (
          <div className="qj-table-menu-error" role="alert">
            操作未完成：{menuError}
          </div>
        )}
      </div>
    </div>
  );
}
