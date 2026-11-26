import { describe, expect, it } from "vitest";
import {
  buildMonthGrid,
  ensureMonthlyDiaryDay,
  extractDailyNoteDateKey,
  extractMonthlyDiaryMonthKey,
  extractMonthlyDiarySectionTasks,
  extractNoteTasks,
  formatDailyNoteTarget,
  formatMonthlyDiaryTarget,
  parseMonthlyDiarySections,
  setTaskTagsInContent,
  toggleTaskInContent,
} from "./libraryViews";
import { encodeDocument } from "./model";
import type { Note } from "./types";

describe("libraryViews", () => {
  it("extracts tasks from Markdown while ignoring fenced code blocks", () => {
    const note: Note = {
      path: "工作/计划.md",
      name: "计划",
      folder: "工作",
      format: "md",
    };
    const md = [
      "- [ ] 整理设计稿",
      "- [x] 完成单元测试",
      "```md",
      "- [ ] 代码块中的示例",
      "```",
      "* [X] 发布体验版",
    ].join("\n");

    const tasks = extractNoteTasks(note, md);
    expect(tasks).toHaveLength(3);
    expect(tasks.map((t) => [t.text, t.checked])).toEqual([
      ["整理设计稿", false],
      ["完成单元测试", true],
      ["发布体验版", true],
    ]);
  });

  it("extracts taskItem nodes from .qnote JSON documents", () => {
    const note: Note = {
      path: "生活/清单.qnote",
      name: "清单",
      folder: "生活",
      format: "qingji",
    };
    const raw = encodeDocument({
      type: "doc",
      content: [
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "买咖啡豆" }] },
              ],
            },
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "散步半小时" }] },
              ],
            },
          ],
        },
      ],
    });

    const tasks = extractNoteTasks(note, raw);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toMatchObject({ text: "买咖啡豆", checked: false });
    expect(tasks[1]).toMatchObject({ text: "散步半小时", checked: true });
  });

  it("formats Diary/YYYY/YYYYMM/YYYY-MM-DD paths and matches date keys", () => {
    const target = formatDailyNoteTarget(new Date(2026, 10, 10));
    expect(target.folder).toBe("Diary/2026/202611");
    expect(target.name).toBe("2026-11-10");
    expect(target.dateKey).toBe("2026-11-10");

    expect(
      extractDailyNoteDateKey({
        path: "Diary/2026/202611/2026-11-10.qnote",
        name: "2026-11-10",
        folder: "Diary/2026/202611",
        format: "qingji",
      }),
    ).toBe("2026-11-10");
  });

  it("builds a 42-cell Monday-first month grid", () => {
    const cells = buildMonthGrid(2026, 10); // Nov 2026
    expect(cells).toHaveLength(42);
    expect(cells.some((c) => c.dateKey === "2026-11-01" && c.inMonth)).toBe(true);
    expect(cells.some((c) => c.dateKey === "2026-11-30" && c.inMonth)).toBe(true);
  });

  it("formats monthly Diary files and matches month keys", () => {
    const target = formatMonthlyDiaryTarget(new Date(2026, 10, 10));
    expect(target.folder).toBe("Diary/2026");
    expect(target.name).toBe("2026-11");
    expect(target.monthKey).toBe("2026-11");
    expect(target.dateKey).toBe("2026-11-10");

    expect(
      extractMonthlyDiaryMonthKey({
        path: "Diary/2026/2026-11.md",
        name: "2026-11",
        folder: "Diary/2026",
        format: "md",
      }),
    ).toBe("2026-11");
    expect(
      extractMonthlyDiaryMonthKey({
        path: "Diary/2026/202611/2026-11-10.qnote",
        name: "2026-11-10",
        folder: "Diary/2026/202611",
        format: "qingji",
      }),
    ).toBeNull();
  });

  it("parses monthly Diary sections by level-1 date headings", () => {
    const raw = [
      "# 2026-11-02",
      "",
      "下午整理资料",
      "- [ ] 归档",
      "",
      "# 2026-11-01",
      "",
      "早晨散步",
      "```md",
      "# 2026-11-09",
      "```",
    ].join("\n");

    const sections = parseMonthlyDiarySections(raw);
    expect(sections.map((s) => s.dateKey)).toEqual([
      "2026-11-02",
      "2026-11-01",
    ]);
    expect(sections[0].content).toContain("- [ ] 归档");
    expect(sections[1].content).toContain("# 2026-11-09");
  });

  it("inserts missing days chronologically and appends tasks without duplicates", () => {
    const first = ensureMonthlyDiaryDay("", "2026-11-20", {
      appendTask: true,
    });
    expect(first.changed).toBe(true);
    expect(first.content).toBe("# 2026-11-20\n\n- [ ] \n");

    const inserted = ensureMonthlyDiaryDay(
      "# 2026-11-05\n\n- [ ] 早任务\n\n# 2026-11-20\n\n- [ ] \n",
      "2026-11-10",
    );
    expect(inserted.content.indexOf("# 2026-11-05")).toBeLessThan(
      inserted.content.indexOf("# 2026-11-10"),
    );
    expect(inserted.content.indexOf("# 2026-11-10")).toBeLessThan(
      inserted.content.indexOf("# 2026-11-20"),
    );

    const withTask = ensureMonthlyDiaryDay(
      "# 2026-11-10\n\n整理资料\n",
      "2026-11-10",
      { appendTask: true },
    );
    expect(withTask.content).toBe(
      "# 2026-11-10\n\n整理资料\n\n- [ ] \n",
    );

    const noDuplicate = ensureMonthlyDiaryDay(
      "# 2026-11-10\n\n- [ ] \n",
      "2026-11-10",
      { appendTask: true },
    );
    expect(noDuplicate.changed).toBe(false);
    expect(noDuplicate.content).toBe("# 2026-11-10\n\n- [ ] \n");

    const untouched = ensureMonthlyDiaryDay(
      "# 2026-11-10\n\n正文\n",
      "2026-11-10",
    );
    expect(untouched.changed).toBe(false);

    const migrated = ensureMonthlyDiaryDay("", "2026-11-10", {
      body: "旧内容\n- [x] 旧任务",
      appendTask: true,
    });
    expect(migrated.content).toBe(
      "# 2026-11-10\n\n旧内容\n- [x] 旧任务\n\n- [ ] \n",
    );
  });

  it("groups monthly Diary tasks by day while keeping global indices", () => {
    const note: Note = {
      path: "Diary/2026/2026-11.md",
      name: "2026-11",
      folder: "Diary/2026",
      format: "md",
    };
    const raw = [
      "# 2026-11-01",
      "- [ ] 第一天",
      "- [x] 已完成",
      "# 2026-11-02",
      "- [ ] 第二天",
    ].join("\n");

    const grouped = extractMonthlyDiarySectionTasks(note, raw);
    expect(grouped["2026-11-01"].map((t) => t.text)).toEqual([
      "第一天",
      "已完成",
    ]);
    expect(grouped["2026-11-02"][0].index).toBe(2);
    expect(grouped["2026-11-02"][0].note.path).toBe(note.path);
  });

  it("toggles tasks losslessly in both Markdown and .qnote documents", () => {
    const mdNote: Note = {
      path: "工作/计划.md",
      name: "计划",
      folder: "工作",
      format: "md",
    };
    const mdRaw = "# 标题\n- [ ] 第一项\n- [x] 第二项\n";
    const toggledMd = toggleTaskInContent(mdNote, mdRaw, 0);
    expect(toggledMd).toBe("# 标题\n- [x] 第一项\n- [x] 第二项\n");

    const qjNote: Note = {
      path: "生活/清单.qnote",
      name: "清单",
      folder: "生活",
      format: "qingji",
    };
    const qjRaw = encodeDocument({
      type: "doc",
      content: [
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "买咖啡豆" }] },
              ],
            },
          ],
        },
      ],
    });
    const toggledQj = toggleTaskInContent(qjNote, qjRaw, 0);
    expect(toggledQj).not.toBeNull();
    const after = extractNoteTasks(qjNote, toggledQj!);
    expect(after[0].checked).toBe(true);
  });

  it("解析任务内联标签并从展示文本中剥离", () => {
    const note: Note = {
      path: "工作/计划.md",
      name: "计划",
      folder: "工作",
      format: "md",
    };
    const md = ["- [ ] 整理设计稿 #设计 #本周", "- [x] 完成测试"].join("\n");
    const tasks = extractNoteTasks(note, md);
    expect(tasks[0]).toMatchObject({
      text: "整理设计稿",
      tags: ["设计", "本周"],
    });
    expect(tasks[1]).toMatchObject({ text: "完成测试", tags: [] });
  });

  it("重写 Markdown 任务标签且保留其他任务不变", () => {
    const note: Note = {
      path: "工作/计划.md",
      name: "计划",
      folder: "工作",
      format: "md",
    };
    const md = ["- [ ] 整理设计稿 #旧标签", "- [ ] 另一个任务"].join("\n");
    const updated = setTaskTagsInContent(note, md, 0, ["设计", "本周"]);
    expect(updated).toContain("- [ ] 整理设计稿 #设计 #本周");
    expect(updated).toContain("- [ ] 另一个任务");
    expect(extractNoteTasks(note, updated!)[0].tags).toEqual(["设计", "本周"]);
  });

  it("重写 .qnote 任务标签且保留正文其余内容", () => {
    const note: Note = {
      path: "生活/清单.qnote",
      name: "清单",
      folder: "生活",
      format: "qingji",
    };
    const raw = encodeDocument({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "今日待办" }] },
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "买咖啡豆 #旧" }],
                },
              ],
            },
          ],
        },
      ],
    });
    const updated = setTaskTagsInContent(note, raw, 0, ["生活"]);
    expect(updated).not.toBeNull();
    const tasks = extractNoteTasks(note, updated!);
    expect(tasks[0].text).toBe("买咖啡豆");
    expect(tasks[0].tags).toEqual(["生活"]);
    expect(updated).toContain("今日待办");
  });
});
