// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { readNote } from "./storage";

vi.mock("./storage", () => ({
  listDirectory: vi.fn(async () => ({
    folders: ["测试/子目录甲"],
    notes: [
      {
        path: "测试/a.md",
        name: "笔记甲",
        folder: "测试",
        format: "md",
        modifiedMs: 10,
      },
      {
        path: "测试/b.md",
        name: "笔记乙",
        folder: "测试",
        format: "md",
        modifiedMs: 20,
      },
    ],
  })),
  readNote: vi.fn(async (_android: boolean, _root: string, path: string) => ({
    content: path.endsWith("a.md") ? "# 标题\n\n## 小节一" : "# 乙\n\n## 小节二",
    revision: `${path}-1`,
  })),
}));
vi.mock("./windowZoom", () => ({
  toggleZoomOnDoubleClick: () => {},
}));

import { FolderDirectoryPane } from "./FolderDirectoryPane";
import { trashCopy } from "./platformTerms";

type RequestHandlers = {
  onRequestRenameNote?: (note: { path: string; name: string }) => void;
  onRequestRenameFolder?: (folderPath: string) => void;
  onRequestTrashNote?: (note: { path: string; name: string }) => void;
  onRequestTrashFolder?: (folderPath: string) => void;
  onRequestCreateFolder?: (parentFolder: string) => void;
};

function renderPane(
  root: ReturnType<typeof createRoot>,
  handlers: RequestHandlers = {},
) {
  return root.render(
    <FolderDirectoryPane
      root="/root"
      folder="测试"
      folders={[]}
      notes={[]}
      android={false}
      onOpenFolder={() => {}}
      onOpenNote={() => {}}
      onExportDirectory={async () => ""}
      onStartRecitation={() => {}}
      {...handlers}
    />,
  );
}

function installStorage() {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
    clear: () => storage.clear(),
  });
  return storage;
}

function stubScrolling() {
  const prototype = Element.prototype as Element & {
    scrollTo?: (options: ScrollToOptions) => void;
  };
  const originalScrollTo = prototype.scrollTo;
  prototype.scrollTo = () => {};
  const originalWindowScrollTo = window.scrollTo;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  return () => {
    if (originalScrollTo) prototype.scrollTo = originalScrollTo;
    else Reflect.deleteProperty(prototype, "scrollTo");
    window.scrollTo = originalWindowScrollTo;
  };
}

/** 右键卡片：照抄 App.library.test.tsx 的 contextmenu 派发写法 */
async function openCardMenu(host: HTMLElement, selector: string, index = 0) {
  const el = host.querySelectorAll<HTMLElement>(selector)[index];
  expect(el).toBeTruthy();
  await act(async () => {
    el.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
    );
  });
}

function menuLabels(host: HTMLElement): string[] {
  return Array.from(
    host.querySelectorAll<HTMLButtonElement>(
      ".qj-folder-context-menu [role='menuitem']",
    ),
  ).map((node) => node.textContent?.trim() ?? "");
}

function menuItem(host: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(
    host.querySelectorAll<HTMLButtonElement>(
      ".qj-folder-context-menu [role='menuitem']",
    ),
  ).find((node) => node.textContent?.trim() === label);
  expect(found).toBeTruthy();
  return found!;
}

it("右键笔记卡片弹出重命名与删除项，重命名回调带上该笔记", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();

  const onRequestRenameNote = vi.fn();
  const onRequestTrashNote = vi.fn();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root, { onRequestRenameNote, onRequestTrashNote });
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-card")).toBeTruthy();
    });

    await openCardMenu(host, ".dir-card", 0);
    const labels = menuLabels(host);
    expect(labels).toContain("重命名");
    expect(labels).toContain(trashCopy().menu);

    await act(async () => {
      menuItem(host, "重命名").click();
    });
    expect(onRequestRenameNote).toHaveBeenCalledTimes(1);
    expect(onRequestRenameNote.mock.calls[0][0]).toMatchObject({
      path: "测试/a.md",
      name: "笔记甲",
    });
    // 菜单项点击后菜单必须收起
    expect(host.querySelector(".qj-folder-context-menu")).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});

it("右键子文件夹卡片弹出三项，新建子文件夹回调收到该子文件夹路径", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();

  const onRequestCreateFolder = vi.fn();
  const onRequestRenameFolder = vi.fn();
  const onRequestTrashFolder = vi.fn();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root, {
        onRequestCreateFolder,
        onRequestRenameFolder,
        onRequestTrashFolder,
      });
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-folder-card")).toBeTruthy();
    });

    await openCardMenu(host, ".dir-folder-card");
    const labels = menuLabels(host);
    expect(labels).toContain("新建子文件夹");
    expect(labels).toContain("重命名文件夹");
    expect(labels).toContain(trashCopy().menu);

    await act(async () => {
      menuItem(host, "新建子文件夹").click();
    });
    expect(onRequestCreateFolder).toHaveBeenCalledTimes(1);
    expect(onRequestCreateFolder).toHaveBeenCalledWith("测试/子目录甲");
    expect(host.querySelector(".qj-folder-context-menu")).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});

it("不传 onRequest* 回调时对应菜单项不渲染", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();

  const onRequestTrashNote = vi.fn();
  const onRequestTrashFolder = vi.fn();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      // 只给删除回调，重命名 / 新建子文件夹都不给
      renderPane(root, { onRequestTrashNote, onRequestTrashFolder });
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-card")).toBeTruthy();
    });

    await openCardMenu(host, ".dir-card", 0);
    expect(menuLabels(host)).toEqual([trashCopy().menu]);
    // 没有可选项时也不该留一条孤立的分隔线
    expect(
      host.querySelectorAll(".qj-folder-context-menu .qj-menu-sep"),
    ).toHaveLength(0);

    await act(async () => {
      menuItem(host, trashCopy().menu).click();
    });
    expect(onRequestTrashNote).toHaveBeenCalledTimes(1);

    await openCardMenu(host, ".dir-folder-card");
    expect(menuLabels(host)).toEqual([trashCopy().menu]);
    expect(
      host.querySelectorAll(".qj-folder-context-menu .qj-menu-sep"),
    ).toHaveLength(0);
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});

it("菜单打开后按 Escape 收起", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root, {
        onRequestRenameNote: vi.fn(),
        onRequestTrashNote: vi.fn(),
      });
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-card")).toBeTruthy();
    });

    await openCardMenu(host, ".dir-card", 0);
    expect(host.querySelector(".qj-folder-context-menu")).toBeTruthy();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(host.querySelector(".qj-folder-context-menu")).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});

it("菜单打开后点击菜单外部收起", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root, {
        onRequestRenameFolder: vi.fn(),
        onRequestTrashFolder: vi.fn(),
      });
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-folder-card")).toBeTruthy();
    });

    await openCardMenu(host, ".dir-folder-card");
    expect(host.querySelector(".qj-folder-context-menu")).toBeTruthy();

    // 点菜单自身不应收起
    const menu = host.querySelector<HTMLElement>(".qj-folder-context-menu")!;
    await act(async () => {
      menu.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(host.querySelector(".qj-folder-context-menu")).toBeTruthy();

    // 点菜单外面才收起
    await act(async () => {
      document.body.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true }),
      );
    });
    expect(host.querySelector(".qj-folder-context-menu")).toBeNull();
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});
