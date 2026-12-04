// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { readNote } from "./storage";

vi.mock("./storage", () => ({
  listDirectory: vi.fn(async () => ({
    folders: [],
    notes: [
      {
        path: "a.md",
        name: "笔记甲",
        folder: "",
        format: "md",
        modifiedMs: 10,
      },
      {
        path: "b.md",
        name: "笔记乙",
        folder: "",
        format: "md",
        modifiedMs: 20,
      },
    ],
  })),
  readNote: vi.fn(async (_android: boolean, _root: string, path: string) => ({
    content: path === "a.md" ? "# 标题\n\n## 小节一" : "# 乙\n\n## 小节二",
    revision: `${path}-1`,
  })),
}));
vi.mock("./windowZoom", () => ({
  toggleZoomOnDoubleClick: () => {},
}));

import { FolderDirectoryPane } from "./FolderDirectoryPane";

function renderPane(root: ReturnType<typeof createRoot>) {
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

function titles(host: HTMLElement): string[] {
  return Array.from(host.querySelectorAll(".dir-card-title")).map(
    (node) => node.textContent ?? "",
  );
}

async function typeSearch(host: HTMLElement, value: string) {
  const input = host.querySelector<HTMLInputElement>(
    '[aria-label="搜索本层笔记"]',
  )!;
  expect(input).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function openViewMenu(host: HTMLElement) {
  const trigger = host.querySelector<HTMLButtonElement>(".dir-view-wrap button");
  expect(trigger).toBeTruthy();
  await act(async () => {
    trigger!.click();
  });
}

function viewOption(host: HTMLElement, label: string): HTMLButtonElement {
  const buttons = Array.from(
    host.querySelectorAll<HTMLButtonElement>(".dir-view-seg button"),
  );
  const found = buttons.find((node) => node.textContent?.trim() === label);
  expect(found).toBeTruthy();
  return found!;
}

it("目录页搜索按标题过滤，并给出匹配计数与空态", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();
  vi.mocked(readNote).mockClear();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(titles(host)).toEqual(["笔记甲", "笔记乙"]);
    });

    await typeSearch(host, "甲");
    await vi.waitFor(() => {
      expect(host.textContent).toContain("匹配 1 / 2 篇");
    });
    expect(titles(host)).toEqual(["笔记甲"]);

    await typeSearch(host, "不存在的关键词");
    await vi.waitFor(() => {
      expect(host.textContent).toContain("没有匹配");
    });
    expect(titles(host)).toEqual([]);

    const clearButton = host.querySelector<HTMLButtonElement>(
      ".dir-empty-search-btn",
    );
    await act(async () => {
      clearButton!.click();
    });
    await vi.waitFor(() => {
      expect(titles(host)).toEqual(["笔记甲", "笔记乙"]);
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});

it("视图菜单可切换排序为「最近修改」，按时间倒序排列", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  installStorage();
  const restoreScrolling = stubScrolling();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(titles(host)).toEqual(["笔记甲", "笔记乙"]);
    });

    await openViewMenu(host);
    expect(host.querySelector(".dir-view-menu")).toBeTruthy();

    await act(async () => {
      viewOption(host, "最近").click();
    });
    await vi.waitFor(() => {
      expect(titles(host)).toEqual(["笔记乙", "笔记甲"]);
    });
    expect(
      localStorage.getItem("qingji.dir-sort-mode.v1"),
    ).toBe("recent");
  } finally {
    await act(async () => {
      root.unmount();
    });
    restoreScrolling();
    host.remove();
  }
});

it("展开状态按文件夹记住，重进目录仍是展开的", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true;
  const storage = installStorage();
  const restoreScrolling = stubScrolling();
  vi.mocked(readNote).mockClear();

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(titles(host)).toEqual(["笔记甲", "笔记乙"]);
    });

    const expandButtons = host.querySelectorAll('[aria-label="展开小节"]');
    await act(async () => {
      (expandButtons[0] as HTMLButtonElement).click();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("小节一");
    });
    await vi.waitFor(() => {
      expect(storage.get("qingji.dir-expanded.v1")).toContain("a.md");
    });

    await act(async () => {
      root.unmount();
    });

    const secondHost = document.createElement("div");
    document.body.append(secondHost);
    const secondRoot = createRoot(secondHost);
    try {
      await act(async () => {
        renderPane(secondRoot);
      });
      await vi.waitFor(() => {
        expect(secondHost.textContent).toContain("本章目录");
      });
      await vi.waitFor(() => {
        expect(secondHost.textContent).toContain("小节一");
      });
    } finally {
      await act(async () => {
        secondRoot.unmount();
      });
      secondHost.remove();
    }
  } finally {
    restoreScrolling();
    host.remove();
  }
});
