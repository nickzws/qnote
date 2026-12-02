// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { BlockStyle } from "./BlockStyle";
import { ToggleBlock } from "./ToggleBlock";
import { ColumnGroup, ColumnItem } from "./ColumnLayout";
import { OutlineItem, OutlineList } from "./OutlineList";
import {
  TodoProgressBar,
  countFollowingContiguousTasks,
} from "./TodoProgressBar";
import { TaskItem, TaskList } from "@tiptap/extension-list";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

type Json = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Json[];
  text?: string;
};

function makeEditor(content: Json) {
  return new Editor({
    extensions: [
      StarterKit,
      Markdown,
      BlockStyle,
      ToggleBlock,
      ColumnGroup,
      ColumnItem,
    ],
    content,
  });
}

/** 找到某段文字的起始位置，用来精确放光标 */
function posOfText(editor: Editor, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text?.includes(text)) {
      found = pos;
      return false;
    }
    return true;
  });
  expect(found).toBeGreaterThan(0);
  return found;
}

const toggleDoc = (body: string): Json => ({
  type: "doc",
  content: [
    {
      type: "toggleBlock",
      attrs: { collapsed: false },
      content: [
        { type: "paragraph", content: [{ type: "text", text: "标题" }] },
        { type: "paragraph", content: [{ type: "text", text: body }] },
      ],
    },
    { type: "paragraph", content: [{ type: "text", text: "块外" }] },
  ],
});

describe("折叠块：标题就是正文首段", () => {
  it("首段就是标题，且能被纯文本检索到", () => {
    const e = makeEditor(toggleDoc("正文"));
    const json = e.getJSON() as Json;
    const toggle = json.content?.[0];
    expect(toggle?.type).toBe("toggleBlock");
    expect(toggle?.content?.[0]?.type).toBe("paragraph");
    // 标题不再存在 attrs 里（遗留字段只为读旧笔记，恒为空），而是真实的文本节点
    expect(toggle?.attrs?.title).toBe("");
    expect(e.state.doc.textContent).toContain("标题");
    e.destroy();
  });

  it("Markdown 往返：标题写进 <summary>，正文回到首段之后", () => {
    const e = makeEditor(toggleDoc("正文一段"));
    const md = e.getMarkdown();
    expect(md).toContain("<summary>标题</summary>");
    expect(md).toContain("正文一段");

    const e2 = makeEditor({ type: "doc", content: [] });
    e2.commands.setContent(md);
    const toggle = (e2.getJSON() as Json).content?.find(
      (n) => n.type === "toggleBlock",
    );
    expect(toggle?.content?.[0]?.content?.[0]?.text).toBe("标题");
    e2.destroy();
    e.destroy();
  });

  it("正文末尾空段落上按 Enter 会跳出折叠块", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "toggleBlock",
          attrs: { collapsed: false },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "标题" }] },
            { type: "paragraph", content: [{ type: "text", text: "正文" }] },
            { type: "paragraph" },
          ],
        },
      ],
    });
    // 光标落在最后一个空段落里
    let emptyPos = -1;
    e.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.content.size === 0) {
        emptyPos = pos + 1;
        return false;
      }
      return true;
    });
    expect(emptyPos).toBeGreaterThan(0);
    e.commands.setTextSelection(emptyPos);
    const handled = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Enter" })),
    );
    expect(handled).toBe(true);
    const json = e.getJSON() as Json;
    expect(json.content?.map((n) => n.type)).toEqual([
      "toggleBlock",
      "paragraph",
    ]);
    e.destroy();
  });

  it("标题行首按 Backspace 会把折叠块降级成普通段落，正文不丢", () => {
    const e = makeEditor(toggleDoc("正文"));
    e.commands.setTextSelection(2);
    const handled = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Backspace" })),
    );
    expect(handled).toBe(true);
    const json = e.getJSON() as Json;
    expect(json.content?.map((n) => n.type)).toEqual([
      "paragraph",
      "paragraph",
      "paragraph",
    ]);
    expect(e.state.doc.textContent).toContain("正文");
    e.destroy();
  });
});

