// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  getClipLinkRecord,
  hasClipJsonContent,
  remapClipTargetPath,
  removeClipTarget,
  setClipActiveTarget,
} from "./clipLinks";

describe("clipLinks 剪摘成文绑定持久化", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("记住同一源笔记的多篇成文并支持切换默认激活目标", () => {
    setClipActiveTarget("/vault", "阅读/深度报道.qn", "阅读/深度报道 - 剪摘.qn");
    setClipActiveTarget("/vault", "阅读/深度报道.qn", "阅读/深度报道 - 剪摘 2.qn");

    const rec = getClipLinkRecord("/vault", "阅读/深度报道.qn");
    expect(rec.activeTarget).toBe("阅读/深度报道 - 剪摘 2.qn");
    expect(rec.targets).toEqual([
      "阅读/深度报道 - 剪摘 2.qn",
      "阅读/深度报道 - 剪摘.qn",
    ]);

    setClipActiveTarget("/vault", "阅读/深度报道.qn", "阅读/深度报道 - 剪摘.qn");
    expect(getClipLinkRecord("/vault", "阅读/深度报道.qn").activeTarget).toBe(
      "阅读/深度报道 - 剪摘.qn",
    );
  });

  it("重命名成文或拖拽移动文件夹后保持绑定不断链", () => {
    setClipActiveTarget("/vault", "工作/原稿.qn", "工作/原稿 - 剪摘.qn");
    remapClipTargetPath("/vault", "工作/原稿 - 剪摘.qn", "工作/城市更新复盘.qn");
    expect(getClipLinkRecord("/vault", "工作/原稿.qn").activeTarget).toBe(
      "工作/城市更新复盘.qn",
    );

    remapClipTargetPath("/vault", "工作", "归档/工作");
    const rec = getClipLinkRecord("/vault", "归档/工作/原稿.qn");
    expect(rec.activeTarget).toBe("归档/工作/城市更新复盘.qn");
    expect(rec.targets).toEqual(["归档/工作/城市更新复盘.qn"]);
  });

  it("移除已删除成文后自动回退到上一篇或清空", () => {
    setClipActiveTarget("/vault", "a.qn", "a-1.qn");
    setClipActiveTarget("/vault", "a.qn", "a-2.qn");
    removeClipTarget("/vault", "a.qn", "a-2.qn");
    expect(getClipLinkRecord("/vault", "a.qn")).toEqual({
      activeTarget: "a-1.qn",
      targets: ["a-1.qn"],
    });
    removeClipTarget("/vault", "a.qn", "a-1.qn");
    expect(getClipLinkRecord("/vault", "a.qn")).toEqual({
      activeTarget: null,
      targets: [],
    });
  });

  it("hasClipJsonContent 区分空白草稿与有效剪摘内容", () => {
    expect(hasClipJsonContent(null)).toBe(false);
    expect(
      hasClipJsonContent({ type: "doc", content: [{ type: "paragraph" }] }),
    ).toBe(false);
    expect(
      hasClipJsonContent({
        type: "doc",
        content: [{ type: "paragraph", content: [] }],
      }),
    ).toBe(false);
    expect(
      hasClipJsonContent({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "选中文字" }] },
        ],
      }),
    ).toBe(true);
    expect(
      hasClipJsonContent({
        type: "doc",
        content: [{ type: "image", attrs: { src: "a.png" } }],
      }),
    ).toBe(true);
  });
});
