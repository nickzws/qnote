import type { JSONContent } from "@tiptap/core";
import { decodeDocument, encodeDocument } from "./model";
import { listNotes, readNote } from "./storage";
import { MAX_GLOBAL_TAGS, normalizeTagName } from "./tags";
import {
  formatTaskDates,
  isTaskLibraryNote,
  isValidTaskDate,
  parseTaskDates,
  type TaskDates,
} from "./taskDates";
import type { Note } from "./types";

export type LibraryTaskItem = {
  id: string;
  index: number;
  note: Note;
  text: string;
  checked: boolean;
  /** 任务行尾的内联 #标签（展示时已从 text 中剥离） */
  tags: string[];
  /** 任务开始日期（YYYY-MM-DD，可选 HH:mm） */
  startDate?: string | null;
  /** 任务截止日期（YYYY-MM-DD，可选 HH:mm） */
  dueDate?: string | null;
  /** 任务来源：普通笔记、日历日记，或任务库（Tasks/） */
  source?: "note" | "diary" | "tasklib";
  /** 日历日记任务所属日期（YYYY-MM-DD） */
  dateKey?: string;
};

/** 读取 taskItem attrs 里的日期，非法值一律视为未设置。 */
function readDateAttr(value: unknown): string | null {
  return typeof value === "string" && isValidTaskDate(value) ? value : null;
}

// 仅识别「行首或空白/中文标点后的 #标签」，避免误伤 Markdown 链接锚点（如 `(#anchor)`）
const INLINE_TAG_RE = /(^|[\s，。；、])#([^\s#`[\]()<>，。；、！？：:"']+)/g;

/** 拆出任务文本里的内联 #标签，返回干净文本与标签列表。 */
export function splitTaskTags(text: string): { text: string; tags: string[] } {
  const tags = new Set<string>();
  const clean = text
    .replace(INLINE_TAG_RE, (_match, prefix: string, tag: string) => {
      const name = normalizeTagName(tag);
      if (name) tags.add(name);
      return prefix;
    })
    .replace(/\s{2,}/g, " ")
    .trim();
  return { text: clean, tags: Array.from(tags) };
}

function taskTextWithTags(text: string, tags: string[]): string {
  const clean = splitTaskTags(text).text;
  const tagPart = tags.map((tag) => `#${tag}`).join(" ");
  return [clean, tagPart].filter(Boolean).join(" ");
}

function collectInlineText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectInlineText).join("");
}

/** Extracts task items from both .qn JSON documents and standard .md files. */
export function extractNoteTasks(note: Note, raw: string): LibraryTaskItem[] {
  const tasks: LibraryTaskItem[] = [];
  if (note.format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      let idx = 0;
      const visit = (node: JSONContent) => {
        if (node.type === "taskItem") {
          const checked = Boolean(node.attrs?.checked);
          const inline = collectInlineText(node).trim();
          if (inline) {
            const parsed = splitTaskTags(inline);
            const parsedDates = parseTaskDates(parsed.text);
            const taskIndex = idx++;
            tasks.push({
              id: `${note.path}#task-${taskIndex}`,
              index: taskIndex,
              note,
              text: parsedDates.text,
              checked,
              tags: parsed.tags,
              startDate:
                readDateAttr(node.attrs?.startDate) ?? parsedDates.startDate,
              dueDate: readDateAttr(node.attrs?.dueDate) ?? parsedDates.dueDate,
            });
          }
          return;
        }
        if (Array.isArray(node.content)) {
          for (const child of node.content) visit(child);
        }
      };
      visit(doc.content);
    } catch {
      return [];
    }
    return tasks;
  }

  // Standard Markdown task list: - [ ] / * [x] / 1. [ ]
  const lines = raw.split(/\r?\n/);
  let inFence = false;
  let idx = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (m) {
      const parsed = splitTaskTags(m[2].trim());
      const parsedDates = parseTaskDates(parsed.text);
      const taskIndex = idx++;
      tasks.push({
        id: `${note.path}#task-${taskIndex}`,
        index: taskIndex,
        note,
        text: parsedDates.text,
        checked: m[1].toLowerCase() === "x",
        tags: parsed.tags,
        startDate: parsedDates.startDate,
        dueDate: parsedDates.dueDate,
      });
    }
  }
  return tasks;
}

