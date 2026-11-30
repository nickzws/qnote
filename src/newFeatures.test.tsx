// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Highlight } from "./extensions/Highlight";
import {
  TodoProgressBar,
  computeSectionTaskStats,
  countTasksForScope,
} from "./extensions/TodoProgressBar";
import {
  extractHighlightsFromAnswer,
  extractHighlightsFromDoc,
} from "./highlights";
import {
  MAX_SUIJI_TAGS,
  buildSuijiTimeline,
  composeSuijiContentWithTags,
  extractSuijiTags,
  formatSuijiDateHeading,
  getSuijiDayPath,
  parseSuijiMarkdown,
  removeTagFromContent,
  serializeSuijiDay,
  stripInlineSuijiTags,
  toggleSuijiTodoInEntry,
  validateSuijiTagBudget,
  type SuijiDayGroup,
} from "./suiji";
import {
  buildYearHeatmapMonths,
  collectVisibleCalendarDates,
  computeHeatmapLevel,
  formatHeatmapTooltip,
} from "./calendarHeatmap";
import {
  pushRecentPreset,
  type RecentFormatPreset,
} from "./components/SelectionToolbar";
import type { QAItem } from "./folderDirectory";
import { groupNotesByChapter } from "./components/HomePane";
import type { Note } from "./types";

function createTestEditor(content: Record<string, unknown>) {
  return new Editor({
    extensions: [
      StarterKit,
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      TodoProgressBar,
    ],
    content,
  });
}

describe("仅看高亮提取 (highlights)", () => {
  it("按章节分组提取文档中的荧光笔高亮并统计隐藏段落数", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "导语高亮句子",
              marks: [{ type: "highlight", attrs: { color: "#EBF4EB" } }],
            },
          ],
        },
        {
          type: "paragraph",
          content: [{ type: "text", text: "普通非高亮段落" }],
        },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "把平常的日子过好" }],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "前缀 " },
            {
              type: "text",
              text: "慢下来，也是一种向前。",
              marks: [{ type: "highlight", attrs: { color: "#FEF3C7" } }],
            },
          ],
        },
      ],
    });

    const result = extractHighlightsFromDoc(editor.state.doc);
    expect(result.totalCount).toBe(2);
    expect(result.hiddenParagraphCount).toBe(1);
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0].sectionTitle).toBe("导语");
    expect(result.groups[0].items[0].color).toBe("#EBF4EB");
    expect(result.groups[1].sectionTitle).toBe("把平常的日子过好");
    expect(result.groups[1].items[0].text).toBe("慢下来，也是一种向前。");
    expect(result.groups[1].items[0].color).toBe("#FEF3C7");
    editor.destroy();
  });

  it("行内代码打断高亮时仍合并为同一处摘录", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "评审结论" }],
        },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "测试全绿、零 ",
              marks: [{ type: "highlight", attrs: { color: "#FEF0C7" } }],
            },
            { type: "text", text: "TODO", marks: [{ type: "code" }] },
            {
              type: "text",
              text: "、自建评审流程，可讲的不是功能多少。",
              marks: [{ type: "highlight", attrs: { color: "#FEF0C7" } }],
            },
          ],
        },
      ],
    });

    const result = extractHighlightsFromDoc(editor.state.doc);
    expect(result.totalCount).toBe(1);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].items).toHaveLength(1);
    expect(result.groups[0].items[0].text).toBe(
      "测试全绿、零 TODO、自建评审流程，可讲的不是功能多少。",
    );
    editor.destroy();
  });

  it("支持从背诵答案的 Markdown ==高亮== 语法中提取高亮", () => {
    const item: QAItem = {
      id: "qa-1",
      notePath: "test.md",
      noteName: "测试笔记",
      question: "测试问题",
      answer: "## 章节一\n普通段落\n这是 ==核心结论== 内容\n## 章节二\n另一段普通文字",
      answerFormat: "md",
      answerHeadings: [
        { level: 2, text: "章节一" },
        { level: 2, text: "章节二" },
      ],
    };
    const res = extractHighlightsFromAnswer(item);
    expect(res.totalCount).toBe(1);
    expect(res.hiddenParagraphCount).toBe(2);
    expect(res.groups[0].sectionTitle).toBe("章节一");
    expect(res.groups[0].items[0].text).toBe("核心结论");
  });
});

