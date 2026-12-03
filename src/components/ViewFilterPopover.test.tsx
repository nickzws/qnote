// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ViewFilterPopover } from "./ViewFilterPopover";
import {
  DEFAULT_VIEW_FILTER_PREFS,
  EMPTY_VIEW_FILTER_STATE,
} from "../viewFilterSettings";

const COUNTS = {
  highlight: 3,
  underline: 2,
  tape: 1,
  strike: 1,
  doneTasks: 4,
};

describe("ViewFilterPopover", () => {
  it("支持在隐藏与只显示模式间切换，并在两种模式下全选与恢复", async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const onChangeState = vi.fn();

    await act(async () => {
      root.render(
        <ViewFilterPopover
          popoverRef={createRef()}
          state={EMPTY_VIEW_FILTER_STATE}
          prefs={DEFAULT_VIEW_FILTER_PREFS}
          counts={COUNTS}
          onChangeState={onChangeState}
        />,
      );
    });

    const onlyTab = host.querySelector('[role="tab"]:nth-child(2)') as HTMLButtonElement;
    expect(onlyTab.textContent).toContain("只显示");
    await act(async () => {
      onlyTab.click();
    });
    expect(onChangeState).toHaveBeenLastCalledWith({
      ...EMPTY_VIEW_FILTER_STATE,
      mode: "only",
    });

    const hideAllSwitch = host.querySelector(".qj-vf-all-row") as HTMLButtonElement;
    expect(hideAllSwitch.textContent).toContain("全选");
    await act(async () => {
      hideAllSwitch.click();
    });
    expect(onChangeState).toHaveBeenLastCalledWith({
      mode: "hide",
      hideHighlight: true,
      hideUnderline: true,
      hideTape: true,
      hideStrike: true,
      hideDoneTasks: true,
    });

    await act(async () => {
      root.render(
        <ViewFilterPopover
          popoverRef={createRef()}
          state={{
            mode: "only",
            hideHighlight: true,
            hideUnderline: true,
            hideTape: true,
            hideStrike: true,
            hideDoneTasks: true,
          }}
          prefs={DEFAULT_VIEW_FILTER_PREFS}
          counts={COUNTS}
          onChangeState={onChangeState}
        />,
      );
    });

    expect(host.textContent).toContain("只显示高亮内容");
    const onlyAllSwitch = host.querySelector(".qj-vf-all-row") as HTMLButtonElement;
    expect(onlyAllSwitch.getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      onlyAllSwitch.click();
    });
    expect(onChangeState).toHaveBeenLastCalledWith({
      mode: "only",
      hideHighlight: false,
      hideUnderline: false,
      hideTape: false,
      hideStrike: false,
      hideDoneTasks: false,
    });

    const resetBtn = host.querySelector(".qj-vf-reset-btn") as HTMLButtonElement;
    await act(async () => {
      resetBtn.click();
    });
    expect(onChangeState).toHaveBeenLastCalledWith(EMPTY_VIEW_FILTER_STATE);

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
