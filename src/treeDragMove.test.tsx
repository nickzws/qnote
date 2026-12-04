// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async () => "macos"),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }),
}));
vi.mock("./storage", () => ({
  chooseLibrary: vi.fn(),
  listDirectory: vi.fn(
    async (_android: boolean, _path: string, dir: string) => {
      if (dir === "工作") {
        return {
          folders: [],
          notes: [
            {
              path: "工作/笔记.qn",
              name: "笔记",
              folder: "工作",
              format: "qingji",
            },
          ],
        };
      }
      return { folders: ["工作", "归档"], notes: [] };
    },
  ),
  listNotes: vi.fn(async () => []),
  readNote: vi.fn(async () => ({ content: "内容", revision: "r1" })),
  // main.tsx 换库/建笔记后会清缓存，mock 里补上这个导出，否则整个组件树渲染失败
  invalidateLibraryCache: vi.fn(),
}));
vi.mock("./EditorPane", () => ({
  default: ({ note }: { note: import("./types").Note }) => (
    <main>当前笔记编辑器 {note.name}</main>
  ),
}));
import { App } from "./main";

function dragEvent(type: string) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    value: {
      effectAllowed: "",
      dropEffect: "",
      setData: () => {},
      getData: () => "",
    },
  });
  return event;
}

function fire(el: Element | null, type: string) {
  el?.dispatchEvent(dragEvent(type));
}

it("文件树拖拽：把文件夹拖进另一个文件夹会调用 move_entry", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === "platform") return Promise.resolve("macos") as never;
    if (command === "move_entry")
      return Promise.resolve("归档/工作") as never;
    return Promise.resolve(null) as never;
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(
          Array.from(
            host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
          ).some((b) => b.textContent?.includes("归档")),
        ).toBeTruthy(),
      );
    });

    const folderBtn = (name: string) =>
      Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
      ).find((b) => b.textContent?.includes(name)) ?? null;

    const work = folderBtn("工作");
    const archive = folderBtn("归档");
    expect(work).not.toBeNull();
    expect(archive).not.toBeNull();

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = () => archive;
    try {
      await act(async () => {
        work!.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
            clientX: 40,
            clientY: 40,
          }),
        );
      });
      await act(async () => {
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 40,
            clientY: 80,
          }),
        );
      });
      // 悬停时目标行进入高亮态，源行变淡，且出现跟随浮层
      expect(archive?.className).toContain("is-drop-target");
      expect(work?.className).toContain("is-dragging");
      expect(host.querySelector(".qj-tree-drag-ghost")?.textContent).toContain(
        "移入「归档」",
      );
      await act(async () => {
        window.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            clientX: 40,
            clientY: 80,
          }),
        );
      });
    } finally {
      document.elementFromPoint = origElementFromPoint;
    }
    await act(async () => {
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("move_entry", {
          root: "/old",
          path: "工作",
          targetFolder: "归档",
        }),
      );
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke).mockReset();
  }
});

it("文件树拖拽：把笔记拖到另一个文件夹也会走 move_entry", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === "platform") return Promise.resolve("macos") as never;
    if (command === "move_entry")
      return Promise.resolve("归档/笔记.qn") as never;
    return Promise.resolve(null) as never;
  });

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(
          Array.from(
            host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
          ).some((b) => b.textContent?.includes("工作")),
        ).toBeTruthy(),
      );
    });

    // 展开「工作」，让里面的笔记出现在树里
    await act(async () => {
      const workBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
      ).find((b) => b.textContent?.includes("工作"));
      workBtn?.click();
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(
          Array.from(
            host.querySelectorAll<HTMLButtonElement>("button.tree-note-btn"),
          ).some((b) => b.textContent?.includes("笔记")),
        ).toBeTruthy(),
      );
    });

    const noteBtn = () =>
      Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-note-btn"),
      ).find((b) => b.textContent?.includes("笔记")) ?? null;
    const archiveBtn = () =>
      Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
      ).find((b) => b.textContent?.includes("归档")) ?? null;

    const note = noteBtn();
    const archive = archiveBtn();
    expect(note).not.toBeNull();
    expect(archive).not.toBeNull();
    // 文件节点绝对不能作为放置目标
    expect(note!.hasAttribute("data-tree-drop-folder")).toBe(false);

    const origElementFromPoint = document.elementFromPoint;
    let currentHover: Element | null = note;
    document.elementFromPoint = () => currentHover;
    try {
      await act(async () => {
        note!.dispatchEvent(
          new PointerEvent("pointerdown", {
            bubbles: true,
            button: 0,
            clientX: 40,
            clientY: 40,
          }),
        );
      });
      await act(async () => {
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 40,
            clientY: 60,
          }),
        );
      });
      expect(note?.className).toContain("is-dragging");
      expect(note?.className).not.toContain("is-drop-target");

      currentHover = archive;
      await act(async () => {
        window.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: 40,
            clientY: 90,
          }),
        );
      });
      expect(archive?.className).toContain("is-drop-target");
      await act(async () => {
        window.dispatchEvent(
          new PointerEvent("pointerup", {
            bubbles: true,
            clientX: 40,
            clientY: 90,
          }),
        );
      });
    } finally {
      document.elementFromPoint = origElementFromPoint;
    }
    await act(async () => {
      await vi.waitFor(() =>
        expect(invoke).toHaveBeenCalledWith("move_entry", {
          root: "/old",
          path: "工作/笔记.qn",
          targetFolder: "归档",
        }),
      );
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke).mockReset();
  }
});
