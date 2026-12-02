import { useCallback, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Minus, Palette, Plus, Trash2 } from "lucide-react";

/** 每一栏可选底色：全部是「纸 + 一点点色」，白纸上依然是一张纸 */
const COL_BGS: { id: string; label: string }[] = [
  { id: "", label: "无" },
  { id: "paper", label: "纸白" },
  { id: "mist", label: "雾灰" },
  { id: "sand", label: "暖沙" },
  { id: "sage", label: "浅青" },
  { id: "sky", label: "浅天蓝" },
  { id: "rose", label: "浅粉" },
  { id: "lilac", label: "浅紫" },
];

const MIN_RATIO = 0.2;
const MIN_COLS = 1;
const MAX_COLS = 4;

function parseRatios(raw: unknown, count: number): number[] {
  const list = String(raw || "")
    .split(",")
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item) && item > 0);
  if (list.length !== count) return Array.from({ length: count }, () => 1);
  return list;
}

function formatRatios(list: number[]): string {
  return list
    .map((item) => (Math.round(item * 100) / 100).toString())
    .join(",");
}

function ColumnGroupView({
  node,
  updateAttributes,
  editor,
  getPos,
  deleteNode,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const colCount = Math.max(MIN_COLS, Math.min(MAX_COLS, node.childCount || 2));
  const ratios = parseRatios(node.attrs.ratios, colCount);
  const tpl = ratios.map((r) => `${r}fr`).join(" ");

  const addColumn = () => {
    if (!editable || colCount >= MAX_COLS || typeof getPos !== "function") {
      return;
    }
    const basePos = getPos();
    if (typeof basePos !== "number") return;
    const itemType = editor.schema.nodes.columnItem;
    const paraType = editor.schema.nodes.paragraph;
    if (!itemType || !paraType) return;

    const nextCount = colCount + 1;
    const nextRatios = Array.from({ length: nextCount }, () => 1);
    const insertPos = basePos + node.nodeSize - 1;
    const newCol = itemType.create(null, [paraType.create()]);
    const tr = editor.state.tr
      .insert(insertPos, newCol)
      .setNodeMarkup(basePos, undefined, {
        ...node.attrs,
        columns: nextCount,
        ratios: formatRatios(nextRatios),
      });
    editor.view.dispatch(tr);
  };

  const removeLastColumn = () => {
    if (!editable || colCount <= MIN_COLS || typeof getPos !== "function") {
      return;
    }
    const basePos = getPos();
    if (typeof basePos !== "number") return;

    const lastIdx = node.childCount - 1;
    const lastCol = node.child(lastIdx);
    const prevCol = node.child(lastIdx - 1);
    let lastPos = basePos + 1;
    for (let i = 0; i < lastIdx; i += 1) {
      lastPos += node.child(i).nodeSize;
    }
    const nextCount = colCount - 1;
    const nextRatios = Array.from({ length: nextCount }, () => 1);
    const tr = editor.state.tr;
    const hasContent = lastCol.textContent.trim().length > 0;
    if (hasContent && prevCol) {
      const prevEnd = lastPos - 1;
      tr.insert(prevEnd, lastCol.content);
      lastPos += lastCol.content.size;
    }
    tr.delete(lastPos, lastPos + lastCol.nodeSize);
    tr.setNodeMarkup(basePos, undefined, {
      ...node.attrs,
      columns: nextCount,
      ratios: formatRatios(nextRatios),
    });
    editor.view.dispatch(tr);
  };

  const applyPreset = (preset: "even" | "2:1" | "1:2") => {
    if (!editable || colCount < 2) return;
    const next =
      preset === "even"
        ? Array.from({ length: colCount }, () => 1)
        : preset === "2:1"
          ? [2, ...Array.from({ length: colCount - 1 }, () => 1)]
          : [...Array.from({ length: colCount - 1 }, () => 1), 2];
    updateAttributes({ ratios: formatRatios(next) });
  };

  const isEven = ratios.every((r) => Math.abs(r - ratios[0]) < 0.01);
  const activePreset = isEven
    ? "even"
    : Math.abs(ratios[0] - 2) < 0.01
      ? "2:1"
      : Math.abs(ratios[colCount - 1] - 2) < 0.01
        ? "1:2"
        : "";

  return (
    <NodeViewWrapper
      className={`qj-col-group is-cols-${colCount}`}
      data-column-group=""
      data-columns={colCount}
      style={{ "--qj-col-tpl": tpl } as CSSProperties}
    >
      {editable && (
        <div className="qj-col-toolbar" contentEditable={false}>
          <button
            type="button"
            className="qj-col-tool-btn"
            disabled={colCount <= MIN_COLS}
            title="减少一格（内容自动并入相邻格）"
            aria-label="减少一格"
            onMouseDown={(e) => e.preventDefault()}
            onClick={removeLastColumn}
          >
            <Minus size={12} />
          </button>
          <span className="qj-col-count-label" aria-live="polite">
            {colCount} 格
          </span>
          <button
            type="button"
            className="qj-col-tool-btn"
            disabled={colCount >= MAX_COLS}
            title="增加一格（最多 4 格）"
            aria-label="增加一格"
            onMouseDown={(e) => e.preventDefault()}
            onClick={addColumn}
          >
            <Plus size={12} />
          </button>
          {colCount >= 2 && (
            <>
              <span className="qj-col-tool-sep" aria-hidden="true" />
              {(
                [
                  ["even", "等宽"],
                  ["2:1", "2:1"],
                  ["1:2", "1:2"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={
                    "qj-col-tool-btn is-text" +
                    (activePreset === id ? " is-active" : "")
                  }
                  title={
                    id === "even"
                      ? "所有格等宽"
                      : id === "2:1"
                        ? "首格双倍宽"
                        : "末格双倍宽"
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyPreset(id)}
                >
                  {label}
                </button>
              ))}
            </>
          )}
          <span className="qj-col-tool-sep" aria-hidden="true" />
          <button
            type="button"
            className="qj-col-tool-btn is-danger"
            title="删除整个色块组"
            aria-label="删除整个色块组"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => deleteNode()}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
      <NodeViewContent className="qj-col-grid" />
    </NodeViewWrapper>
  );
}

function ColumnItemView({
  node,
  editor,
  getPos,
  updateAttributes,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const bg = String(node.attrs.bg || "");
  const [paletteOpen, setPaletteOpen] = useState(false);

  const siblingCount = (() => {
    if (typeof getPos !== "function") return 2;
    const pos = getPos();
    if (typeof pos !== "number") return 2;
    try {
      const $pos = editor.state.doc.resolve(pos);
      return $pos.parent.type.name === "columnGroup"
        ? $pos.parent.childCount
        : 2;
    } catch {
      return 2;
    }
  })();

  const removeThisColumn = useCallback(() => {
    if (!editable || typeof getPos !== "function") return;
    const pos = getPos();
    if (typeof pos !== "number") return;
    const $pos = editor.state.doc.resolve(pos);
    const group = $pos.parent;
    if (group.type.name !== "columnGroup" || group.childCount <= MIN_COLS) {
      return;
    }
    const index = $pos.index();
    const groupPos = $pos.before($pos.depth);
    const nextCount = group.childCount - 1;
    const nextRatios = Array.from({ length: nextCount }, () => 1);
    const tr = editor.state.tr;
    const hasContent = node.textContent.trim().length > 0;
    if (hasContent) {
      if (index > 0) {
        // 合并到左侧相邻栏末尾
        const prevEnd = pos - 1;
        tr.insert(prevEnd, node.content);
        const shiftedPos = pos + node.content.size;
        tr.delete(shiftedPos, shiftedPos + node.nodeSize);
      } else {
        // 第 1 栏合并到右侧第 2 栏开头
        const nextStart = pos + node.nodeSize + 1;
        tr.insert(nextStart, node.content);
        tr.delete(pos, pos + node.nodeSize);
      }
    } else {
      tr.delete(pos, pos + node.nodeSize);
    }
    tr.setNodeMarkup(groupPos, undefined, {
      ...group.attrs,
      columns: nextCount,
      ratios: formatRatios(nextRatios),
    });
    editor.view.dispatch(tr);
  }, [editable, editor, getPos, node]);

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLSpanElement>) => {
      if (!editable || typeof getPos !== "function") return;
      const self = event.currentTarget.closest(
        ".qj-col-item",
      ) as HTMLElement | null;
      const next = self?.nextElementSibling as HTMLElement | null;
      const grid = self?.parentElement as HTMLElement | null;
      if (!self || !next || !grid) return;
      event.preventDefault();
      event.stopPropagation();

      const pos = getPos();
      if (typeof pos !== "number") return;
      const $pos = editor.state.doc.resolve(pos);
      const group = $pos.parent;
      const index = $pos.index();
      const count = group.childCount;
      if (group.type.name !== "columnGroup" || index >= count - 1) return;
      const groupPos = $pos.before($pos.depth);
      const source = parseRatios(group.attrs.ratios, count);

      const rectA = self.getBoundingClientRect();
      const rectB = next.getBoundingClientRect();
      const startX = event.clientX;
      const span = rectA.width + rectB.width;
      if (span <= 0) return;
      const pairSum = source[index] + source[index + 1];

      const onMove = (moveEvent: PointerEvent) => {
        const delta = moveEvent.clientX - startX;
        const ratioA = Math.min(
          1 - MIN_RATIO,
          Math.max(MIN_RATIO, (rectA.width + delta) / span),
        );
        const nextRatios = [...source];
        nextRatios[index] = pairSum * ratioA;
        nextRatios[index + 1] = pairSum * (1 - ratioA);
        grid.style.gridTemplateColumns = nextRatios
          .map((r) => `${r}fr`)
          .join(" ");
        grid.dataset.draggingRatios = formatRatios(nextRatios);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        document.body.classList.remove("qj-col-resizing");
        const nextRatios = grid.dataset.draggingRatios;
        grid.style.gridTemplateColumns = "";
        delete grid.dataset.draggingRatios;
        if (nextRatios && nextRatios !== formatRatios(source)) {
          const live = editor.state.doc.nodeAt(groupPos);
          if (live && live.type.name === "columnGroup") {
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(groupPos, undefined, {
                ...live.attrs,
                ratios: nextRatios,
              }),
            );
          }
        }
      };
      document.body.classList.add("qj-col-resizing");
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    [editable, editor, getPos],
  );

  return (
    <NodeViewWrapper
      className="qj-col-item"
      data-column-item=""
      data-bg={bg || undefined}
    >
      {editable && (
        <div className="qj-col-item-tools" contentEditable={false}>
          <button
            type="button"
            className={"qj-col-bg-btn" + (bg ? " is-set" : "")}
            data-bg={bg || "none"}
            title="本栏底色"
            aria-label="本栏底色"
            aria-expanded={paletteOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPaletteOpen((open) => !open)}
          >
            <Palette size={12} />
          </button>
          {siblingCount > MIN_COLS && (
            <button
              type="button"
              className="qj-col-bg-btn is-danger"
              title="删除此栏（有文字时自动并入相邻栏）"
              aria-label="删除此栏"
              onMouseDown={(e) => e.preventDefault()}
              onClick={removeThisColumn}
            >
              <Trash2 size={12} />
            </button>
          )}
          {paletteOpen && (
            <div className="qj-col-bg-pop" role="group" aria-label="本栏底色">
              {COL_BGS.map((item) => (
                <button
                  key={item.id || "none"}
                  type="button"
                  className={
                    "qj-col-bg-swatch" + (bg === item.id ? " is-active" : "")
                  }
                  data-bg={item.id || "none"}
                  title={item.label}
                  aria-label={item.label}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    updateAttributes({ bg: item.id });
                    setPaletteOpen(false);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}
      <NodeViewContent className="qj-col-item-body" />
      {editable && (
        <span
          className="qj-col-resizer"
          contentEditable={false}
          role="separator"
          aria-orientation="vertical"
          title="拖动调整列宽"
          onPointerDown={startResize}
        />
      )}
    </NodeViewWrapper>
  );
}

export const ColumnItem = Node.create({
  name: "columnItem",
  content: "block+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      bg: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-bg") || "",
        renderHTML: (attrs) =>
          attrs.bg ? { "data-bg": String(attrs.bg) } : {},
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-column-item]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-column-item": "",
        class: "qj-col-item",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnItemView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qj-col-item-tools, .qj-col-resizer"));
      },
    });
  },

  renderMarkdown(node, helpers) {
    return helpers.renderChildren(node.content || []).trim();
  },
});

export const ColumnGroup = Node.create({
  name: "columnGroup",
  group: "block",
  content: "columnItem+",
  defining: true,
  isolating: true,

  addAttributes() {
    return {
      columns: {
        default: 2,
        parseHTML: (el) => Number(el.getAttribute("data-columns")) || 2,
        renderHTML: (attrs) => ({ "data-columns": String(attrs.columns || 2) }),
      },
      /** 列宽比例，如 "1.6,1,1"；空 = 等宽 */
      ratios: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-ratios") || "",
        renderHTML: (attrs) =>
          attrs.ratios ? { "data-ratios": String(attrs.ratios) } : {},
      },
      /* 旧版有整组底色（data-tone）：已废弃，底色改到每列自己的 bg 上。
         旧文档里的 data-tone 会被当作未知属性忽略。 */
    };
  },

  parseHTML() {
    return [{ tag: "div[data-column-group]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-column-group": "",
        class: "qj-col-group",
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnGroupView, {
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest(".qj-col-toolbar, .qj-col-resizer"));
      },
    });
  },

  renderMarkdown(node, helpers) {
    const cols = Array.isArray(node.content) ? node.content : [];
    return cols
      .map((col) => helpers.renderChildren(col.content || []).trim())
      .filter(Boolean)
      .join("\n\n---\n\n");
  },
});
