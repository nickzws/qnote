// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi, beforeEach } from "vitest";
import { readNote } from "./storage";

vi.mock("./storage", () => ({
  listDirectory: vi.fn(async () => ({
    folders: ["测试/子目录甲", "测试/子目录乙"],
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
  // 子文件夹统计用：递归全库
  listNotes: vi.fn(async () => [
    {
      path: "测试/a.md",
      name: "笔记甲",
      folder: "测试",
      format: "md",
      modifiedMs: 10,
    },
    {
      path: "测试/子目录甲/x.md",
      name: "甲里的笔记",
      folder: "测试/子目录甲",
      format: "md",
      modifiedMs: 30,
    },
    {
      path: "测试/子目录甲/深层/y.md",
      name: "甲里孙目录的笔记",
      folder: "测试/子目录甲/深层",
      format: "md",
      modifiedMs: 40,
    },
  ]),
  readNote: vi.fn(async (_android: boolean, _root: string, path: string) => ({
    content: path.endsWith("a.md")
      ? "# 标题\n\n## 小节一\n\n正文里藏着关键词：独角鲸"
      : "# 乙\n\n普通正文，没有那个词",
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

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
    true;
  vi.mocked(readNote).mockClear();
});

it("子文件夹卡片显示篇数与最近修改，空文件夹明确标出", async () => {
  installStorage();
  const restore = stubScrolling();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-folder-card")).toBeTruthy();
    });
    await vi.waitFor(() => {
      const cards = host.querySelectorAll(".dir-folder-card");
      const text = cards[0].textContent || "";
      // 子目录甲：直接 1 篇 + 孙目录 1 篇 = 2 篇
      expect(text).toContain("2 篇");
      expect(text).not.toContain("点击进入下一级");
      // 子目录乙：没有任何笔记
      expect(cards[1].textContent).toContain("空文件夹");
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
    host.remove();
  }
});

it("搜索会读正文：标题没命中但正文有关键词时也能搜出来", async () => {
  installStorage();
  const restore = stubScrolling();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-card")).toBeTruthy();
    });

    const input = host.querySelector<HTMLInputElement>(
      '[aria-label="搜索本层笔记"]',
    )!;
    expect(input).toBeTruthy();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "独角鲸");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // 「独角鲸」只出现在 a.md 正文里，标题里没有
    await vi.waitFor(
      () => {
        expect(host.querySelectorAll(".dir-card")).toHaveLength(1);
        expect(host.textContent).toContain("笔记甲");
        expect(host.textContent).toContain("正文");
      },
      { timeout: 3000 },
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
    host.remove();
  }
});

it("钉住支持多篇，且旧的单值存储仍能读出来", async () => {
  const storage = installStorage();
  const restore = stubScrolling();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    // 历史数据：单个路径字符串（注意 path 要与 listDirectory 返回的一致）
    storage.set("qingji.dirPin./root::测试", "测试/b.md");
    await act(async () => {
      renderPane(root);
    });
    await vi.waitFor(() => {
      expect(host.querySelector(".dir-card")).toBeTruthy();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("笔记乙");
    });

    // 再钉住另一篇：两篇都在
    const pinButtons = host.querySelectorAll('[aria-label="钉住此篇"]');
    expect(pinButtons.length).toBeGreaterThan(0);
    await act(async () => {
      (pinButtons[0] as HTMLButtonElement).click();
    });
    await vi.waitFor(() => {
      const saved = JSON.parse(
        localStorage.getItem("qingji.dirPin./root::测试") || "[]",
      );
      expect(saved).toContain("测试/b.md");
      expect(saved).toContain("测试/a.md");
      expect(saved).toHaveLength(2);
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    restore();
    host.remove();
  }
});