/** Toggles the N-th task item losslessly in either .qn JSON or standard .md content. */
export function toggleTaskInContent(
  note: Note,
  raw: string,
  targetIndex: number,
): string | null {
  if (note.format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      const cloned: JSONContent = JSON.parse(JSON.stringify(doc.content));
      let idx = 0;
      let toggled = false;
      const visit = (node: JSONContent) => {
        if (toggled) return;
        if (node.type === "taskItem") {
          const text = collectInlineText(node).trim();
          if (text) {
            if (idx === targetIndex) {
              node.attrs = {
                ...node.attrs,
                checked: !Boolean(node.attrs?.checked),
              };
              toggled = true;
              return;
            }
            idx++;
          }
          return;
        }
        if (Array.isArray(node.content)) {
          for (const child of node.content) visit(child);
        }
      };
      visit(cloned);
      if (!toggled) return null;
      return encodeDocument(cloned, doc);
    } catch {
      return null;
    }
  }

  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  let inFence = false;
  let idx = 0;
  let toggled = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+.+)$/.exec(lines[i]);
    if (m) {
      if (idx === targetIndex) {
        const nextMark = m[2].toLowerCase() === "x" ? " " : "x";
        lines[i] = `${m[1]}${nextMark}${m[3]}`;
        toggled = true;
        break;
      }
      idx++;
    }
  }
  return toggled ? lines.join(newline) : null;
}

type MarkdownTaskLine = {
  lineIndex: number;
  prefix: string;
  content: string;
};

/** 按文档顺序定位第 N 个非空 Markdown 任务行。 */
function findMarkdownTaskLine(
  raw: string,
  targetIndex: number,
): MarkdownTaskLine | null {
  const lines = raw.split(/\r?\n/);
  let inFence = false;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]\s+)(.+)$/.exec(lines[i]);
    if (!m) continue;
    if (idx === targetIndex) {
      return { lineIndex: i, prefix: m[1], content: m[2] };
    }
    idx++;
  }
  return null;
}

function visitQNoteTask(
  doc: JSONContent,
  targetIndex: number,
  visit: (node: JSONContent) => void,
): void {
  let idx = 0;
  let done = false;
  const walk = (node: JSONContent) => {
    if (done) return;
    if (node.type === "taskItem") {
      if (collectInlineText(node).trim()) {
        if (idx === targetIndex) {
          visit(node);
          done = true;
          return;
        }
        idx++;
      }
      return;
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  };
  walk(doc);
}

/** 读取第 N 个任务的展示文本（已剥离日期记号与内联标签）。 */
export function taskTextAt(
  note: Note,
  raw: string,
  targetIndex: number,
): string | null {
  if (note.format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      let result: string | null = null;
      visitQNoteTask(doc.content, targetIndex, (node) => {
        result = parseTaskDates(
          splitTaskTags(collectInlineText(node).trim()).text,
        ).text;
      });
      return result;
    } catch {
      return null;
    }
  }
  const line = findMarkdownTaskLine(raw, targetIndex);
  if (!line) return null;
  return parseTaskDates(splitTaskTags(line.content).text).text;
}

function normalizeTaskDates(dates: TaskDates): TaskDates {
  return {
    startDate:
      dates.startDate && isValidTaskDate(dates.startDate)
        ? dates.startDate
        : null,
    dueDate:
      dates.dueDate && isValidTaskDate(dates.dueDate) ? dates.dueDate : null,
  };
}

