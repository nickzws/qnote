// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import StarterKit from "@tiptap/starter-kit";
import { TaskItemDates, applyTaskDates } from "./extensions/TaskItemDates";
import { todayKey } from "./taskDates";

function createEditor(content: string) {
  return new Editor({
    extensions: [
      StarterKit,
      Markdown,
      TaskList,
      TaskItemDates.configure({ nested: true }),
    ],
    content,
    contentType: "markdown",
  });
}

function firstTask(editor: Editor): JSONContent | undefined {
  const json = editor.getJSON() as JSONContent;
  return json.content?.[0]?.content?.[0];
}

describe("TaskItemDates", () => {
  it("parses date markers into attrs and round-trips markdown", () => {
    const source = "- [ ] 提交复盘 @start 2026-11-27 @due 2026-11-30\n";
    const editor = createEditor(source);
    const task = firstTask(editor);
    expect(task?.attrs?.startDate).toBe("2026-11-27");
    expect(task?.attrs?.dueDate).toBe("2026-11-30");
    expect(task?.content?.[0]?.content?.[0]?.text).toBe("提交复盘");
    expect(editor.getMarkdown().trim()).toBe(source.trim());
    editor.destroy();
  });

  it("keeps inline marks when stripping date markers", () => {
    const source = "- [ ] **重点** 复盘 @due 2026-11-30\n";
    const editor = createEditor(source);
    const task = firstTask(editor);
    expect(task?.attrs?.dueDate).toBe("2026-11-30");
    expect(task?.content?.[0]?.content?.[0]?.marks?.[0]?.type).toBe("bold");
    expect(editor.getMarkdown().trim()).toBe(source.trim());
    editor.destroy();
  });

  it("leaves tasks without dates untouched", () => {
    const source = "- [ ] 普通任务\n";
    const editor = createEditor(source);
    expect(firstTask(editor)?.attrs?.startDate).toBeNull();
    expect(editor.getMarkdown().trim()).toBe(source.trim());
    editor.destroy();
  });

  it("applies dates to a task item in place", () => {
    const editor = createEditor("- [ ] 普通任务\n");
    let taskPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "taskItem" && taskPos < 0) taskPos = pos;
      return true;
    });
    expect(taskPos).toBeGreaterThan(0);
    expect(applyTaskDates(editor, taskPos, {
      startDate: "2026-11-27",
      dueDate: "2026-12-01",
    })).toBe(true);
    const json = editor.getJSON() as JSONContent;
    expect(json.content?.[0]?.content?.[0]?.attrs).toMatchObject({
      startDate: "2026-11-27",
      dueDate: "2026-12-01",
    });
    expect(editor.getMarkdown()).toContain(
      "@start 2026-11-27 @due 2026-12-01",
    );
    editor.destroy();
  });

  it("renders a date chip and marks overdue tasks", () => {
    const future = new Date();
    future.setDate(future.getDate() + 3);
    const past = new Date();
    past.setDate(past.getDate() - 2);
    const editor = createEditor(
      `- [ ] 未来任务 @due ${todayKey(future)}\n- [ ] 逾期任务 @due ${todayKey(past)}\n`,
    );
    const chips = editor.view.dom.querySelectorAll<HTMLButtonElement>(
      ".qj-task-date-chip",
    );
    expect(chips).toHaveLength(2);
    expect(chips[0].textContent).toContain("截止");
    expect(chips[1].classList.contains("is-overdue")).toBe(true);
    expect(chips[1].textContent).toContain("逾期 2 天");
    editor.destroy();
  });

  it("toggles checked state deterministically when clicking checkbox or label", () => {
    const editor = createEditor("1. qweqe\n\n- [ ] dsaddsadsa\n- [ ] sadsad\n");
    const firstLabel = editor.view.dom.querySelector<HTMLLabelElement>(
      'ul[data-type="taskList"] li > label',
    );
    const firstInput = firstLabel?.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    expect(firstLabel).not.toBeNull();
    expect(firstInput).not.toBeNull();
    expect(firstInput!.checked).toBe(false);

    firstInput!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    firstInput!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(firstInput!.checked).toBe(true);
    expect(editor.getMarkdown()).toContain("- [x] dsaddsadsa");

    firstLabel!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    firstLabel!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
    expect(firstInput!.checked).toBe(false);
    expect(editor.getMarkdown()).toContain("- [ ] dsaddsadsa");
    editor.destroy();
  });
});