describe("待办进度条与章节微进度 (TodoProgressBar)", () => {
  it("准确统计全文与本节作用域的待办完成数", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "todoProgressBar",
          attrs: { title: "旅行准备总进度", scope: "document" },
        },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "行前准备" }],
        },
        {
          type: "todoProgressBar",
          attrs: { title: "本节进度", scope: "section" },
        },
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "护照" }] },
                {
                  type: "taskList",
                  content: [
                    {
                      type: "taskItem",
                      attrs: { checked: false },
                      content: [
                        {
                          type: "paragraph",
                          content: [{ type: "text", text: "护照照片" }],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "机票" }] },
              ],
            },
          ],
        },
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "行程预约" }],
        },
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                { type: "paragraph", content: [{ type: "text", text: "清水寺" }] },
              ],
            },
          ],
        },
      ],
    });

    const docStats = countTasksForScope(editor.state.doc, 0, "document");
    expect(docStats).toEqual({ done: 2, total: 3 });

    // Find the section progress bar position
    let sectionBarPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "todoProgressBar" && node.attrs.scope === "section") {
        sectionBarPos = pos;
      }
      return true;
    });
    expect(sectionBarPos).toBeGreaterThan(0);
    const secStats = countTasksForScope(editor.state.doc, sectionBarPos, "section");
    expect(secStats).toEqual({ done: 2, total: 2 });

    const outlineStats = computeSectionTaskStats(editor.state.doc);
    expect(outlineStats).toHaveLength(2);
    expect(outlineStats[0]).toMatchObject({
      headingTitle: "行前准备",
      done: 2,
      total: 2,
    });
    expect(outlineStats[1]).toMatchObject({
      headingTitle: "行程预约",
      done: 0,
      total: 1,
    });
    editor.destroy();
  });
});

describe("随记按天 Markdown 解析与序列化 (suiji)", () => {
  it("按天生成标准存储路径并解析/序列化条目、标签与待办", () => {
    const pathInfo = getSuijiDayPath("2026-11-24");
    expect(pathInfo.filePath).toBe("闪念/2026/2026-11/2026-11-24.md");

    const sampleMd = [
      "# 2026-11-24",
      "",
      "## 14:52",
      "随手记下此刻念头",
      "- [ ] 晚上在真机上测试手感",
      "#产品想法 #日常",
      "",
      "## 11:20",
      "> 克制不是少做功能，而是没有多余的压迫感。",
      "#阅读",
      "",
    ].join("\n");

    const entries = parseSuijiMarkdown(
      "2026-11-24",
      pathInfo.filePath,
      sampleMd,
    );
    expect(entries).toHaveLength(2);
    expect(entries[0].time).toBe("14:52");
    expect(entries[0].tags).toEqual(["产品想法", "日常"]);
    expect(entries[0].hasTodo).toBe(true);
    expect(entries[1].time).toBe("11:20");
    expect(entries[1].tags).toEqual(["阅读"]);

    const toggled = toggleSuijiTodoInEntry(entries[0].content, 0);
    expect(toggled).toContain("- [x] 晚上在真机上测试手感");

    const serialized = serializeSuijiDay("2026-11-24", entries);
    expect(serialized).toContain("# 2026-11-24");
    expect(serialized).toContain("## 14:52");
    expect(serialized).toContain("## 11:20");

    expect(extractSuijiTags("# 标题行\n正文 #灵感")).toEqual(["灵感"]);
    const heading = formatSuijiDateHeading("2026-11-24", new Date(2026, 10, 24));
    expect(heading.primary).toBe("今天");
  });

  it("严格约束全局标签不超过 10 个，并清理正文内联井号", () => {
    const tenTags = Array.from({ length: MAX_SUIJI_TAGS }, (_, i) => `标签${i + 1}`);
    // Reusing an existing tag is allowed
    const reuse = validateSuijiTagBudget(tenTags, ["标签1", "标签3"]);
    expect(reuse.ok).toBe(true);
    expect(reuse.overflow).toEqual([]);

    // Adding an 11th tag is blocked
    const overflow = validateSuijiTagBudget(tenTags, ["标签1", "第十一个"]);
    expect(overflow.ok).toBe(false);
    expect(overflow.overflow).toEqual(["第十一个"]);

    // Strip inline #tag cleanly for display without raw `#`
    expect(stripInlineSuijiTags("今天想到一个好主意 #产品想法 #日常")).toBe(
      "今天想到一个好主意",
    );
    expect(composeSuijiContentWithTags("记录一条想法", ["阅读", "灵感"])).toBe(
      "记录一条想法\n#阅读 #灵感",
    );
    expect(removeTagFromContent("正文\n#阅读 #灵感", "阅读")).toBe("正文\n#灵感");
  });

  it("按年-月-日构建时间线且自动跳过无随记的日期", () => {
    const days: SuijiDayGroup[] = [
      {
        date: "2026-11-24",
        fileName: "2026-11-24.md",
        filePath: "随记/2026/2026-11/2026-11-24.md",
        entries: [
          {
            id: "e1",
            date: "2026-11-24",
            time: "14:00",
            content: "第一条",
            tags: [],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2026/2026-11/2026-11-24.md",
          },
          {
            id: "e2",
            date: "2026-11-24",
            time: "09:00",
            content: "第二条",
            tags: [],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2026/2026-11/2026-11-24.md",
          },
        ],
      },
      {
        date: "2026-11-21",
        fileName: "2026-11-21.md",
        filePath: "随记/2026/2026-11/2026-11-21.md",
        entries: [], // Empty day must be omitted!
      },
      {
        date: "2025-12-30",
        fileName: "2025-12-30.md",
        filePath: "随记/2025/2025-12/2025-12-30.md",
        entries: [
          {
            id: "e3",
            date: "2025-12-30",
            time: "20:00",
            content: "去年随记",
            tags: [],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2025/2025-12/2025-12-30.md",
          },
        ],
      },
    ];

    const timeline = buildSuijiTimeline(days, new Date(2026, 10, 24));
    expect(timeline).toHaveLength(2);
    expect(timeline[0].label).toBe("2026年");
    expect(timeline[0].months[0].label).toBe("11月");
    expect(timeline[0].months[0].days).toHaveLength(1);
    expect(timeline[0].months[0].days[0]).toMatchObject({
      date: "2026-11-24",
      label: "24日",
      sublabel: "今天",
      count: 2,
    });
    expect(timeline[1].label).toBe("2025年");
    expect(timeline[1].months[0].days[0].date).toBe("2025-12-30");
  });
});

