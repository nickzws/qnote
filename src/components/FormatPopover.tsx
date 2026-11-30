import { useState } from "react";
import type { Editor } from "@tiptap/core";
import type { EditorStyle } from "../model";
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
  Quote,
  Strikethrough,
  Table2,
} from "lucide-react";

export type ContentWidth = "standard" | "narrow" | "wide";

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
  isQingji,
  isInTable,
  contentWidth,
  onContentWidthChange,
  editorStyle = "default",
  onEditorStyleChange,
  documentColor,
  onDocumentColorChange,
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
}: {
  editor: Editor;
  isQingji: boolean;
  isInTable: boolean;
  contentWidth: ContentWidth;
  onContentWidthChange: (width: ContentWidth) => void;
  editorStyle?: EditorStyle;
  onEditorStyleChange?: (style: EditorStyle) => void;
  documentColor: string;
  onDocumentColorChange: (color: string) => void;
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
      className="qj-format-popover"
      style={floatingStyle}
      role="dialog"
      aria-label="格式面板"
      onMouseDown={(e) => {
        if ((e.target as HTMLElement).tagName !== "INPUT") e.preventDefault();
      }}
    >
      <div className="qj-format-header">
        <h3>格式</h3>
        <div className="qj-width-toggle" role="group" aria-label="正文宽度">
          <button
            type="button"
            className={contentWidth === "narrow" ? "active" : ""}
            onClick={() => onContentWidthChange("narrow")}
          >
            窄
          </button>
          <button
            type="button"
            className={contentWidth === "standard" ? "active" : ""}
            onClick={() => onContentWidthChange("standard")}
          >
            标准
          </button>
          <button
            type="button"
            className={contentWidth === "wide" ? "active" : ""}
            onClick={() => onContentWidthChange("wide")}
          >
            宽
          </button>
        </div>
      </div>

      {onEditorStyleChange && (
        <div className="qj-style-row">
          <span className="qj-format-label">排版风格</span>
          <div className="qj-width-toggle" role="group" aria-label="排版风格">
            <button
              type="button"
              className={editorStyle === "default" ? "active" : ""}
              onClick={() => onEditorStyleChange("default")}
            >
              默认
            </button>
            <button
              type="button"
              className={editorStyle === "feishu" ? "active" : ""}
              onClick={() => onEditorStyleChange("feishu")}
            >
              飞书
            </button>
          </div>
        </div>
      )}

      <div className="qj-format-section">
        <span className="qj-format-label">标题</span>
        <div className="qj-format-row-3">
          <button
            type="button"
            aria-label="一级标题"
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
            className={editor.isActive("heading", { level: 4 }) ? "active" : ""}
            onClick={() =>
              editor.chain().focus().toggleHeading({ level: 4 }).run()
            }
          >
            小标题
          </button>
          <button
            type="button"
            className={
              editor.isActive("paragraph") && !isCaption ? "active" : ""
            }
            onClick={() =>
              isQingji
                ? editor.chain().focus().setCaptionStyle(false).run()
                : editor.chain().focus().setParagraph().run()
            }
          >
            正文
          </button>
          <button
            type="button"
            disabled={!isQingji}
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
            className={editor.isActive("bold") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold size={16} />
          </button>
          <button
            type="button"
            aria-label="斜体"
            className={editor.isActive("italic") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic size={16} />
          </button>
          <button
            type="button"
            aria-label="删除线"
            className={editor.isActive("strike") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough size={16} />
          </button>
          <button
            type="button"
            aria-label="行内代码"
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
            title="任务清单"
            className={editor.isActive("taskList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          >
            <CheckSquare size={16} />
          </button>
          <button
            type="button"
            aria-label="列表"
            title="无序列表"
            className={editor.isActive("bulletList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <List size={16} />
          </button>
          <button
            type="button"
            aria-label="编号列表"
            title="编号列表"
            className={editor.isActive("orderedList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered size={16} />
          </button>
          <button
            type="button"
            aria-label="大纲笔记"
            title="大纲笔记（可切换思维导图）"
            className={editor.isActive("outlineList") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleOutlineList().run()}
          >
            <ListTree size={16} />
          </button>
          <button
            type="button"
            aria-label="引用"
            title="引用"
            className={editor.isActive("blockquote") ? "active" : ""}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Quote size={16} />
          </button>
        </div>

        {isQingji && (
          <>
            <div className="qj-format-row-2">
              <button
                type="button"
                onClick={() => editor.chain().focus().outdentBlock().run()}
              >
                <IndentDecrease size={16} />
                <span>减少缩进</span>
              </button>
              <button
                type="button"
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
                className={currentAlign === "left" ? "active" : ""}
                onClick={() => editor.chain().focus().setTextAlign("left").run()}
              >
                <AlignLeft size={16} />
              </button>
              <button
                type="button"
                aria-label="居中"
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

      {isQingji && (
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

      {isQingji && (
        <div className="qj-format-section">
          <div className="qj-format-color-head">
            <span className="qj-format-label">字体大小</span>
            {currentFontSize && (
              <button
                type="button"
                className="qj-link-btn"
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

      {isQingji && (
        <div className="qj-format-section">
          <div className="qj-format-color-head">
            <span className="qj-format-label">文字颜色</span>
            <button
              type="button"
              className="qj-link-btn"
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
        <div className="qj-format-row-quick">
          <button type="button" onClick={onInsertImage}>
            <ImageIcon size={14} />
            <span>插入图片</span>
          </button>
          {isQingji && (
            <button type="button" onClick={onInsertTable}>
              <Table2 size={14} />
              <span>表格</span>
            </button>
          )}
          <button type="button" onClick={onOpenLink}>
            <Link2 size={14} />
            <span>链接</span>
          </button>
        </div>
        <div className="qj-format-row-quick">
          {onInsertCode && (
            <button type="button" onClick={onInsertCode}>
              <Code size={14} />
              <span>代码块</span>
            </button>
          )}
          {isQingji && onInsertFormula && (
            <button type="button" onClick={onInsertFormula}>
              <span>公式</span>
            </button>
          )}
          {isQingji && onInsertCallout && (
            <button type="button" onClick={onInsertCallout}>
              <span>提示块</span>
            </button>
          )}
          {onInsertProgressBar && (
            <button type="button" onClick={onInsertProgressBar}>
              <span>进度条</span>
            </button>
          )}
          {onInsertToggle && (
            <button type="button" onClick={onInsertToggle}>
              <span>折叠块</span>
            </button>
          )}
          {onInsertQA && (
            <button type="button" onClick={onInsertQA}>
              <span>问答块</span>
            </button>
          )}
        </div>
        <div className="qj-format-row-quick">
          <button type="button" onClick={() => onMoveBlock(-1)}>
            上移
          </button>
          <button type="button" onClick={() => onMoveBlock(1)}>
            下移
          </button>
          {onMoveBlockToEdge && (
            <>
              <button type="button" onClick={() => onMoveBlockToEdge("top")}>
                移到顶部
              </button>
              <button type="button" onClick={() => onMoveBlockToEdge("bottom")}>
                移到底部
              </button>
            </>
          )}
          {onMergeBlocks && (
            <button type="button" onClick={onMergeBlocks}>
              合并块
            </button>
          )}
          {onSplitBlock && (
            <button type="button" onClick={onSplitBlock}>
              拆开块
            </button>
          )}
          {isQingji && isInTable && (
            <>
              <button
                type="button"
                onClick={() => editor.chain().focus().addRowAfter().run()}
              >
                插入行
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().addColumnAfter().run()}
              >
                插入列
              </button>
              <button
                type="button"
                onClick={() => editor.chain().focus().deleteRow().run()}
              >
                删除行
              </button>
              <button
                type="button"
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
