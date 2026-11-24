import { describe, expect, it } from "vitest";
import {
  buildMonthGrid,
  extractDailyNoteDateKey,
  extractNoteTasks,
  formatDailyNoteTarget,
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

  it("extracts taskItem nodes from .qingji JSON documents", () => {
    const note: Note = {
      path: "生活/清单.qingji",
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
        path: "Diary/2026/202611/2026-11-10.qingji",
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

  it("toggles tasks losslessly in both Markdown and .qingji documents", () => {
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
      path: "生活/清单.qingji",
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
});
