import { useEffect, useRef, useState } from "react";
import type { Editor, JSONContent } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import {
  Bold,
  ChevronDown,
  Code2,
  Highlighter,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Palette,
  Quote,
  Sigma,
  Strikethrough,
  Table2,
  Type,
  Underline as UnderlineIcon,
} from "lucide-react";
import { INLINE_FONT_SIZE_OPTIONS } from "../typography";

/** 与正文格式面板保持同一套色板，避免两个编辑器里颜色不一致 */
const TEXT_COLORS = [
  { label: "墨色", value: "#2B332C" },
  { label: "灰色", value: "#A1A2AC" },
  { label: "紫色", value: "#AA00BD" },
  { label: "蓝色", value: "#174DE6" },
  { label: "青色", value: "#2C7A7B" },
  { label: "竹绿", value: "#5C7562" },
  { label: "黄色", value: "#F8B400" },
  { label: "橙色", value: "#E87500" },
  { label: "红色", value: "#E60012" },
];

const CALLOUT_KINDS = [
  { kind: "note", label: "说明", color: "#2563EB" },
  { kind: "tip", label: "建议", color: "#16A34A" },
  { kind: "important", label: "重点", color: "#7C3AED" },
  { kind: "warning", label: "注意", color: "#D97706" },
  { kind: "caution", label: "警告", color: "#DC2626" },
] as const;

type PanelId = null | "color" | "size" | "callout" | "link" | "math";

type Props = {
  editor: Editor;
  /** 紧凑模式：碎碎念等小输入框里只保留最常用的按钮 */
  compact?: boolean;
};

/**
 * 闪念 / 碎碎念编辑器的格式工具条。
 * 与正文编辑页保持同一套格式能力：标题、行内标记、颜色字号、
 * 列表、引用、提示块、折叠块、表格、代码块、公式、图片、分割线、链接。
 */
