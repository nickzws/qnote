import { describe, expect, it } from "vitest";
import { threeWayMergeNote } from "./syncMerge";
import { CURRENT_DOCUMENT_VERSION, decodeDocument } from "./model";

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

  it(".qn 三路合并输出统一为当前版本（local v1 + remote v2 不产生版本倒退）", () => {
    const mkDoc = (version: number, q1: string, q2: string) =>
      JSON.stringify({
        format: "qingji",
        version,
        content: {
          type: "doc",
          content: [
            { type: "qaBlock", attrs: { question: "Q1" }, content: [{ type: "paragraph", content: [{ type: "text", text: q1 }] }] },
            { type: "qaBlock", attrs: { question: "Q2" }, content: [{ type: "paragraph", content: [{ type: "text", text: q2 }] }] },
          ],
        },
      });

    const base = mkDoc(1, "A1 原文", "A2 原文");
    const local = mkDoc(1, "A1 Mac 修订版", "A2 原文");
    const remote = mkDoc(2, "A1 原文", "A2 手机补充版");

    const res = threeWayMergeNote("问答/面试.qn", base, local, remote);
    expect(res.status).toBe("merged");
    if (res.status === "merged") {
      expect(res.autoMerged).toBe(true);
      const decoded = decodeDocument(res.content);
      expect(decoded.version).toBe(CURRENT_DOCUMENT_VERSION);
      expect(decoded.version).toBe(2);
      expect(res.content).toContain("A1 Mac 修订版");
      expect(res.content).toContain("A2 手机补充版");
      // 输出走 encodeDocument：带缩进与结尾换行，与保存路径格式一致
      expect(res.content.endsWith("\n")).toBe(true);
    }
  });

  it(".qn 版本不受支持时返回 conflict，不抛错", () => {
    const mkDoc = (version: number, text: string) =>
      JSON.stringify({
        format: "qingji",
        version,
        content: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text }] }],
        },
      });
    const res = threeWayMergeNote(
      "笔记/未来.qn",
      mkDoc(1, "原文"),
      mkDoc(1, "本地"),
      mkDoc(99, "云端"),
    );
    expect(res.status).toBe("conflict");
  });

  it("双端同时修改完全相同的段落时返回 conflict 交给可视化合并器", () => {
    const base = "第一行\n共同段落\n第三行";
    const local = "第一行\nMac 改了这里\n第三行";
    const remote = "第一行\n手机也改了这里\n第三行";

    const res = threeWayMergeNote("笔记/周报.md", base, local, remote);
    expect(res.status).toBe("conflict");
  });

  it("闪念在首次双端同步 (base === null) 时执行无损并集合并，不丢任何一条", () => {
    const date = "2026-12-04";
    const local = `# ${date}\n\n## 08:30\n手机端早间想法\n`;
    const remote = `# ${date}\n\n## 10:00\n电脑端工作记录\n`;

    const res = threeWayMergeNote(`闪念/2026/2026-12/${date}.md`, null, local, remote);
    expect(res.status).toBe("merged");
    if (res.status === "merged") {
      expect(res.content).toContain("手机端早间想法");
      expect(res.content).toContain("电脑端工作记录");
    }
  });

  it("闪念按内容指纹匹配，电脑端新增一条导致序号偏移时仍能正确合并且不丢失", () => {
    const date = "2026-12-04";
    const base = `# ${date}\n\n## 09:00\n共同条目\n`;
    const local = `# ${date}\n\n## 11:00\n手机端新闪念\n\n## 09:00\n共同条目\n`;
    const remote = `# ${date}\n\n## 12:00\n电脑端最新闪念\n\n## 09:00\n共同条目\n\n### ↳ 2026-12-04 12:05\n电脑端碎碎念\n`;

    const res = threeWayMergeNote(`闪念/2026/2026-12/${date}.md`, base, local, remote);
    expect(res.status).toBe("merged");
    if (res.status === "merged") {
      expect(res.content).toContain("手机端新闪念");
      expect(res.content).toContain("电脑端最新闪念");
      expect(res.content).toContain("电脑端碎碎念");
      expect(res.content).toContain("共同条目");
    }
  });

  it("日历日程同步文件按 uid 无损合并并传播删除墓碑", () => {
    const local = JSON.stringify({
      format: "qingji-calendar-events",
      version: 1,
      events: [
        { href: "", uid: "ev-phone", title: "手机端新建日程", start: "2026-12-04T09:00:00", ics: "" },
        { href: "", uid: "ev-shared", title: "共享会议", start: "2026-12-04T14:00:00", ics: "" },
      ],
      deleted: { "ev-old": 1700000000000 },
    });
    const remote = JSON.stringify({
      format: "qingji-calendar-events",
      version: 1,
      events: [
        { href: "", uid: "ev-mac", title: "电脑端新建日程", start: "2026-12-04T16:00:00", ics: "" },
        { href: "", uid: "ev-old", title: "已删除旧日程", start: "2026-12-03T10:00:00", ics: "" },
      ],
      deleted: {},
    });

    const res = threeWayMergeNote("每日笔记/_calendar-events.qn", null, local, remote);
    expect(res.status).toBe("merged");
    if (res.status === "merged") {
      const parsed = JSON.parse(res.content);
      const uids = parsed.events.map((e: { uid: string }) => e.uid);
      expect(uids).toContain("ev-phone");
      expect(uids).toContain("ev-mac");
      expect(uids).toContain("ev-shared");
      expect(uids).not.toContain("ev-old");
    }
  });
});
