// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { open } from "@tauri-apps/plugin-dialog";
import { emptyDocument } from "./model";
import { loadNoteDraft, saveNoteDraft } from "./draftJournal";

// jsdom 没有 ProseMirror 聚焦用到的布局测量
if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

let capturedEditor: Editor | null = null;
const calls = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: calls.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tiptap/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tiptap/react")>();
  return {
    ...actual,
    useEditor: (
      options: Parameters<typeof actual.useEditor>[0],
      deps?: unknown[],
    ) => {
      const editor = actual.useEditor(options, deps);
      capturedEditor = editor;
      return editor;
    },
  };
});
import EditorPane from "./EditorPane";

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mountPane(initialContent: string, revision: string) {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <EditorPane
        root="/vault"
        note={{ path: "note.qn", name: "note", folder: "", format: "qingji" }}
        initial={{ content: initialContent, revision }}
        onStatus={() => {}}
        onReload={async () => false}
        readOnly={false}
        onOpenPage={() => {}}
        onLibraryChanged={async () => {}}
        onDeleted={() => {}}
        onSavedCopy={() => {}}
        onRenamed={() => {}}
      />,
    ),
  );
  await vi.waitFor(() => expect(capturedEditor).not.toBeNull());
}

beforeEach(() => {
  localStorage.clear();
  calls.invoke.mockImplementation((command: string) => {
    if (command === "save_note") return Promise.resolve("revision-next");
    throw new Error(`unexpected ${command}`);
  });
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  capturedEditor = null;
  calls.invoke.mockReset();
  vi.mocked(open).mockReset();
});

describe("未保存草稿提示", () => {
  it("草稿只是序列化不同、语义相同则不弹恢复条", async () => {
    const doc = emptyDocument();
    // 键顺序不同 → 字符串不等，语义完全一致
    const reordered = JSON.stringify({
      version: doc.version,
      content: doc.content,
      format: doc.format,
    });
    expect(reordered).not.toBe(JSON.stringify(doc));
    saveNoteDraft("/vault", "note.qn", reordered, "revision-original");

    await mountPane(JSON.stringify(doc), "revision-original");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(host!.querySelector(".qj-draft-banner")).toBeNull();
    expect(loadNoteDraft("/vault", "note.qn")).toBeNull();
  });

  it("草稿确实有改动时仍然提示恢复", async () => {
    const doc = emptyDocument();
    const changed = {
      ...doc,
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "还没落盘的输入" }] },
        ],
      },
    };
    saveNoteDraft(
      "/vault",
      "note.qn",
      JSON.stringify(changed),
      "revision-original",
    );

    await mountPane(JSON.stringify(doc), "revision-original");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(host!.querySelector(".qj-draft-banner")).not.toBeNull();
    expect(host!.textContent).toContain("的未保存草稿");
  });

  it("文件已被程序写过（修订号变了）时静默丢弃旧草稿", async () => {
    const doc = emptyDocument();
    saveNoteDraft(
      "/vault",
      "note.qn",
      JSON.stringify({
        ...doc,
        content: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "旧内容" }] },
          ],
        },
      }),
      "revision-old",
    );

    await mountPane(JSON.stringify(doc), "revision-after-qa");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(host!.querySelector(".qj-draft-banner")).toBeNull();
    expect(loadNoteDraft("/vault", "note.qn")).toBeNull();
  });

  it("外部投递问答原地刷新当前页后不弹未保存草稿并显示新内容", async () => {
    const doc = emptyDocument();
    await mountPane(JSON.stringify(doc), "revision-before-qa");
    const updated = {
      ...doc,
      content: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "追加后的问答内容" }],
          },
        ],
      },
    };
    const serialized = JSON.stringify(updated);
    saveNoteDraft("/vault", "note.qn", JSON.stringify(doc), "revision-after-qa");

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent("qingji:local-note-saved", {
          detail: {
            root: "/vault",
            path: "note.qn",
            content: serialized,
            revision: "revision-after-qa",
            replaceFromExternal: true,
          },
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(host!.textContent).toContain("追加后的问答内容");
    expect(host!.querySelector(".qj-draft-banner")).toBeNull();
    expect(loadNoteDraft("/vault", "note.qn")).toBeNull();
  });
});
