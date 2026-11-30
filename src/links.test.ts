import { describe, expect, it } from "vitest";
import { isExternalLink, resolveNoteLink } from "./links";

describe("笔记链接", () => {
  it("按当前文件夹解析相对链接和编码文件名", () => {
    expect(
      resolveNoteLink("生活/计划", "../%E6%B8%85%E5%8D%95.md#标题")?.path,
    ).toBe("生活/清单.md");
    expect(
      resolveNoteLink("生活", "子目录/%E7%AC%94%E8%AE%B0.qn")?.folder,
    ).toBe("生活/子目录");
    // 扩展名统一为 .qn，旧扩展名不再当作笔记，避免多格式并存
    expect(resolveNoteLink("生活", "子目录/旧笔记.qnote")).toBeNull();
    expect(resolveNoteLink("生活", "子目录/更旧.qingji")).toBeNull();
  });
  it("拒绝越界、绝对路径、无效编码和非笔记", () => {
    for (const link of [
      "../../secret.md",
      "/tmp/note.md",
      "%2Ftmp/a.md",
      "a%ZZ.md",
      "a\\b.md",
      "file:///tmp/a.md",
      "image.png",
    ]) {
      expect(resolveNoteLink("生活", link)).toBeNull();
    }
    expect(isExternalLink("https://example.com/a")).toBe(true);
    expect(isExternalLink("javascript:alert(1)")).toBe(false);
  });
});
