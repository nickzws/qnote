import { describe, expect, it } from "vitest";
import { readLastOpened } from "./lastOpened";

describe("上次打开的笔记", () => {
  it("只恢复当前笔记库的有效相对笔记路径", () => {
    expect(
      readLastOpened(
        JSON.stringify({ root: "/notes", path: "生活/清单.md" }),
        "/notes",
      ),
    ).toEqual({
      path: "生活/清单.md",
      name: "清单",
      folder: "生活",
      format: "md",
    });
    expect(
      readLastOpened(
        JSON.stringify({ root: "/other", path: "清单.md" }),
        "/notes",
      ),
    ).toBeNull();
  });
  it("忽略损坏或越出笔记库的记录", () => {
    for (const value of [
      "{",
      JSON.stringify({ root: "/notes", path: "../a.md" }),
      JSON.stringify({ root: "/notes", path: "/a.md" }),
      JSON.stringify({ root: "/notes", path: "assets/a.png" }),
    ]) {
      expect(readLastOpened(value, "/notes")).toBeNull();
    }
  });
});
