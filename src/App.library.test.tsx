// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listDirectory, readNote } from "./storage";
import { setPlatformKind } from "./platformTerms";

const mocked = vi.hoisted(() => ({
  choose: vi.fn(),
  status: { current: null as null | ((status: string) => void) },
}));
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async () => "macos"),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }),
}));
vi.mock("./storage", () => ({
  chooseLibrary: mocked.choose,
  listDirectory: vi.fn(async () => ({
    folders: ["项目"],
    notes: [{ path: "note.md", name: "note", folder: "", format: "md" }],
  })),
  listNotes: vi.fn(async () => []),
  readNote: vi.fn(async () => ({ content: "原笔记", revision: "original" })),
  // main.tsx 换库/建笔记后会清缓存，mock 里补上这个导出，否则整个组件树渲染失败
  invalidateLibraryCache: vi.fn(),
}));
vi.mock("./EditorPane", () => ({
  default: ({
    onStatus,
    note,
    onOpenPage,
    canGoBack,
    backDisabled,
    onBack,
    scrollRef,
    initialScrollTop,
  }: {
    onStatus: (status: string) => void;
    note: import("./types").Note;
    onOpenPage: (path: string) => void;
    canGoBack: boolean;
    backDisabled: boolean;
    onBack: () => void;
    scrollRef: React.RefObject<HTMLElement | null>;
    initialScrollTop: number;
  }) => {
    mocked.status.current = onStatus;
    React.useLayoutEffect(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = initialScrollTop;
    }, [scrollRef, initialScrollTop]);
    return (
      <main ref={scrollRef}>
        当前笔记编辑器 {note.name}
        <button onClick={() => onOpenPage("child.md")}>打开子页面</button>
        {canGoBack && (
          <button disabled={backDisabled} onClick={onBack}>
            返回上一页
          </button>
        )}
      </main>
    );
  },
}));
import { App } from "./main";

it("创建新笔记期间出现新输入时不会切走当前笔记", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([
    ["qingji.root", "/old"],
    ["qingji.last-open", JSON.stringify({ root: "/old", path: "note.md" })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  let finish!: (path: string) => void;
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === "platform") return Promise.resolve("macos") as never;
    if (command === "create_note")
      return new Promise((resolve) => {
        finish = resolve as (path: string) => void;
      }) as never;
    if (command === "read_note")
      return Promise.resolve({ content: "新内容", revision: "new" }) as never;
    throw new Error(`unexpected ${command}`);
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
        expect(host.textContent).toContain("当前笔记编辑器 note"),
      );
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('button[aria-label="目录与文件操作"]')!
        .click();
    });
    await act(async () => {
      const newNoteBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>(".qj-lib-action-item"),
      ).find((b) => (b.textContent || "").includes("新建文件"));
      newNoteBtn!.click();
    });
    const input = host.querySelector<HTMLInputElement>("#new-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "新笔记");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    await act(async () => {
      mocked.status.current!("等待保存");
      finish("新笔记.qn");
    });
    // 新笔记始终自动打开，即使旧笔记处于"等待保存"状态
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.textContent).toContain("当前笔记编辑器 新笔记"),
      );
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async () => "macos" as never);
  }
});

it("返回读取期间出现新输入时保留当前笔记", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([
    ["qingji.root", "/old"],
    ["qingji.last-open", JSON.stringify({ root: "/old", path: "note.md" })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation(async () => "macos" as never);
  let finish!: (data: import("./types").Data) => void;
  vi.mocked(readNote)
    .mockResolvedValueOnce({ content: "原笔记", revision: "a" })
    .mockResolvedValueOnce({ content: "子页面", revision: "b" })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.textContent).toContain("当前笔记编辑器 note"),
      );
    });
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "打开子页面")!
        .click();
    });
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "返回上一页")!
        .click();
    });
    await act(async () => {
      mocked.status.current!("等待保存");
      finish({ content: "原笔记", revision: "a" });
    });
    expect(host.textContent).toContain("当前笔记编辑器 child");
    expect(host.textContent).toContain("当前笔记有未保存的修改");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async () => "macos" as never);
    vi.mocked(readNote)
      .mockReset()
      .mockResolvedValue({ content: "原笔记", revision: "original" });
  }
});

