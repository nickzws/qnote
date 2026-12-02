import { describe, expect, it } from "vitest";
import {
  computeBlockDiff,
  extractReadableBlocks,
  historyTriggerLabel,
} from "./historyDiff";

describe("historyDiff", () => {
  it("extracts readable blocks and computes Notion-style added/removed/modified diff", () => {
    const oldMd = "# 标题\n\n第一段\n\n第二段旧内容\n\n第三段";
    const newMd = "# 标题\n\n第一段\n\n第二段新内容\n\n第三段\n\n第四段新增";
    const diff = computeBlockDiff(
      extractReadableBlocks(oldMd, "md"),
      extractReadableBlocks(newMd, "md"),
    );
    expect(diff).toEqual([
      { type: "same", text: "# 标题" },
      { type: "same", text: "第一段" },
      { type: "modified", oldText: "第二段旧内容", newText: "第二段新内容" },
      { type: "same", text: "第三段" },
      { type: "added", text: "第四段新增" },
    ]);
  });

  it("maps trigger codes to readable Chinese labels", () => {
    expect(historyTriggerLabel("manual")).toBe("里程碑");
    expect(historyTriggerLabel("pre_qa")).toBe("投递前");
    expect(historyTriggerLabel("pre_restore")).toBe("恢复前");
    expect(historyTriggerLabel("auto")).toBe("自动");
  });
});
