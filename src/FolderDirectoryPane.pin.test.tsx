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
    content: path === "a.md" ? "# 标题\n\n## 小节一" : "没有标题的正文",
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

it("图钉只加载被钉住的目录，并记住默认展开", async () => {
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
  vi.mocked(readNote).mockClear();
  const prototype = Element.prototype as Element & {
    scrollTo?: (options: ScrollToOptions) => void;
  };
  const originalScrollTo = prototype.scrollTo;
  prototype.scrollTo = () => {};

  const originalWindowScrollTo = window.scrollTo;
  window.scrollTo = (() => {}) as typeof window.scrollTo;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("笔记甲");
      expect(host.textContent).toContain("笔记乙");
    });
    expect(host.textContent).not.toContain("个小节");
    expect(readNote).not.toHaveBeenCalled();

    const pinButtons = host.querySelectorAll('[aria-label="钉住此篇"]');
    expect(pinButtons).toHaveLength(2);
    await act(async () => {
      (pinButtons[1] as HTMLButtonElement).click();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("暂无文内标题");
      // 多篇钉住：存储为 JSON 数组
      expect(localStorage.getItem("qingji.dirPin./root::测试")).toBe(
        '["b.md"]',
      );
    });
    expect(readNote).toHaveBeenCalledTimes(1);
    expect(vi.mocked(readNote).mock.calls[0][2]).toBe("b.md");

    await act(async () => {
      root.unmount();
    });
    const secondHost = document.createElement("div");
    document.body.append(secondHost);
    const secondRoot = createRoot(secondHost);
    await act(async () => {
      renderPane(secondRoot);
    });
    await vi.waitFor(() => {
      expect(secondHost.textContent).toContain("暂无文内标题");
    });
    expect(readNote).toHaveBeenCalledTimes(1);

    const expandButtons = secondHost.querySelectorAll('[aria-label="展开小节"]');
    await act(async () => {
      (expandButtons[0] as HTMLButtonElement).click();
    });
    await vi.waitFor(() => {
      expect(secondHost.textContent).toContain("小节一");
    });

    await act(async () => {
      secondRoot.unmount();
    });
  } finally {
    if (originalScrollTo) prototype.scrollTo = originalScrollTo;
    else Reflect.deleteProperty(prototype, "scrollTo");
    window.scrollTo = originalWindowScrollTo;
    host.remove();
  }
});