describe("缩进与分栏", () => {
  it("Tab 缩进一级、Shift-Tab 退回，步长跟着 CSS 走", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "一段" }] },
      ],
    });
    e.commands.setTextSelection(2);
    const tab = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Tab" })),
    );
    expect(tab).toBe(true);
    expect((e.getJSON() as Json).content?.[0]?.attrs?.indent).toBe(1);

    e.view.someProp("handleKeyDown", (fn) =>
      fn(
        e.view,
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }),
      ),
    );
    expect((e.getJSON() as Json).content?.[0]?.attrs?.indent).toBe(0);
    e.destroy();
  });

  it("列表里的 Tab 仍然交给列表自己（不缩进段落）", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "一" }] },
              ],
            },
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "二" }] },
              ],
            },
          ],
        },
      ],
    });
    const listItem = (e.getJSON() as Json).content?.[0]?.content?.[1];
    expect(listItem).toBeTruthy();
    e.commands.setTextSelection(posOfText(e, "二"));
    e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Tab" })),
    );
    // 交给列表 sinkListItem：第二项沉成子列表，段落自身不产生 indent
    const json = e.getJSON() as Json;
    const first = json.content?.[0]?.content?.[0];
    expect(
      (first?.content || []).some((n) => n.type === "bulletList"),
    ).toBe(true);
    expect(JSON.stringify(json)).not.toContain('"indent":1');
    e.destroy();
  });

  it("分栏支持每列底色与列宽比例", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "columnGroup",
          attrs: { columns: 2, ratios: "1.6,1" },
          content: [
            {
              type: "columnItem",
              attrs: { bg: "sage" },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "左" }] },
              ],
            },
            {
              type: "columnItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "右" }] },
              ],
            },
          ],
        },
      ],
    });
    const group = (e.getJSON() as Json).content?.[0];
    expect(group?.attrs?.ratios).toBe("1.6,1");
    expect(group?.content?.[0]?.attrs?.bg).toBe("sage");
    const html = e.getHTML();
    expect(html).toContain('data-ratios="1.6,1"');
    expect(html).toContain('data-bg="sage"');
    e.destroy();
  });

  it("收起态折叠块按 ↓/→ 与下方按 ↑/← 跳过隐藏正文，不陷入不可见内容", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "toggleBlock",
          attrs: { collapsed: true },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "标题" }] },
            { type: "paragraph", content: [{ type: "text", text: "隐藏正文" }] },
          ],
        },
        { type: "paragraph", content: [{ type: "text", text: "块外" }] },
      ],
    });
    const titleEnd = posOfText(e, "标题") + 2;
    const outsideStart = posOfText(e, "块外");

    e.commands.setTextSelection(titleEnd);
    const down = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "ArrowDown" })),
    );
    expect(down).toBe(true);
    expect(e.state.selection.from).toBe(outsideStart);

    // 块外开头按 ArrowLeft / ArrowUp 直接回到折叠标题末尾
    const left = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "ArrowLeft" })),
    );
    expect(left).toBe(true);
    expect(e.state.selection.from).toBe(titleEnd);

    const right = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "ArrowRight" })),
    );
    expect(right).toBe(true);
    expect(e.state.selection.from).toBe(outsideStart);

    const up = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "ArrowUp" })),
    );
    expect(up).toBe(true);
    expect(e.state.selection.from).toBe(titleEnd);
    e.destroy();
  });

  it("收起态标题末尾按 Enter 在折叠块下方新建普通段落而不强行展开", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "toggleBlock",
          attrs: { collapsed: true },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "标题" }] },
            { type: "paragraph", content: [{ type: "text", text: "隐藏正文" }] },
          ],
        },
      ],
    });
    const titleEnd = posOfText(e, "标题") + 2;
    e.commands.setTextSelection(titleEnd);
    const handled = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Enter" })),
    );
    expect(handled).toBe(true);
    const json = e.getJSON() as Json;
    expect(json.content?.map((n) => n.type)).toEqual([
      "toggleBlock",
      "paragraph",
    ]);
    expect(json.content?.[0]?.attrs?.collapsed).toBe(true);
    e.destroy();
  });

  it("在折叠块标题按 Tab/Shift-Tab 整体缩进折叠块自身，而非单独缩进标题段", () => {
    const e = makeEditor(toggleDoc("正文"));
    e.commands.setTextSelection(posOfText(e, "标题"));
    e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Tab" })),
    );
    const json1 = e.getJSON() as Json;
    expect(json1.content?.[0]?.attrs?.indent).toBe(1);
    expect(json1.content?.[0]?.content?.[0]?.attrs?.indent).toBe(0);

    e.view.someProp("handleKeyDown", (fn) =>
      fn(
        e.view,
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }),
      ),
    );
    const json2 = e.getJSON() as Json;
    expect(json2.content?.[0]?.attrs?.indent).toBe(0);
    e.destroy();
  });

  it("Craft 1:1 多级嵌套折叠：Tab 嵌套进上一折叠块，Shift-Tab 提升回同级", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "toggleBlock",
          attrs: { collapsed: false },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "父级" }] },
          ],
        },
        {
          type: "toggleBlock",
          attrs: { collapsed: false },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "子级" }] },
          ],
        },
      ],
    });
    e.commands.setTextSelection(posOfText(e, "子级"));
    const tabHandled = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Tab" })),
    );
    expect(tabHandled).toBe(true);
    const nested = e.getJSON() as Json;
    const nestedToggles = (nested.content || []).filter(
      (n) => n.type === "toggleBlock",
    );
    expect(nestedToggles).toHaveLength(1);
    expect(nestedToggles[0]?.content?.[1]?.type).toBe("toggleBlock");
    expect(
      nestedToggles[0]?.content?.[1]?.content?.[0]?.content?.[0]?.text,
    ).toBe("子级");

    const shiftTabHandled = e.view.someProp("handleKeyDown", (fn) =>
      fn(
        e.view,
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true }),
      ),
    );
    expect(shiftTabHandled).toBe(true);
    const lifted = e.getJSON() as Json;
    const liftedToggles = (lifted.content || []).filter(
      (n) => n.type === "toggleBlock",
    );
    expect(liftedToggles).toHaveLength(2);
    expect(liftedToggles[1]?.content?.[0]?.content?.[0]?.text).toBe("子级");
    e.destroy();
  });

  it("单行折叠块末尾按 Enter 新建同级折叠项，便于连续搭建树状列表", () => {
    const e = makeEditor({
      type: "doc",
      content: [
        {
          type: "toggleBlock",
          attrs: { collapsed: false },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "第一项" }] },
          ],
        },
      ],
    });
    e.commands.setTextSelection(posOfText(e, "第一项") + 3);
    const handled = e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Enter" })),
    );
    expect(handled).toBe(true);
    const json = e.getJSON() as Json;
    expect(
      (json.content || [])
        .filter((n) => n.type === "toggleBlock")
        .map((n) => n.type),
    ).toEqual(["toggleBlock", "toggleBlock"]);
    e.destroy();
  });

  it("大纲笔记按 Tab 交给 OutlineItem 缩进成子节点（不被 BlockStyle 拦截）", () => {
    const e = new Editor({
      extensions: [StarterKit, BlockStyle, OutlineList, OutlineItem],
      content: {
        type: "doc",
        content: [
          {
            type: "outlineList",
            content: [
              {
                type: "outlineItem",
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "一" }] },
                ],
              },
              {
                type: "outlineItem",
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "二" }] },
                ],
              },
            ],
          },
        ],
      },
    });
    e.commands.setTextSelection(posOfText(e, "二"));
    e.view.someProp("handleKeyDown", (fn) =>
      fn(e.view, new KeyboardEvent("keydown", { key: "Tab" })),
    );
    const json = e.getJSON() as Json;
    const first = json.content?.[0]?.content?.[0];
    expect((first?.content || []).some((n) => n.type === "outlineList")).toBe(
      true,
    );
    e.destroy();
  });

  it("进度条只统计紧跟下方的连续待办，遇到其他块后后续待办不再关联", () => {
    const e = new Editor({
      extensions: [StarterKit, TaskList, TaskItem, TodoProgressBar],
      content: {
        type: "doc",
        content: [
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: true },
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "上方任务" }] },
                ],
              },
            ],
          },
          {
            type: "todoProgressBar",
            attrs: { title: "进度" },
          },
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: true },
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "关联1" }] },
                ],
              },
              {
                type: "taskItem",
                attrs: { checked: false },
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "关联2" }] },
                ],
              },
            ],
          },
          {
            type: "paragraph",
            content: [{ type: "text", text: "中间分隔段落" }],
          },
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: true },
                content: [
                  { type: "paragraph", content: [{ type: "text", text: "后续无关任务" }] },
                ],
              },
            ],
          },
        ],
      },
    });
    let barPos = -1;
    e.state.doc.descendants((node, pos) => {
      if (node.type.name === "todoProgressBar") barPos = pos;
      return true;
    });
    expect(barPos).toBeGreaterThan(0);
    expect(countFollowingContiguousTasks(e.state.doc, barPos)).toEqual({
      done: 1,
      total: 2,
    });
    e.destroy();
  });

});
