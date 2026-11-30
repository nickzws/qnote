import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./types";
import { encodeDocument } from "./model";
import { exportLibraryAsMarkdown } from "./libraryExport";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const qingjiNote: Note = {
  path: "日记/周记.qn",
  name: "周记",
  folder: "日记",
  format: "qingji",
};
const markdownNote: Note = {
  path: "日记/外部.md",
  name: "外部",
  folder: "日记",
  format: "md",
};

const rawQingji = encodeDocument({
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "周记" }] },
    { type: "paragraph", content: [{ type: "text", text: "正文" }] },
  ],
} as never);

beforeEach(() => {
  invoke.mockReset();
});

describe("整库导出编排", () => {
  it("逐篇转换后写入目标目录，并复制附件", async () => {
    invoke.mockImplementation((command: string) => {
      if (command === "read_note") {
        return Promise.resolve({ content: rawQingji, revision: "r" });
      }
      if (command === "write_export_file") return Promise.resolve(true);
      if (command === "copy_export_assets") return Promise.resolve(3);
      return Promise.reject(new Error(`unexpected ${command}`));
    });

    const progress: number[] = [];
    const result = await exportLibraryAsMarkdown(
      "/library",
      "/export",
      [qingjiNote],
      (done, total) => progress.push(total === 0 ? 0 : done),
    );

    expect(result).toEqual({
      written: 1,
      skipped: 0,
      failed: 0,
      assets: 3,
      errors: [],
    });
    const writeCall = invoke.mock.calls.find(
      ([command]) => command === "write_export_file",
    );
    expect(writeCall?.[1]).toMatchObject({
      destination: "/export",
      relative: "日记/周记.md",
    });
    expect(String(writeCall?.[1].content)).toContain("## 周记");
    expect(progress.at(-1)).toBe(1);
  });

  it("目标文件已存在时计入跳过，不计为失败", async () => {
    invoke.mockImplementation((command: string) => {
      if (command === "read_note") {
        return Promise.resolve({ content: "原文", revision: "r" });
      }
      if (command === "write_export_file") return Promise.resolve(false);
      if (command === "copy_export_assets") return Promise.resolve(0);
      return Promise.reject(new Error(`unexpected ${command}`));
    });

    const result = await exportLibraryAsMarkdown("/library", "/export", [
      markdownNote,
    ]);
    expect(result.written).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.failed).toBe(0);
    const writeCall = invoke.mock.calls.find(
      ([command]) => command === "write_export_file",
    );
    expect(writeCall?.[1]).toMatchObject({ relative: "日记/外部.md" });
  });

  it("单篇读取失败不影响其余笔记，并保留错误摘要", async () => {
    invoke.mockImplementation((command: string, args: { path?: string }) => {
      if (command === "read_note") {
        return args.path === "日记/外部.md"
          ? Promise.reject(new Error("文件已被移动"))
          : Promise.resolve({ content: rawQingji, revision: "r" });
      }
      if (command === "write_export_file") return Promise.resolve(true);
      if (command === "copy_export_assets") return Promise.resolve(1);
      return Promise.reject(new Error(`unexpected ${command}`));
    });

    const result = await exportLibraryAsMarkdown("/library", "/export", [
      qingjiNote,
      markdownNote,
    ]);
    expect(result.written).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.errors[0]).toContain("日记/外部.md");
    expect(result.errors[0]).toContain("文件已被移动");
  });
});