/** 更新第 N 个任务的开始/截止日期，支持 .qn 与 Markdown。 */
export function setTaskDatesInContent(
  note: Note,
  raw: string,
  targetIndex: number,
  dates: TaskDates,
): string | null {
  const clean = normalizeTaskDates(dates);
  if (note.format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      const cloned: JSONContent = JSON.parse(JSON.stringify(doc.content));
      let changed = false;
      visitQNoteTask(cloned, targetIndex, (node) => {
        const attrs = { ...(node.attrs || {}) };
        if (clean.startDate) attrs.startDate = clean.startDate;
        else delete attrs.startDate;
        if (clean.dueDate) attrs.dueDate = clean.dueDate;
        else delete attrs.dueDate;
        node.attrs = attrs;
        changed = true;
      });
      if (!changed) return null;
      return encodeDocument(cloned, doc);
    } catch {
      return null;
    }
  }

  const line = findMarkdownTaskLine(raw, targetIndex);
  if (!line) return null;
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const tagged = splitTaskTags(line.content);
  const parsedDates = parseTaskDates(tagged.text);
  const tagPart = tagged.tags.map((tag) => `#${tag}`).join(" ");
  const body = [parsedDates.text, tagPart].filter(Boolean).join(" ");
  lines[line.lineIndex] = line.prefix + body + formatTaskDates(clean);
  return lines.join(newline);
}

/** 重写第 N 个任务的展示文本，仅用于任务库的 Markdown 文件。 */
export function setTaskTextInContent(
  note: Note,
  raw: string,
  targetIndex: number,
  text: string,
): string | null {
  if (note.format !== "md") return null;
  const cleanText = text.trim();
  if (!cleanText) return null;
  const line = findMarkdownTaskLine(raw, targetIndex);
  if (!line) return null;
  const parsed = splitTaskTags(line.content);
  const parsedDates = parseTaskDates(parsed.text);
  const tagPart = parsed.tags.map((tag) => `#${tag}`).join(" ");
  const body = [cleanText, tagPart].filter(Boolean).join(" ");
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  lines[line.lineIndex] =
    line.prefix +
    body +
    formatTaskDates({
      startDate: parsedDates.startDate,
      dueDate: parsedDates.dueDate,
    });
  return lines.join(newline);
}

/** 删除第 N 个任务，仅用于任务库的 Markdown 文件。 */
export function deleteTaskInContent(
  note: Note,
  raw: string,
  targetIndex: number,
): string | null {
  if (note.format !== "md") return null;
  const line = findMarkdownTaskLine(raw, targetIndex);
  if (!line) return null;
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  lines.splice(line.lineIndex, 1);
  return lines.join(newline);
}

/** 在按月任务文件末尾追加一条任务；空文件自动补月份标题。 */
export function appendTaskToMonthFile(
  raw: string,
  monthKey: string,
  text: string,
): string {
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const line = `- [ ] ${text.trim()}`;
  if (!raw.trim()) {
    return `# ${monthKey}${newline}${newline}${line}${newline}`;
  }
  const body = raw.replace(/\s+$/, "");
  const needsBlank = /(^|\n)#{1,6}\s+[^\n]*$/.test(body);
  return `${body}${needsBlank ? newline + newline : newline}${line}${newline}`;
}

function normalizeTaskTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = normalizeTagName(raw);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
    if (result.length >= MAX_GLOBAL_TAGS) break;
  }
  return result;
}

function setTaskTagsInMarkdown(
  raw: string,
  targetIndex: number,
  tags: string[],
): string | null {
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  let inFence = false;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]\s+)(.+)$/.exec(lines[i]);
    if (!m) continue;
    if (idx++ !== targetIndex) continue;
    // 日期记号不属于正文，改标签时先剥离再原样附回，避免被吞掉。
    const parsedDates = parseTaskDates(splitTaskTags(m[2]).text);
    lines[i] =
      m[1] +
      taskTextWithTags(parsedDates.text, tags) +
      formatTaskDates({
        startDate: parsedDates.startDate,
        dueDate: parsedDates.dueDate,
      });
    return lines.join(newline);
  }
  return null;
}

