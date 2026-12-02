// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encodeDocument } from "../model";

const mocked = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocked.invoke,
  isTauri: () => false,
}));
vi.mock("../syncStatus", () => ({
  enqueueNoteSync: vi.fn(),
}));

import { ClipComposePanel, type ClipComposeHandle } from "./ClipComposePanel";

if (!Range.prototype.getClientRects)
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
if (!Range.prototype.getBoundingClientRect)
  Range.prototype.getBoundingClientRect = () => new DOMRect();
if (!Element.prototype.scrollIntoView)
  Element.prototype.scrollIntoView = () => {};

describe("ClipComposePanel 按需建档（未剪摘任何内容不生成文件）", () => {
  beforeEach(() => {
    mocked.invoke.mockReset();
    mocked.invoke.mockImplementation(async (command: string) => {
      if (command === "save_note") return "rev-2";
      throw new Error(`unexpected ${command}`);
    });
  });

  it("进入待剪摘草稿态后不做任何操作直接退出，不会调用建档或保存接口", async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const ref = createRef<ClipComposeHandle>();
    const onEnsurePersisted = vi.fn(async () => ({
      path: "测试 - 剪摘.qn",
      revision: "rev-1",
    }));
    const onClose = vi.fn();

    const emptyEncoded = encodeDocument({
      type: "doc",
      content: [{ type: "paragraph" }],
    });

    await act(async () => {
      root.render(
        <ClipComposePanel
          ref={ref}
          root="/vault"
          android={false}
          targetPath="测试 - 剪摘.qn"
          targetTitle="测试 - 剪摘"
          initialRevision=""
          initialContent={emptyEncoded}
          persisted={false}
          onEnsurePersisted={onEnsurePersisted}
          width={320}
          clipCount={0}
          onOpenTarget={() => {}}
          onClose={onClose}
        />,
      );
    });

    expect(host.textContent).toContain("未生成");
    const closeBtn = host.querySelector<HTMLButtonElement>(
      ".qj-highlight-margin-close[title*='未生成']",
    );
    expect(closeBtn).not.toBeNull();

    await act(async () => {
      closeBtn!.click();
      await Promise.resolve();
    });

    expect(onEnsurePersisted).not.toHaveBeenCalled();
    expect(mocked.invoke).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();

    await act(async () => root.unmount());
    host.remove();
  });

  it("只有剪摘选中内容后才会触发建档并写入新文件", async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const ref = createRef<ClipComposeHandle>();
    const onEnsurePersisted = vi.fn(async () => ({
      path: "测试 - 剪摘.qn",
      revision: "rev-1",
    }));

    const emptyEncoded = encodeDocument({
      type: "doc",
      content: [{ type: "paragraph" }],
    });

    await act(async () => {
      root.render(
        <ClipComposePanel
          ref={ref}
          root="/vault"
          android={false}
          targetPath="测试 - 剪摘.qn"
          targetTitle="测试 - 剪摘"
          initialRevision=""
          initialContent={emptyEncoded}
          persisted={false}
          onEnsurePersisted={onEnsurePersisted}
          width={320}
          clipCount={0}
          onOpenTarget={() => {}}
          onClose={() => {}}
        />,
      );
    });

    await act(async () => {
      ref.current?.appendNodes([
        {
          type: "paragraph",
          content: [{ type: "text", text: "被选中的重点内容" }],
        },
      ]);
      await vi.waitFor(() => expect(onEnsurePersisted).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(mocked.invoke).toHaveBeenCalled());
    });

    expect(mocked.invoke).toHaveBeenCalledWith(
      "save_note",
      expect.objectContaining({
        root: "/vault",
        path: "测试 - 剪摘.qn",
        expectedRevision: "rev-1",
      }),
    );

    await act(async () => root.unmount());
    host.remove();
  });
});
