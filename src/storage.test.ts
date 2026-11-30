// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { listDirectory, listNotes } from "./storage";
import type { Note } from "./types";

const notes: Note[] = [
  { path: "笔记.md", name: "笔记", folder: "", format: "md" },
  {
    path: "Tasks/2026-11.md",
    name: "2026-11",
    folder: "Tasks",
    format: "md",
  },
  {
    path: "Tasks/2026-10.md",
    name: "2026-10",
    folder: "Tasks",
    format: "md",
  },
];

describe("storage Tasks 过滤", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("默认从全库列表中排除任务库文件", async () => {
    invokeMock.mockResolvedValueOnce(notes);
    const result = await listNotes(false, "/root");
    expect(result.map((note) => note.path)).toEqual(["笔记.md"]);
  });

  it("任务页显式请求时包含任务库文件", async () => {
    invokeMock.mockResolvedValueOnce(notes);
    const result = await listNotes(false, "/root", {
      includeTaskFiles: true,
    });
    expect(result).toHaveLength(3);
  });

  it("文件目录列表同时隐藏 Tasks 文件夹与其中的文件", async () => {
    invokeMock.mockResolvedValueOnce({
      folders: ["Tasks", "项目"],
      notes: [notes[0], notes[1]],
    });
    const result = await listDirectory(false, "/root", "");
    expect(result.folders).toEqual(["项目"]);
    expect(result.notes.map((note) => note.path)).toEqual(["笔记.md"]);
  });
});
