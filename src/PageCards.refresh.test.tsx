// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./storage", () => ({ readNote: mock.read }));
import { usePagePreview } from "./PageCards";

function Preview({
  name = "page.md",
  custom = "",
}: {
  name?: string;
  custom?: string;
}) {
  const text = usePagePreview("/test", "folder", false, name, custom);
  return <span>{text}</span>;
}
let host: HTMLDivElement | undefined;
let root: ReturnType<typeof createRoot> | undefined;
async function mount(custom = "") {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<Preview custom={custom} />);
  });
}
afterEach(async () => {
  if (root)
    await act(async () => {
      root!.unmount();
    });
  host?.remove();
  root = undefined;
  host = undefined;
  mock.read.mockReset();
});

describe("页面卡片自动预览", () => {
  it("目标文件暂时无法读取时，重新聚焦后可恢复", async () => {
    mock.read
      .mockRejectedValueOnce(new Error("文件暂不可用"))
      .mockResolvedValueOnce({ content: "恢复内容" });
    await mount();
    expect(host!.textContent).toBe("无法读取页面");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host!.textContent).toBe("恢复内容");
  });
  it("窗口重新获得焦点时读取外部更新", async () => {
    mock.read
      .mockResolvedValueOnce({ content: "旧内容" })
      .mockResolvedValueOnce({ content: "新内容" });
    await mount();
    expect(host!.textContent).toBe("旧内容");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host!.textContent).toBe("新内容");
    expect(mock.read).toHaveBeenCalledWith(false, "/test", "folder/page.md");
  });
  it("读取期间多次聚焦合并刷新，迟到的旧结果不会覆盖新内容", async () => {
    let finish!: (data: { content: string }) => void;
    mock.read
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({ content: "最新内容" });
    await mount();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
      finish({ content: "过期内容" });
    });
    expect(host!.textContent).toBe("最新内容");
    expect(mock.read).toHaveBeenCalledTimes(2);
  });
  it("自定义预览不会被刷新覆盖，也不会读取目标文件", async () => {
    await mount("手写预览");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(host!.textContent).toBe("手写预览");
    expect(mock.read).not.toHaveBeenCalled();
  });
  it("用户设置自定义预览后，之前的异步读取不会覆盖它", async () => {
    let finish!: (data: { content: string }) => void;
    mock.read.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await mount();
    await act(async () => {
      root!.render(<Preview custom="手写内容" />);
    });
    await act(async () => {
      finish({ content: "迟到的旧内容" });
    });
    expect(host!.textContent).toBe("手写内容");
  });
});
