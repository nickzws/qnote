import { describe, expect, it } from "vitest";
import {
  computeAutoScrollDelta,
  computeBlockDropTarget,
  resolveTargetIndex,
  type BlockRect,
} from "./blockDrag";

function makeRect(
  top: number,
  height: number,
  left = 100,
  width = 600,
): BlockRect {
  return {
    top,
    bottom: top + height,
    left,
    right: left + width,
    width,
    height,
  };
}

describe("blockDrag geometry helpers", () => {
  const containerRect = { top: 80, left: 100, width: 600 };
  const blocks: BlockRect[] = [
    makeRect(100, 30), // 100..130, mid 115
    makeRect(146, 30), // 146..176, mid 161  (gap 130..146 -> mid 138)
    makeRect(192, 40), // 192..232, mid 212  (gap 176..192 -> mid 184)
  ];

  it("places top indicator slightly above first block and detects no-op for block 0", () => {
    const res = computeBlockDropTarget(blocks, containerRect, 105, 0);
    expect(res).toEqual({
      dropIndex: 0,
      indicatorTop: 16, // 100 - 80 - 4
      indicatorLeft: 0,
      indicatorWidth: 600,
      isNoOp: true,
    });
  });

  it("centers indicator in the exact midpoint of the gap between blocks", () => {
    const res = computeBlockDropTarget(blocks, containerRect, 155, 0);
    expect(res).toEqual({
      dropIndex: 1,
      indicatorTop: 58, // ((130 + 146) / 2) - 80
      indicatorLeft: 0,
      indicatorWidth: 600,
      isNoOp: true, // dropping right after block 0 is also a no-op
    });

    const moveRes = computeBlockDropTarget(blocks, containerRect, 200, 0);
    expect(moveRes).toEqual({
      dropIndex: 2,
      indicatorTop: 104, // ((176 + 192) / 2) - 80
      indicatorLeft: 0,
      indicatorWidth: 600,
      isNoOp: false,
    });
  });

  it("places bottom indicator slightly below last block", () => {
    const res = computeBlockDropTarget(blocks, containerRect, 250, 0);
    expect(res).toEqual({
      dropIndex: 3,
      indicatorTop: 156, // 232 - 80 + 4
      indicatorLeft: 0,
      indicatorWidth: 600,
      isNoOp: false,
    });
  });

  it("preserves horizontal alignment for indented list items", () => {
    const listItems = [
      makeRect(100, 24, 132, 568),
      makeRect(130, 24, 132, 568),
    ];
    const res = computeBlockDropTarget(listItems, containerRect, 145, 0);
    expect(res?.indicatorLeft).toBe(32);
    expect(res?.indicatorWidth).toBe(568);
  });

  it("returns null for empty block list", () => {
    expect(computeBlockDropTarget([], containerRect, 100, 0)).toBeNull();
  });

  it("resolves target index correctly when moving up or down", () => {
    expect(resolveTargetIndex(0, 2)).toBe(1);
    expect(resolveTargetIndex(0, 3)).toBe(2);
    expect(resolveTargetIndex(2, 0)).toBe(0);
    expect(resolveTargetIndex(2, 1)).toBe(1);
  });

  it("computes smooth auto-scroll velocity near viewport edges", () => {
    // Middle of viewport -> no scroll
    expect(computeAutoScrollDelta(300, 100, 600)).toBe(0);
    // Near top edge -> negative scroll
    const topSlow = computeAutoScrollDelta(150, 100, 600);
    const topFast = computeAutoScrollDelta(102, 100, 600);
    expect(topSlow).toBeLessThan(0);
    expect(topFast).toBeLessThan(topSlow);
    // Near bottom edge -> positive scroll
    const botSlow = computeAutoScrollDelta(550, 100, 600);
    const botFast = computeAutoScrollDelta(598, 100, 600);
    expect(botSlow).toBeGreaterThan(0);
    expect(botFast).toBeGreaterThan(botSlow);
  });
});
