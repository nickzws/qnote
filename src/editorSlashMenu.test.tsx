// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { open } from "@tauri-apps/plugin-dialog";
import { emptyDocument } from "./model";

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

async function mountPane() {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <EditorPane
        root="/test"
        note={{ path: "note.qn", name: "note", folder: "", format: "qingji" }}
        initial={{
          content: JSON.stringify(emptyDocument()),
          revision: "revision-original",
        }}
        onStatus={vi.fn()}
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
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });
}

function typeSlash() {
  const view = capturedEditor!.view;
  return view.dom.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "/",
      code: "Slash",
      bubbles: true,
      cancelable: true,
    }),
  );
}

function menuOpen() {
  return Boolean(host!.querySelector(".insert-menu"));
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  capturedEditor = null;
  vi.mocked(open).mockReset();
});

describe("斜杠插入菜单的唤起条件", () => {
  it("空行输入 / 唤起菜单", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.commands.setTextSelection(1);
      typeSlash();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(menuOpen()).toBe(true);
  });

  it("前面有文字时不唤起菜单，且 / 正常落字", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.chain().focus().insertContent("已经有的文字").run();
      typeSlash();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(menuOpen()).toBe(false);
  });

  it("段落中间（光标前有字、后面也有字）不唤起菜单", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.chain().focus().insertContent("abc def").run();
      editor.commands.setTextSelection(3);
      typeSlash();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(menuOpen()).toBe(false);
  });

  it("换行后的新空段落里输入 / 仍然唤起菜单", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.chain().focus().insertContent("上一段").run();
      editor.commands.enter();
      typeSlash();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(menuOpen()).toBe(true);
  });

  it("中文输入法直接把 ／ 塞进文档时也唤起菜单，并吃掉这根斜杠", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.commands.setTextSelection(1);
      // 模拟 IME：不经过 keydown / textInput，文档里直接多出一个全角斜杠
      editor.view.dispatch(editor.state.tr.insertText("／", 1));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(menuOpen()).toBe(true);
    expect(editor.getText()).toBe("");
  });

  it("行首塞进半角斜杠同样唤起菜单", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.commands.setTextSelection(1);
      editor.view.dispatch(editor.state.tr.insertText("/", 1));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(menuOpen()).toBe(true);
    expect(editor.getText()).toBe("");
  });

  it("光标前已有文字时，斜杠只是普通字符，不弹菜单", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.chain().focus().insertContent("日期 ").run();
      const end = editor.state.selection.from;
      editor.view.dispatch(editor.state.tr.insertText("/", end));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(menuOpen()).toBe(false);
    expect(editor.getText()).toBe("日期 /");
  });

  it("斜杠前只有空白时仍唤起菜单，并且只吃掉斜杠", async () => {
    await mountPane();
    const editor = capturedEditor!;
    await act(async () => {
      editor.commands.setTextSelection(1);
      editor.view.dispatch(editor.state.tr.insertText(" /", 1));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(menuOpen()).toBe(true);
    expect(editor.getText()).toBe(" ");
  });
});