it("打开页面后可以返回原笔记，未保存时不能返回", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([
    ["qingji.root", "/old"],
    ["qingji.last-open", JSON.stringify({ root: "/old", path: "note.md" })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation(async () => "macos" as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.textContent).toContain("当前笔记编辑器 note"),
      );
    });
    host.querySelector("main")!.scrollTop = 350;
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "打开子页面")!
        .click();
    });
    expect(host.textContent).toContain("当前笔记编辑器 child");
    expect(host.querySelector("main")!.scrollTop).toBe(0);
    let back = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "返回上一页",
    )!;
    await act(async () => {
      mocked.status.current!("等待保存");
    });
    expect(back.disabled).toBe(true);
    await act(async () => {
      mocked.status.current!("已保存");
    });
    back = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "返回上一页",
    )!;
    await act(async () => {
      back.click();
    });
    expect(host.textContent).toContain("当前笔记编辑器 note");
    expect(host.querySelector("main")!.scrollTop).toBe(350);
    expect(host.textContent).not.toContain("返回上一页");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async () => "macos" as never);
  }
});

it("较早的异步刷新结果不会覆盖较新的文件列表", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation(async () => "macos" as never);
  let finishOld!: (value: {
    folders: string[];
    notes: import("./types").Note[];
  }) => void;
  vi.mocked(listDirectory)
    .mockResolvedValueOnce({ folders: [], notes: [] })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    )
    .mockResolvedValueOnce({
      folders: [],
      notes: [{ path: "new.md", name: "新结果", folder: "", format: "md" }],
    });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host.textContent).toContain("新结果");
    await act(async () => {
      finishOld({
        folders: [],
        notes: [{ path: "old.md", name: "过期结果", folder: "", format: "md" }],
      });
    });
    expect(host.textContent).toContain("新结果");
    expect(host.textContent).not.toContain("过期结果");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async () => "macos" as never);
  }
});

it("窗口重新获得焦点时刷新当前文件夹", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation(async () => "macos" as never);
  vi.mocked(listDirectory)
    .mockResolvedValueOnce({ folders: [], notes: [] })
    .mockResolvedValueOnce({
      folders: [],
      notes: [{ path: "new.md", name: "新笔记", folder: "", format: "md" }],
    });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    expect(host.textContent).not.toContain("新笔记");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host.textContent).toContain("新笔记");
    expect(listDirectory).toHaveBeenLastCalledWith(false, "/old", "", {
      force: true,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke)
      .mockReset()
      .mockImplementation(async () => "macos" as never);
  }
});

it("选择笔记库期间出现未保存内容时保留当前笔记", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  });
  localStorage.setItem("qingji.root", "/old");
  localStorage.setItem(
    "qingji.last-open",
    JSON.stringify({ root: "/old", path: "note.md" }),
  );
  let finish!: (path: string) => void;
  mocked.choose.mockImplementation(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.textContent).toContain("当前笔记编辑器"),
      );
    });
    const button = host.querySelector<HTMLButtonElement>("button.library")!;
    await act(async () => {
      button.click();
    });
    expect(mocked.choose).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
    await act(async () => {
      mocked.status.current!("等待保存");
      finish("/new");
    });
    expect(host.textContent).toContain("当前笔记有未保存的修改");
    expect(host.textContent).toContain("当前笔记编辑器");
    expect(localStorage.getItem("qingji.root")).toBe("/old");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});
