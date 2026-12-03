import { describe, expect, it } from "vitest";
import { computeAdaptiveMenuPosition } from "./menuPosition";

describe("computeAdaptiveMenuPosition", () => {
  it("靠近视口底部时向上翻转，不超出视口底边", () => {
    const pos = computeAdaptiveMenuPosition({
      anchorX: 120,
      anchorY: 520,
      menuWidth: 200,
      menuHeight: 360,
      viewportWidth: 1000,
      viewportHeight: 600,
    });
    expect(pos.top).toBe(160);
    expect(pos.top + 360).toBeLessThanOrEqual(592);
    expect(pos.left).toBe(120);
  });

  it("向上翻转也不够放时贴顶对齐并限制 maxHeight 保证可滚动不裁切", () => {
    const pos = computeAdaptiveMenuPosition({
      anchorX: 120,
      anchorY: 220,
      menuWidth: 200,
      menuHeight: 360,
      viewportWidth: 1000,
      viewportHeight: 300,
    });
    expect(pos.top).toBe(8);
    expect(pos.maxHeight).toBe(284);
  });

  it("靠近视口右侧时向左翻转，不超出视口右边", () => {
    const pos = computeAdaptiveMenuPosition({
      anchorX: 950,
      anchorY: 100,
      menuWidth: 210,
      menuHeight: 240,
      viewportWidth: 1000,
      viewportHeight: 700,
    });
    expect(pos.left).toBe(740);
    expect(pos.left + 210).toBeLessThanOrEqual(992);
  });
});