function setTaskTagsInQNote(
  raw: string,
  targetIndex: number,
  tags: string[],
): string | null {
  try {
    const doc = decodeDocument(raw);
    const cloned: JSONContent = JSON.parse(JSON.stringify(doc.content));
    let idx = 0;
    const found: JSONContent[] = [];
    const visit = (node: JSONContent) => {
      if (found.length > 0) return;
      if (node.type === "taskItem") {
        if (collectInlineText(node).trim()) {
          if (idx === targetIndex) {
            found.push(node);
            return;
          }
          idx++;
        }
        return;
      }
      if (Array.isArray(node.content)) {
        for (const child of node.content) visit(child);
      }
    };
    visit(cloned);
    const target = found[0];
    if (!target) return null;

    // 先剥离所有文本节点里的旧标签
    const stripTags = (node: JSONContent) => {
      if (typeof node.text === "string") {
        node.text = splitTaskTags(node.text).text;
      }
      if (Array.isArray(node.content)) node.content.forEach(stripTags);
    };
    stripTags(target);

    // 把新标签追加到最后一个段落末尾，避免继承行内样式
    const paragraphs: JSONContent[] = [];
    const collectParagraph = (node: JSONContent) => {
      if (node.type === "paragraph") paragraphs.push(node);
      if (Array.isArray(node.content)) node.content.forEach(collectParagraph);
    };
    collectParagraph(target);
    const host: JSONContent = paragraphs[paragraphs.length - 1] || target;
    if (!Array.isArray(host.content)) host.content = [];
    const existingText = collectInlineText(host).trimEnd();
    if (tags.length > 0) {
      const needsSpace = existingText.length > 0;
      host.content.push({
        type: "text",
        text: `${needsSpace ? " " : ""}${tags.map((t) => `#${t}`).join(" ")}`,
      });
    }
    const encoded = encodeDocument(cloned, doc);
    return encoded;
  } catch {
    return null;
  }
}

/** 重写第 N 个任务的内联标签，保持正文其余内容不变。 */
export function setTaskTagsInContent(
  note: Note,
  raw: string,
  targetIndex: number,
  tags: string[],
): string | null {
  const clean = normalizeTaskTags(tags);
  if (note.format === "qingji") {
    return setTaskTagsInQNote(raw, targetIndex, clean);
  }
  return setTaskTagsInMarkdown(raw, targetIndex, clean);
}

const TASK_INDEX_TTL_MS = 30_000;
const taskIndexCache = new Map<
  string,
  { at: number; items: LibraryTaskItem[] }
>();
const taskIndexInFlight = new Map<string, Promise<LibraryTaskItem[]>>();
let taskIndexGeneration = 0;

/** 标签变更后让任务索引缓存失效。 */
export function invalidateTaskIndex(root?: string) {
  // 递增代数：失效前已启动的全库扫描完成后不得把旧结果写回缓存。
  taskIndexGeneration++;
  taskIndexInFlight.clear();
  if (!root) {
    taskIndexCache.clear();
    return;
  }
  for (const key of taskIndexCache.keys()) {
    if (key.endsWith(`:${root}`)) taskIndexCache.delete(key);
  }
}