it("移除文件夹前提示附件及云盘影响，并等待文件操作完成", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  let finish!: () => void;
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === "platform") return Promise.resolve("macos") as never;
    if (command === "trash_folder")
      return new Promise<void>((resolve) => {
        finish = resolve;
      }) as never;
    throw new Error(`unexpected ${command}`);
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
          Array.from(host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"))
            .find((b) => b.textContent?.includes("项目")),
        ).toBeTruthy(),
      );
    });
    await act(async () => {
      const folderBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
      ).find((b) => b.textContent?.includes("项目"))!;
      folderBtn.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="将文件夹 项目 移入废纸篓"]',
        )!
        .click();
    });
    expect(host.textContent).toContain("附件和其他文件将一起移入 Mac 废纸篓");
    expect(host.textContent).toContain("云盘也可能同步此操作");
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "移入废纸篓")!
        .click();
    });
    expect(invoke).toHaveBeenCalledWith("trash_folder", {
      root: "/old",
      path: "项目",
    });
    expect(host.textContent).toContain("正在移动");
    expect(
      host.querySelector<HTMLButtonElement>("button.library")!.disabled,
    ).toBe(true);
    await act(async () => {
      finish();
    });
    expect(host.textContent).not.toContain("正在移动");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke).mockReset();
  }
});
it("文件夹右键菜单可以在该文件夹里新建子文件夹", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation((command) =>
    Promise.resolve("macos") as never,
  );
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
          ).find((b) => b.textContent?.includes("项目")),
        ).toBeTruthy(),
      );
    });
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"))
        .find((b) => b.textContent?.includes("项目"))!
        .dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
        );
    });
    const menuItem = host.querySelector<HTMLButtonElement>(
      '[aria-label="在文件夹 项目 中新建文件夹"]',
    );
    expect(menuItem).not.toBeNull();
    await act(async () => {
      menuItem!.click();
    });
    // 对话框里应显示「创建在 项目」
    expect(host.textContent).toContain("新建文件夹");
    expect(host.textContent).toContain("项目");
    const input = host.querySelector<HTMLInputElement>("#folder-name")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "子目录");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host
        .querySelector<HTMLFormElement>("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(invoke).toHaveBeenCalledWith("create_directory", {
      root: "/old",
      folder: "项目",
      name: "子目录",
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
it("当前笔记位于目标文件夹内时不移动文件夹", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([
    ["qingji.root", "/old"],
    [
      "qingji.last-open",
      JSON.stringify({ root: "/old", path: "项目/note.md" }),
    ],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.mocked(invoke).mockImplementation(async () => "macos" as never);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<App />);
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.textContent).toContain("当前笔记编辑器"),
      );
    });
    await act(async () => {
      const folderBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
      ).find((b) => b.textContent?.includes("项目"))!;
      folderBtn.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          '[aria-label="将文件夹 项目 移入废纸篓"]',
        )!
        .click();
    });
    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((b) => b.textContent === "移入废纸篓")!
        .click();
    });
    expect(host.textContent).toContain("请先切换到此文件夹以外的笔记");
    expect(invoke).not.toHaveBeenCalledWith("trash_folder", expect.anything());
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke).mockReset();
  }
});

it("Windows 上删除文件夹：文案为直接删除，不出现废纸篓和访达", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const storage = new Map<string, string>([["qingji.root", "/old"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  let finish!: () => void;
  vi.mocked(invoke).mockImplementation((command) => {
    if (command === "platform") return Promise.resolve("windows") as never;
    if (command === "trash_folder")
      return new Promise<void>((resolve) => {
        finish = resolve;
      }) as never;
    throw new Error(`unexpected ${command}`);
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
          ).find((b) => b.textContent?.includes("项目")),
        ).toBeTruthy(),
      );
    });
    await act(async () => {
      const folderBtn = Array.from(
        host.querySelectorAll<HTMLButtonElement>("button.tree-folder-btn"),
      ).find((b) => b.textContent?.includes("项目"))!;
      folderBtn.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[aria-label="将文件夹 项目 删除"]')!
        .click();
    });
    expect(host.textContent).toContain("将一起被直接删除（不进入回收站）");
    expect(host.textContent).toContain("云盘也可能同步此操作");
    expect(host.textContent).not.toContain("废纸篓");
    expect(host.textContent).not.toContain("访达");
    await act(async () => {
      Array.from(
        host.querySelectorAll<HTMLButtonElement>(".dialog-actions button"),
      )
        .find((b) => b.textContent === "删除")!
        .click();
    });
    expect(invoke).toHaveBeenCalledWith("trash_folder", {
      root: "/old",
      path: "项目",
    });
    expect(host.textContent).toContain("正在删除");
    await act(async () => {
      finish();
    });
    expect(host.textContent).not.toContain("正在删除");
  } finally {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(invoke).mockReset();
    setPlatformKind("macos");
  }
});
