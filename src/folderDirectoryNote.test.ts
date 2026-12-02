// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Note } from "./types";

const calls = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: calls.invoke }));

import { encodeDocument } from "./model";
import { syncFolderDirectoryNote } from "./folderDirectoryNote";

const NOTES: Note[] = [
  { path: "F/第一章.qn", name: "第一章", folder: "F", format: "qingji" },
];

function noteDoc() {
  return encodeDocument({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "总纲" }] },
      { type: "paragraph", content: [{ type: "text", text: "正文" }] },
    ],
  });
}

let directoryNote: { content: string; revision: string } | null = null;
let folderNotes: Note[] = [];
let saveCalls: Array<{ content: string }> = [];

beforeEach(() => {
  directoryNote = null;
  saveCalls = [];
  folderNotes = [...NOTES];
  calls.invoke.mockReset();
  calls.invoke.mockImplementation(
    (command: string, args: Record<string, unknown>) => {
      if (command === "list_notes") return Promise.resolve(folderNotes);
      if (command === "read_note") {
        if (args.path === "F/第一章.qn") {
          return Promise.resolve({ content: noteDoc(), revision: "r-note" });
        }
        if (args.path === "F/目录.qn" && directoryNote) {
          return Promise.resolve(directoryNote);
        }
        return Promise.reject("文件不存在");
      }
      if (command === "create_note") {
        directoryNote = {
          content: encodeDocument({ type: "doc", content: [] }),
          revision: "r-empty",
        };
        if (!folderNotes.some((note) => note.path === "F/目录.qn")) {
          folderNotes = [
            ...folderNotes,
            {
              path: "F/目录.qn",
              name: "目录",
              folder: "F",
              format: "qingji",
            },
          ];
        }
        return Promise.resolve("F/目录.qn");
      }
      if (command === "save_note") {
        saveCalls.push({ content: String(args.content) });
        directoryNote = { content: String(args.content), revision: "r-dir" };
        return Promise.resolve("r-dir");
      }
      throw new Error(`unexpected ${command}`);
    },
  );
});

describe("文件夹目录笔记", () => {
  it("首次同步会创建「目录」笔记并写入笔记清单", async () => {
    const result = await syncFolderDirectoryNote({ root: "/vault", folder: "F" });
    expect(result).toEqual({ path: "F/目录.qn", updated: true });
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0].content).toContain("F · 目录");
    expect(saveCalls[0].content).toContain("第一章");
    expect(saveCalls[0].content).toContain("由 QNote 按文件夹内容生成");
    // 目录笔记不能把自己列进目录
    expect(saveCalls[0].content).not.toContain("目录.qn");
  });

  it("内容没变化时不重复写盘", async () => {
    await syncFolderDirectoryNote({ root: "/vault", folder: "F" });
    const afterFirst = saveCalls.length;
    const second = await syncFolderDirectoryNote({
      root: "/vault",
      folder: "F",
    });
    expect(second).toEqual({ path: "F/目录.qn", updated: false });
    expect(saveCalls).toHaveLength(afterFirst);
  });

  it("同名但不是 QNote 生成的手写目录笔记不会被覆盖", async () => {
    directoryNote = { content: "用户自己写的目录", revision: "r-user" };
    folderNotes = [
      ...folderNotes,
      { path: "F/目录.qn", name: "目录", folder: "F", format: "qingji" },
    ];
    const result = await syncFolderDirectoryNote({
      root: "/vault",
      folder: "F",
    });
    expect(result).toEqual({ path: "F/目录.qn", updated: false });
    expect(saveCalls).toHaveLength(0);
  });

  it("根目录不自动生成目录笔记", async () => {
    const result = await syncFolderDirectoryNote({ root: "/vault", folder: "" });
    expect(result).toBeNull();
    expect(calls.invoke).not.toHaveBeenCalled();
  });

  it("桌面端之外（android）不写盘", async () => {
    const result = await syncFolderDirectoryNote({
      root: "/vault",
      folder: "F",
      android: true,
    });
    expect(result).toBeNull();
    expect(calls.invoke).not.toHaveBeenCalled();
  });
});