export async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await fn(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

/**
 * 汇总整个笔记库的任务与标签。带 30 秒内存缓存与并发上限，
 * 避免统一标签视图反复全量读取笔记。
 * 日历 Diary 任务会带上 source/dateKey，供任务页单独分组。
 */
export function loadLibraryTasks(
  android: boolean,
  root: string,
): Promise<LibraryTaskItem[]> {
  const cacheKey = `${android ? "android" : "desktop"}:${root}`;
  const cached = taskIndexCache.get(cacheKey);
  if (cached && Date.now() - cached.at < TASK_INDEX_TTL_MS) {
    return Promise.resolve(cached.items);
  }
  // 标签页 / 任务页 / 侧栏会同时请求这份索引，共用同一个 in-flight
  // Promise，避免同一时刻发起三份独立的全库扫描。
  const inFlight = taskIndexInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const generation = taskIndexGeneration;
  const task = (async () => {
    const notes = await listNotes(android, root, { includeTaskFiles: true });
  const loaded = await mapWithLimit(notes, 6, async (note) => {
    try {
      const data = await readNote(android, root, note.path);
      return { note, content: data.content };
    } catch {
      return null;
    }
  });

  const items: LibraryTaskItem[] = [];

  for (const entry of loaded) {
    if (!entry) continue;
    if (isTaskLibraryNote(entry.note)) {
      for (const task of extractNoteTasks(entry.note, entry.content)) {
        items.push({ ...task, source: "tasklib" });
      }
      continue;
    }
    const dateKey = extractDailyNoteDateKey(entry.note);
    const tasks = extractNoteTasks(entry.note, entry.content);
    for (const task of tasks) {
      items.push(
        dateKey
          ? { ...task, source: "diary", dateKey }
          : { ...task, source: "note" },
      );
    }
  }

    // 扫描期间若发生过 invalidate，丢弃这份可能已过期的结果。
    if (generation === taskIndexGeneration) {
      taskIndexCache.set(cacheKey, { at: Date.now(), items });
    }
    return items;
  })();
  let pending: Promise<LibraryTaskItem[]> | undefined;
  pending = task.finally(() => {
    if (taskIndexInFlight.get(cacheKey) === pending) {
      taskIndexInFlight.delete(cacheKey);
    }
  });
  taskIndexInFlight.set(cacheKey, pending);
  return pending;
}

export const DAILY_NOTES_FOLDER = "每日笔记";
export const MEETING_NOTES_FOLDER = "会议笔记";
export const SHOW_DAILY_NOTES_IN_FILES_KEY = "qingji.show-daily-notes-in-files";

export function isDailyNotesPath(path: string): boolean {
  const clean = path.replace(/\\/g, "/").replace(/^\/+/, "");
  return (
    clean === DAILY_NOTES_FOLDER ||
    clean.startsWith(`${DAILY_NOTES_FOLDER}/`)
  );
}

export function loadShowDailyNotesInFiles(): boolean {
  try {
    return localStorage.getItem(SHOW_DAILY_NOTES_IN_FILES_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveShowDailyNotesInFiles(show: boolean): void {
  try {
    localStorage.setItem(SHOW_DAILY_NOTES_IN_FILES_KEY, show ? "true" : "false");
  } catch {
    // Ignore storage errors
  }
}

/** Formats a Date into Daily Note target: 每日笔记/YYYY-MM-DD.qn (one file per day). */
export function formatDailyNoteTarget(date: Date): {
  yearDir: string;
  monthDir: string;
  folder: string;
  name: string;
  dateKey: string;
} {
  const y = String(date.getFullYear());
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const dateKey = `${y}-${m}-${d}`;
  return {
    yearDir: DAILY_NOTES_FOLDER,
    monthDir: `${y}${m}`,
    folder: DAILY_NOTES_FOLDER,
    name: dateKey,
    dateKey,
  };
}

/** Matches a Note to a YYYY-MM-DD date key if it is a Daily Note (每日笔记/YYYY-MM-DD.qn). */
export function extractDailyNoteDateKey(note: Note): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})$/.exec(note.name);
  if (!m) return null;
  if (
    note.folder === "" ||
    note.folder === DAILY_NOTES_FOLDER ||
    note.folder.startsWith(`${DAILY_NOTES_FOLDER}/`) ||
    note.folder.startsWith("Diary")
  ) {
    return m[1];
  }
  return null;
}

/** 极简每日笔记默认模板：今日聚焦 Top 3 + 记录与复盘 */
export function buildDailyNoteTemplateDoc(): JSONContent {
  return {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "今日聚焦 · Top 3" }],
      },
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph" }],
          },
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph" }],
          },
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [{ type: "paragraph" }],
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "记录与复盘" }],
      },
      { type: "paragraph" },
    ],
  };
}

/** 从日程事件一键生成会议笔记的默认模板 */
export function buildMeetingNoteTemplateDoc(info: {
  title: string;
  dateKey: string;
  timeRange?: string;
  location?: string;
  description?: string;
}): JSONContent {
  const metaParts = [info.dateKey];
  if (info.timeRange) metaParts.push(info.timeRange);
  if (info.location) metaParts.push(info.location);
  const content: JSONContent[] = [
    {
      type: "paragraph",
      content: [
        {
          type: "text",
          marks: [{ type: "bold" }],
          text: "时间与地点：",
        },
        { type: "text", text: metaParts.join(" · ") },
      ],
    },
  ];
  if (info.description?.trim()) {
    content.push({
      type: "blockquote",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: info.description.trim() }],
        },
      ],
    });
  }
  content.push(
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "会议纪要" }],
    },
    { type: "paragraph" },
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "行动项" }],
    },
    {
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: false },
          content: [{ type: "paragraph" }],
        },
      ],
    },
  );
  return { type: "doc", content };
}

