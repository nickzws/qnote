// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { LibraryTaskItem } from "../libraryViews";
import { todayKey } from "../taskDates";

const mocked = vi.hoisted(() => ({
  tasks: [] as LibraryTaskItem[],
  createTask: vi.fn(),
}));

vi.mock("../libraryViews", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../libraryViews")>();
  return {
    ...actual,
    loadLibraryTasks: vi.fn(async () => mocked.tasks),
    invalidateTaskIndex: vi.fn(),
  };
});
vi.mock("../storage", () => ({
  readNote: vi.fn(async () => ({ content: "", revision: "r" })),
  writeAndroidNote: vi.fn(async () => ({ revision: "r" })),
}));
vi.mock("../taskLibrary", () => ({
  createTask: mocked.createTask,
  updateTaskDates: vi.fn(async () => {}),
  updateTaskText: vi.fn(async () => {}),
  deleteTask: vi.fn(async () => {}),
  restoreTask: vi.fn(async () => null),
}));

import { TasksAggregatePane } from "./TasksAggregatePane";

async function renderPane() {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <TasksAggregatePane
        root="/tmp/library"
        android={false}
        onOpenNote={() => {}}
      />,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40));
  });
  return { container, root };
}

const note = {
  path: "测试.md",
  name: "测试",
  folder: "",
  format: "md" as const,
};

it("全部任务已完成时不显示进度条，只显示空状态", async () => {
  mocked.tasks = [
    {
      id: "task-1",
      index: 0,
      note,
      text: "已经完成的任务",
      checked: true,
      tags: [],
    },
  ];
  const { container, root } = await renderPane();
  expect(container.querySelector(".qj-tasks-progress-card")).toBeNull();
  expect(container.textContent).toContain("没有未完成任务。");
  await act(async () => root.unmount());
  container.remove();
});

it("存在未完成任务时只显示未完成项，不显示已完成任务与进度条", async () => {
  mocked.tasks = [
    {
      id: "task-1",
      index: 0,
      note,
      text: "已经完成的任务",
      checked: true,
      tags: [],
    },
    {
      id: "task-2",
      index: 1,
      note,
      text: "还没完成的任务",
      checked: false,
      tags: [],
    },
  ];
  const { container, root } = await renderPane();
  expect(container.querySelector(".qj-tasks-progress-card")).toBeNull();
  expect(container.textContent).toContain("还没完成的任务");
  expect(container.textContent).not.toContain("已经完成的任务");
  expect(container.textContent).toContain("未完成 1");
  expect(container.querySelector(".qj-task-tag-add")).toBeNull();
  expect(container.querySelector(".qj-task-tags")).toBeNull();
  await act(async () => root.unmount());
  container.remove();
});

const taskNote = {
  path: "Tasks/2026-11.md",
  name: "2026-11",
  folder: "Tasks",
  format: "md" as const,
};

function dateKey(offset: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return todayKey(date);
}

it("按日期分组并显示逾期提示", async () => {
  mocked.tasks = [
    {
      id: "task-overdue",
      index: 0,
      note: taskNote,
      text: "逾期任务",
      checked: false,
      tags: [],
      source: "tasklib",
      dueDate: dateKey(-2),
    },
    {
      id: "task-today",
      index: 1,
      note: taskNote,
      text: "今天任务",
      checked: false,
      tags: [],
      source: "tasklib",
      dueDate: dateKey(0),
    },
    {
      id: "task-undated",
      index: 2,
      note: taskNote,
      text: "无日期任务",
      checked: false,
      tags: [],
      source: "tasklib",
    },
  ];
  const { container, root } = await renderPane();
  expect(container.textContent).toContain("已逾期");
  expect(container.textContent).toContain("今天");
  expect(container.textContent).toContain("无日期");
  expect(container.textContent).toContain("逾期 2 天");
  expect(container.querySelectorAll(".qj-task-row-delete")).toHaveLength(3);
  await act(async () => root.unmount());
  container.remove();
});

it("笔记来源的任务不显示删除按钮", async () => {
  mocked.tasks = [
    {
      id: "task-note",
      index: 0,
      note,
      text: "笔记任务",
      checked: false,
      tags: [],
    },
  ];
  const { container, root } = await renderPane();
  expect(container.textContent).toContain("笔记任务");
  expect(container.querySelector(".qj-task-row-delete")).toBeNull();
  await act(async () => root.unmount());
  container.remove();
});

it("在任务页新建任务并插入列表", async () => {
  mocked.tasks = [];
  const created: LibraryTaskItem = {
    id: "task-new",
    index: 0,
    note: taskNote,
    text: "新任务",
    checked: false,
    tags: [],
    source: "tasklib",
  };
  mocked.createTask.mockResolvedValueOnce(created);
  const { container, root } = await renderPane();
  const input = container.querySelector<HTMLInputElement>(
    ".qj-task-composer input",
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "新任务");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(mocked.createTask).toHaveBeenCalledWith(
    false,
    "/tmp/library",
    "新任务",
    { startDate: null, dueDate: null },
  );
  expect(container.textContent).toContain("新任务");
  await act(async () => root.unmount());
  container.remove();
});

it("日历入口可以给新任务预设截止日期", async () => {
  mocked.tasks = [];
  const today = todayKey();
  mocked.createTask.mockResolvedValueOnce({
    id: "task-dated",
    index: 0,
    note: taskNote,
    text: "带日期的任务",
    checked: false,
    tags: [],
    dueDate: today,
    source: "tasklib",
  });
  const { container, root } = await renderPane();

  const dateButton = container.querySelector<HTMLButtonElement>(
    ".qj-task-composer-date",
  )!;
  await act(async () => {
    dateButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const todayItem = Array.from(
    container.querySelectorAll<HTMLButtonElement>(".qj-task-date-quick button"),
  ).find((button) => button.textContent === "今天");
  expect(todayItem).toBeTruthy();
  await act(async () => {
    todayItem!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(container.querySelector(".qj-task-draft-date")?.textContent).toContain(
    "今天",
  );

  const input = container.querySelector<HTMLInputElement>(
    ".qj-task-composer input",
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "带日期的任务");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  expect(mocked.createTask).toHaveBeenCalledWith(
    false,
    "/tmp/library",
    "带日期的任务",
    { startDate: null, dueDate: today },
  );
  await act(async () => root.unmount());
  container.remove();
});
