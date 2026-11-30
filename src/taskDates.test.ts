import { describe, expect, it } from "vitest";
import {
  formatTaskDates,
  formatTaskMonthTarget,
  isTaskLibraryNote,
  isTaskLibraryPath,
  isValidDateKey,
  overdueDays,
  parseTaskDates,
  taskBucket,
  taskDateChip,
  todayKey,
} from "./taskDates";
import type { Note } from "./types";

describe("taskDates", () => {
  it("parses date markers in any order and strips them from text", () => {
    expect(parseTaskDates("提交复盘 @due 2026-11-30 @start 2026-11-27")).toEqual(
      {
        text: "提交复盘",
        startDate: "2026-11-27",
        dueDate: "2026-11-30",
      },
    );
    expect(parseTaskDates("整理素材   @start 2026-11-27   ")).toEqual({
      text: "整理素材",
      startDate: "2026-11-27",
      dueDate: null,
    });
    expect(parseTaskDates("对齐设计稿 @due 2026-12-05")).toEqual({
      text: "对齐设计稿",
      startDate: null,
      dueDate: "2026-12-05",
    });
  });

  it("keeps normal text dates untouched", () => {
    expect(parseTaskDates("2026-11-30 的会议记录")).toEqual({
      text: "2026-11-30 的会议记录",
      startDate: null,
      dueDate: null,
    });
    expect(parseTaskDates("复盘 @due 2026-13-40")).toEqual({
      text: "复盘 @due 2026-13-40",
      startDate: null,
      dueDate: null,
    });
  });

  it("formats markers in a fixed order", () => {
    expect(
      formatTaskDates({ startDate: "2026-11-27", dueDate: "2026-11-30" }),
    ).toBe(" @start 2026-11-27 @due 2026-11-30");
    expect(formatTaskDates({ startDate: null, dueDate: "2026-11-30" })).toBe(
      " @due 2026-11-30",
    );
    expect(formatTaskDates({ startDate: null, dueDate: null })).toBe("");
  });

  it("parses optional HH:mm time after the date", () => {
    expect(parseTaskDates("写周报 @due 2026-11-27 18:30")).toEqual({
      text: "写周报",
      startDate: null,
      dueDate: "2026-11-27 18:30",
    });
    expect(
      parseTaskDates("评审 @start 2026-11-27T09:00 @due 2026-11-27 10:15"),
    ).toEqual({
      text: "评审",
      startDate: "2026-11-27 09:00",
      dueDate: "2026-11-27 10:15",
    });
    expect(formatTaskDates({ startDate: null, dueDate: "2026-11-27 18:30" })).toBe(
      " @due 2026-11-27 18:30",
    );
    // 非法时刻原样留在正文里，不当作日期记号
    expect(parseTaskDates("复盘 @due 2026-11-27 25:00")).toEqual({
      text: "复盘 @due 2026-11-27 25:00",
      startDate: null,
      dueDate: null,
    });
  });

  it("treats dated times as the same day for buckets and chips", () => {
    const today = "2026-11-27";
    expect(
      taskBucket({ startDate: null, dueDate: "2026-11-27 18:30" }, today),
    ).toBe("today");
    expect(overdueDays("2026-11-26 23:00", today)).toBe(1);
    expect(
      taskDateChip({ startDate: null, dueDate: "2026-11-27 18:30" }, today),
    ).toEqual({ text: "今天 18:30", tone: "today" });
    expect(
      taskDateChip({ startDate: null, dueDate: "2026-11-30 09:00" }, today),
    ).toEqual({ text: "11/30 09:00 截止", tone: "normal" });
  });

  it("validates real calendar dates", () => {
    expect(isValidDateKey("2026-02-28")).toBe(true);
    expect(isValidDateKey("2026-02-29")).toBe(false);
    expect(isValidDateKey("2024-02-29")).toBe(true);
    expect(isValidDateKey("2026-00-10")).toBe(false);
  });

  it("calculates overdue days without counting the due day", () => {
    expect(overdueDays("2026-11-27", "2026-11-27")).toBe(0);
    expect(overdueDays("2026-11-26", "2026-11-27")).toBe(1);
    expect(overdueDays("2026-11-28", "2026-11-27")).toBe(0);
    expect(overdueDays(null, "2026-11-27")).toBe(0);
  });

  it("buckets tasks by date", () => {
    const today = "2026-11-27";
    expect(taskBucket({ startDate: null, dueDate: "2026-11-26" }, today)).toBe(
      "overdue",
    );
    expect(taskBucket({ startDate: null, dueDate: today }, today)).toBe("today");
    expect(taskBucket({ startDate: today, dueDate: "2026-12-01" }, today)).toBe(
      "today",
    );
    expect(
      taskBucket({ startDate: "2026-11-20", dueDate: "2026-12-01" }, today),
    ).toBe("active");
    expect(taskBucket({ startDate: "2026-11-30", dueDate: null }, today)).toBe(
      "planned",
    );
    expect(taskBucket({ startDate: null, dueDate: "2026-11-30" }, today)).toBe(
      "planned",
    );
    expect(taskBucket({ startDate: null, dueDate: null }, today)).toBe(
      "undated",
    );
    expect(
      taskBucket({ startDate: null, dueDate: null, dateKey: "2026-11-27" }, today),
    ).toBe("today");
  });

  it("builds readable date chips", () => {
    const today = "2026-11-27";
    expect(taskDateChip({ startDate: null, dueDate: "2026-11-25" }, today)).toEqual(
      { text: "逾期 2 天", tone: "overdue" },
    );
    expect(taskDateChip({ startDate: null, dueDate: today }, today)).toEqual({
      text: "今天截止",
      tone: "today",
    });
    expect(taskDateChip({ startDate: today, dueDate: null }, today)).toEqual({
      text: "今天开始",
      tone: "today",
    });
    expect(
      taskDateChip({ startDate: "2026-11-27", dueDate: "2026-11-30" }, today),
    ).toEqual({ text: "11/27 – 11/30", tone: "normal" });
    expect(taskDateChip({ startDate: null, dueDate: null }, today)).toBeNull();
  });

  it("targets monthly task files", () => {
    const target = formatTaskMonthTarget(new Date(2026, 10, 27));
    expect(target.folder).toBe("Tasks");
    expect(target.name).toBe("2026-11");
    expect(target.path).toBe("Tasks/2026-11.md");
    expect(todayKey(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("recognises task library paths", () => {
    const note: Note = {
      path: "Tasks/2026-11.md",
      name: "2026-11",
      folder: "Tasks",
      format: "md",
    };
    expect(isTaskLibraryPath("Tasks")).toBe(true);
    expect(isTaskLibraryPath("Tasks/2026-11.md")).toBe(true);
    expect(isTaskLibraryPath("笔记/Tasks.md")).toBe(false);
    expect(isTaskLibraryNote(note)).toBe(true);
  });
});
