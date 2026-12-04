import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { EDITOR_STYLE_OPTIONS, type EditorStyle } from "../model";
import { CODE_LANGUAGES } from "../extensions/QNoteCodeBlock";
import {
  EDITOR_FONT_PRESETS,
  INLINE_FONT_SIZE_OPTIONS,
  loadEditorTypography,
  saveEditorTypography,
  type EditorTypographySettings,
} from "../typography";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  CheckSquare,
  Code,
  Image as ImageIcon,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Pin,
  Quote,
  Strikethrough,
  Table2,
  X,
} from "lucide-react";

import { type ContentWidth } from "../contentWidth";
export type { ContentWidth };

const TEXT_COLORS_ROW_1 = [
  { label: "墨色", value: "#2B332C" },
  { label: "灰色", value: "#A1A2AC" },
  { label: "浅灰", value: "#D3D3D8" },
  { label: "紫色", value: "#AA00BD" },
  { label: "蓝色", value: "#174DE6" },
  { label: "青色", value: "#2C7A7B" },
];

const TEXT_COLORS_ROW_2 = [
  { label: "深绿", value: "#3E5546" },
  { label: "竹绿", value: "#5C7562" },
  { label: "黄色", value: "#F8B400" },
  { label: "橙色", value: "#E87500" },
  { label: "红色", value: "#E60012" },
];

