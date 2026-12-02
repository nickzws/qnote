import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  Code2,
  GitBranch,
  ListTree,
  Maximize2,
  Minimize2,
  Network,
  Plus,
  Scan,
  Table2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  addChildOutlineItem,
  addSiblingOutlineItem,
  deleteOutlineItem,
  extractOutlineTree,
  toggleOutlineItemCollapsed,
  updateOutlineItemTitle,
  type MindMapLayoutMode,
  type OutlineAttachment,
  type OutlineTreeNode,
} from "./outlineTree";
import { layoutMindMap, type PositionedNode } from "./layout";
import { MindMapNodeEditor } from "./MindMapNodeEditor";

const MUBU_LINE_COLOR = "#7584a8";

/** 将纯文本中的 #标签 渲染为幕布风格浅蓝紫高亮 */
function renderTextWithTags(text: string, keyPrefix: string): ReactNode {
  if (!text.includes("#")) return text;
  const parts = text.split(/(#[^\s#]+)/g);
  return parts.map((part, i) =>
    part.startsWith("#") && part.length > 1 ? (
      <span key={`${keyPrefix}-t-${i}`} className="qj-mm-tag">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** 极简静态行内富文本渲染器（非编辑态零编辑器开销） */
function renderInlineContent(paragraphJson: JSONContent): ReactNode {
  const items = paragraphJson?.content;
  if (!Array.isArray(items) || items.length === 0) {
    return <span className="qj-mm-placeholder">空节点</span>;
  }

  return items.map((node, idx) => {
    if (node.type === "hardBreak") {
      return <br key={idx} />;
    }
    if (node.type === "mathInline") {
      const latex = String(node.attrs?.latex || "");
      return (
        <code key={idx} className="qj-mm-inline-math">
          {latex}
        </code>
      );
    }
    if (node.type !== "text") {
      return null;
    }

    let el: ReactNode = renderTextWithTags(node.text ?? "", `n-${idx}`);
    const marks = Array.isArray(node.marks) ? node.marks : [];
    for (let m = 0; m < marks.length; m++) {
      const mark = marks[m];
      if (mark.type === "bold") {
        el = <strong key={`b-${idx}-${m}`}>{el}</strong>;
      } else if (mark.type === "italic") {
        el = <em key={`i-${idx}-${m}`}>{el}</em>;
      } else if (mark.type === "strike") {
        el = <s key={`s-${idx}-${m}`}>{el}</s>;
      } else if (mark.type === "code") {
        el = (
          <code key={`c-${idx}-${m}`} className="qj-mm-inline-code">
            {el}
          </code>
        );
      } else if (mark.type === "underline") {
        const color = mark.attrs?.color ? String(mark.attrs.color) : undefined;
        const style = mark.attrs?.style === "wavy" ? "wavy" : "solid";
        el = (
          <u
            key={`u-${idx}-${m}`}
            style={{
              textDecorationColor: color,
              textDecorationStyle: style,
            }}
          >
            {el}
          </u>
        );
      } else if (mark.type === "highlight") {
        const bg = mark.attrs?.color ? String(mark.attrs.color) : "#FEF3C7";
        el = (
          <mark
            key={`h-${idx}-${m}`}
            style={{
              backgroundColor: bg,
              borderRadius: "3px",
              padding: "0 2px",
            }}
          >
            {el}
          </mark>
        );
      } else if (mark.type === "textStyle") {
        const color = mark.attrs?.color ? String(mark.attrs.color) : undefined;
        if (color) {
          el = (
            <span key={`ts-${idx}-${m}`} style={{ color }}>
              {el}
            </span>
          );
        }
      } else if (mark.type === "link") {
        const href = String(mark.attrs?.href || "");
        el = (
          <span
            key={`l-${idx}-${m}`}
            className="qj-mm-inline-link"
            title={href}
          >
            {el}
          </span>
        );
      }
    }
    return <span key={idx}>{el}</span>;
  });
}

function findNodeByPos(
  nodes: OutlineTreeNode[],
  targetPos: number,
): OutlineTreeNode | null {
  for (const n of nodes) {
    if (n.pos === targetPos) return n;
    const found = findNodeByPos(n.children, targetPos);
    if (found) return found;
  }
  return null;
}

export function MindMapView({
  editor,
  listNode,
  listPos,
  editable,
  layoutMode,
  notice,
  onDismissNotice,
  onChangeLayout,
  onSwitchToOutline,
}: {
  editor: Editor;
  listNode: ProseMirrorNode;
  listPos: number;
  editable: boolean;
  layoutMode: MindMapLayoutMode;
  notice: string | null;
  onDismissNotice: () => void;
  onChangeLayout: (mode: MindMapLayoutMode) => void;
  onSwitchToOutline: () => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingFocusPos, setPendingFocusPos] = useState<number | null>(null);
  const [previewAttachment, setPreviewAttachment] =
    useState<OutlineAttachment | null>(null);

  const [transform, setTransform] = useState({ x: 24, y: 24, scale: 1 });
  const dragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const { roots, stats } = useMemo(
    () => extractOutlineTree(listNode, listPos),
    [listNode, listPos],
  );

  const layout = useMemo(
    () => layoutMindMap(roots, layoutMode),
    [roots, layoutMode],
  );

  const nodeById = useMemo(() => {
    const map = new Map<string, PositionedNode>();
    for (const n of layout.nodes) map.set(n.id, n);
    return map;
  }, [layout.nodes]);

  const selectedPositioned = selectedId ? nodeById.get(selectedId) ?? null : null;

  // 当通过 Tab/Enter 新增节点后，自动选中并进入编辑态
  useEffect(() => {
    if (pendingFocusPos === null) return;
    const found = findNodeByPos(roots, pendingFocusPos);
    if (found) {
      setSelectedId(found.id);
      setEditingId(found.id);
      setPendingFocusPos(null);
    }
  }, [roots, pendingFocusPos]);

  const fitView = useCallback(() => {
    const el = viewportRef.current;
    if (!el || layout.width <= 0 || layout.height <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 28;
    const sx = (rect.width - pad * 2) / layout.width;
    const sy = (rect.height - pad * 2) / layout.height;
    // 默认不超过 100%（scale=1），避免 Retina 屏小数倍放大导致文字和线条发糊
    const rawScale = Math.min(1, Math.min(sx, sy));
    const scale = rawScale >= 0.96 ? 1 : Math.max(0.45, Math.round(rawScale * 100) / 100);
    const x = Math.round((rect.width - layout.width * scale) / 2);
    const y = Math.round((rect.height - layout.height * scale) / 2);
    setTransform({ x, y, scale });
  }, [layout.width, layout.height]);

  // 初次进入导图、切换布局方向或切换全屏时自动适配画布
  const hasFittedRef = useRef(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      fitView();
      hasFittedRef.current = true;
    });
    return () => cancelAnimationFrame(id);
  }, [layoutMode, fullscreen, fitView]);

  useEffect(() => {
    if (!hasFittedRef.current) {
      fitView();
    }
  }, [fitView]);

  const zoomBy = useCallback((factor: number) => {
    const el = viewportRef.current;
    setTransform((prev) => {
      const nextScale = Math.max(0.35, Math.min(2.2, prev.scale * factor));
      if (!el) return { ...prev, scale: nextScale };
      const rect = el.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  }, []);

  const handleAddChild = useCallback(() => {
    if (!editable || !selectedPositioned?.node) return;
    const res = addChildOutlineItem(editor, selectedPositioned.node.pos);
    if (res) setPendingFocusPos(res.newItemPos);
  }, [editable, editor, selectedPositioned]);

  const handleAddSibling = useCallback(() => {
    if (!editable || !selectedPositioned?.node) return;
    const res = addSiblingOutlineItem(editor, selectedPositioned.node.pos);
    if (res) setPendingFocusPos(res.newItemPos);
  }, [editable, editor, selectedPositioned]);

  const handleDeleteSelected = useCallback(() => {
    if (!editable || !selectedPositioned?.node) return;
    const parentId = selectedPositioned.parentId;
    if (deleteOutlineItem(editor, selectedPositioned.node.pos)) {
      setEditingId(null);
      setSelectedId(parentId && parentId !== "__virtual_root__" ? parentId : null);
    }
  }, [editable, editor, selectedPositioned]);

  // 导图画布快捷键（非节点编辑态）
  const handleCanvasKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (editingId) return;

      if (e.key === "Escape") {
        if (previewAttachment) {
          setPreviewAttachment(null);
        } else if (fullscreen) {
          setFullscreen(false);
        } else {
          setSelectedId(null);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) editor.commands.redo();
        else editor.commands.undo();
        return;
      }

      if (!selectedPositioned?.node) return;

      if (e.key === "Tab" && editable) {
        e.preventDefault();
        e.stopPropagation();
        handleAddChild();
      } else if (e.key === "Enter" && editable) {
        e.preventDefault();
        e.stopPropagation();
        handleAddSibling();
      } else if ((e.key === "Backspace" || e.key === "Delete") && editable) {
        e.preventDefault();
        e.stopPropagation();
        handleDeleteSelected();
      } else if ((e.key === " " || e.key === "F2") && editable) {
        e.preventDefault();
        e.stopPropagation();
        setEditingId(selectedPositioned.id);
      }
    },
    [
      editingId,
      previewAttachment,
      fullscreen,
      editor,
      selectedPositioned,
      editable,
      handleAddChild,
      handleAddSibling,
      handleDeleteSelected,
    ],
  );

  // 画布拖拽平移
  const handlePointerDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".qj-mm-node")) return;
    setSelectedId(null);
    setEditingId(null);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: transform.x,
      originY: transform.y,
    };
    setDragging(true);
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      setTransform((prev) => ({
        ...prev,
        x: d.originX + (e.clientX - d.startX),
        y: d.originY + (e.clientY - d.startY),
      }));
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging]);

  // 滚轮缩放：内联模式下仅 Ctrl/Cmd + 滚轮缩放，不抢占正文滚动；全屏模式下直接支持滚轮缩放
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!fullscreen && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.09 : 0.92;
    zoomBy(factor);
  };

  const inlineHeight = Math.max(
    280,
    Math.min(480, Math.ceil(layout.height + 64)),
  );

  const canvasBody = (
    <div
      className={`qj-mm-shell ${fullscreen ? "is-fullscreen" : ""}`}
      tabIndex={0}
      onKeyDown={handleCanvasKeyDown}
      contentEditable={false}
    >
      <div className="qj-mm-toolbar">
        <div className="qj-mm-toolbar-left">
          <span className="qj-mm-badge">
            <Network size={13} />
            <span>思维导图</span>
            <span className="qj-mm-count">{stats.totalNodes} 节点</span>
          </span>

          <div className="qj-mm-seg" role="group" aria-label="布局方向">
            <button
              type="button"
              className={layoutMode === "right" ? "active" : ""}
              onClick={() => onChangeLayout("right")}
              title="向右展开：全部节点从中心向右侧树状展开"
            >
              向右
            </button>
            <button
              type="button"
              className={layoutMode === "both" ? "active" : ""}
              onClick={() => onChangeLayout("both")}
              title="左右双向：子节点均匀分布在中心主题两侧"
            >
              双向
            </button>
          </div>

          {editable && selectedPositioned?.node && (
            <div className="qj-mm-edit-actions">
              <button
                type="button"
                className="qj-mm-tool-btn"
                onClick={handleAddChild}
                title="添加子节点（Tab）：在当前选中节点下新增子分支"
              >
                <GitBranch size={13} />
                <span>子节点</span>
              </button>
              <button
                type="button"
                className="qj-mm-tool-btn"
                onClick={handleAddSibling}
                title="添加同级节点（Enter）：在当前节点旁新增平级节点"
              >
                <Plus size={13} />
                <span>同级</span>
              </button>
              <button
                type="button"
                className="qj-mm-tool-btn is-danger"
                onClick={handleDeleteSelected}
                title="删除节点（Delete）：移除当前选中节点及其子节点"
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="qj-mm-toolbar-right">
          <button
            type="button"
            className="qj-mm-icon-btn"
            onClick={() => zoomBy(0.86)}
            title="缩小画布：查看更多思维导图全貌"
            aria-label="缩小"
          >
            <ZoomOut size={14} />
          </button>
          <span className="qj-mm-zoom-label">
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            type="button"
            className="qj-mm-icon-btn"
            onClick={() => zoomBy(1.16)}
            title="放大画布：近距离查看分支文字细节"
            aria-label="放大"
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="qj-mm-icon-btn"
            onClick={fitView}
            title="适配画布：自动缩放居中展示整张思维导图"
            aria-label="适配画布"
          >
            <Scan size={14} />
          </button>
          <button
            type="button"
            className="qj-mm-icon-btn"
            onClick={() => setFullscreen((v) => !v)}
            title={
              fullscreen
                ? "退出全屏（Esc）：恢复内嵌视图"
                : "全屏查看：放大到全屏专注梳理思维导图"
            }
            aria-label={fullscreen ? "退出全屏" : "全屏查看"}
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="qj-mm-switch-btn"
            onClick={() => {
              setFullscreen(false);
              onSwitchToOutline();
            }}
            title="切换回大纲：把当前思维导图切回文本大纲视图"
          >
            <ListTree size={13} />
            <span>大纲</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="qj-mm-notice" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="qj-mm-notice-close"
            aria-label="关闭提示"
            onClick={onDismissNotice}
          >
            <X size={13} />
          </button>
        </div>
      )}

      <div
        ref={viewportRef}
        className={`qj-mm-viewport ${dragging ? "is-dragging" : ""}`}
        style={fullscreen ? undefined : { height: `${inlineHeight}px` }}
        onMouseDown={handlePointerDown}
        onWheel={handleWheel}
      >
        <div
          className="qj-mm-stage"
          style={{
            width: `${layout.width}px`,
            height: `${layout.height}px`,
            transform:
              transform.scale === 1
                ? `translate(${Math.round(transform.x)}px, ${Math.round(transform.y)}px)`
                : `translate(${Math.round(transform.x)}px, ${Math.round(transform.y)}px) scale(${transform.scale})`,
          }}
        >
          <svg
            className="qj-mm-edges"
            width={layout.width}
            height={layout.height}
            viewBox={`0 0 ${layout.width} ${layout.height}`}
          >
            {layout.edges.map((edge) => (
              <path
                key={edge.id}
                d={edge.path}
                fill="none"
                stroke={MUBU_LINE_COLOR}
                strokeOpacity={0.85}
                strokeWidth={1.6}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </svg>

          {layout.nodes.map((item) => {
            const isSelected = selectedId === item.id;
            const isEditing = editingId === item.id && Boolean(item.node);
            const hasChildren = Boolean(item.node && item.node.children.length > 0);
            const isCollapsed = Boolean(item.node?.collapsed);

            return (
              <div
                key={item.id}
                className={[
                  "qj-mm-node",
                  item.depth === 0 ? "is-root" : item.depth === 1 ? "is-branch" : "is-leaf",
                  isSelected ? "is-selected" : "",
                  isEditing ? "is-editing" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                style={{
                  left: `${item.x}px`,
                  top: `${item.y}px`,
                  width: `${item.width}px`,
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  if (!item.isVirtualRoot) {
                    setSelectedId(item.id);
                  }
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (editable && item.node) {
                    setSelectedId(item.id);
                    setEditingId(item.id);
                  }
                }}
              >
                {isEditing && item.node ? (
                  <MindMapNodeEditor
                    initialParagraph={item.node.titleJson}
                    onCommit={(paraJson) => {
                      updateOutlineItemTitle(editor, item.node!.pos, paraJson);
                      setEditingId(null);
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                ) : (
                  <div className="qj-mm-node-text">
                    {item.node ? renderInlineContent(item.node.titleJson) : item.label}
                  </div>
                )}

                {item.node && item.node.attachments.length > 0 && (
                  <div className="qj-mm-attachments">
                    {item.node.attachments.map((att, idx) => {
                      if (att.kind === "image") {
                        return (
                          <button
                            key={idx}
                            type="button"
                            className="qj-mm-att-img-btn"
                            title="点击预览图片"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewAttachment(att);
                            }}
                          >
                            <img
                              src={att.src}
                              alt={att.alt || "节点图片"}
                              loading="lazy"
                              className="qj-mm-att-thumb"
                            />
                          </button>
                        );
                      }
                      if (att.kind === "code") {
                        return (
                          <button
                            key={idx}
                            type="button"
                            className="qj-mm-att-pill"
                            title="点击预览代码块"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewAttachment(att);
                            }}
                          >
                            <Code2 size={11} />
                            <span>
                              {att.language} · {att.lines}行
                            </span>
                          </button>
                        );
                      }
                      return (
                        <button
                          key={idx}
                          type="button"
                          className="qj-mm-att-pill"
                          title="点击预览表格"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPreviewAttachment(att);
                          }}
                        >
                          <Table2 size={11} />
                          <span>
                            表格 · {att.rows}×{att.cols}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {hasChildren && item.node && (
                  <button
                    type="button"
                    className={`qj-mm-fold-btn ${
                      item.side === "left" ? "is-left" : "is-right"
                    } ${isCollapsed ? "is-collapsed" : "is-expanded"} ${
                      item.depth >= 2 ? "is-underline-node" : ""
                    }`}
                    title={isCollapsed ? `展开 ${item.node.descendantCount} 个子节点` : "收起分支"}
                    aria-label={isCollapsed ? "展开分支" : "收起分支"}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleOutlineItemCollapsed(editor, item.node!.pos);
                    }}
                  >
                    {isCollapsed ? item.node.descendantCount : "−"}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="qj-mm-hint" aria-hidden="true">
          双击编辑 · Tab 加子节点 · Enter 加同级 · 拖拽画布平移
        </div>
      </div>

      {previewAttachment && (
        <div
          className="qj-mm-preview-backdrop"
          onClick={() => setPreviewAttachment(null)}
        >
          <div
            className="qj-mm-preview-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="qj-mm-preview-head">
              <span>
                {previewAttachment.kind === "image"
                  ? "图片预览"
                  : previewAttachment.kind === "code"
                    ? `代码块 · ${previewAttachment.language}`
                    : `表格预览 · ${previewAttachment.rows}×${previewAttachment.cols}`}
              </span>
              <div className="qj-mm-preview-actions">
                <button
                  type="button"
                  className="qj-mm-switch-btn"
                  onClick={() => {
                    setPreviewAttachment(null);
                    setFullscreen(false);
                    onSwitchToOutline();
                  }}
                >
                  切回大纲编辑
                </button>
                <button
                  type="button"
                  className="qj-mm-icon-btn"
                  aria-label="关闭预览"
                  onClick={() => setPreviewAttachment(null)}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="qj-mm-preview-body">
              {previewAttachment.kind === "image" && (
                <img
                  src={previewAttachment.src}
                  alt={previewAttachment.alt || "节点图片"}
                  className="qj-mm-preview-img"
                />
              )}
              {previewAttachment.kind === "code" && (
                <pre className="qj-mm-preview-code">
                  <code>{previewAttachment.text}</code>
                </pre>
              )}
              {previewAttachment.kind === "table" && (
                <div className="qj-mm-preview-table-wrap">
                  <table className="qj-mm-preview-table">
                    <tbody>
                      {previewAttachment.previewRows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {row.map((cell, cIdx) =>
                            rIdx === 0 ? (
                              <th key={cIdx}>{cell || "—"}</th>
                            ) : (
                              <td key={cIdx}>{cell}</td>
                            ),
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (fullscreen) {
    return createPortal(
      <div className="qj-mm-fullscreen-backdrop">{canvasBody}</div>,
      document.body,
    );
  }
  return canvasBody;
}
