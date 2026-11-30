// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("../storage", () => ({
  chooseLibrary: vi.fn(async () => "content://android-tree"),
  listDirectory: vi.fn(async (_android: boolean, _root: string, folder: string) => {
    if (folder === "") {
      return {
        folders: ["生活", "闪念", "问答"],
        notes: [],
      };
    }
    if (folder === "生活") {
      return {
        folders: [],
        notes: [
          {
            path: "生活/给生活留一点空白.qn",
            name: "给生活留一点空白",
            folder: "生活",
            format: "qingji" as const,
          },
        ],
      };
    }
    return { folders: [], notes: [] };
  }),
  listNotes: vi.fn(async () => []),
  readNote: vi.fn(async () => ({ content: "# 测试", revision: "android-1" })),
  writeAndroidNote: vi.fn(async (_root: string, path: string) => ({
    path,
    revision: "android-2",
  })),
  createAndroidDirectory: vi.fn(async (_root: string, folder: string, name: string) => ({
    path: folder ? `${folder}/${name}` : name,
  })),
}));

import { writeAndroidNote } from "../storage";
import { AndroidApp } from "./AndroidApp";

describe("安卓独立端 (AndroidApp)", () => {
  it("渲染四项一级导航、层级嵌套目录树及底部新建抽屉", async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    const store = new Map<string, string>([["qingji.root", "content://tree"]]);
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<AndroidApp />);
      });
      await act(async () => {
        await vi.waitFor(() => {
          expect(host.textContent).toContain("生活");
          expect(host.textContent).toContain("问答");
          // 闪念文件夹不应出现在文件列表中
          const folderLabels = Array.from(
            host.querySelectorAll(".and-tree-folder-btn .tree-label"),
          ).map((el) => el.textContent?.trim());
          expect(folderLabels).not.toContain("闪念");
        });
      });

      // 4-tab nav: 文件 · 闪念 · 任务 · 日历 + 设置按钮，顶部不再重复品牌栏与「我的笔记」
      const tabs = Array.from(host.querySelectorAll('[role="tab"]')).map((el) =>
        el.textContent?.trim(),
      );
      expect(tabs).toEqual(["文件", "闪念", "任务", "日历"]);
      expect(host.querySelector(".and-nav-settings-btn")).not.toBeNull();
      expect(host.textContent).not.toContain("我的笔记");
      expect(host.textContent).not.toContain("返回上一级");

      // 空文件夹（问答）不显示「目录」，非空文件夹（生活）显示「目录」
      const folderRows = Array.from(
        host.querySelectorAll<HTMLElement>(".and-tree-folder-row"),
      );
      const lifeRow = folderRows.find((r) => r.textContent?.includes("生活"))!;
      const dialogRow = folderRows.find((r) => r.textContent?.includes("问答"))!;
      expect(lifeRow.querySelector(".and-tree-dir-chip")).not.toBeNull();
      expect(dialogRow.querySelector(".and-tree-dir-chip")).toBeNull();

      // Expand 生活 folder inline
      const lifeBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>(".and-tree-folder-btn"),
      ).find((b) => b.textContent?.includes("生活"))!;
      await act(async () => {
        lifeBtn.click();
      });
      await act(async () => {
        await vi.waitFor(() => {
          expect(host.textContent).toContain("给生活留一点空白");
        });
      });

      // Open bottom-right FAB create sheet
      await act(async () => {
        host.querySelector<HTMLButtonElement>(".and-fab")!.click();
      });
      expect(host.textContent).toContain("新建普通笔记");
      expect(host.textContent).toContain("记一条闪念");
      expect(host.textContent).toContain("新建问答笔记");
      expect(host.textContent).toContain("新建文件夹");

      // Pick 新建问答笔记 and create
      const qaOpt = Array.from(
        host.querySelectorAll<HTMLButtonElement>(".and-sheet-option"),
      ).find((b) => b.textContent?.includes("新建问答笔记"))!;
      await act(async () => {
        qaOpt.click();
      });
      const input = host.querySelector<HTMLInputElement>(".and-sheet-input")!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;
        setter?.call(input, "计算机网络问答");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        host.querySelector<HTMLFormElement>(".and-sheet-form")!.requestSubmit();
      });

      expect(writeAndroidNote).toHaveBeenCalledWith(
        "content://tree",
        "问答/计算机网络问答.qn",
        expect.stringContaining("qaBlock"),
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      vi.unstubAllGlobals();
    }
  });
});
