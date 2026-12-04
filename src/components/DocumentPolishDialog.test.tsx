// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentPolishDialog } from "./DocumentPolishDialog";
import { POLISH_RULES, type PolishCounts } from "../documentPolish";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const zeroCounts = Object.fromEntries(
  POLISH_RULES.map((rule) => [rule.id, 0]),
) as PolishCounts;

function mount(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("DocumentPolishDialog", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  it("勾选单条规则即使文档暂无匹配也可点击应用整理", () => {
    const onApply = vi.fn();
    const view = mount(
      <DocumentPolishDialog
        counts={zeroCounts}
        enabled={["emptyParagraphs"]}
        tableFit="standard"
        onToggle={() => {}}
        onToggleAll={() => {}}
        onApply={onApply}
        onClose={() => {}}
      />,
    );
    cleanups.push(view.unmount);

    const applyBtn = view.container.querySelector(".qj-polish-apply") as HTMLButtonElement;
    expect(applyBtn).toBeTruthy();
    expect(applyBtn.disabled).toBe(false);
    act(() => {
      applyBtn.click();
    });
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("未选择任何规则时禁用应用整理", () => {
    const view = mount(
      <DocumentPolishDialog
        counts={zeroCounts}
        enabled={[]}
        tableFit="standard"
        onToggle={() => {}}
        onClose={() => {}}
        onApply={() => {}}
      />,
    );
    cleanups.push(view.unmount);

    const applyBtn = view.container.querySelector(".qj-polish-apply") as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
  });

  it("顶部关键词搜索可过滤规则（例如“空行”）且全选只作用当前筛选结果", () => {
    const onToggleAll = vi.fn();
    const view = mount(
      <DocumentPolishDialog
        counts={zeroCounts}
        enabled={[]}
        tableFit="standard"
        onToggle={() => {}}
        onToggleAll={onToggleAll}
        onApply={() => {}}
        onClose={() => {}}
      />,
    );
    cleanups.push(view.unmount);

    // 初始展示全部 16 条规则
    expect(view.container.querySelectorAll(".qj-polish-rule").length).toBe(
      POLISH_RULES.length,
    );

    const searchInput = view.container.querySelector(
      ".qj-polish-search-input",
    ) as HTMLInputElement;
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    act(() => {
      nativeInputValueSetter?.call(searchInput, "空行");
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const filteredTitles = Array.from(
      view.container.querySelectorAll(".qj-polish-rule-text strong"),
    ).map((el) => el.textContent);
    expect(filteredTitles).toEqual([
      "连续空行与空段落",
      "标题 / 表格 / 图片前后空行",
      // 这条带 caution 警示，标题后面会拼上「谨慎操作」
      "删除块与块之间空行谨慎操作",
      "清理空行空列 / 数字列右对齐",
    ]);

    const selectAllBtn = view.container.querySelector(
      ".qj-polish-select-all",
    ) as HTMLButtonElement;
    act(() => {
      selectAllBtn.click();
    });
    expect(onToggleAll).toHaveBeenCalledWith([
      "emptyParagraphs",
      "blockSpacing",
      "removeBlockEmptyLines",
      "tableCleanup",
    ]);

    const clearBtn = view.container.querySelector(
      ".qj-polish-search-clear",
    ) as HTMLButtonElement;
    act(() => {
      clearBtn.click();
    });
    expect(view.container.querySelectorAll(".qj-polish-rule").length).toBe(
      POLISH_RULES.length,
    );
  });
});
