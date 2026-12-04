// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { createTable, TableKit } from "@tiptap/extension-table";
import { Callout } from "./Callout";
import { pageCards } from "./PageCards";
import Image from "@tiptap/extension-image";
import { ImageGrid } from "./ImageGrid";
import { insertAfterCurrentBlock } from "./insertBlock";
import { preservesOriginal } from "./model";
import { decorateMarkdownAlerts } from "./markdownAlerts";
import { encodeAssetPath, renderImageMarkdown } from "./imageMarkdown";
import { resolveNoteLink } from "./links";
import { moveCurrentBlock } from "./moveBlock";
import { mathFormula } from "./extensions/MathFormula";

const editor = () =>
  new Editor({ extensions: [StarterKit, TextStyle, Color, Markdown, Callout] });
describe("编辑器内容", () => {
  it("Markdown 编辑器粘贴带颜色文字时保留文字而不产生无法持久化的颜色", () => {
    const e = new Editor({ extensions: [StarterKit, Markdown, TableKit] });
    e.commands.insertContent(
      '<span style="color: rgb(255, 0, 0)">粘贴文字</span>',
      { contentType: "html" },
    );
    expect(e.getText()).toContain("粘贴文字");
    expect(JSON.stringify(e.getJSON())).not.toContain("textStyle");
    expect(e.getMarkdown()).toContain("粘贴文字");
    e.destroy();
  });
  it("QNote 表格保存并重新打开时保留全部单元格", () => {
    const e = new Editor({ extensions: [StarterKit, Markdown, TableKit] });
    e.commands.insertTable({ rows: 3, cols: 2, withHeaderRow: true });
    const stored = e.getJSON();
    const reopened = new Editor({
      extensions: [StarterKit, Markdown, TableKit],
      content: stored,
    });
    expect(preservesOriginal(stored, reopened.getJSON())).toBe(true);
    expect(reopened.getJSON().content?.[0].content).toHaveLength(3);
    reopened.destroy();
    e.destroy();
  });
  it("Markdown 行内公式可以解析并往返保留", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, mathFormula()],
      contentType: "markdown",
      content: "公式 $E=mc^2$ 结束",
    });
    const paragraph = e.getJSON().content?.[0];
    const names = paragraph?.content?.map((item) => item.type);
    expect(names).toContain("mathFormula");
    expect(e.getMarkdown()).toContain("$E=mc^2$");
    e.destroy();
  });
  it("Markdown 可视化编辑可以插入表格并往返保留内容", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, TableKit],
      content: "## 表格",
      contentType: "markdown",
    });
    const table = createTable(e.schema, 2, 2, true).toJSON();
    e.commands.insertContent(table);
    e.commands.insertContentAt(
      { from: e.state.doc.content.size - 1, to: e.state.doc.content.size - 1 },
      { type: "paragraph", content: [{ type: "text", text: "单元格" }] },
    );
    expect(e.getJSON().content?.some((n) => n.type === "table")).toBe(true);
    const markdown = e.getMarkdown();
    expect(markdown).toContain("|");
    e.commands.setContent(markdown, { contentType: "markdown" });
    expect(e.getJSON().content?.some((n) => n.type === "table")).toBe(true);
    e.destroy();
  });
  it("Markdown 表格的单元格内容可读取并往返", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, TableKit],
      contentType: "markdown",
      content: "| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 2 |",
    });
    expect(e.getJSON().content?.[0].type).toBe("table");
    const markdown = e.getMarkdown();
    expect(markdown).toContain("苹果");
    e.commands.setContent(markdown, { contentType: "markdown" });
    expect(e.getText()).toContain("苹果");
    expect(e.getText()).toContain("数量");
    e.destroy();
  });
  it("从图片组插入表格时不会拆分图片", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, Image, ImageGrid, TableKit],
      content: {
        type: "doc",
        content: [
          {
            type: "imageGrid",
            attrs: { columns: 2 },
            content: [
              { type: "image", attrs: { src: "assets/a.png" } },
              { type: "image", attrs: { src: "assets/b.png" } },
            ],
          },
          { type: "paragraph" },
        ],
      },
    });
    e.commands.setNodeSelection(1);
    expect(
      insertAfterCurrentBlock(e, createTable(e.schema, 3, 2, true).toJSON()),
    ).toBe(true);
    const nodes = e.getJSON().content!;
    expect(
      nodes[0].content?.map((item) =>
        "attrs" in item ? item.attrs?.src : undefined,
      ),
    ).toEqual(["assets/a.png", "assets/b.png"]);
    expect(nodes[1].type).toBe("table");
    e.destroy();
  });
  it("移动图片组时保持内部图片和页面卡片完整", () => {
    const e = new Editor({
      extensions: [
        StarterKit,
        Markdown,
        Image,
        ImageGrid,
        ...pageCards("", "", false, () => {}),
      ],
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "前" }] },
          {
            type: "imageGrid",
            attrs: { columns: 2 },
            content: [
              { type: "image", attrs: { src: "assets/a.png" } },
              { type: "image", attrs: { src: "assets/b.png" } },
            ],
          },
          {
            type: "pageGrid",
            attrs: { columns: 1 },
            content: [
              {
                type: "pageCard",
                attrs: { title: "页面", filename: "page.md" },
              },
            ],
          },
          { type: "paragraph", content: [{ type: "text", text: "后" }] },
        ],
      },
    });
    const before = e.getJSON();
    const imagePosition = e.state.doc.child(0).nodeSize + 1;
    e.commands.setNodeSelection(imagePosition);
    expect(moveCurrentBlock(e, 1)).toBe(true);
    const moved = e.getJSON().content!;
    expect(moved.map((item) => item.type)).toEqual([
      "paragraph",
      "pageGrid",
      "imageGrid",
      "paragraph",
    ]);
    expect(
      moved[2].content?.map((item) =>
        "attrs" in item ? item.attrs?.src : undefined,
      ),
    ).toEqual(["assets/a.png", "assets/b.png"]);
    const card = moved[1].content?.[0];
    expect(card && "attrs" in card ? card.attrs?.filename : undefined).toBe(
      "page.md",
    );
    expect(e.commands.undo()).toBe(true);
    expect(e.getJSON()).toEqual(before);
    expect(e.commands.redo()).toBe(true);
    expect(moveCurrentBlock(e, -1)).toBe(true);
    expect(e.getJSON()).toEqual(before);
    e.destroy();
  });
  it("选择跨越多个内容块时拒绝移动以避免拆分内容", () => {
    const e = new Editor({
      extensions: [StarterKit],
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "第一段" }] },
          { type: "paragraph", content: [{ type: "text", text: "第二段" }] },
        ],
      },
    });
    const before = e.getJSON();
    e.commands.setTextSelection({ from: 1, to: 6 });
    expect(moveCurrentBlock(e, 1)).toBe(false);
    expect(e.getJSON()).toEqual(before);
    e.destroy();
  });
  it("相对笔记链接在 Markdown 中往返保留目标", () => {
    const e = editor();
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "查看清单",
              marks: [
                {
                  type: "link",
                  attrs: { href: "../%E6%B8%85%E5%8D%95%20%281%29.md" },
                },
              ],
            },
          ],
        },
      ],
    });
    const markdown = e.getMarkdown();
    e.commands.setContent(markdown, { contentType: "markdown" });
    const text = e.getJSON().content?.[0].content?.[0];
    expect(text?.marks?.find((mark) => mark.type === "link")?.attrs?.href).toBe(
      "../%E6%B8%85%E5%8D%95%20%281%29.md",
    );
    e.destroy();
  });
  it("Markdown 待办的勾选状态可以读取和保存", () => {
    const source = "- [ ] 第一项\n- [x] 第二项";
    const e = new Editor({
      extensions: [
        StarterKit,
        Markdown,
        TaskList,
        TaskItem.configure({ nested: true }),
      ],
      contentType: "markdown",
      content: source,
    });
    const list = e.getJSON().content?.[0];
    expect(list?.type).toBe("taskList");
    expect(
      list?.content?.map((item) =>
        "attrs" in item ? item.attrs?.checked : undefined,
      ),
    ).toEqual([false, true]);
    expect(e.getMarkdown()).toBe(source);
    e.destroy();
  });
  it("待办勾选会更新 Markdown，只读时不会修改", () => {
    const element = document.createElement("div");
    document.body.appendChild(element);
    const e = new Editor({
      element,
      extensions: [StarterKit, Markdown, TaskList, TaskItem],
      contentType: "markdown",
      content: "- [ ] 待完成",
    });
    const checkbox = e.view.dom.querySelector(
      'input[type="checkbox"]',
    ) as HTMLInputElement;
    expect(checkbox).not.toBeNull();
    expect(e.isEditable).toBe(true);
    checkbox.click();
    expect(e.getMarkdown().replace(/\n+$/, "")).toBe("- [x] 待完成");
    e.setEditable(false, false);
    checkbox.click();
    expect(e.getMarkdown().replace(/\n+$/, "")).toBe("- [x] 待完成");
    e.destroy();
    element.remove();
  });
  it("基础标题、编号列表和代码块导出为 Markdown 并保留内容", () => {
    const e = editor();
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "标题" }],
        },
        {
          type: "orderedList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "第一项" }],
                },
              ],
            },
          ],
        },
        {
          type: "codeBlock",
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    });
    const markdown = e.getMarkdown();
    expect(markdown).toContain("# 标题");
    expect(markdown).toContain("1. 第一项");
    expect(markdown).toContain("const x = 1;");
    e.destroy();
  });
  it("打开未知内容类型时触发保护信号", () => {
    let detected = false;
    const e = new Editor({
      extensions: [StarterKit],
      enableContentCheck: true,
      onContentError: () => {
        detected = true;
      },
      content: { type: "doc", content: [{ type: "unknownFutureBlock" }] },
    });
    expect(detected).toBe(true);
    e.destroy();
  });
  it("识别编辑器会丢弃的未知块属性", () => {
    const original = {
      type: "doc",
      content: [
        { type: "image", attrs: { src: "assets/a.png", future: "保留" } },
      ],
    };
    const e = new Editor({
      extensions: [StarterKit, Image],
      content: original,
    });
    expect(preservesOriginal(original, e.getJSON())).toBe(false);
    e.destroy();
  });
  it("导出提示块时保留文字并生成 Markdown 提示语法", () => {
    const e = editor();
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "callout",
          attrs: { kind: "warning" },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "注意保存" }],
            },
          ],
        },
      ],
    });
    expect(e.getMarkdown()).toContain("> [!WARNING]");
    expect(e.getMarkdown()).toContain("注意保存");
    e.destroy();
  });
  it("把 Markdown 警告渲染为提示块且保持可导出的文字", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, Callout],
      contentType: "markdown",
      content: "> [!WARNING]\n> 留意天气。",
    });
    e.commands.setContent(decorateMarkdownAlerts(e.getJSON()), {
      emitUpdate: false,
    });
    expect(e.getJSON().content?.[0].type).toBe("callout");
    expect(e.getMarkdown().replace(/\n+$/, "")).toBe(
      "> [!WARNING]\n> 留意天气。",
    );
    e.destroy();
  });
  it("导出含颜色的文字时保留文字内容", () => {
    const e = editor();
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "重要内容",
              marks: [{ type: "textStyle", attrs: { color: "#ff0000" } }],
            },
          ],
        },
      ],
    });
    expect(e.getMarkdown()).toContain("重要内容");
    e.destroy();
  });
  it("页面卡片导出为相对链接", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, ...pageCards("", "", false, () => {})],
    });
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "pageGrid",
          attrs: { columns: 2 },
          content: [
            {
              type: "pageCard",
              attrs: { title: "旅行计划", filename: "旅行计划.md" },
            },
            {
              type: "pageCard",
              attrs: { title: "清单", filename: "清单.qn" },
            },
          ],
        },
      ],
    });
    expect(e.getMarkdown()).toContain(
      "[旅行计划](%E6%97%85%E8%A1%8C%E8%AE%A1%E5%88%92.md)",
    );
    expect(e.getMarkdown()).toContain("[清单](%E6%B8%85%E5%8D%95.qn)");
    e.destroy();
  });
  it("页面卡片文件名含百分号和括号时导出可解析的链接", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, ...pageCards("", "", false, () => {})],
    });
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "pageGrid",
          content: [
            {
              type: "pageCard",
              attrs: { title: "计划", filename: "进度 100%20(一).md" },
            },
          ],
        },
      ],
    });
    const markdown = e.getMarkdown();
    const target = /\]\(([^)]+)\)/.exec(markdown)?.[1];
    expect(target).toBeDefined();
    expect(resolveNoteLink("生活", target!)?.path).toBe(
      "生活/进度 100%20(一).md",
    );
    e.destroy();
  });
  it("图片排列导出时保留各自的相对路径", () => {
    const e = new Editor({
      extensions: [StarterKit, Markdown, Image, ImageGrid],
    });
    e.commands.setContent({
      type: "doc",
      content: [
        {
          type: "imageGrid",
          attrs: { columns: 2 },
          content: [
            { type: "image", attrs: { src: "assets/a.png", alt: "甲" } },
            { type: "image", attrs: { src: "assets/b.png", alt: "乙" } },
          ],
        },
      ],
    });
    expect(e.getMarkdown()).toContain("![甲](assets/a.png)");
    expect(e.getMarkdown()).toContain("![乙](assets/b.png)");
    e.destroy();
  });
  it("单张图片的相对路径在 Markdown 中往返保留", () => {
    const e = new Editor({
      extensions: [
        StarterKit,
        Markdown,
        Image.extend({ renderMarkdown: renderImageMarkdown }),
      ],
    });
    for (const filename of [
      "assets/photo.png",
      "assets/照片 1.png",
      "assets/a(b).png",
      "assets/100%20.png",
    ]) {
      const src = encodeAssetPath(filename);
      e.commands.setContent({
        type: "doc",
        content: [{ type: "image", attrs: { src, alt: "照片" } }],
      });
      const markdown = e.getMarkdown();
      e.commands.setContent(markdown, { contentType: "markdown" });
      expect(e.getJSON().content?.[0].attrs?.src).toBe(src);
    }
    e.destroy();
  });

  it("图片无扩展属性时输出标准 Markdown，带尺寸/对齐/边框/图注时输出兼容 HTML 并可往返还原", () => {
    expect(
      renderImageMarkdown({
        type: "image",
        attrs: { src: "assets/plain.png", alt: "纯图" },
      }),
    ).toBe("![纯图](assets/plain.png)");

    const richMd = renderImageMarkdown({
      type: "image",
      attrs: {
        src: "assets/arch.png",
        alt: "架构图",
        width: "60%",
        align: "center",
        bordered: true,
        caption: "图 1：系统架构",
      },
    });
    expect(richMd).toContain("<img ");
    expect(richMd).toContain('width="60%"');
    expect(richMd).toContain('data-align="center"');
    expect(richMd).toContain('data-bordered="true"');
    expect(richMd).toContain('data-caption="图 1：系统架构"');

    const e = new Editor({
      extensions: [
        StarterKit,
        Markdown,
        Image.extend({
          renderMarkdown: renderImageMarkdown,
          addAttributes() {
            return {
              ...this.parent?.(),
              width: {
                default: null,
                parseHTML: (el: HTMLElement) =>
                  el.getAttribute("width") || el.style.width || null,
              },
              height: {
                default: null,
                parseHTML: (el: HTMLElement) =>
                  el.getAttribute("height") || el.style.height || null,
              },
              align: {
                default: null,
                parseHTML: (el: HTMLElement) => el.getAttribute("data-align"),
              },
              caption: {
                default: null,
                parseHTML: (el: HTMLElement) => el.getAttribute("data-caption"),
              },
              bordered: {
                default: false,
                parseHTML: (el: HTMLElement) =>
                  el.getAttribute("data-bordered") === "true",
              },
            };
          },
        }),
      ],
    });
    e.commands.setContent(richMd, { contentType: "markdown" });
    const attrs = e.getJSON().content?.[0].attrs;
    expect(attrs?.src).toBe("assets/arch.png");
    expect(attrs?.width).toBe("60%");
    expect(attrs?.align).toBe("center");
    expect(attrs?.bordered).toBe(true);
    expect(attrs?.caption).toBe("图 1：系统架构");
    e.destroy();
  });
  it("在图片组中插入页面时不拆分图片或丢失引用", () => {
    const e = new Editor({
      extensions: [
        StarterKit,
        Markdown,
        Image,
        ImageGrid,
        ...pageCards("", "", false, () => {}),
      ],
      content: {
        type: "doc",
        content: [
          {
            type: "imageGrid",
            attrs: { columns: 2 },
            content: [
              { type: "image", attrs: { src: "assets/a.png" } },
              { type: "image", attrs: { src: "assets/b.png" } },
            ],
          },
          { type: "paragraph" },
        ],
      },
    });
    e.commands.setNodeSelection(1);
    const inserted = insertAfterCurrentBlock(e, {
      type: "pageGrid",
      attrs: { columns: 2 },
      content: [
        { type: "pageCard", attrs: { title: "新页面", filename: "新页面.md" } },
      ],
    });
    expect(inserted).toBe(true);
    const nodes = e.getJSON().content!;
    expect(nodes[0].type).toBe("imageGrid");
    expect(
      nodes[0].content?.map((image) =>
        "attrs" in image ? image.attrs?.src : undefined,
      ),
    ).toEqual(["assets/a.png", "assets/b.png"]);
    expect(nodes[1].type).toBe("pageGrid");
    e.destroy();
  });
});
