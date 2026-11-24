import { describe, expect, it } from "vitest";
import { guardedSelection } from "./guardedSelection";

describe("异步切换笔记", () => {
  it("读取完成且原笔记已保存时允许切换", async () => {
    expect(
      await guardedSelection(
        async () => "目标内容",
        () => true,
        () => true,
      ),
    ).toEqual({ kind: "ready", value: "目标内容" });
  });
  it("读取期间原笔记有新输入时，不应用目标笔记", async () => {
    let finish!: (value: string) => void;
    let saved = true;
    const result = guardedSelection(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
      () => true,
      () => saved,
    );
    saved = false;
    finish("新笔记");
    expect(await result).toEqual({ kind: "dirty" });
  });
  it("读取期间用户已选择其他内容时，丢弃过期结果", async () => {
    let finish!: (value: string) => void;
    let current = true;
    const result = guardedSelection(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
      () => current,
      () => true,
    );
    current = false;
    finish("旧结果");
    expect(await result).toEqual({ kind: "cancelled" });
  });
});