export function SuijiFormatBar({ editor, compact = false }: Props) {
  const [panel, setPanel] = useState<PanelId>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [mathDraft, setMathDraft] = useState("");
  const barRef = useRef<HTMLDivElement | null>(null);

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current.isActive("bold"),
      italic: current.isActive("italic"),
      strike: current.isActive("strike"),
      underline: current.isActive("underline"),
      highlight: current.isActive("highlight"),
      code: current.isActive("code"),
      link: current.isActive("link"),
      paragraph: current.isActive("paragraph"),
      headings: [
        current.isActive("heading", { level: 1 }),
        current.isActive("heading", { level: 2 }),
        current.isActive("heading", { level: 3 }),
        current.isActive("heading", { level: 4 }),
      ] as boolean[],
      bullet: current.isActive("bulletList"),
      ordered: current.isActive("orderedList"),
      task: current.isActive("taskList"),
      quote: current.isActive("blockquote"),
      callout: current.isActive("callout"),
      toggle: current.isActive("toggleBlock"),
      color: String(current.getAttributes("textStyle").color || ""),
      fontSize: String(current.getAttributes("textStyle").fontSize || ""),
      inTable: current.isActive("table"),
    }),
  });

  useEffect(() => {
    if (!panel) return;
    const onPointerDown = (event: MouseEvent) => {
      if (barRef.current?.contains(event.target as Node)) return;
      setPanel(null);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [panel]);

  const chain = () => editor.chain().focus();

  /**
   * 插入块级节点前先把选区收到末尾：
   * 否则「选中一段文字 → 点提示块」会用提示块替换掉选中的文字。
   */
  const insertBlockNode = (node: JSONContent) => {
    const { to } = editor.state.selection;
    chain().setTextSelection(to).insertContent(node).run();
  };

  const togglePanel = (id: Exclude<PanelId, null>) => {
    setPanel((current) => (current === id ? null : id));
    if (id === "link") {
      setLinkDraft(String(editor.getAttributes("link").href || ""));
    }
    if (id === "math") setMathDraft("");
  };

  const applyLink = () => {
    const href = linkDraft.trim();
    if (!href) {
      chain().extendMarkRange("link").unsetLink().run();
      setPanel(null);
      return;
    }
    const normalized = /^(?:https?:\/\/|mailto:|#|\/)/i.test(href)
      ? href
      : `https://${href}`;
    if (editor.state.selection.empty) {
      chain()
        .insertContent({
          type: "text",
          text: normalized,
          marks: [{ type: "link", attrs: { href: normalized } }],
        })
        .run();
    } else {
      chain().extendMarkRange("link").setLink({ href: normalized }).run();
    }
    setPanel(null);
  };

  const applyMath = () => {
    const latex = mathDraft.trim();
    if (!latex) return;
    insertBlockNode({ type: "mathBlock", attrs: { latex } });
    setPanel(null);
  };

  const btn = (
    label: string,
    active: boolean,
    onClick: () => void,
    content: React.ReactNode,
    title?: string,
    ariaLabel?: string,
  ) => (
    <button
      key={label}
      type="button"
      className={"qj-suiji-fmt-btn" + (active ? " is-active" : "")}
      title={title || label}
      aria-label={ariaLabel || title || label}
      aria-pressed={active}
      onClick={onClick}
    >
      {content}
    </button>
  );

  return (
    <div
      ref={barRef}
      className={"qj-suiji-format-bar" + (compact ? " is-compact" : "")}
      role="toolbar"
      aria-label="格式工具栏"
      onMouseDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.tagName !== "INPUT") e.preventDefault();
      }}
    >
      <div className="qj-suiji-fmt-row">
        <div className="qj-suiji-fmt-group">
          <button
            type="button"
            className={
              "qj-suiji-fmt-text-btn" + (state?.paragraph ? " is-active" : "")
            }
            title="正文段落：切换为普通正文文字"
            onClick={() => chain().setParagraph().run()}
          >
            正文
          </button>
          {([1, 2, 3, 4] as const).map((level) =>
            <button
              key={level}
              type="button"
              className={
                "qj-suiji-fmt-text-btn" +
                (state?.headings[level - 1] ? " is-active" : "")
              }
              title={`${["一", "二", "三", "四"][level - 1]}级标题（H${level}）：设为第 ${level} 层标题`}
              onClick={() => chain().toggleHeading({ level }).run()}
            >
              H{level}
            </button>,
          )}
        </div>

        <span className="qj-suiji-fmt-sep" aria-hidden="true" />

        <div className="qj-suiji-fmt-group">
          {btn("bold", !!state?.bold, () => chain().toggleBold().run(), <Bold size={14} />, "加粗（⌘B）：加粗强调选中文字", "加粗 ⌘B")}
          {btn("italic", !!state?.italic, () => chain().toggleItalic().run(), <Italic size={14} />, "斜体（⌘I）：将选中文字设为斜体", "斜体 ⌘I")}
          {btn("underline", !!state?.underline, () => chain().toggleUnderline().run(), <UnderlineIcon size={14} />, "下划线（⌘U）：添加或取消下划线", "下划线 ⌘U")}
          {btn("strike", !!state?.strike, () => chain().toggleStrike().run(), <Strikethrough size={14} />, "删除线：为选中文字添加删除横线", "删除线")}
          {btn("highlight", !!state?.highlight, () => chain().toggleMark("highlight").run(), <Highlighter size={14} />, "高亮：为选中文字加上高亮底色", "高亮")}
          {btn("code", !!state?.code, () => chain().toggleCode().run(), <Code2 size={14} />, "行内代码：标出命令或代码片段", "行内代码")}
        </div>

        <span className="qj-suiji-fmt-sep" aria-hidden="true" />

        <div className="qj-suiji-fmt-group">
          <button
            type="button"
            className={
              "qj-suiji-fmt-btn qj-suiji-fmt-drop" +
              (state?.color ? " is-active" : "") +
              (panel === "color" ? " is-open" : "")
            }
            title="文字颜色：选择或恢复字体颜色"
            aria-label="文字颜色"
            onClick={() => togglePanel("color")}
          >
            <Palette size={14} />
            <ChevronDown size={10} />
          </button>
          <button
            type="button"
            className={
              "qj-suiji-fmt-btn qj-suiji-fmt-drop" +
              (state?.fontSize ? " is-active" : "") +
              (panel === "size" ? " is-open" : "")
            }
            title="字号大小：调整选中文字的大小"
            aria-label="字号"
            onClick={() => togglePanel("size")}
          >
            <Type size={14} />
            <ChevronDown size={10} />
          </button>
        </div>
      </div>

      <div className="qj-suiji-fmt-row">
        <div className="qj-suiji-fmt-group">
          {btn("bullet", !!state?.bullet, () => chain().toggleBulletList().run(), <List size={14} />, "无序列表：圆点分条罗列内容")}
          {btn("ordered", !!state?.ordered, () => chain().toggleOrderedList().run(), <ListOrdered size={14} />, "编号列表：按 1. 2. 3. 顺序编号")}
          {btn("task", !!state?.task, () => chain().toggleTaskList().run(), <ListChecks size={14} />, "任务清单：可勾选完成的待办条目")}
          {btn("quote", !!state?.quote, () => chain().toggleBlockquote().run(), <Quote size={14} />, "引用块：带左侧竖线，适合引用摘录")}
        </div>

        <span className="qj-suiji-fmt-sep" aria-hidden="true" />

        <div className="qj-suiji-fmt-group">
          <button
            type="button"
            className={
              "qj-suiji-fmt-btn qj-suiji-fmt-drop" +
              (state?.callout ? " is-active" : "") +
              (panel === "callout" ? " is-open" : "")
            }
            title="提示块：插入带颜色与图标的醒目提醒框"
            aria-label="提示块"
            onClick={() => togglePanel("callout")}
          >
            <span className="qj-suiji-fmt-glyph">!</span>
            <ChevronDown size={10} />
          </button>
          {btn(
            "toggle",
            !!state?.toggle,
            () =>
              insertBlockNode({
                type: "toggleBlock",
                attrs: { collapsed: false },
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "折叠内容" }],
                  },
                ],
              }),
            <span className="qj-suiji-fmt-glyph">▸</span>,
            "折叠块：插入可点击展开与收起的正文区块",
            "折叠块",
          )}
        </div>

        <span className="qj-suiji-fmt-sep" aria-hidden="true" />

        <div className="qj-suiji-fmt-group">
          {btn(
            "table",
            !!state?.inTable,
            () => {
              const { to } = editor.state.selection;
              chain().setTextSelection(to).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
            },
            <Table2 size={14} />,
            "插入表格：创建 3×3 表格用于对比整理",
          )}
          {btn(
            "codeblock",
            false,
            () => {
              const { to } = editor.state.selection;
              chain().setTextSelection(to).toggleCodeBlock().run();
            },
            <Code2 size={14} />,
            "代码块：插入支持代码高亮与一键复制的代码区块",
          )}
          <button
            type="button"
            className={
              "qj-suiji-fmt-btn" + (panel === "math" ? " is-open" : "")
            }
            title="数学公式：输入并渲染 LaTeX 公式块"
            aria-label="公式"
            onClick={() => togglePanel("math")}
          >
            <Sigma size={14} />
          </button>
          {btn(
            "image",
            false,
            () =>
              insertBlockNode({
                type: "image",
                attrs: { src: "assets/image.png", alt: "图片" },
              }),
            <ImageIcon size={14} />,
            "插入图片：在当前位置加入图片块",
          )}
          {btn(
            "divider",
            false,
            () => {
              const { to } = editor.state.selection;
              chain().setTextSelection(to).setHorizontalRule().run();
            },
            <Minus size={14} />,
            "分割线：插入一条水平分隔线区隔内容",
          )}
          <button
            type="button"
            className={
              "qj-suiji-fmt-btn" +
              (state?.link ? " is-active" : "") +
              (panel === "link" ? " is-open" : "")
            }
            title="添加链接：为选中文字或当前位置插入网址链接"
            aria-label="链接"
            onClick={() => togglePanel("link")}
          >
            <Link2 size={14} />
          </button>
        </div>
      </div>

      {panel === "color" && (
        <div className="qj-suiji-fmt-panel qj-suiji-fmt-colors" role="group" aria-label="文字颜色">
          <button
            type="button"
            className={"qj-suiji-fmt-color-reset" + (!state?.color ? " is-active" : "")}
            onClick={() => {
              chain().unsetColor().run();
              setPanel(null);
            }}
          >
            默认色
          </button>
          <div className="qj-suiji-fmt-color-grid">
            {TEXT_COLORS.map((color) => (
              <button
                key={color.value}
                type="button"
                className={
                  "qj-suiji-fmt-color-dot" +
                  (state?.color.toLowerCase() === color.value.toLowerCase()
                    ? " is-active"
                    : "")
                }
                title={color.label}
                aria-label={`文字颜色 ${color.label}`}
                style={{ background: color.value }}
                onClick={() => {
                  chain().setColor(color.value).run();
                  setPanel(null);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {panel === "size" && (
        <div className="qj-suiji-fmt-panel qj-suiji-fmt-sizes" role="group" aria-label="字号">
          {INLINE_FONT_SIZE_OPTIONS.map((option) => {
            const active = option.value
              ? state?.fontSize === option.value
              : !state?.fontSize;
            return (
              <button
                key={option.label}
                type="button"
                className={
                  "qj-suiji-fmt-chip" + (active ? " is-active" : "")
                }
                onClick={() => {
                  if (option.value) chain().setFontSize(option.value).run();
                  else chain().unsetFontSize().run();
                  setPanel(null);
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}

      {panel === "callout" && (
        <div className="qj-suiji-fmt-panel qj-suiji-fmt-callouts" role="group" aria-label="提示块类型">
          {CALLOUT_KINDS.map((kind) => (
            <button
              key={kind.kind}
              type="button"
              className="qj-suiji-fmt-chip"
              onClick={() => {
                insertBlockNode({
                  type: "callout",
                  attrs: { kind: kind.kind },
                  content: [{ type: "paragraph" }],
                });
                setPanel(null);
              }}
            >
              <span
                className="qj-suiji-fmt-callout-dot"
                style={{ background: kind.color }}
              />
              {kind.label}
            </button>
          ))}
        </div>
      )}

      {panel === "link" && (
        <div className="qj-suiji-fmt-panel qj-suiji-fmt-input-panel">
          <input
            type="url"
            className="qj-suiji-fmt-input"
            placeholder="粘贴网址，如 https://example.com"
            value={linkDraft}
            autoFocus
            onChange={(e) => setLinkDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              }
              if (e.key === "Escape") setPanel(null);
            }}
          />
          <button
            type="button"
            className="qj-suiji-fmt-apply"
            disabled={!linkDraft.trim()}
            onClick={applyLink}
          >
            确定
          </button>
        </div>
      )}

      {panel === "math" && (
        <div className="qj-suiji-fmt-panel qj-suiji-fmt-input-panel">
          <input
            type="text"
            className="qj-suiji-fmt-input"
            placeholder="输入 LaTeX，如 E = mc^2"
            value={mathDraft}
            autoFocus
            onChange={(e) => setMathDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyMath();
              }
              if (e.key === "Escape") setPanel(null);
            }}
          />
          <button
            type="button"
            className="qj-suiji-fmt-apply"
            disabled={!mathDraft.trim()}
            onClick={applyMath}
          >
            插入
          </button>
        </div>
      )}
    </div>
  );
}
