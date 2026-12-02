import { describe, expect, it } from "vitest";
import { TAB_HUES, resolveTabVisualMeta } from "./TabGroup";

describe("TabGroup resolveTabVisualMeta", () => {
  it("按任务完成度区分 done（淡绿）、todo（淡红）和 none（无任务）", () => {
    expect(resolveTabVisualMeta(0, 2, 2).taskState).toBe("done");
    expect(resolveTabVisualMeta(1, 0, 1).taskState).toBe("todo");
    expect(resolveTabVisualMeta(2, 1, 3).taskState).toBe("todo");
    expect(resolveTabVisualMeta(3, 0, 0).taskState).toBe("none");
  });

  it("为连续标签页分配互不相同的稳态柔和色相", () => {
    const hues = Array.from({ length: TAB_HUES.length }, (_, i) =>
      resolveTabVisualMeta(i, 0, 0).hue,
    );
    expect(new Set(hues).size).toBe(TAB_HUES.length);
    expect(resolveTabVisualMeta(TAB_HUES.length, 0, 0).hue).toBe(TAB_HUES[0]);
  });
});
