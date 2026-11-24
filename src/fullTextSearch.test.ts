import { describe, expect, it } from "vitest";
import {
  countWordsAndReadingTime,
  matchNoteQuery,
} from "./fullTextSearch";
import { encodeDocument } from "./model";
import type { Note } from "./types";

describe("fullTextSearch", () => {
  it("matches body text in .qingji notes including qaBlock questions", () => {
    const note: Note = {
      path: "数学/第一章.qingji",
      name: "第一章",
      folder: "数学",
      format: "qingji",
    };
    const raw = encodeDocument({
      type: "doc",
      content: [
        {
          type: "qaBlock",
          attrs: { question: "集合的三要素是什么？", collapsed: false },
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "确定性、互异性、无序性。" }],
            },
          ],
        },
      ],
    });

    const match = matchNoteQuery(note, raw, "互异性");
    expect(match).not.toBeNull();
    expect(match?.titleMatch).toBe(false);
    expect(match?.snippet).toContain("互异性");
  });

  it("matches Markdown body text and builds concise snippet", () => {
    const note: Note = {
      path: "随笔/生活.md",
      name: "生活",
      folder: "随笔",
      format: "md",
    };
    const md = "# 随笔\n\n最近想把日子过得慢一点，给自己留一点可以呼吸的空间。";
    const match = matchNoteQuery(note, md, "呼吸的空间");
    expect(match).not.toBeNull();
    expect(match?.snippet).toContain("呼吸的空间");
  });

  it("counts mixed Chinese characters and English words accurately", () => {
    const { words, minutes } = countWordsAndReadingTime("轻记 Qingji 本地笔记 v1");
    expect(words).toBe(8); // 6 CJK + 2 Latin words
    expect(minutes).toBe(1);
    expect(countWordsAndReadingTime("")).toEqual({ words: 0, minutes: 0 });
  });
});
