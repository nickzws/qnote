// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => true,
  invoke: vi.fn(async () => "macos"),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }),
}));
vi.mock("./storage", () => ({
  chooseLibrary: vi.fn(async () => null),
  listDirectory: vi.fn(async () => ({
    folders: [],
    notes: [{ path: "note.md", name: "note", folder: "", format: "md" }],
  })),
  listNotes: vi.fn(async () => [
    { path: "note.md", name: "note", folder: "", format: "md" },
  ]),
  readNote: vi.fn(async () => ({ content: "正文", revision: "r1" })),
}));
vi.mock("./EditorPane", () => {
  const bridge = {
    outline: [{ pos: 1, level: 1, title: "第一章" }],
    tasks: [],
    sectionTasks: [],
    attachments: [],
    subpages: [],
    editable: true,
    highlightOnly: false,
    highlightSections: [],
    jumpToPos: () => {},
    jumpToHighlightSection: () => {},
    toggleTask: () => {},
    dualColumn: false,
    dualColumnSupported: true,
    toggleDualColumn: () => {},
    scrollToTop: () => {},
    atTop: true,
  };
  return {
    default: ({
      onDocBridge,
      docOutlineOpen,
      onToggleDocOutline,
    }: {
      onDocBridge?: (value: typeof bridge) => void;
      docOutlineOpen?: boolean;
      onToggleDocOutline?: () => void;
    }) => {
      React.useLayoutEffect(() => {
        onDocBridge?.(bridge);
      }, [onDocBridge]);
      return (
        <main>
          当前笔记编辑器
          <span>{docOutlineOpen ? "outline-open" : "outline-closed"}</span>
          <button type="button" onClick={onToggleDocOutline}>
            toggle-outline
          </button>
        </main>
      );
    },
  };
});
import { App } from "./main";

function setupStorage(open = "1") {
  const storage = new Map<string, string>([
    ["qingji.root", "/old"],
    ["qingji.last-open", JSON.stringify({ root: "/old", path: "note.md" })],
    ["qingji.outline-placement", "column"],
    ["qingji.outline-column-open", open],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  return storage;
}

function setWindowWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
}

async function renderApp(host: HTMLElement) {
  const root = createRoot(host);
  await act(async () => {
    root.render(<App />);
  });
  await act(async () => {
    await vi.waitFor(() =>
      expect(host.textContent).toContain("当前笔记编辑器"),
    );
  });
  return root;
}

it("独立目录栏常驻文件树，并可由编辑器按钮显隐", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  setWindowWidth(1400);
  setupStorage();
  const host = document.createElement("div");
  document.body.append(host);
  let root: ReturnType<typeof createRoot> | null = null;
  try {
    root = await renderApp(host);
    await act(async () => {
      await vi.waitFor(() => {
        expect(
          host.querySelector('[aria-label="独立目录栏"]'),
        ).not.toBeNull();
        expect(host.textContent).toContain("第一章");
      });
    });
    expect(
      host.querySelector('[aria-label="文件与目录模式切换"]'),
    ).toBeNull();
    expect(host.textContent).toContain("outline-open");

    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent === "toggle-outline")
        ?.click();
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(
          host.querySelector('[aria-label="独立目录栏"]'),
        ).toBeNull();
        expect(host.textContent).toContain("outline-closed");
      });
    });

    await act(async () => {
      Array.from(host.querySelectorAll("button"))
        .find((button) => button.textContent === "toggle-outline")
        ?.click();
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(
          host.querySelector('[aria-label="独立目录栏"]'),
        ).not.toBeNull();
        expect(host.textContent).toContain("outline-open");
      });
    });
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("窄窗口自动收起，加宽后自动恢复", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  setWindowWidth(1000);
  setupStorage();
  const host = document.createElement("div");
  document.body.append(host);
  let root: ReturnType<typeof createRoot> | null = null;
  try {
    root = await renderApp(host);
    await act(async () => {
      await vi.waitFor(() => {
        expect(
          host.querySelector('[aria-label="独立目录栏"]'),
        ).toBeNull();
        expect(host.textContent).toContain("outline-closed");
      });
    });

    setWindowWidth(1400);
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(
          host.querySelector('[aria-label="独立目录栏"]'),
        ).not.toBeNull();
        expect(host.textContent).toContain("outline-open");
      });
    });
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    host.remove();
    vi.unstubAllGlobals();
  }
});
