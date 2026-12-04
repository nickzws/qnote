import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  FolderTree,
  Highlighter,
  Image as ImageIcon,
  Leaf,
  ListTree,
  Paperclip,
  PanelLeft,
  Square,
  Files,
  X,
} from "lucide-react";

export type DocOutlineItem = {
  pos: number;
  level: number;
  title: string;
  /** 问答目录项的完整问题，用于悬浮提示（目录标题会被截断） */
  fullTitle?: string;
  taskDone?: number;
  taskTotal?: number;
  highlightCount?: number;
  /** 该项的来源：标题 / 问答 / 步骤，用于目录里做轻量区分 */
  kind?: "heading" | "qa" | "step";
};
export type DocHighlightSection = {
  sectionKey: string;
  sectionTitle: string;
  count: number;
  level?: number;
  pos?: number;
};
export type DocTaskItem = { pos: number; text: string; checked: boolean };
export type DocAttachmentItem = { src: string; alt: string };
export type DocSubpageItem = { title: string; filename: string };

export type DocPanelTab = "outline" | "tasks" | "attachments" | "subpages";

export function DocumentPanel({
  root,
  notePath,
  noteName,
  outline,
  tasks,
  attachments,
  subpages,
  editable,
  highlightOnly = false,
  highlightSections = [],
  embedded = false,
  rootNoteName,
  isViewingRoot = true,
  activeSubpageFilename = null,
  currentOutline,
  currentSubpages,
  subpageOutlines = {},
  subpageChildrenMap = {},
  onRequestSubpageOutline,
  onReturnToRoot,
  onOpenSubpageHeading,
  onJumpToPos,
  onJumpToHighlightSection,
  onToggleTask,
  onOpenSubpage,
  onOpenSubpageInRight,
  onSwitchToFiles,
  onCollapse,
}: {
  root?: string;
  notePath?: string;
  noteName: string;
  outline: DocOutlineItem[];
  tasks: DocTaskItem[];
  attachments: DocAttachmentItem[];
  subpages: DocSubpageItem[];
  editable: boolean;
  highlightOnly?: boolean;
  highlightSections?: DocHighlightSection[];
  embedded?: boolean;
  rootNoteName?: string;
  isViewingRoot?: boolean;
  activeSubpageFilename?: string | null;
  currentOutline?: DocOutlineItem[];
  currentSubpages?: DocSubpageItem[];
  subpageOutlines?: Record<string, DocOutlineItem[]>;
  subpageChildrenMap?: Record<string, DocSubpageItem[]>;
  onRequestSubpageOutline?: (filename: string) => void;
  onReturnToRoot?: (headingTitle?: string) => void;
  onOpenSubpageHeading?: (
    filename: string,
    headingTitle: string,
    pos?: number,
  ) => void;
  onJumpToPos: (pos: number) => void;
  onJumpToHighlightSection?: (sectionKey: string) => void;
  onToggleTask: (pos: number) => void;
  onOpenSubpage: (filename: string) => void;
  onOpenSubpageInRight?: (filename: string) => void;
  onSwitchToFiles: () => void;
  onCollapse: () => void;
}) {
  const [tab, setTab] = useState<DocPanelTab>("outline");
  const [outlineScope, setOutlineScope] = useState<"current" | "full">(() => {
    try {
      const saved = localStorage.getItem("qingji.outline-scope");
      return saved === "full" ? "full" : "current";
    } catch {
      return "current";
    }
  });
  const handleOutlineScopeChange = (next: "current" | "full") => {
    setOutlineScope(next);
    try {
      localStorage.setItem("qingji.outline-scope", next);
    } catch {
      /* ignore */
    }
  };
  const showingCurrentOnly = !isViewingRoot && outlineScope === "current";
  const displayOutline = showingCurrentOnly ? (currentOutline ?? []) : outline;
  const displaySubpages = showingCurrentOnly
    ? (currentSubpages ?? [])
    : subpages;
  const [activePos, setActivePos] = useState<number | null>(null);
  const [activeHlKey, setActiveHlKey] = useState<string | null>(null);
  const [expandedSubpages, setExpandedSubpages] = useState<
    Record<string, boolean>
  >({});
  const [hoverTip, setHoverTip] = useState<{
    text: string;
    top: number;
    left: number;
  } | null>(null);
  const [previewImage, setPreviewImage] = useState<{
    title: string;
    url: string;
    loading: boolean;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (!previewImage) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPreviewImage(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage]);

  const isImageAttachment = (src: string) =>
    /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)(?:$|\?)/i.test(src.trim()) ||
    /^data:image\//i.test(src.trim());

  const openAttachmentPreview = async (att: DocAttachmentItem, filename: string) => {
    const src = att.src.trim();
    const title = att.alt || filename;
    if (/^(?:https?:|data:image\/)/i.test(src)) {
      setPreviewImage({ title, url: src, loading: false });
      return;
    }
    if (!root || !notePath || !isTauri()) {
      setPreviewImage({
        title,
        url: src,
        loading: false,
        error: isTauri() ? "缺少笔记路径信息，无法加载预览。" : undefined,
      });
      return;
    }
    setPreviewImage({ title, url: "", loading: true });
    try {
      const dataUrl = await invoke<string>("read_asset", {
        root,
        path: notePath,
        asset: src,
      });
      setPreviewImage({ title, url: dataUrl, loading: false });
    } catch (err) {
      setPreviewImage({
        title,
        url: "",
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const showHoverTip = (
    el: HTMLElement,
    fullText: string,
    forceShow = false,
  ) => {
    const span = el.querySelector(
      ".qj-outline-title-text, .qj-outline-hl-title",
    ) as HTMLElement | null;
    const overflowed = Boolean(
      span && span.scrollWidth > span.clientWidth + 1,
    );
    if (!overflowed && !forceShow) {
      setHoverTip(null);
      return;
    }
    const rect = el.getBoundingClientRect();
    const maxLeft = Math.max(12, window.innerWidth - 340);
    const left = Math.min(rect.right + 8, maxLeft);
    const top = Math.max(12, Math.min(window.innerHeight - 44, rect.top));
    setHoverTip({ text: fullText, top, left });
  };
  const clearHoverTip = () => setHoverTip(null);

  useEffect(() => {
    setHoverTip(null);
  }, [tab, outline, subpages]);

  // 当前正在浏览某个子页面时，自动展开该子页面的目录节点
  useEffect(() => {
    if (!activeSubpageFilename) return;
    setExpandedSubpages((prev) =>
      prev[activeSubpageFilename]
        ? prev
        : { ...prev, [activeSubpageFilename]: true },
    );
    onRequestSubpageOutline?.(activeSubpageFilename);
  }, [activeSubpageFilename, onRequestSubpageOutline]);

  const toggleSubpageExpand = (filename: string) => {
    setExpandedSubpages((prev) => {
      const nextOpen = !prev[filename];
      if (nextOpen) onRequestSubpageOutline?.(filename);
      return { ...prev, [filename]: nextOpen };
    });
  };

  const innerContent = (
    <>
      {!embedded && (
        <div className="qj-doc-panel-top">
          <button
            type="button"
            className="qj-collapse-btn"
            title="收起侧栏"
            aria-label="收起侧栏"
            onClick={onCollapse}
          >
            <PanelLeft size={15} />
            <ChevronLeft size={13} />
          </button>
        </div>
      )}

      <div
        className={embedded ? "qj-doc-subtabs" : "qj-doc-tabs"}
        role="tablist"
        aria-label="文档信息切换"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "outline"}
          className={tab === "outline" ? "active" : ""}
          title={outline.length > 0 ? `目录 (${outline.length})` : "目录"}
          aria-label="目录"
          onClick={() => setTab("outline")}
        >
          <ListTree size={15} />
          {outline.length > 0 && (
            <span className="qj-doc-tab-count">{outline.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tasks"}
          className={tab === "tasks" ? "active" : ""}
          title={tasks.length > 0 ? `任务 (${tasks.length})` : "任务"}
          aria-label="任务"
          onClick={() => setTab("tasks")}
        >
          <CheckSquare size={15} />
          {tasks.length > 0 && (
            <span className="qj-doc-tab-count">{tasks.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "attachments"}
          className={tab === "attachments" ? "active" : ""}
          title={attachments.length > 0 ? `附件 (${attachments.length})` : "附件"}
          aria-label="附件"
          onClick={() => setTab("attachments")}
        >
          <Paperclip size={15} />
          {attachments.length > 0 && (
            <span className="qj-doc-tab-count">{attachments.length}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "subpages"}
          className={tab === "subpages" ? "active" : ""}
          title={subpages.length > 0 ? `子页面 (${subpages.length})` : "子页面"}
          aria-label="子页面"
          onClick={() => setTab("subpages")}
        >
          <Files size={15} />
          {subpages.length > 0 && (
            <span className="qj-doc-tab-count">{subpages.length}</span>
          )}
        </button>
      </div>

      {!embedded && (
        <div className="qj-doc-panel-head">
          <span>
            {tab === "outline"
              ? "目录"
              : tab === "tasks"
                ? "任务"
                : tab === "attachments"
                  ? "附件"
                  : "子页面"}
          </span>
        </div>
      )}

      <div className="qj-doc-panel-body" onScroll={clearHoverTip}>
        {tab === "outline" && (
          <>
            {highlightOnly ? (
              <div className="qj-doc-list">
                <div className="qj-highlight-filter-pill">
                  <Highlighter size={12} />
                  <span>仅显示含高亮章节（{highlightSections.length}）</span>
                </div>
                {highlightSections.length ? (
                  highlightSections.map((sec, idx) => (
                    <button
                      key={`hl-${sec.sectionKey}-${idx}`}
                      type="button"
                      className={
                        "qj-doc-outline-item qj-outline-hl-row " +
                        ((activeHlKey === null
                          ? idx === 0
                          : activeHlKey === sec.sectionKey)
                          ? "active"
                          : "")
                      }
                      style={{
                        paddingLeft:
                          14 + Math.max(0, (sec.level || 1) - 1) * 12,
                      }}
                      onClick={() => {
                        setActiveHlKey(sec.sectionKey);
                        onJumpToHighlightSection?.(sec.sectionKey);
                      }}
                    >
                      <span className="qj-outline-hl-title">
                        {sec.sectionTitle}
                      </span>
                      <span className="qj-outline-hl-badge">{sec.count}</span>
                    </button>
                  ))
                ) : (
                  <p className="qj-doc-empty">当前笔记暂无高亮章节</p>
                )}
              </div>
            ) : (
              <div className="qj-doc-list">
                {!isViewingRoot && (
                  <div className="qj-doc-scope-bar">
                    <div
                      className="qj-doc-scope-switch"
                      role="group"
                      aria-label="子页面目录显示范围"
                    >
                      <button
                        type="button"
                        className={
                          "qj-doc-scope-btn" +
                          (outlineScope === "current" ? " active" : "")
                        }
                        onClick={() => handleOutlineScopeChange("current")}
                      >
                        当前页
                      </button>
                      <button
                        type="button"
                        className={
                          "qj-doc-scope-btn" +
                          (outlineScope === "full" ? " active" : "")
                        }
                        onClick={() => handleOutlineScopeChange("full")}
                      >
                        完整目录
                      </button>
                    </div>
                  </div>
                )}
                {!isViewingRoot && rootNoteName && (
                  <button
                    type="button"
                    className="qj-doc-root-anchor"
                    title={`返回父文档：${rootNoteName}`}
                    onClick={() => onReturnToRoot?.()}
                  >
                    <FileText size={13} />
                    <span className="qj-outline-title-text">{rootNoteName}</span>
                    <span className="qj-doc-root-tag">父页</span>
                  </button>
                )}
                {displayOutline.length ? (
                  displayOutline.map((item, idx) => {
                    const total = item.taskTotal || 0;
                    const done = item.taskDone || 0;
                    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                    const allDone = total > 0 && done >= total;
                    const isItemActive =
                      (isViewingRoot || showingCurrentOnly) &&
                      (activePos === null
                        ? idx === 0
                        : activePos === item.pos);
                    return (
                      <button
                        key={`${item.pos}-${idx}`}
                        type="button"
                        data-level={item.level}
                        className={
                          "qj-doc-outline-item " +
                          (item.kind === "step" ? "is-step " : "") +
                          (total > 0 ? "has-progress " : "") +
                          (isItemActive ? "active" : "")
                        }
                        style={{
                          paddingLeft:
                            10 + (Math.max(1, item.level) - 1) * 10,
                        }}
                        onMouseEnter={(e) => {
                          const truncatedQa =
                            Boolean(item.fullTitle) &&
                            item.title.endsWith("…");
                          showHoverTip(
                            e.currentTarget,
                            item.fullTitle || item.title,
                            truncatedQa,
                          );
                        }}
                        onMouseLeave={clearHoverTip}
                        onClick={() => {
                          if (
                            !isViewingRoot &&
                            !showingCurrentOnly &&
                            onReturnToRoot
                          ) {
                            onReturnToRoot(item.fullTitle || item.title);
                            return;
                          }
                          setActivePos(item.pos);
                          onJumpToPos(item.pos);
                        }}
                      >
                        <span className="qj-outline-title-text">
                          {item.title}
                        </span>
                        {total > 0 && (
                          <span
                            className={
                              "qj-outline-progress " +
                              (allDone
                                ? "done"
                                : done > 0
                                  ? "partial"
                                  : "empty")
                            }
                            aria-label={`任务进度 ${done}/${total}`}
                          >
                            <span className="qj-outline-fraction">
                              {done}/{total}
                            </span>
                            {allDone ? (
                              <Check size={12} className="qj-outline-check" />
                            ) : (
                              <span
                                className="qj-outline-ring"
                                style={{
                                  background:
                                    done > 0
                                      ? `conic-gradient(var(--accent) ${pct}%, var(--line) 0)`
                                      : undefined,
                                }}
                              />
                            )}
                          </span>
                        )}
                      </button>
                    );
                  })
                ) : (
                  displaySubpages.length === 0 && (
                    <p className="qj-doc-empty">暂无标题</p>
                  )
                )}
                {displaySubpages.length > 0 &&
                  (() => {
                    const renderSubpageNodes = (
                      items: DocSubpageItem[],
                      depth: number,
                      visited: Set<string>,
                    ) => (
                      <div
                        className={
                          depth === 0
                            ? "qj-doc-subpages-inline"
                            : "qj-doc-subpage-nested"
                        }
                      >
                        {items.map((sp, idx) => {
                          if (visited.has(sp.filename) || depth > 5) return null;
                          const nextVisited = new Set(visited);
                          nextVisited.add(sp.filename);
                          const isActiveSp =
                            activeSubpageFilename === sp.filename;
                          const isExpanded = Boolean(
                            expandedSubpages[sp.filename] || isActiveSp,
                          );
                          const spOutline = subpageOutlines[sp.filename];
                          const spChildren =
                            subpageChildrenMap[sp.filename] ?? [];
                          return (
                            <div
                              key={`${sp.filename}-${depth}-${idx}`}
                              className="qj-doc-subpage-group"
                            >
                              <div
                                className={
                                  "qj-doc-subpage-mini-row" +
                                  (isActiveSp ? " active" : "")
                                }
                              >
                                <button
                                  type="button"
                                  className="qj-doc-subpage-chevron"
                                  aria-label={
                                    isExpanded
                                      ? "收起子页面目录"
                                      : "展开子页面目录"
                                  }
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    toggleSubpageExpand(sp.filename)
                                  }
                                >
                                  {isExpanded ? (
                                    <ChevronDown size={12} />
                                  ) : (
                                    <ChevronRight size={12} />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="qj-doc-subpage-mini"
                                  onMouseEnter={(e) =>
                                    showHoverTip(
                                      e.currentTarget,
                                      sp.title || sp.filename,
                                    )
                                  }
                                  onMouseLeave={clearHoverTip}
                                  onClick={() => {
                                    setExpandedSubpages((prev) => ({
                                      ...prev,
                                      [sp.filename]: true,
                                    }));
                                    onRequestSubpageOutline?.(sp.filename);
                                    onOpenSubpage(sp.filename);
                                  }}
                                >
                                  <Leaf size={13} />
                                  <span className="qj-outline-title-text">
                                    {sp.title || sp.filename}
                                  </span>
                                </button>
                                {onOpenSubpageInRight && (
                                  <button
                                    type="button"
                                    className="qj-doc-subpage-split-btn"
                                    title="在右侧分栏打开"
                                    aria-label={`在右侧分栏打开 ${sp.title || sp.filename}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenSubpageInRight(sp.filename);
                                    }}
                                  >
                                    <Columns2 size={13} />
                                  </button>
                                )}
                              </div>
                              {isExpanded && (
                                <div className="qj-doc-subpage-children">
                                  {spOutline && spOutline.length > 0 ? (
                                    spOutline.map((child, cIdx) => (
                                      <button
                                        key={`${sp.filename}-h-${child.pos}-${cIdx}`}
                                        type="button"
                                        className={
                                          "qj-doc-outline-item qj-doc-subpage-heading" +
                                          (isActiveSp && activePos === child.pos
                                            ? " active"
                                            : "")
                                        }
                                        style={{
                                          paddingLeft:
                                            12 +
                                            (Math.max(1, child.level) - 1) * 10,
                                        }}
                                        onMouseEnter={(e) => {
                                          const truncatedQa =
                                            Boolean(child.fullTitle) &&
                                            child.title.endsWith("…");
                                          showHoverTip(
                                            e.currentTarget,
                                            child.fullTitle || child.title,
                                            truncatedQa,
                                          );
                                        }}
                                        onMouseLeave={clearHoverTip}
                                        onClick={() => {
                                          if (isActiveSp) {
                                            setActivePos(child.pos);
                                            onJumpToPos(child.pos);
                                          } else {
                                            onOpenSubpageHeading?.(
                                              sp.filename,
                                              child.fullTitle || child.title,
                                              child.pos,
                                            );
                                          }
                                        }}
                                      >
                                        <span className="qj-outline-title-text">
                                          {child.title}
                                        </span>
                                      </button>
                                    ))
                                  ) : spChildren.length === 0 ? (
                                    <p className="qj-doc-subpage-empty">
                                      暂无标题
                                    </p>
                                  ) : null}
                                  {spChildren.length > 0 &&
                                    renderSubpageNodes(
                                      spChildren,
                                      depth + 1,
                                      nextVisited,
                                    )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                    return renderSubpageNodes(displaySubpages, 0, new Set());
                  })()}
              </div>
            )}
          </>
        )}

        {tab === "tasks" && (
          <div className="qj-doc-list">
            <div className="qj-doc-task-path">{noteName}</div>
            {tasks.length ? (
              tasks.map((item, idx) => (
                <button
                  key={`${item.pos}-${idx}`}
                  type="button"
                  className={"qj-doc-task-item " + (item.checked ? "done" : "")}
                  disabled={!editable}
                  onClick={() => onToggleTask(item.pos)}
                >
                  {item.checked ? (
                    <CheckSquare size={15} className="qj-task-icon done" />
                  ) : (
                    <Square size={15} className="qj-task-icon" />
                  )}
                  <span>{item.text || "空任务项"}</span>
                </button>
              ))
            ) : (
              <p className="qj-doc-empty">当前笔记暂无任务</p>
            )}
          </div>
        )}

        {tab === "attachments" && (
          <div className="qj-doc-list">
            {attachments.length ? (
              attachments.map((att, idx) => {
                const filename = decodeURIComponent(
                  att.src.split("/").pop() || att.src,
                );
                const isImg = isImageAttachment(att.src);
                if (isImg) {
                  return (
                    <button
                      key={`${att.src}-${idx}`}
                      type="button"
                      className="qj-doc-attach-item is-image"
                      title={`点击预览图片：${filename}`}
                      onClick={() => void openAttachmentPreview(att, filename)}
                    >
                      <ImageIcon size={14} />
                      <span>{att.alt || filename}</span>
                    </button>
                  );
                }
                return (
                  <div key={`${att.src}-${idx}`} className="qj-doc-attach-item">
                    <Paperclip size={14} />
                    <span title={filename}>{att.alt || filename}</span>
                  </div>
                );
              })
            ) : (
              <p className="qj-doc-empty">当前笔记暂无附件</p>
            )}
          </div>
        )}

        {tab === "subpages" && (
          <div className="qj-doc-list">
            {subpages.length ? (
              subpages.map((sp, idx) => (
                <div key={`${sp.filename}-${idx}`} className="qj-doc-subpage-row">
                  <button
                    type="button"
                    className="qj-doc-subpage-item"
                    onMouseEnter={(e) =>
                      showHoverTip(e.currentTarget, sp.title || sp.filename)
                    }
                    onMouseLeave={clearHoverTip}
                    onClick={() => onOpenSubpage(sp.filename)}
                  >
                    <Leaf size={15} />
                    <span className="qj-outline-title-text">
                      {sp.title || sp.filename}
                    </span>
                  </button>
                  {onOpenSubpageInRight && (
                    <button
                      type="button"
                      className="qj-doc-subpage-split-btn"
                      title="在右侧分栏打开"
                      aria-label={`在右侧分栏打开 ${sp.title || sp.filename}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSubpageInRight(sp.filename);
                      }}
                    >
                      <Columns2 size={13} />
                    </button>
                  )}
                </div>
              ))
            ) : (
              <p className="qj-doc-empty">当前笔记暂无子页面</p>
            )}
          </div>
        )}
      </div>

      {!embedded && (
        <div className="qj-doc-switcher">
          <div className="qj-switcher-pill">
            <button
              type="button"
              title="文件视图"
              aria-label="切换到文件视图"
              onClick={onSwitchToFiles}
            >
              <FolderTree size={16} />
            </button>
            <button
              type="button"
              className="active"
              title="文档视图"
              aria-label="文档视图"
            >
              <FileText size={16} />
            </button>
          </div>
        </div>
      )}
    </>
  );

  const tooltipNode =
    hoverTip && typeof document !== "undefined"
      ? createPortal(
          <div
            className="qj-outline-hover-tip"
            role="tooltip"
            style={{ top: hoverTip.top, left: hoverTip.left }}
          >
            {hoverTip.text}
          </div>,
          document.body,
        )
      : null;

  const previewModalNode =
    previewImage && typeof document !== "undefined"
      ? createPortal(
          <div
            className="qj-img-preview-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`预览图片：${previewImage.title}`}
            onClick={() => setPreviewImage(null)}
          >
            <div
              className="qj-img-preview-dialog"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="qj-img-preview-head">
                <span className="qj-img-preview-title" title={previewImage.title}>
                  {previewImage.title}
                </span>
                <button
                  type="button"
                  className="qj-img-preview-close"
                  aria-label="关闭图片预览"
                  onClick={() => setPreviewImage(null)}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="qj-img-preview-body">
                {previewImage.loading ? (
                  <p className="qj-img-preview-status">正在加载图片…</p>
                ) : previewImage.error ? (
                  <p className="qj-img-preview-status">{previewImage.error}</p>
                ) : (
                  <img src={previewImage.url} alt={previewImage.title} />
                )}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  if (embedded) {
    return (
      <div className="qj-doc-embedded" aria-label="文章目录面板">
        {innerContent}
        {tooltipNode}
        {previewModalNode}
      </div>
    );
  }

  return (
    <aside className="qj-doc-panel" aria-label="文档信息面板">
      {innerContent}
      {tooltipNode}
      {previewModalNode}
    </aside>
  );
}
