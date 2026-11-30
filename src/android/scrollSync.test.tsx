// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SCROLL_SYNC_IDLE_MS,
  SCROLL_SYNC_MIN_INTERVAL_MS,
  isVerticalScroll,
  useAndroidScrollSync,
} from "./scrollSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

function Harness({
  onScrollEnd,
  enabled = true,
}: {
  onScrollEnd: () => void;
  enabled?: boolean;
}) {
  useAndroidScrollSync({ enabled, onScrollEnd });
  return (
    <div data-testid="scroller" style={{ overflowY: "scroll" }}>
      <div style={{ height: 2000 }} />
    </div>
  );
}

function mount(node: React.ReactNode): HTMLDivElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

function fireScroll(el: HTMLElement, top: number, left = 0) {
  el.scrollTop = top;
  el.scrollLeft = left;
  el.dispatchEvent(new Event("scroll"));
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.useRealTimers();
});

describe("手机端上下滑动识别", () => {
  it("纵向位移优先才返回 true", () => {
    expect(isVerticalScroll(0, 0, 80, 0)).toBe(true);
    expect(isVerticalScroll(80, 0, 0, 0)).toBe(true);
    expect(isVerticalScroll(0, 0, 1, 0)).toBe(false);
    expect(isVerticalScroll(0, 0, 0, 80)).toBe(false);
    expect(isVerticalScroll(0, 0, 10, 60)).toBe(false);
  });

  it("纵向滑动停下后触发一次；横向滑动不触发", () => {
    const onScrollEnd = vi.fn();
    const el = mount(<Harness onScrollEnd={onScrollEnd} />);

    // 第一次事件只建立基线
    fireScroll(el, 0);
    fireScroll(el, 120);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_IDLE_MS + 10);
    });
    expect(onScrollEnd).toHaveBeenCalledTimes(1);

    // 只横向滑代码块：不触发
    fireScroll(el, 120, 0);
    fireScroll(el, 120, 90);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_IDLE_MS + 10);
    });
    expect(onScrollEnd).toHaveBeenCalledTimes(1);
  });

  it("1.2 秒内连续滑动只回调一次", () => {
    const onScrollEnd = vi.fn();
    const el = mount(<Harness onScrollEnd={onScrollEnd} />);

    fireScroll(el, 0);
    fireScroll(el, 100);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_IDLE_MS + 10);
    });
    expect(onScrollEnd).toHaveBeenCalledTimes(1);

    // 仍在最小间隔内：第二次滑动被节流
    fireScroll(el, 100);
    fireScroll(el, 200);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_IDLE_MS + 10);
    });
    expect(onScrollEnd).toHaveBeenCalledTimes(1);

    // 超过最小间隔后恢复
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_MIN_INTERVAL_MS);
    });
    fireScroll(el, 200);
    fireScroll(el, 300);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_IDLE_MS + 10);
    });
    expect(onScrollEnd).toHaveBeenCalledTimes(2);
  });

  it("未启用时不监听", () => {
    const onScrollEnd = vi.fn();
    const el = mount(<Harness onScrollEnd={onScrollEnd} enabled={false} />);

    fireScroll(el, 0);
    fireScroll(el, 120);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SYNC_IDLE_MS + 10);
    });
    expect(onScrollEnd).not.toHaveBeenCalled();
  });
});
