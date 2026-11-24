import { afterEach, describe, expect, it, vi } from "vitest";
import { DeferredSnapshot } from "./deferredSnapshot";

afterEach(() => vi.useRealTimers());
describe("延迟序列化", () => {
  it("连续输入仅序列化最后一个快照", () => {
    vi.useFakeTimers();
    const serialize = vi.fn((value: string) => value);
    const publish = vi.fn();
    const buffer = new DeferredSnapshot(150, serialize, publish, vi.fn());
    buffer.schedule("甲");
    vi.advanceTimersByTime(100);
    buffer.schedule("乙");
    vi.advanceTimersByTime(149);
    expect(serialize).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(serialize).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith("乙");
    expect(buffer.hasPending()).toBe(false);
  });
  it("立即保存会先输出最新快照且不会重复输出", () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const buffer = new DeferredSnapshot(
      150,
      (value: string) => value,
      publish,
      vi.fn(),
    );
    buffer.schedule("最新内容");
    expect(buffer.flush()).toBe(true);
    vi.runAllTimers();
    expect(publish).toHaveBeenCalledExactlyOnceWith("最新内容");
  });
  it("序列化失败保留快照，可在修复后重试", () => {
    vi.useFakeTimers();
    let fail = true;
    const publish = vi.fn();
    const error = vi.fn();
    const buffer = new DeferredSnapshot(
      150,
      (value: string) => {
        if (fail) throw new Error("失败");
        return value;
      },
      publish,
      error,
    );
    buffer.schedule("内容");
    expect(buffer.flush()).toBe(false);
    expect(error).toHaveBeenCalledOnce();
    expect(buffer.hasPending()).toBe(true);
    fail = false;
    expect(buffer.flush()).toBe(true);
    expect(publish).toHaveBeenCalledExactlyOnceWith("内容");
  });
  it("明确放弃后不会再输出快照", () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const buffer = new DeferredSnapshot(
      150,
      (value: string) => value,
      publish,
      vi.fn(),
    );
    buffer.schedule("放弃的输入");
    buffer.cancel();
    vi.runAllTimers();
    expect(buffer.hasPending()).toBe(false);
    expect(publish).not.toHaveBeenCalled();
  });
});
