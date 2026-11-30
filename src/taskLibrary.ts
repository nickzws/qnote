import { invoke } from "@tauri-apps/api/core";
import {
  appendTaskToMonthFile,
  deleteTaskInContent,
  extractNoteTasks,
  invalidateTaskIndex,
  setTaskDatesInContent,
  setTaskTextInContent,
  taskTextAt,
  type LibraryTaskItem,
} from "./libraryViews";
import {
  createAndroidDirectory,
  readNote,
  writeAndroidNote,
} from "./storage";
import {
  TASK_FOLDER,
  formatTaskDates,
  formatTaskMonthTarget,
  type TaskDates,
} from "./taskDates";
import type { Note } from "./types";

const STALE_TASK_MESSAGE = "任务已在其他位置修改，请刷新后重试。";

function staleTaskError(): Error {
  return new Error(STALE_TASK_MESSAGE);
}

type TaskFileTarget = ReturnType<typeof formatTaskMonthTarget>;

/** 读取（必要时创建）按月任务文件。 */
async function readTaskMonthFile(
  android: boolean,
  root: string,
  target: TaskFileTarget,
): Promise<{ content: string; revision: string }> {
  if (android) {
    try {
      return await readNote(true, root, target.path);
    } catch {
      // 文件还不存在：先建目录，保存时再写入文件。
    }
    try {
      await createAndroidDirectory(root, "", TASK_FOLDER);
    } catch {
      // 目录已存在
    }
    return { content: "", revision: "" };
  }

  try {
    return await readNote(false, root, target.path);
  } catch {
    // 文件还不存在：创建目录与空文件后再读取。
  }
  try {
    await invoke("create_directory", { root, folder: "", name: TASK_FOLDER });
  } catch {
    // 目录已存在
  }
  try {
    await invoke<string>("create_note", {
      root,
      folder: TASK_FOLDER,
      name: target.name,
      format: "md",
    });
  } catch {
    // 文件已存在
  }
  return readNote(false, root, target.path);
}

async function saveTaskFile(
  android: boolean,
  root: string,
  path: string,
  content: string,
  revision: string,
): Promise<void> {
  if (android) {
    await writeAndroidNote(root, path, content);
    return;
  }
  await invoke<string>("save_note", {
    root,
    path,
    content,
    expectedRevision: revision,
  });
}

function ensureTaskUnchanged(item: LibraryTaskItem, content: string): void {
  const current = taskTextAt(item.note, content, item.index);
  if (current === null || current !== item.text) throw staleTaskError();
}

/** 在任务页新建任务，写入当月的 Tasks/YYYY-MM.md；可一并带上开始/截止日期。 */
export async function createTask(
  android: boolean,
  root: string,
  text: string,
  dates?: TaskDates,
): Promise<LibraryTaskItem> {
  const clean = text.trim();
  if (!clean) throw new Error("任务内容不能为空。");
  const target = formatTaskMonthTarget(new Date());
  const file = await readTaskMonthFile(android, root, target);
  const marker = dates ? formatTaskDates(dates) : "";
  const content = appendTaskToMonthFile(
    file.content,
    target.monthKey,
    `${clean}${marker}`,
  );
  await saveTaskFile(android, root, target.path, content, file.revision);
  invalidateTaskIndex(root);

  const note: Note = {
    path: target.path,
    name: target.name,
    folder: target.folder,
    format: "md",
  };
  const tasks = extractNoteTasks(note, content);
  const created = tasks[tasks.length - 1];
  if (!created) throw new Error("任务保存失败，请重试。");
  return { ...created, source: "tasklib" };
}

/** 更新任务日期；笔记与任务库任务都支持。 */
export async function updateTaskDates(
  android: boolean,
  root: string,
  item: LibraryTaskItem,
  dates: TaskDates,
): Promise<void> {
  const latest = await readNote(android, root, item.note.path);
  ensureTaskUnchanged(item, latest.content);
  const content = setTaskDatesInContent(
    item.note,
    latest.content,
    item.index,
    dates,
  );
  if (content === null) throw staleTaskError();
  await saveTaskFile(android, root, item.note.path, content, latest.revision);
  invalidateTaskIndex(root);
}

/** 修改任务库任务的文本；来源笔记的任务请回原笔记修改。 */
export async function updateTaskText(
  android: boolean,
  root: string,
  item: LibraryTaskItem,
  text: string,
): Promise<void> {
  if (item.source !== "tasklib") {
    throw new Error("来源笔记中的任务请回到原笔记修改。");
  }
  const clean = text.trim();
  if (!clean) throw new Error("任务内容不能为空。");
  const latest = await readNote(android, root, item.note.path);
  ensureTaskUnchanged(item, latest.content);
  const content = setTaskTextInContent(
    item.note,
    latest.content,
    item.index,
    clean,
  );
  if (content === null) throw staleTaskError();
  await saveTaskFile(android, root, item.note.path, content, latest.revision);
  invalidateTaskIndex(root);
}

/** 删除任务库任务；来源笔记的任务请回原笔记删除。 */
export async function deleteTask(
  android: boolean,
  root: string,
  item: LibraryTaskItem,
): Promise<void> {
  if (item.source !== "tasklib") {
    throw new Error("来源笔记中的任务请回到原笔记删除。");
  }
  const latest = await readNote(android, root, item.note.path);
  ensureTaskUnchanged(item, latest.content);
  const content = deleteTaskInContent(item.note, latest.content, item.index);
  if (content === null) throw staleTaskError();
  await saveTaskFile(android, root, item.note.path, content, latest.revision);
  invalidateTaskIndex(root);
}

/** 撤销删除时把任务追加回任务库，日期一并保留。 */
export async function restoreTask(
  android: boolean,
  root: string,
  item: LibraryTaskItem,
): Promise<LibraryTaskItem> {
  if (item.source !== "tasklib") {
    throw new Error("来源笔记中的任务请回到原笔记恢复。");
  }
  const target: TaskFileTarget = {
    folder: item.note.folder,
    name: item.note.name,
    path: item.note.path,
    monthKey: item.note.name,
  };
  const file = await readTaskMonthFile(android, root, target);
  const tagPart = item.tags.map((tag) => `#${tag}`).join(" ");
  const baseText = [item.text, tagPart].filter(Boolean).join(" ");
  const line = `${baseText}${
    item.startDate ? ` @start ${item.startDate}` : ""
  }${item.dueDate ? ` @due ${item.dueDate}` : ""}`;
  const content = appendTaskToMonthFile(file.content, target.monthKey, line);
  await saveTaskFile(android, root, target.path, content, file.revision);
  invalidateTaskIndex(root);

  const note: Note = {
    path: target.path,
    name: target.name,
    folder: target.folder,
    format: "md",
  };
  const tasks = extractNoteTasks(note, content);
  const created = tasks[tasks.length - 1];
  if (!created) throw new Error("任务恢复失败，请重试。");
  return { ...created, source: "tasklib" };
}