/** 给 .qn 每日笔记追加一条空待办（优先复用最后一个 taskList，否则新建） */
export function appendEmptyTaskToQNoteDoc(raw: string): {
  content: string;
  changed: boolean;
} {
  try {
    const doc = decodeDocument(raw);
    const cloned: JSONContent = JSON.parse(JSON.stringify(doc.content));
    const blocks = Array.isArray(cloned.content) ? cloned.content : [];
    const emptyItem: JSONContent = {
      type: "taskItem",
      attrs: { checked: false },
      content: [{ type: "paragraph" }],
    };
    const lastTaskListIdx = [...blocks]
      .reverse()
      .findIndex((b) => b.type === "taskList");
    if (lastTaskListIdx >= 0) {
      const target = blocks[blocks.length - 1 - lastTaskListIdx];
      const items = Array.isArray(target.content) ? target.content : [];
      const lastItem = items[items.length - 1];
      if (lastItem && collectInlineText(lastItem).trim() === "") {
        return { content: raw, changed: false };
      }
      target.content = [...items, emptyItem];
    } else {
      blocks.push({ type: "taskList", content: [emptyItem] });
    }
    cloned.content = blocks;
    return { content: encodeDocument(cloned, doc), changed: true };
  } catch {
    return { content: raw, changed: false };
  }
}

/** 把汇总出来的条目（如当日随记）追加到 .qn 每日笔记中，自动跳过重复条目 */
export function appendDailyReportToQNoteDoc(
  raw: string,
  blocks: DailyReportBlock[],
): { content: string; changed: boolean } {
  try {
    const doc = decodeDocument(raw);
    const cloned: JSONContent = JSON.parse(JSON.stringify(doc.content));
    const nodes = Array.isArray(cloned.content) ? cloned.content : [];
    const existingTexts = new Set<string>();
    const collectExisting = (n: JSONContent) => {
      if (n.type === "listItem" || n.type === "taskItem" || n.type === "paragraph") {
        const t = collectInlineText(n).trim();
        if (t) existingTexts.add(t);
      }
      n.content?.forEach(collectExisting);
    };
    nodes.forEach(collectExisting);

    let changed = false;
    for (const block of blocks) {
      const fresh = block.items
        .map((s) => s.trim())
        .filter((s) => s && !existingTexts.has(s));
      if (fresh.length === 0) continue;
      changed = true;
      fresh.forEach((s) => existingTexts.add(s));
      const listItems: JSONContent[] = fresh.map((text) => ({
        type: "listItem",
        content: [{ type: "paragraph", content: [{ type: "text", text }] }],
      }));
      const headingIdx = nodes.findIndex(
        (n) =>
          n.type === "heading" &&
          collectInlineText(n).trim() === block.heading.trim(),
      );
      if (headingIdx >= 0) {
        let insertAt = headingIdx + 1;
        while (insertAt < nodes.length && nodes[insertAt].type !== "heading") {
          insertAt++;
        }
        const prev = nodes[insertAt - 1];
        if (prev?.type === "bulletList" && Array.isArray(prev.content)) {
          prev.content = [...prev.content, ...listItems];
        } else {
          nodes.splice(insertAt, 0, { type: "bulletList", content: listItems });
        }
      } else {
        nodes.push(
          {
            type: "heading",
            attrs: { level: 2 },
            content: [{ type: "text", text: block.heading }],
          },
          { type: "bulletList", content: listItems },
        );
      }
    }
    if (!changed) return { content: raw, changed: false };
    cloned.content = nodes;
    return { content: encodeDocument(cloned, doc), changed: true };
  } catch {
    return { content: raw, changed: false };
  }
}

