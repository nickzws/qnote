import { describe, expect, it } from "vitest";
import {
  appendDailyReportToQingjiDoc,
  appendEmptyTaskToQingjiDoc,
  appendTaskToMonthFile,
  buildDailyNoteTemplateDoc,
  buildMeetingNoteTemplateDoc,
  buildMonthGrid,
  deleteTaskInContent,
  extractDailyNoteDateKey,
  extractDailyNotePreview,
  extractNoteTasks,
  formatDailyNoteTarget,
  setTaskDatesInContent,
  setTaskTagsInContent,
  setTaskTextInContent,
  taskTextAt,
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

  it("extracts taskItem nodes from .qn JSON documents", () => {
    const note: Note = {
      path: "生活/清单.qn",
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

  it("formats 每日笔记/YYYY-MM-DD paths and matches date keys", () => {
    const target = formatDailyNoteTarget(new Date(2026, 10, 10));
    expect(target.folder).toBe("每日笔记");
    expect(target.name).toBe("2026-11-10");
    expect(target.dateKey).toBe("2026-11-10");

    expect(
      extractDailyNoteDateKey({
        path: "每日笔记/2026-11-10.qn",
        name: "2026-11-10",
        folder: "每日笔记",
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

  it("generates lightweight daily note and meeting note templates", () => {
    const daily = buildDailyNoteTemplateDoc();
    const raw = encodeDocument(daily);
    const preview = extractDailyNotePreview(raw, "qingji", 6);
    expect(preview.some((p) => p.kind === "heading" && p.text.includes("今日聚焦"))).toBe(true);
    expect(preview.some((p) => p.kind === "heading" && p.text.includes("记录与复盘"))).toBe(true);

    const meeting = buildMeetingNoteTemplateDoc({
      title: "产品设计评审",
      dateKey: "2026-11-26",
      timeRange: "10:00 - 11:00",
      location: "会议室 A",
    });
    const meetingRaw = encodeDocument(meeting);
    expect(meetingRaw).toContain("10:00 - 11:00");
    expect(meetingRaw).toContain("会议室 A");
    expect(meetingRaw).toContain("会议纪要");
  });

  it("appends tasks and daily report blocks to .qn daily notes without duplicates", () => {
    const initial = encodeDocument(buildDailyNoteTemplateDoc());
    // Already ends with an empty taskItem inside taskList -> no duplicate empty row
    const noDup = appendEmptyTaskToQingjiDoc(initial);
    expect(noDup.changed).toBe(false);

    const first = appendDailyReportToQingjiDoc(initial, [
      { heading: "当日随记汇总", items: ["开会聊排期", "整理评审反馈"] },
    ]);
    expect(first.changed).toBe(true);
    expect(first.content).toContain("开会聊排期");
    expect(first.content).toContain("整理评审反馈");

    // Merging the exact same items again is a no-op
    const second = appendDailyReportToQingjiDoc(first.content, [
      { heading: "当日随记汇总", items: ["开会聊排期"] },
    ]);
    expect(second.changed).toBe(false);
  });

  it("toggles tasks losslessly in both Markdown and .qn documents", () => {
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
      path: "生活/清单.qn",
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

  it("重写 .qn 任务标签且保留正文其余内容", () => {
    const note: Note = {
      path: "生活/清单.qn",
      name: "清单",
      folder: "生活",
      format: "qingji",
    };
    const raw = encodeDocument({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "今日任务" }] },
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
    expect(updated).toContain("今日任务");
  });
});

describe("任务日期持久化", () => {
  const note: Note = {
    path: "Tasks/2026-11.md",
    name: "2026-11",
    folder: "Tasks",
    format: "md",
  };

  it("从 Markdown 与 .qn 中读取开始/截止日期", () => {
    const [task] = extractNoteTasks(
      note,
      "- [ ] 提交复盘 @start 2026-11-27 @due 2026-11-30 #工作",
    );
    expect(task).toMatchObject({
      text: "提交复盘",
      startDate: "2026-11-27",
      dueDate: "2026-11-30",
      tags: ["工作"],
    });

    const qjNote: Note = {
      path: "清单.qn",
      name: "清单",
      folder: "",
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
              attrs: {
                checked: false,
                startDate: "2026-11-27",
                dueDate: "2026-11-30",
              },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "提交复盘" }],
                },
              ],
            },
          ],
        },
      ],
    });
    const [qjTask] = extractNoteTasks(qjNote, raw);
    expect(qjTask.startDate).toBe("2026-11-27");
    expect(qjTask.dueDate).toBe("2026-11-30");
  });

  it("更新 Markdown 任务日期并保留标签与缩进", () => {
    const raw = "  - [ ] 提交复盘 #工作\n- [ ] 另一个任务";
    const updated = setTaskDatesInContent(note, raw, 0, {
      startDate: "2026-11-27",
      dueDate: "2026-11-30",
    });
    expect(updated).toBe(
      "  - [ ] 提交复盘 #工作 @start 2026-11-27 @due 2026-11-30\n- [ ] 另一个任务",
    );
    const cleared = setTaskDatesInContent(note, updated!, 0, {
      startDate: null,
      dueDate: null,
    });
    expect(cleared).toBe("  - [ ] 提交复盘 #工作\n- [ ] 另一个任务");
  });

  it("更新 .qn 任务日期且不污染其他任务", () => {
    const qjNote: Note = {
      path: "清单.qn",
      name: "清单",
      folder: "",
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
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "第一项" }],
                },
              ],
            },
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "第二项" }],
                },
              ],
            },
          ],
        },
      ],
    });
    const updated = setTaskDatesInContent(qjNote, raw, 1, {
      startDate: null,
      dueDate: "2026-12-01",
    });
    expect(updated).not.toBeNull();
    const tasks = extractNoteTasks(qjNote, updated!);
    expect(tasks[0].dueDate).toBeNull();
    expect(tasks[0].text).toBe("第一项");
    expect(tasks[1].dueDate).toBe("2026-12-01");
  });

  it("改标签时保留日期记号", () => {
    const raw = "- [ ] 提交复盘 #旧 @due 2026-11-30";
    const updated = setTaskTagsInContent(note, raw, 0, ["工作"]);
    expect(updated).toContain("- [ ] 提交复盘 #工作 @due 2026-11-30");
  });

  it("重写与删除任务库任务行", () => {
    const raw = "# 2026-11\n\n- [ ] 提交复盘 @due 2026-11-30\n- [ ] 另一个";
    expect(setTaskTextInContent(note, raw, 0, "提交季度复盘")).toContain(
      "- [ ] 提交季度复盘 @due 2026-11-30",
    );
    expect(deleteTaskInContent(note, raw, 0)).toBe(
      "# 2026-11\n\n- [ ] 另一个",
    );
  });

  it("校验第 N 个任务文本，索引漂移时返回 null", () => {
    const raw = "- [ ] 第一项\n- [ ] 第二项";
    expect(taskTextAt(note, raw, 1)).toBe("第二项");
    expect(taskTextAt(note, raw, 5)).toBeNull();
  });

  it("追加到按月任务文件并补月份标题", () => {
    expect(appendTaskToMonthFile("", "2026-11", "整理素材")).toBe(
      "# 2026-11\n\n- [ ] 整理素材\n",
    );
    expect(appendTaskToMonthFile("# 2026-11\n", "2026-11", "整理素材")).toBe(
      "# 2026-11\n\n- [ ] 整理素材\n",
    );
    expect(
      appendTaskToMonthFile("# 2026-11\n\n- [ ] 旧任务\n", "2026-11", "新任务"),
    ).toBe("# 2026-11\n\n- [ ] 旧任务\n- [ ] 新任务\n");
  });
});
