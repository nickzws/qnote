import { describe, expect, it } from "vitest";
import { threeWayMergeNote } from "./syncMerge";

describe("三路语义合并引擎 (syncMerge)", () => {
  it("闪念同天在 Mac 与手机各自新增不同条目时自动无感合并", () => {
    const date = "2026-12-01";
    const base = `# ${date} 闪念\n\n## 09:00\n早安灵感\n`;
    const local = `# ${date} 闪念\n\n## 09:00\n早安灵感\n\n## 10:15\nMac 端补充思考\n`;
    const remote = `# ${date} 闪念\n\n## 09:00\n早安灵感\n\n## 11:30\n手机端记录想法\n`;

    const res = threeWayMergeNote(`闪念/${date}.md`, base, local, remote);
    expect(res.status).toBe("merged");
    if (res.status === "merged") {
      expect(res.autoMerged).toBe(true);
      expect(res.content).toContain("Mac 端补充思考");
      expect(res.content).toContain("手机端记录想法");
    }
  });

  it(".qn 问答文档在 Mac 改第 1 题、手机改第 2 题时自动块级合并，不出冲突副本", () => {
    const mkDoc = (q1: string, q2: string) =>
      JSON.stringify({
        format: "qingji",
        version: 1,
        content: {
          type: "doc",
          content: [
            { type: "qaBlock", attrs: { question: "Q1" }, content: [{ type: "paragraph", content: [{ type: "text", text: q1 }] }] },
            { type: "qaBlock", attrs: { question: "Q2" }, content: [{ type: "paragraph", content: [{ type: "text", text: q2 }] }] },
          ],
        },
      });

    const base = mkDoc("A1 原文", "A2 原文");
    const local = mkDoc("A1 Mac 修订版", "A2 原文");
    const remote = mkDoc("A1 原文", "A2 手机补充版");

    const res = threeWayMergeNote("问答/面试.qn", base, local, remote);
    expect(res.status).toBe("merged");
    if (res.status === "merged") {
      expect(res.autoMerged).toBe(true);
      expect(res.content).toContain("A1 Mac 修订版");
      expect(res.content).toContain("A2 手机补充版");
    }
  });

  it("双端同时修改完全相同的段落时返回 conflict 交给可视化合并器", () => {
    const base = "第一行\n共同段落\n第三行";
    const local = "第一行\nMac 改了这里\n第三行";
    const remote = "第一行\n手机也改了这里\n第三行";

    const res = threeWayMergeNote("笔记/周报.md", base, local, remote);
    expect(res.status).toBe("conflict");
  });
});