export type DailyNotePreviewLine =
  | { kind: "heading"; text: string }
  | { kind: "task"; text: string; checked: boolean }
  | { kind: "text"; text: string };

/** 提取每日笔记的前几行结构用于 Daily Hub 预览卡展示 */
export function extractDailyNotePreview(
  raw: string,
  format: "qingji" | "md",
  limit = 6,
): DailyNotePreviewLine[] {
  const out: DailyNotePreviewLine[] = [];
  if (format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      const visit = (node: JSONContent) => {
        if (out.length >= limit) return;
        if (node.type === "heading") {
          const text = collectInlineText(node).trim();
          if (text) out.push({ kind: "heading", text });
          return;
        }
        if (node.type === "taskItem") {
          const text = collectInlineText(node).trim();
          if (text) {
            out.push({
              kind: "task",
              text,
              checked: Boolean(node.attrs?.checked),
            });
          }
          return;
        }
        if (node.type === "paragraph") {
          const text = collectInlineText(node).trim();
          if (text) out.push({ kind: "text", text });
          return;
        }
        node.content?.forEach(visit);
      };
      doc.content.content?.forEach(visit);
    } catch {
      // Ignore parse failures
    }
    return out;
  }

  for (const line of raw.split(/\r?\n/)) {
    if (out.length >= limit) break;
    const trimmed = line.trim();
    if (!trimmed) continue;
    const h = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (h) {
      out.push({ kind: "heading", text: h[1].trim() });
      continue;
    }
    const t = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (t) {
      out.push({
        kind: "task",
        text: t[2].trim(),
        checked: t[1].toLowerCase() === "x",
      });
      continue;
    }
    out.push({ kind: "text", text: trimmed.replace(/^[-*+>]\s+/, "") });
  }
  return out;
}

const WEEKDAY_LABELS = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

/**
 * 每日笔记的轻量默认模板（一天一个独立 Markdown 文件）：
 * 仅包含日期标题与「今日待办 / 今日记录 / 小结」三个轻量区块。
 * 空任务行 `- [ ] ` 不会被任务索引误收（extractNoteTasks 要求后有正文）。
 */
export function buildDailyNoteTemplate(date: Date): string {
  const { dateKey } = formatDailyNoteTarget(date);
  const weekday = WEEKDAY_LABELS[date.getDay()] || "";
  return [
    `# ${dateKey} ${weekday}`.trim(),
    "",
    "## 今日任务",
    "- [ ] ",
    "",
    "## 今日记录",
    "- ",
    "",
    "## 小结",
    "",
  ].join("\n");
}

/**
 * 在每日笔记文件中追加一条待办任务（`- [ ] `）。
 * 若文件为空则初始化精简标题 + 今日待办；已有 `## 今日待办` 则追加在其末尾，
 * 避免重复插入连续空任务行。
 */
export function appendTaskToDailyNote(
  raw: string,
  date: Date,
): { content: string; changed: boolean } {
  const { dateKey } = formatDailyNoteTarget(date);
  const weekday = WEEKDAY_LABELS[date.getDay()] || "";
  if (!raw.trim()) {
    return {
      content: [`# ${dateKey} ${weekday}`.trim(), "", "## 今日任务", "- [ ] ", ""].join("\n"),
      changed: true,
    };
  }

  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);

  let todoHeadingIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === "## 今日任务") {
      todoHeadingIdx = i;
      break;
    }
  }

  if (todoHeadingIdx >= 0) {
    let sectionEnd = lines.length;
    for (let i = todoHeadingIdx + 1; i < lines.length; i++) {
      if (lines[i].trim().startsWith("#")) {
        sectionEnd = i;
        break;
      }
    }
    let lastContentIdx = todoHeadingIdx;
    for (let i = sectionEnd - 1; i > todoHeadingIdx; i--) {
      if (lines[i].trim() !== "") {
        lastContentIdx = i;
        break;
      }
    }
    if (
      lastContentIdx > todoHeadingIdx &&
      /^\s*[-*+]\s+\[\s*\]\s*$/.test(lines[lastContentIdx])
    ) {
      return { content: raw, changed: false };
    }
    lines.splice(lastContentIdx + 1, 0, "- [ ] ");
    return { content: lines.join(newline), changed: true };
  }

  let lastNonEmpty = lines.length - 1;
  while (lastNonEmpty >= 0 && lines[lastNonEmpty].trim() === "") {
    lastNonEmpty -= 1;
  }
  if (
    lastNonEmpty >= 0 &&
    /^\s*[-*+]\s+\[\s*\]\s*$/.test(lines[lastNonEmpty])
  ) {
    return { content: raw, changed: false };
  }
  const lastLine = lastNonEmpty >= 0 ? lines[lastNonEmpty] : "";
  const needsBlank =
    lastLine !== "" &&
    !/^\s*(?:[-*+]|\d+\.)\s+/.test(lastLine) &&
    !/^\s*[#>]/.test(lastLine);
  const insertion = needsBlank ? ["", "- [ ] "] : ["- [ ] "];
  lines.splice(lastNonEmpty + 1, 0, ...insertion);
  return { content: lines.join(newline), changed: true };
}

