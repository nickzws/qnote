// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  importFilesToLibrary,
  migrateMarkdownLocalImages,
  stripLeadingFrontmatter,
} from "./libraryImport";
import { decodeDocument, emptyDocument } from "./model";

describe("桌面端笔记导入（libraryImport）", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("剥离顶部 YAML Frontmatter 且保留正文分隔线", () => {
    const md = "---\ntitle: 量子力学\ntags: [物理]\n---\n\n# 标题\n\n---\n\n正文";
    expect(stripLeadingFrontmatter(md)).toBe("\n# 标题\n\n---\n\n正文");
  });

  it("迁移 Markdown 中的标准图片、HTML 图片与 Obsidian 图片并重写为 assets/ 路径", async () => {
    invokeMock.mockImplementation(async (cmd: string, payload: Record<string, unknown>) => {
      if (cmd === "import_markdown_image") {
        const ref = String(payload.refPath);
        if (ref.includes("missing")) throw new Error("找不到本地图片");
        if (ref.includes("wiki.png")) return "assets/wiki.png";
        if (ref.includes("html.jpg")) return "assets/html.jpg";
        return "assets/diagram.png";
      }
      return null;
    });

    const res = await migrateMarkdownLocalImages({
      root: "/vault",
      notePath: "物理/量子.qn",
      sourceDir: "/Users/me/Downloads/notes",
      markdown: [
        "![图1](./images/diagram.png)",
        "![[wiki.png|300]]",
        '<img src="../pic/html.jpg" alt="h" />',
        "![外链](https://example.com/a.png)",
        "![缺失](./missing.png)",
      ].join("\n"),
    });

    expect(res.markdown).toContain("![图1](assets/diagram.png)");
    expect(res.markdown).toContain("![wiki.png](assets/wiki.png)");
    expect(res.markdown).toContain('<img src="assets/html.jpg" alt="h" />');
    expect(res.markdown).toContain("![外链](https://example.com/a.png)");
    expect(res.markdown).toContain("![缺失](./missing.png)");
    expect(res.warnings.length).toBe(1);
    expect(res.warnings[0]).toContain("missing.png");
  });

  it("批量导入 Markdown 文件夹与 .qn 文件：保留子目录层级并转为 .qn", async () => {
    const savedByPath = new Map<string, string>();
    const createdDirs: string[] = [];

    invokeMock.mockImplementation(async (cmd: string, payload: Record<string, unknown>) => {
      if (cmd === "create_directory") {
        createdDirs.push(`${String(payload.folder)}/${String(payload.name)}`);
        return null;
      }
      if (cmd === "create_note") {
        const folder = String(payload.folder || "");
        const name = String(payload.name);
        return folder ? `${folder}/${name}.qn` : `${name}.qn`;
      }
      if (cmd === "read_note") {
        return { content: JSON.stringify(emptyDocument()), revision: "r1" };
      }
      if (cmd === "import_markdown_image") {
        return "assets/photo.png";
      }
      if (cmd === "save_note") {
        savedByPath.set(String(payload.path), String(payload.content));
        return "r2";
      }
      return null;
    });

    const validQn = JSON.stringify(emptyDocument());
    const result = await importFilesToLibrary({
      root: "/vault",
      targetFolder: "导入区",
      files: [
        {
          absPath: "/src/物理/波粒二象性.markdown",
          sourceDir: "/src/物理",
          relPath: "物理/波粒二象性.markdown",
          ext: "markdown",
          text: "---\ntitle: 波粒二象性\n---\n# 波粒二象性\n\n![配图](./photo.png)",
        },
        {
          absPath: "/src/量子.qn",
          sourceDir: "/src",
          relPath: "量子.qn",
          ext: "qn",
          text: validQn,
        },
        {
          absPath: "/src/坏掉的.qn",
          sourceDir: "/src",
          relPath: "坏掉的.qn",
          ext: "qn",
          text: "{not-valid-json",
        },
      ],
    });

    expect(createdDirs).toContain("/导入区");
    expect(createdDirs).toContain("导入区/物理");
    expect(result.importedPaths).toEqual([
      "导入区/物理/波粒二象性.qn",
      "导入区/量子.qn",
    ]);
    expect(result.skippedCount).toBe(1);
    expect(result.warnings.length).toBe(1);

    const convertedRaw = savedByPath.get("导入区/物理/波粒二象性.qn");
    expect(convertedRaw).toBeTruthy();
    const convertedDoc = decodeDocument(convertedRaw!);
    expect(JSON.stringify(convertedDoc.content)).toContain("assets/photo.png");
    expect(JSON.stringify(convertedDoc.content)).toContain("波粒二象性");
  });
});