export function FormatPopover({
  editor,
  isQNote,
  isInTable,
  contentWidth,
  onContentWidthChange,
  editorStyle = "default",
  onEditorStyleChange,
  documentColor,
  onDocumentColorChange,
  defaultCodeLang,
  onDefaultCodeLangChange,
  onInsertImage,
  onInsertTable,
  onInsertCode,
  onInsertFormula,
  onInsertCallout,
  onInsertQA,
  onInsertToggle,
  onInsertProgressBar,
  onMoveBlock,
  onMoveBlockToEdge,
  onMergeBlocks,
  onSplitBlock,
  onOpenLink,
  popoverRef,
  floatingStyle,
  docked = false,
  pinned = false,
  onTogglePin,
  onClose,
  onActionComplete,
}: {
  editor: Editor;
  isQNote: boolean;
  isInTable: boolean;
  contentWidth: ContentWidth;
  onContentWidthChange: (width: ContentWidth) => void;
  editorStyle?: EditorStyle;
  onEditorStyleChange?: (style: EditorStyle) => void;
  documentColor: string;
  onDocumentColorChange: (color: string) => void;
  defaultCodeLang?: string;
  onDefaultCodeLangChange?: (lang: string) => void;
  onInsertImage: () => void;
  onInsertTable: () => void;
  onInsertCode?: () => void;
  onInsertFormula?: () => void;
  onInsertCallout?: () => void;
  onInsertQA?: () => void;
  onInsertToggle?: () => void;
  onInsertProgressBar?: () => void;
  onMoveBlock: (direction: -1 | 1) => void;
  onMoveBlockToEdge?: (edge: "top" | "bottom") => void;
  onMergeBlocks?: () => void;
  onSplitBlock?: () => void;
  onOpenLink: () => void;
  popoverRef?: React.RefObject<HTMLDivElement | null>;
  floatingStyle?: React.CSSProperties;
  docked?: boolean;
  pinned?: boolean;
  onTogglePin?: () => void;
  onClose?: () => void;
  onActionComplete?: () => void;
}) {
  const isCaption =
    editor.isActive("paragraph") &&
    Boolean(editor.getAttributes("paragraph").caption);
  const currentColor = String(editor.getAttributes("textStyle").color || "");
  const currentFontSize = String(
    editor.getAttributes("textStyle").fontSize || "",
  );
  const [typography, setTypography] = useState<EditorTypographySettings>(() =>
    loadEditorTypography(),
  );
  useEffect(() => {
    const onTypographyChange = (e: Event) => {
      const detail = (e as CustomEvent<EditorTypographySettings>).detail;
      if (detail) setTypography(detail);
    };
    window.addEventListener("qingji:typography-change", onTypographyChange);
    return () =>
      window.removeEventListener("qingji:typography-change", onTypographyChange);
  }, []);
  useEffect(() => {
    const onTypographyChange = (e: Event) => {
      const detail = (e as CustomEvent<EditorTypographySettings>).detail;
      if (detail) setTypography(detail);
    };
    window.addEventListener("qingji:typography-change", onTypographyChange);
    return () =>
      window.removeEventListener("qingji:typography-change", onTypographyChange);
  }, []);
  const updateTypography = (patch: Partial<EditorTypographySettings>) => {
    const next = { ...typography, ...patch };
    setTypography(next);
    saveEditorTypography(next);
  };
  const currentAlign = String(
    editor.getAttributes("paragraph").textAlign ||
      editor.getAttributes("heading").textAlign ||
      "left",
  );

  return (
    <div
      ref={popoverRef}
      className={"qj-format-popover" + (docked ? " is-docked" : "")}
      style={docked ? undefined : floatingStyle}
      role={docked ? "complementary" : "dialog"}
      aria-label="格式面板"
      onMouseDown={(e) => {
        const tag = (e.target as HTMLElement).tagName;
        if (tag !== "INPUT" && tag !== "SELECT") e.preventDefault();
      }}
      onClick={(e) => {
        if (!docked || pinned || !onActionComplete) return;
        const target = e.target as HTMLElement | null;
        if (!target) return;
        if (target.closest("[data-keep-format-open]")) return;
        if (target.closest("button")) {
          window.setTimeout(() => onActionComplete(), 40);
        }
      }}
      onChange={(e) => {
        if (!docked || pinned || !onActionComplete) return;
        const target = e.target as HTMLElement | null;
        if (target?.tagName === "SELECT") {
          window.setTimeout(() => onActionComplete(), 40);
        }
      }}
    >
      <div className="qj-format-header">
        <h3>格式</h3>
        {docked ? (
          <div className="qj-format-header-actions" data-keep-format-open="true">
            {onTogglePin && (
              <button
                type="button"
                className={"qj-format-pin-btn" + (pinned ? " is-pinned" : "")}
                aria-label={pinned ? "取消固定格式栏" : "固定格式栏"}
                aria-pressed={pinned}
                title={
                  pinned
                    ? "已固定：操作后保持显示（点击取消固定）"
                    : "固定在右侧栏（未固定时操作后自动关闭）"
                }
                onClick={onTogglePin}
              >
                <Pin size={13} />
                <span>{pinned ? "已固定" : "固定"}</span>
              </button>
            )}
            {onClose && (
              <button
                type="button"
                className="qj-anno-close-btn"
                aria-label="关闭格式栏"
                title="关闭格式栏"
                onClick={onClose}
              >
                <X size={14} />
              </button>
            )}
          </div>
        ) : (
          <div className="qj-width-toggle" role="group" aria-label="正文宽度">
            <button
              type="button"
              title="窄版正文宽度：两侧留白较多，适合专注阅读文字"
              className={contentWidth === "narrow" ? "active" : ""}
              onClick={() => onContentWidthChange("narrow")}
            >
              窄
            </button>
            <button
              type="button"
              title="标准正文宽度：适合日常写作与混合排版的默认宽度"
              className={contentWidth === "standard" ? "active" : ""}
              onClick={() => onContentWidthChange("standard")}
            >
              标准
            </button>
            <button
              type="button"
              title="宽版正文宽度：适合包含宽表格或多栏色块的页面"
              className={contentWidth === "wide" ? "active" : ""}
              onClick={() => onContentWidthChange("wide")}
            >
              宽
            </button>
          </div>
        )}
      </div>

      {docked && (
        <div className="qj-style-row">
          <span className="qj-format-label">正文宽度</span>
          <div className="qj-width-toggle" role="group" aria-label="正文宽度">
            <button
              type="button"
              title="窄版正文宽度：两侧留白较多，适合专注阅读文字"
              className={contentWidth === "narrow" ? "active" : ""}
              onClick={() => onContentWidthChange("narrow")}
            >
              窄
            </button>
            <button
              type="button"
              title="标准正文宽度：适合日常写作与混合排版的默认宽度"
              className={contentWidth === "standard" ? "active" : ""}
              onClick={() => onContentWidthChange("standard")}
            >
              标准
            </button>
            <button
              type="button"
              title="宽版正文宽度：适合包含宽表格或多栏色块的页面"
              className={contentWidth === "wide" ? "active" : ""}
              onClick={() => onContentWidthChange("wide")}
            >
              宽
            </button>
          </div>
        </div>
      )}

      {onEditorStyleChange && (
        <div className="qj-style-section">
          <span className="qj-format-label">排版风格</span>
          <div className="qj-style-grid" role="group" aria-label="排版风格">
            {EDITOR_STYLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                title={option.desc}
                className={
                  "qj-style-chip" +
                  (editorStyle === option.value ? " active" : "")
                }
                onClick={() => onEditorStyleChange(option.value)}
              >
                <span
                  className="qj-style-chip-dot"
                  style={{ background: option.accent }}
                  aria-hidden="true"
                />
                <span>{option.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="qj-format-section">
        <span className="qj-format-label">标题</span>
        <div className="qj-format-row-3">
          <button
            type="button"
            aria-label="一级标题"
            title="一级大标题（#）：适合页面主章节"
            className={editor.isActive("heading", { level: 1 }) ? "active" : ""}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 1 }).run()
            }
          >
            标题
          </button>
          <button
            type="button"
            aria-label="二级标题"
            title="二级副标题（##）：适合主要小节标题"
            className={editor.isActive("heading", { level: 2 }) ? "active" : ""}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 2 }).run()
            }
          >
            副标题
          </button>
          <button
            type="button"
            aria-label="三级标题"
            title="三级中标题（###）：适合次级内容分组"
            className={editor.isActive("heading", { level: 3 }) ? "active" : ""}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 3 }).run()
            }
          >
            中标题
          </button>
        </div>
      </div>

      <div className="qj-format-section">
        <span className="qj-format-label">内容</span>
        <div className="qj-format-row-3">
          <button
            type="button"
            aria-label="四级标题"
            title="四级小标题（####）：适合要点前小标题"
            className={editor.isActive("heading", { level: 4 }) ? "active" : ""}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 4 }).run()
            }
          >
            小标题
          </button>
          <button
            type="button"
            title="正文段落：切换为普通正文样式"
            className={
              editor.isActive("paragraph") && !isCaption ? "active" : ""
            }
            onClick={() =>
              isQNote
                ? editor.chain().focus().setCaptionStyle(false).run()
                : editor.chain().focus().setParagraph().run()
            }
          >
            正文
          </button>
          <button
            type="button"
            disabled={!isQNote}
            title="说明文字：较小浅色附注段落，适合图注或补充说明"
            className={isCaption ? "active" : ""}
            onClick={() => editor.chain().focus().setCaptionStyle(true).run()}
          >
            说明
          </button>
        </div>
      </div>

      <div className="qj-format-tools">
        <div className="qj-format-row-4">
          <button
            type="button"
            aria-label="加粗"
            title="加粗（⌘B）：加粗强调选中文字"
            className={editor.isActive("bold") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold size={16} />
          </button>
          <button
            type="button"
            aria-label="斜体"
            title="斜体（⌘I）：将选中文字设为斜体"
            className={editor.isActive("italic") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic size={16} />
          </button>
          <button
            type="button"
            aria-label="删除线"
            title="删除线（⌘⇧X）：为选中文字添加中间横线"
            className={editor.isActive("strike") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough size={16} />
          </button>
          <button
            type="button"
            aria-label="行内代码"
            title="行内代码（⌘E）：用等宽代码样式标出命令或术语"
            className={editor.isActive("code") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code size={16} />
          </button>
        </div>

        <div className="qj-format-row-5">
          <button
            type="button"
            aria-label="任务清单"
            title="任务清单：创建带复选框的待办事项列表"
            className={editor.isActive("taskList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          >
            <CheckSquare size={16} />
          </button>
          <button
            type="button"
            aria-label="列表"
            title="无序列表：使用圆点分条罗列内容"
            className={editor.isActive("bulletList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <List size={16} />
          </button>
          <button
            type="button"
            aria-label="编号列表"
            title="编号列表：按 1. 2. 3. 顺序自动编号排列"
            className={editor.isActive("orderedList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered size={16} />
          </button>
          <button
            type="button"
            aria-label="大纲笔记"
            title="大纲笔记：可层级折叠并随时切换成思维导图"
            className={editor.isActive("outlineList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleOutlineList().run()}
          >
            <ListTree size={16} />
          </button>
          <button
            type="button"
            aria-label="引用"
            title="引用块：带竖线底纹，适合引用名言或重点摘录"
            className={editor.isActive("blockquote") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Quote size={16} />
          </button>
        </div>

        {isQNote && (
          <>
            <div className="qj-format-row-2">
              <button
                type="button"
                title="减少缩进（⇧Tab）：将当前块或列表向左提级"
                onClick={() => editor.chain().focus().outdentBlock().run()}
              >
                <IndentDecrease size={16} />
                <span>减少缩进</span>
              </button>
              <button
                type="button"
                title="增加缩进（Tab）：将当前块或列表向右缩进一级"
                onClick={() => editor.chain().focus().indentBlock().run()}
              >
                <IndentIncrease size={16} />
                <span>增加缩进</span>
              </button>
            </div>

            <div className="qj-format-row-4">
              <button
                type="button"
                aria-label="左对齐"
                title="左对齐：文字贴紧左侧边缘排列"
                className={currentAlign === "left" ? "active" : ""}
                onClick={() => editor.chain().focus().setTextAlign("left").run()}
              >
                <AlignLeft size={16} />
              </button>
              <button
                type="button"
                aria-label="居中"
                title="居中对齐：文字居中显示，适合标题或图注"
                className={currentAlign === "center" ? "active" : ""}
                onClick={() =>
                  editor.chain().focus().setTextAlign("center").run()
                }
              >
                <AlignCenter size={16} />
              </button>
              <button
                type="button"
                aria-label="右对齐"
                title="右对齐：文字贴紧右侧边缘排列"
                className={currentAlign === "right" ? "active" : ""}
                onClick={() =>
                  editor.chain().focus().setTextAlign("right").run()
                }
              >
                <AlignRight size={16} />
              </button>
              <button
                type="button"
                aria-label="两端对齐"
                title="两端对齐：自动调整字距使每行左右齐平"
                className={currentAlign === "justify" ? "active" : ""}
                onClick={() =>
                  editor.chain().focus().setTextAlign("justify").run()
                }
              >
                <AlignJustify size={16} />
              </button>
            </div>
          </>
        )}
      </div>

      {isQNote && (
        <div className="qj-format-section">
          <div className="qj-format-color-head">
            <span className="qj-format-label">字体样式</span>
          </div>
          <div className="qj-format-font-grid" role="group" aria-label="字体样式">
            {EDITOR_FONT_PRESETS.map((preset) => {
              const active = typography.fontPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={`${preset.name} · ${preset.desc}`}
                  className={"qj-format-font-chip" + (active ? " active" : "")}
                  style={{ fontFamily: preset.fontFamily }}
                  onClick={() => updateTypography({ fontPreset: preset.id })}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isQNote && (
        <div className="qj-format-section">
          <div className="qj-format-color-head">
            <span className="qj-format-label">字体大小</span>
            {currentFontSize && (
              <button
                type="button"
                className="qj-link-btn"
                title="恢复默认字号：清除选中文字的自定义字号设置"
                onClick={() => editor.chain().focus().unsetFontSize().run()}
              >
                恢复默认
              </button>
            )}
          </div>
          <div className="qj-format-size-row" role="group" aria-label="字体大小">
            {INLINE_FONT_SIZE_OPTIONS.map((opt) => {
              const active = opt.value
                ? currentFontSize === opt.value
                : !currentFontSize;
              return (
                <button
                  key={opt.label}
                  type="button"
                  title={
                    opt.value
                      ? `设置字号为「${opt.label}」：仅改变当前选中文字大小`
                      : "恢复正文默认字号"
                  }
                  className={"qj-format-size-chip" + (active ? " active" : "")}
                  onClick={() => {
                    if (opt.value) {
                      editor.chain().focus().setFontSize(opt.value).run();
                    } else {
                      editor.chain().focus().unsetFontSize().run();
                    }
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {isQNote && (
        <div className="qj-format-section">
          <div className="qj-format-color-head">
            <span className="qj-format-label">文字颜色</span>
            <button
              type="button"
              className="qj-link-btn"
              title="恢复默认字色：移除选中文字的自定义颜色"
              onClick={() => editor.chain().focus().unsetColor().run()}
            >
              默认色
            </button>
          </div>
          <div className="qj-color-grid">
            <div className="qj-color-row">
              {TEXT_COLORS_ROW_1.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  title={swatch.label}
                  aria-label={`文字颜色 ${swatch.label}`}
                  className={
                    "qj-color-dot " +
                    (currentColor.toLowerCase() === swatch.value.toLowerCase()
                      ? "active"
                      : "")
                  }
                  style={{ background: swatch.value }}
                  onClick={() =>
                    editor.chain().focus().setColor(swatch.value).run()
                  }
                />
              ))}
            </div>
            <div className="qj-color-row">
              {TEXT_COLORS_ROW_2.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  title={swatch.label}
                  aria-label={`文字颜色 ${swatch.label}`}
                  className={
                    "qj-color-dot " +
                    (currentColor.toLowerCase() === swatch.value.toLowerCase()
                      ? "active"
                      : "")
                  }
                  style={{ background: swatch.value }}
                  onClick={() =>
                    editor.chain().focus().setColor(swatch.value).run()
                  }
                />
              ))}
              <label
                className="qj-color-dot qj-color-custom"
                title="自定义文字颜色"
                style={{ background: currentColor || "#2B332C" }}
              >
                <input
                  type="color"
                  aria-label="文字颜色"
                  value={currentColor || "#2B332C"}
                  onChange={(e) =>
                    editor.chain().focus().setColor(e.target.value).run()
                  }
                />
              </label>
            </div>
          </div>
          <div className="qj-doc-color-row">
            <span>正文默认色</span>
            <input
              type="color"
              aria-label="正文颜色"
              value={documentColor}
              onChange={(e) => onDocumentColorChange(e.target.value)}
            />
          </div>
        </div>
      )}

      <div className="qj-format-section qj-format-extra">
        {onDefaultCodeLangChange && (
          <div className="qj-doc-color-row" style={{ marginBottom: 8 }}>
            <span>默认代码语言</span>
            <select
              className="qj-format-code-lang-select"
              aria-label="本页默认代码语言"
              value={defaultCodeLang || "plaintext"}
              onChange={(e) => onDefaultCodeLangChange(e.target.value)}
            >
              {CODE_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="qj-format-row-quick">
          <button
            type="button"
            title="插入图片：选择本地图片插入到当前光标位置"
            onClick={onInsertImage}
          >
            <ImageIcon size={14} />
            <span>插入图片</span>
          </button>
          {isQNote && (
            <button
              type="button"
              title="插入表格：新建可调节列宽与对齐的数据表格"
              onClick={onInsertTable}
            >
              <Table2 size={14} />
              <span>表格</span>
            </button>
          )}
          <button
            type="button"
            title="插入链接（⌘K）：添加网页或内部笔记跳转链接"
            onClick={onOpenLink}
          >
            <Link2 size={14} />
            <span>链接</span>
          </button>
        </div>
        <div className="qj-format-row-quick">
          {onInsertCode && (
            <button
              type="button"
              title="插入代码块：支持多种语言高亮与一键复制"
              onClick={onInsertCode}
            >
              <Code size={14} />
              <span>代码块</span>
            </button>
          )}
          {isQNote && onInsertFormula && (
            <button
              type="button"
              title="插入公式：输入 LaTeX 数学表达式并渲染"
              onClick={onInsertFormula}
            >
              <span>公式</span>
            </button>
          )}
          {isQNote && onInsertCallout && (
            <button
              type="button"
              title="插入提示块：带色带和图标的高亮提醒容器"
              onClick={onInsertCallout}
            >
              <span>提示块</span>
            </button>
          )}
          {onInsertProgressBar && (
            <button
              type="button"
              title="插入进度条：实时统计正文或章节内的待办完成度"
              onClick={onInsertProgressBar}
            >
              <span>进度条</span>
            </button>
          )}
          {onInsertToggle && (
            <button
              type="button"
              title="插入折叠块：可点击展开或收起的隐藏内容区"
              onClick={onInsertToggle}
            >
              <span>折叠块</span>
            </button>
          )}
          {onInsertQA && (
            <button
              type="button"
              title="插入问答块：带「问/答」结构，支持收起答案自测"
              onClick={onInsertQA}
            >
              <span>问答块</span>
            </button>
          )}
        </div>
        <div className="qj-format-row-quick">
          <button
            type="button"
            title="上移块：将当前内容块向上交换移动一段"
            onClick={() => onMoveBlock(-1)}
          >
            上移
          </button>
          <button
            type="button"
            title="下移块：将当前内容块向下交换移动一段"
            onClick={() => onMoveBlock(1)}
          >
            下移
          </button>
          {onMoveBlockToEdge && (
            <>
              <button
                type="button"
                title="移到顶部：将当前内容块移至文档最开头"
                onClick={() => onMoveBlockToEdge("top")}
              >
                移到顶部
              </button>
              <button
                type="button"
                title="移到底部：将当前内容块移至文档最末尾"
                onClick={() => onMoveBlockToEdge("bottom")}
              >
                移到底部
              </button>
            </>
          )}
          {onMergeBlocks && (
            <button
              type="button"
              title="合并块：把当前段落与下一段（或选中的多段）合为一段"
              onClick={onMergeBlocks}
            >
              合并块
            </button>
          )}
          {onSplitBlock && (
            <button
              type="button"
              title="拆开块：从当前光标位置将一段文字拆成两段"
              onClick={onSplitBlock}
            >
              拆开块
            </button>
          )}
          {isQNote && isInTable && (
            <>
              <button
                type="button"
                title="插入行：在光标所在行下方新增一行空白行"
                onClick={() => editor.chain().focus().addRowAfter().run()}
              >
                插入行
              </button>
              <button
                type="button"
                title="插入列：在光标所在列右侧新增一列"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
              >
                插入列
              </button>
              <button
                type="button"
                title="删除行：删除光标所在的表格整行"
                onClick={() => editor.chain().focus().deleteRow().run()}
              >
                删除行
              </button>
              <button
                type="button"
                title="删除列：删除光标所在的表格整列"
                onClick={() => editor.chain().focus().deleteColumn().run()}
              >
                删除列
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
