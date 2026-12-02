// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import {
  DocumentSearch,
  documentSearchKey,
  findDocumentMatches,
  findTextMatches,
} from "./documentSearch";

describe("当前笔记查找", () => {
  it("按原文字符查找，支持大小写、正则字符和表情", () => {
    expect(findTextMatches("A.b a.B 😀A.b", "a.b")).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 7 },
      { from: 10, to: 13 },
    ]);
    expect(findTextMatches("abc", "")).toEqual([]);
  });
  it("跨文字样式查找并在编辑后更新结果，查找不会修改笔记", async () => {
    const e = new Editor({
      extensions: [StarterKit, DocumentSearch],
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Q" },
              { type: "text", text: "Note", marks: [{ type: "bold" }] },
              { type: "text", text: " QNote" },
            ],
          },
        ],
      },
    });
    expect(findDocumentMatches(e.state.doc, "QNote")).toEqual([
      { from: 1, to: 6 },
      { from: 7, to: 12 },
    ]);
    const before = e.getJSON();
    e.view.dispatch(
      e.state.tr.setMeta(documentSearchKey, { query: "QNote", index: 1 }),
    );
    expect(documentSearchKey.getState(e.state)?.active).toBe(1);
    expect(e.getJSON()).toEqual(before);
    e.commands.insertContentAt(1, "QNote");
    // 输入时只映射已有高亮，不做全文档重扫
    expect(documentSearchKey.getState(e.state)?.stale).toBe(true);
    expect(e.getJSON()).not.toEqual(before);
    // 停止输入后由插件去抖重算，结果随之更新
    await new Promise((resolve) => setTimeout(resolve, 240));
    expect(documentSearchKey.getState(e.state)?.stale).toBe(false);
    expect(documentSearchKey.getState(e.state)?.matches).toHaveLength(3);
    e.destroy();
  });
  it("限制高亮数量，避免非常长的笔记创建过多节点", () => {
    expect(findTextMatches("a".repeat(3000), "a")).toHaveLength(1000);
    const e = new Editor({
      extensions: [StarterKit, DocumentSearch],
      content: `<p>${"a ".repeat(250)}</p>`,
    });
    e.view.dispatch(
      e.state.tr.setMeta(documentSearchKey, { query: "a", index: 175 }),
    );
    const state = documentSearchKey.getState(e.state)!;
    expect(state.matches).toHaveLength(250);
    expect(state.decorations.find()).toHaveLength(100);
    expect(
      state.decorations
        .find()
        .some((item) => item.from === state.matches[175].from),
    ).toBe(true);
    e.destroy();
  });
});
