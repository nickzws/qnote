import { describe, expect, it } from "vitest";
import {
  buildDiffDisplayItems,
  computeBlockDiff,
  computeInlineDiff,
  extractReadableBlocks,
  historyTriggerLabel,
  summarizeDiff,
} from "./historyDiff";

describe("historyDiff", () => {
  it("extracts readable blocks and computes added/removed/modified diff", () => {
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

  it("computeInlineDiff 精准标出中英文行内增删片段", () => {
    const segs = computeInlineDiff(
      "Go slice 底层是三元组结构",
      "Go slice 底层包含 ptr 和 len 结构",
    );
    expect(segs).toEqual([
      { type: "same", text: "Go slice 底层" },
      { type: "removed", text: "是三元组" },
      { type: "added", text: "包含 ptr 和 len " },
      { type: "same", text: "结构" },
    ]);
  });

  it("summarizeDiff 正确统计增删改块数与真实正文字符数", () => {
    const summary = summarizeDiff([
      { type: "same", text: "未改动" },
      { type: "added", text: "新增两字" },
      { type: "removed", text: "删三字" },
      { type: "modified", oldText: "旧版本A", newText: "新版本AB" },
    ]);
    expect(summary).toEqual({
      added: 1,
      removed: 1,
      modified: 1,
      totalChanges: 3,
      addedChars: 7,
      removedChars: 5,
    });
  });

  it("buildDiffDisplayItems 在 changesOnly 时正确折叠未改动段落并保留上下文", () => {
    const blocks = [
      { type: "same", text: "0" },
      { type: "same", text: "1" },
      { type: "same", text: "2" },
      { type: "added", text: "3-added" },
      { type: "same", text: "4" },
      { type: "same", text: "5" },
      { type: "same", text: "6" },
      { type: "same", text: "7" },
      { type: "modified", oldText: "8a", newText: "8b" },
      { type: "same", text: "9" },
    ] as const;

    const items = buildDiffDisplayItems([...blocks], {
      changesOnly: true,
      contextLines: 1,
    });
    expect(items.map((it) => it.kind)).toEqual([
      "collapsed",
      "block",
      "block",
      "block",
      "collapsed",
      "block",
      "block",
      "block",
    ]);
    expect(items[0].kind === "collapsed" ? items[0].blocks.length : 0).toBe(2);
    expect(items[4].kind === "collapsed" ? items[4].blocks.length : 0).toBe(2);
  });
});