describe("日历热力图与活跃日期筛选 (calendarHeatmap)", () => {
  it("按月构建全年热力图，仅对有记录日期生成活跃等级与提示，且主列表只保留有内容日和今天", () => {
    const activityMap = {
      "2025-11-07": {
        dateKey: "2025-11-07",
        noteCount: 1,
        suijiCount: 2,
        taskCount: 1,
        scheduleCount: 0,
        totalCount: 4,
        level: computeHeatmapLevel(4),
      },
    };
    const months = buildYearHeatmapMonths(2025, activityMap);
    expect(months).toHaveLength(12);
    const nov = months[10];
    expect(nov.label).toBe("11月");
    expect(nov.activeDaysCount).toBe(1);
    const nov7 = nov.cells.find((c) => c?.dateKey === "2025-11-07");
    expect(nov7?.activity.level).toBe(3);
    expect(formatHeatmapTooltip("2025-11-07", nov7!.activity)).toBe(
      "2025年11月7日 · 1 篇笔记 · 2 条闪念 · 1 项任务",
    );

    const visible = collectVisibleCalendarDates(["2025-11-07"], "2026-11-24");
    expect(visible).toEqual(["2026-11-24", "2025-11-07"]);
  });

  it("选中文字工具栏仅保留最近使用的 3 种高亮/文字格式且自动去重置顶", () => {
    let list: RecentFormatPreset[] = [
      { kind: "highlight", value: "#FEF08A", label: "荧光黄高亮" },
      { kind: "highlight", value: "#EBF4EB", label: "鼠尾草绿高亮" },
      { kind: "highlight", value: "#EBF3FA", label: "雾蓝高亮" },
    ];
    list = pushRecentPreset(list, {
      kind: "text",
      value: "#DC2626",
      label: "朱红文字",
    });
    expect(list).toHaveLength(3);
    expect(list[0].label).toBe("朱红文字");
    expect(list[2].label).toBe("鼠尾草绿高亮");

    // Re-selecting an existing preset moves it to index 0 without duplicating
    list = pushRecentPreset(list, {
      kind: "highlight",
      value: "#EBF4EB",
      label: "鼠尾草绿高亮",
    });
    expect(list).toHaveLength(3);
    expect(list[0].label).toBe("鼠尾草绿高亮");
  });
});


describe("首页章节目录分组 (HomePane)", () => {
  it("按一级文件夹分组为章节卡片，并将根目录笔记排在最后", () => {
    const notes: Note[] = [
      { path: "生活/给生活留一点空白.qn", name: "给生活留一点空白", folder: "生活", format: "qingji" },
      { path: "工作/项目计划.qn", name: "项目计划", folder: "工作", format: "qingji" },
      { path: "生活/子目录/读书清单.md", name: "读书清单", folder: "生活/子目录", format: "md" },
      { path: "临时备忘.md", name: "临时备忘", folder: "", format: "md" },
    ];
    const chapters = groupNotesByChapter(notes, false);
    expect(chapters.map((c) => c.title)).toEqual(["工作", "生活", "根目录"]);
    expect(chapters[1].notes.map((n) => n.name)).toEqual([
      "读书清单",
      "给生活留一点空白",
    ]);
    expect(chapters[2].notes.map((n) => n.name)).toEqual(["临时备忘"]);
  });
});
