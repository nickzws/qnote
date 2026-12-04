import { describe, expect, it } from "vitest";
import {
  buildSubpageDoc,
  computeRelativeSubpagePath,
  deriveSubpageTitle,
  extractSubpageRefs,
  isSubpagePath,
  upgradeSubpageLinks,
} from "./subpages";
import { encodeDocument } from "./model";

describe("subpages helpers", () => {
  it("derives clean titles with zero-prompt truncation", () => {
    expect(deriveSubpageTitle("##   TCP 拥塞控制算法详解与实践指南   \n第二行")).toBe(
      "TCP 拥塞控制算法详解与实践指南",
    );
    expect(
      deriveSubpageTitle("这是一段超过二十个字符的很长很长的段落用于测试自动截断功能"),
    ).toHaveLength(20);
    expect(deriveSubpageTitle("a/b:c*d?e")).toBe("a b c d e");
    expect(deriveSubpageTitle("   \n  ")).toBe("未命名子页");
    expect(deriveSubpageTitle("...隐藏前缀")).toBe("隐藏前缀");
  });

  it("detects subpage paths accurately", () => {
    expect(isSubpagePath("subpages/子页.qn")).toBe(true);
    expect(isSubpagePath("工作/subpages/子页.qn")).toBe(true);
    expect(isSubpagePath("工作/普通笔记.qn")).toBe(false);
    expect(isSubpagePath("工作/assets/img.png")).toBe(false);
  });

  it("extracts ordered, deduplicated subpage refs from .qn docs", () => {
    const raw = encodeDocument({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "行内概念",
              marks: [{ type: "link", attrs: { href: "subpages/概念.qn" } }],
            },
            {
              type: "text",
              text: "普通链接",
              marks: [{ type: "link", attrs: { href: "兄弟笔记.qn" } }],
            },
          ],
        },
        {
          type: "pageGrid",
          attrs: { columns: 1 },
          content: [
            {
              type: "pageCard",
              attrs: { title: "深入分析", filename: "subpages/深入分析.qn" },
            },
            {
              type: "pageCard",
              attrs: { title: "重复卡片", filename: "subpages/概念.qn" },
            },
          ],
        },
      ],
    });
    const refs = extractSubpageRefs(raw, "qingji", "项目");
    expect(refs).toEqual([
      {
        path: "项目/subpages/概念.qn",
        relativePath: "subpages/概念.qn",
        title: "行内概念",
        kind: "link",
      },
      {
        path: "项目/subpages/深入分析.qn",
        relativePath: "subpages/深入分析.qn",
        title: "深入分析",
        kind: "card",
      },
    ]);
  });

  it("extracts nested subpages when parent is already inside subpages/", () => {
    const raw = encodeDocument({
      type: "doc",
      content: [
        {
          type: "pageGrid",
          attrs: { columns: 1 },
          content: [
            {
              type: "pageCard",
              attrs: { title: "三级子页", filename: "三级子页.qn" },
            },
          ],
        },
      ],
    });
    const refs = extractSubpageRefs(raw, "qingji", "项目/subpages");
    expect(refs).toEqual([
      {
        path: "项目/subpages/三级子页.qn",
        relativePath: "三级子页.qn",
        title: "三级子页",
        kind: "card",
      },
    ]);
  });

  it("computes relative subpage paths for both top-level and nested parents", () => {
    expect(computeRelativeSubpagePath("项目", "项目/subpages/子页.qn")).toBe(
      "subpages/子页.qn",
    );
    expect(
      computeRelativeSubpagePath("项目/subpages", "项目/subpages/三级.qn"),
    ).toBe("三级.qn");
    expect(computeRelativeSubpagePath("", "subpages/根子页.qn")).toBe(
      "subpages/根子页.qn",
    );
  });

  it("builds valid .qn JSON for empty and non-empty blocks", () => {
    const empty = JSON.parse(buildSubpageDoc(null));
    expect(empty.version).toBe(2);
    expect(empty.content.content).toEqual([{ type: "paragraph" }]);

    const withBlocks = JSON.parse(
      buildSubpageDoc([
        { type: "paragraph", content: [{ type: "text", text: "正文" }] },
      ]),
    );
    expect(withBlocks.content.content[0].content[0].text).toBe("正文");
  });
});

describe("upgradeSubpageLinks", () => {
  it("把整段只有子页面链接的段落升级为页面卡片", () => {
    const content = {
      type: "doc" as const,
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "概念",
              marks: [{ type: "link", attrs: { href: "subpages/概念.qn" } }],
            },
          ],
        },
        { type: "paragraph", content: [{ type: "text", text: "普通段落" }] },
      ],
    };
    const result = upgradeSubpageLinks(content, "笔记");
    expect(result.changed).toBe(true);
    expect(result.content.content?.[0]).toMatchObject({
      type: "pageGrid",
      content: [
        {
          type: "pageCard",
          attrs: { title: "概念", filename: "subpages/概念.qn" },
        },
      ],
    });
    expect(result.content.content?.[1]?.type).toBe("paragraph");
  });

  it("行内夹杂其他文字的链接保持原样", () => {
    const content = {
      type: "doc" as const,
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "先读 " },
            {
              type: "text",
              text: "概念",
              marks: [{ type: "link", attrs: { href: "subpages/概念.qn" } }],
            },
          ],
        },
      ],
    };
    const result = upgradeSubpageLinks(content, "笔记");
    expect(result.changed).toBe(false);
    expect(result.content).toBe(content);
  });

  it("普通笔记链接不升级", () => {
    const content = {
      type: "doc" as const,
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "另一篇笔记",
              marks: [{ type: "link", attrs: { href: "另一篇.qn" } }],
            },
          ],
        },
      ],
    };
    expect(upgradeSubpageLinks(content, "笔记").changed).toBe(false);
  });
});
