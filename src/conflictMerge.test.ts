// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { mergeConflictContent } from "./conflictMerge";
import {
  clearNoteDraft,
  loadNoteDraft,
  saveNoteDraft,
} from "./draftJournal";
import { enqueueNoteIo } from "./noteSaveQueue";

describe("冲突合并（块级）", () => {
  it("Markdown：相同块只保留一次，双方不同改动都保留并计为冲突", () => {
    const local = "第一段\n\n第二段（本地）\n\n第三段\n";
    const remote = "第一段\n\n第二段（云端）\n\n第三段\n";
    const result = mergeConflictContent(local, remote, "md");
    expect(result.stats.common).toBe(2);
    expect(result.stats.conflicts).toBe(1);
    expect(result.content).toContain("第二段（本地）");
    expect(result.content).toContain("第二段（云端）");
  });

  it("Markdown：互不重叠的新增块会自动合并", () => {
    const local = "A\n\nB\n\n只在本地\n";
    const remote = "A\n\nB\n\n只在云端\n";
    const result = mergeConflictContent(local, remote, "md");
    expect(result.content).toContain("只在本地");
    expect(result.content).toContain("只在云端");
  });

  it("QNote JSON：保留文档结构并合并顶层块", () => {
    const doc = (texts: string[]) =>
      JSON.stringify({
        format: "qingji",
        version: 1,
        content: {
          type: "doc",
          content: texts.map((text) => ({
            type: "paragraph",
            attrs: { textAlign: null, indent: 0, caption: false },
            content: [{ type: "text", text }],
          })),
        },
      });
    const result = mergeConflictContent(
      doc(["共同", "本地新增"]),
      doc(["共同", "云端新增"]),
      "qingji",
    );
    const parsed = JSON.parse(result.content) as {
      content: { content: Array<{ content: Array<{ text: string }> }> };
    };
    const texts = parsed.content.content.map(
      (block) => block.content[0]?.text,
    );
    expect(texts[0]).toBe("共同");
    expect(texts).toContain("本地新增");
    expect(texts).toContain("云端新增");
    expect(result.stats.conflicts).toBe(1);
  });
});

describe("本地草稿保险", () => {
  it("按笔记保存、读取与清除", () => {
    window.localStorage.clear();
    saveNoteDraft("/vault", "笔记/测试.qn", "{\"a\":1}", "rev-1");
    const draft = loadNoteDraft("/vault", "笔记/测试.qn");
    expect(draft?.content).toBe("{\"a\":1}");
    expect(draft?.baseRevision).toBe("rev-1");
    clearNoteDraft("/vault", "笔记/测试.qn");
    expect(loadNoteDraft("/vault", "笔记/测试.qn")).toBeNull();
  });

  it("不同笔记的草稿互不覆盖", () => {
    window.localStorage.clear();
    saveNoteDraft("/vault", "a.qn", "A", "r1");
    saveNoteDraft("/vault", "b.qn", "B", "r2");
    expect(loadNoteDraft("/vault", "a.qn")?.content).toBe("A");
    expect(loadNoteDraft("/vault", "b.qn")?.content).toBe("B");
  });
});

describe("写盘串行队列", () => {
  it("同一路径按提交顺序执行", async () => {
    const order: string[] = [];
    const job = (label: string, delay: number) => async () => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      order.push(label);
    };
    const a = enqueueNoteIo("k", job("first", 20));
    const b = enqueueNoteIo("k", job("second", 1));
    await Promise.all([a, b]);
    expect(order).toEqual(["first", "second"]);
  });

  it("一次失败不会阻塞后续写入", async () => {
    const order: string[] = [];
    await expect(
      enqueueNoteIo("k2", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await enqueueNoteIo("k2", async () => {
      order.push("after");
    });
    expect(order).toEqual(["after"]);
  });
});
