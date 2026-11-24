import { useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronLeft,
  FileText,
  FolderTree,
  Highlighter,
  ListTree,
  Paperclip,
  PanelLeftClose,
  Square,
  Files,
} from "lucide-react";

export type DocOutlineItem = {
  pos: number;
  level: number;
  title: string;
  taskDone?: number;
  taskTotal?: number;
  highlightCount?: number;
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
  noteName,
  outline,
  tasks,
  attachments,
  subpages,
  editable,
  highlightOnly = false,
  highlightSections = [],
  embedded = false,
  onJumpToPos,
  onJumpToHighlightSection,
  onToggleTask,
  onOpenSubpage,
  onSwitchToFiles,
  onCollapse,
}: {
  noteName: string;
  outline: DocOutlineItem[];
  tasks: DocTaskItem[];
  attachments: DocAttachmentItem[];
  subpages: DocSubpageItem[];
  editable: boolean;
  highlightOnly?: boolean;
  highlightSections?: DocHighlightSection[];
  embedded?: boolean;
  onJumpToPos: (pos: number) => void;
  onJumpToHighlightSection?: (sectionKey: string) => void;
  onToggleTask: (pos: number) => void;
  onOpenSubpage: (filename: string) => void;
  onSwitchToFiles: () => void;
  onCollapse: () => void;
}) {
  const [tab, setTab] = useState<DocPanelTab>("outline");
  const [activePos, setActivePos] = useState<number | null>(null);
  const [activeHlKey, setActiveHlKey] = useState<string | null>(null);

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
            <PanelLeftClose size={15} />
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
          onClick={() => setTab("outline")}
        >
          <ListTree size={embedded ? 13 : 15} />
          <span>目录</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "tasks"}
          className={tab === "tasks" ? "active" : ""}
          onClick={() => setTab("tasks")}
        >
          <CheckSquare size={embedded ? 13 : 15} />
          <span>待办</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "attachments"}
          className={tab === "attachments" ? "active" : ""}
          onClick={() => setTab("attachments")}
        >
          <Paperclip size={embedded ? 13 : 15} />
          <span>附件</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "subpages"}
          className={tab === "subpages" ? "active" : ""}
          onClick={() => setTab("subpages")}
        >
          <Files size={embedded ? 13 : 15} />
          <span>子页面</span>
        </button>
      </div>

      {!embedded && (
        <div className="qj-doc-panel-head">
          <span>
            {tab === "outline"
              ? "目录"
              : tab === "tasks"
                ? "待办"
                : tab === "attachments"
                  ? "附件"
                  : "子页面"}
          </span>
        </div>
      )}

      <div className="qj-doc-panel-body">
        {tab === "outline" && (
          <>
            <div className="qj-doc-meta">
              <strong>{noteName}</strong>
              <span>{highlightOnly ? "高亮目录" : "本文目录"}</span>
            </div>
            {highlightOnly ? (
              <div className="qj-doc-list">
                <div className="qj-highlight-filter-pill">
                  <Highlighter size={12} />
                  <span>仅显示含高亮章节（{highlightSections.length}）</span>
                </div>
                {highlightSections.length ? (
                  highlightSections.map((sec, idx) => (
                    <button
                      key={`${sec.sectionKey}-${idx}`}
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
                {outline.length ? (
                  outline.map((item, idx) => {
                    const total = item.taskTotal || 0;
                    const done = item.taskDone || 0;
                    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                    const allDone = total > 0 && done >= total;
                    return (
                      <button
                        key={`${item.pos}-${idx}`}
                        type="button"
                        className={
                          "qj-doc-outline-item " +
                          (total > 0 ? "has-progress " : "") +
                          ((activePos === null
                            ? idx === 0
                            : activePos === item.pos)
                            ? "active"
                            : "")
                        }
                        style={{
                          paddingLeft:
                            14 + (Math.max(1, item.level) - 1) * 12,
                        }}
                        onClick={() => {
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
                            aria-label={`待办进度 ${done}/${total}`}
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
                  <p className="qj-doc-empty">暂无标题</p>
                )}
                {subpages.length > 0 && (
                  <div className="qj-doc-subpages-inline">
                    {subpages.map((sp, idx) => (
                      <button
                        key={`${sp.filename}-${idx}`}
                        type="button"
                        className="qj-doc-subpage-mini"
                        onClick={() => onOpenSubpage(sp.filename)}
                      >
                        <FileText size={13} />
                        <span>{sp.title || sp.filename}</span>
                      </button>
                    ))}
                  </div>
                )}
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
                  <span>{item.text || "空待办项"}</span>
                </button>
              ))
            ) : (
              <p className="qj-doc-empty">当前笔记暂无待办</p>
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
                <button
                  key={`${sp.filename}-${idx}`}
                  type="button"
                  className="qj-doc-subpage-item"
                  onClick={() => onOpenSubpage(sp.filename)}
                >
                  <FileText size={15} />
                  <span>{sp.title || sp.filename}</span>
                </button>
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

  if (embedded) {
    return (
      <div className="qj-doc-embedded" aria-label="文章目录面板">
        {innerContent}
      </div>
    );
  }

  return (
    <aside className="qj-doc-panel" aria-label="文档信息面板">
      {innerContent}
    </aside>
  );
}
