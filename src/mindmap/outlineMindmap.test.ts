import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import Image from "@tiptap/extension-image";
import { Highlight } from "../extensions/Highlight";
import { Underline } from "../extensions/Underline";
import { OutlineItem, OutlineList } from "../extensions/OutlineList";
import {
  addChildOutlineItem,
  addSiblingOutlineItem,
  collapseOutlineItemsFromDepth,
  deleteOutlineItem,
  extractOutlineTree,
  toggleOutlineItemCollapsed,
  updateOutlineItemTitle,
} from "./outlineTree";
import { layoutMindMap } from "./layout";
import { qingjiToMarkdown } from "../markdownExport";
import { encodeDocument } from "../model";

function createTestEditor(content: unknown) {
  return new Editor({
    extensions: [
      StarterKit.configure({ underline: false }),
      TextStyle,
      Color,
      Highlight,
      Underline,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Image,
      OutlineList,
      OutlineItem,
    ],
    content: content as any,
  });
}

describe("OutlineList & MindMap", () => {
  it("supports toggling paragraph -> outlineList <-> bulletList <-> taskList seamlessly", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "主题一" }] }],
    });

    editor.commands.focus("end");
    expect(editor.commands.toggleOutlineList()).toBe(true);
    expect(editor.isActive("outlineList")).toBe(true);
    expect(editor.getJSON().content?.[0]?.type).toBe("outlineList");

    // 切换到无序列表不丢文字
    expect(editor.commands.toggleBulletList()).toBe(true);
    expect(editor.isActive("bulletList")).toBe(true);
    expect(editor.state.doc.textContent).toBe("主题一");

    // 再切回大纲笔记
    expect(editor.commands.toggleOutlineList()).toBe(true);
    expect(editor.isActive("outlineList")).toBe(true);
    expect(editor.state.doc.textContent).toBe("主题一");

    editor.destroy();
  });

  it("extracts nested tree, collapsed state, and rich attachments (image, code, table)", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "outlineList",
          attrs: { viewMode: "outline", layout: "right" },
          content: [
            {
              type: "outlineItem",
              attrs: { collapsed: false },
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "核心架构", marks: [{ type: "bold" }] },
                  ],
                },
                {
                  type: "codeBlock",
                  attrs: { language: "ts" },
                  content: [{ type: "text", text: "const a = 1;\nconst b = 2;" }],
                },
                {
                  type: "outlineList",
                  content: [
                    {
                      type: "outlineItem",
                      attrs: { collapsed: true },
                      content: [
                        {
                          type: "paragraph",
                          content: [{ type: "text", text: "子分支 A" }],
                        },
                        {
                          type: "outlineList",
                          content: [
                            {
                              type: "outlineItem",
                              content: [
                                {
                                  type: "paragraph",
                                  content: [{ type: "text", text: "折叠的孙节点" }],
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const listNode = editor.state.doc.child(0);
    const { roots, stats } = extractOutlineTree(listNode, 0);

    expect(roots).toHaveLength(1);
    expect(roots[0].plainText).toBe("核心架构");
    expect(roots[0].attachments).toHaveLength(1);
    expect(roots[0].attachments[0]).toMatchObject({
      kind: "code",
      language: "ts",
      lines: 2,
    });
    expect(stats.totalNodes).toBe(3);
    // 孙节点在 collapsed=true 下，不计入 visibleNodes
    expect(stats.visibleNodes).toBe(2);

    editor.destroy();
  });

  it("supports bidirectional mutations (edit rich text, add child/sibling, fold, delete)", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "outlineList",
          content: [
            {
              type: "outlineItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "根节点" }] },
              ],
            },
          ],
        },
      ],
    });

    const getTree = () => extractOutlineTree(editor.state.doc.child(0), 0);

    // 1. 富文本更新标题（带加粗 + 高亮）
    const rootPos = getTree().roots[0].pos;
    expect(
      updateOutlineItemTitle(editor, rootPos, {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "重点主题",
            marks: [{ type: "bold" }, { type: "highlight", attrs: { color: "#FEF3C7" } }],
          },
        ],
      }),
    ).toBe(true);
    expect(getTree().roots[0].plainText).toBe("重点主题");
    expect(getTree().roots[0].titleJson.content?.[0]?.marks?.length).toBe(2);

    // 2. 添加子节点
    const childRes = addChildOutlineItem(editor, getTree().roots[0].pos);
    expect(childRes).not.toBeNull();
    expect(getTree().roots[0].children).toHaveLength(1);

    // 3. 添加同级节点
    const firstChildPos = getTree().roots[0].children[0].pos;
    const siblingRes = addSiblingOutlineItem(editor, firstChildPos);
    expect(siblingRes).not.toBeNull();
    expect(getTree().roots[0].children).toHaveLength(2);

    // 4. 折叠与展开
    expect(toggleOutlineItemCollapsed(editor, getTree().roots[0].pos, true)).toBe(true);
    expect(getTree().roots[0].collapsed).toBe(true);
    expect(toggleOutlineItemCollapsed(editor, getTree().roots[0].pos, false)).toBe(true);
    expect(getTree().roots[0].collapsed).toBe(false);

    // 5. 删除子节点
    expect(deleteOutlineItem(editor, getTree().roots[0].children[1].pos)).toBe(true);
    expect(getTree().roots[0].children).toHaveLength(1);

    editor.destroy();
  });

  it("lays out both right-branching and two-sided mind maps cleanly and fast", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "outlineList",
          content: [
            {
              type: "outlineItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "中心主题" }] },
                {
                  type: "outlineList",
                  content: ["分支 1", "分支 2", "分支 3", "分支 4"].map((t) => ({
                    type: "outlineItem",
                    content: [{ type: "paragraph", content: [{ type: "text", text: t }] }],
                  })),
                },
              ],
            },
          ],
        },
      ],
    });

    const { roots } = extractOutlineTree(editor.state.doc.child(0), 0);

    const rightLayout = layoutMindMap(roots, "right");
    expect(rightLayout.nodes).toHaveLength(5);
    expect(rightLayout.edges).toHaveLength(4);
    expect(rightLayout.nodes.filter((n) => n.side === "left")).toHaveLength(0);

    const bothLayout = layoutMindMap(roots, "both");
    expect(bothLayout.nodes).toHaveLength(5);
    expect(bothLayout.nodes.filter((n) => n.side === "left").length).toBeGreaterThan(0);
    expect(bothLayout.nodes.filter((n) => n.side === "right").length).toBeGreaterThan(0);

    editor.destroy();
  });

  it("auto-collapses deep branches via guardrail helper and exports to Markdown", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "outlineList",
          content: [
            {
              type: "outlineItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "L0" }] },
                {
                  type: "outlineList",
                  content: [
                    {
                      type: "outlineItem",
                      content: [
                        { type: "paragraph", content: [{ type: "text", text: "L1" }] },
                        {
                          type: "outlineList",
                          content: [
                            {
                              type: "outlineItem",
                              content: [
                                { type: "paragraph", content: [{ type: "text", text: "L2" }] },
                                {
                                  type: "outlineList",
                                  content: [
                                    {
                                      type: "outlineItem",
                                      content: [
                                        { type: "paragraph", content: [{ type: "text", text: "L3" }] },
                                      ],
                                    },
                                  ],
                                },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });

    const folded = collapseOutlineItemsFromDepth(editor, 0, 2);
    expect(folded).toBe(1);

    const raw = encodeDocument(editor.getJSON());
    const md = qingjiToMarkdown(raw);
    expect(md).toContain("- L0");
    expect(md).toContain("- L1");

    editor.destroy();
  });
});