export type DailyReportBlock = {
  heading: string;
  items: string[];
};

const BULLET_PREFIX = /^[-*+]\s+/;

/**
 * 把汇总出来的条目并进当天的每日笔记文件。
 * 已有同名二级标题就追加在它下面，没有就在文件末尾新建一段；
 * 已有行一律不删除、不重排，重复条目自动跳过。
 */
export function mergeDailyReportIntoNote(
  raw: string,
  date: Date,
  blocks: DailyReportBlock[],
): { content: string; changed: boolean } {
  const base = raw.trim() ? raw : buildDailyNoteTemplate(date);
  const newline = base.includes("\r\n") ? "\r\n" : "\n";
  const lines = base.split(/\r?\n/);
  let changed = !raw.trim();

  for (const block of blocks) {
    const items = block.items.map((item) => item.trim()).filter(Boolean);
    if (items.length === 0) continue;

    const existing = new Set(
      lines
        .map((line) => line.trim())
        .filter((line) => BULLET_PREFIX.test(line))
        .map((line) =>
          line
            .replace(BULLET_PREFIX, "")
            .replace(/^\[[ xX]\]\s*/, "")
            .trim(),
        ),
    );
    const fresh = items.filter((item) => !existing.has(item));
    if (fresh.length === 0) continue;

    const heading = `## ${block.heading}`;
    let headingIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === heading) {
        headingIdx = i;
        break;
      }
    }

    if (headingIdx >= 0) {
      let lastContent = headingIdx;
      for (let i = headingIdx + 1; i < lines.length; i++) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith("#")) break;
        if (trimmed !== "") lastContent = i;
      }
      // 如果标题下面只有一个空占位 `- `，直接替换掉避免多出空列表项
      if (lastContent > headingIdx && lines[lastContent].trim() === "-") {
        lines.splice(
          lastContent,
          1,
          ...fresh.map((item) => `- ${item}`),
        );
      } else {
        lines.splice(
          lastContent + 1,
          0,
          ...fresh.map((item) => `- ${item}`),
        );
      }
    } else {
      let insertAt = lines.length;
      while (insertAt > 0 && lines[insertAt - 1].trim() === "") {
        insertAt -= 1;
      }
      lines.splice(
        insertAt,
        0,
        "",
        heading,
        ...fresh.map((item) => `- ${item}`),
      );
    }
    changed = true;
  }

  return { content: changed ? lines.join(newline) : raw, changed };
}

/** Builds a 6-row calendar grid (Monday-first) for the given year & 0-indexed month. */
export function buildMonthGrid(
  year: number,
  month: number,
): { date: Date; dateKey: string; inMonth: boolean }[] {
  const first = new Date(year, month, 1);
  // Monday = 0 ... Sunday = 6
  const startOffset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - startOffset);
  const cells: { date: Date; dateKey: string; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const { dateKey } = formatDailyNoteTarget(dt);
    cells.push({
      date: dt,
      dateKey,
      inMonth: dt.getMonth() === month,
    });
  }
  return cells;
}
