import type { JSONContent } from "@tiptap/core";
import { decodeDocument, encodeDocument } from "./model";
import { listNotes, readNote } from "./storage";
import { MAX_GLOBAL_TAGS, normalizeTagName } from "./tags";
import type { Note } from "./types";

export type LibraryTaskItem = {
  id: string;
  index: number;
  note: Note;
  text: string;
  checked: boolean;
  /** 任务行尾的内联 #标签（展示时已从 text 中剥离） */
  tags: string[];
};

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

/** Extracts task items from both .qnote JSON documents and standard .md files. */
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
            const taskIndex = idx++;
            tasks.push({
              id: `${note.path}#task-${taskIndex}`,
              index: taskIndex,
              note,
              text: parsed.text,
              checked,
              tags: parsed.tags,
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
      const taskIndex = idx++;
      tasks.push({
        id: `${note.path}#task-${taskIndex}`,
        index: taskIndex,
        note,
        text: parsed.text,
        checked: m[1].toLowerCase() === "x",
        tags: parsed.tags,
      });
    }
  }
  return tasks;
}

/** Toggles the N-th task item losslessly in either .qnote JSON or standard .md content. */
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
    lines[i] = m[1] + taskTextWithTags(m[2], tags);
    return lines.join(newline);
  }
  return null;
}

function setTaskTagsInQingji(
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
    return setTaskTagsInQingji(raw, targetIndex, clean);
  }
  return setTaskTagsInMarkdown(raw, targetIndex, clean);
}

const TASK_INDEX_TTL_MS = 30_000;
const taskIndexCache = new Map<
  string,
  { at: number; items: LibraryTaskItem[] }
>();

/** 标签变更后让任务索引缓存失效。 */
export function invalidateTaskIndex(root?: string) {
  if (!root) {
    taskIndexCache.clear();
    return;
  }
  for (const key of taskIndexCache.keys()) {
    if (key.endsWith(`:${root}`)) taskIndexCache.delete(key);
  }
}

async function mapWithLimit<T, R>(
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
 */
export async function loadLibraryTasks(
  android: boolean,
  root: string,
): Promise<LibraryTaskItem[]> {
  const cacheKey = `${android ? "android" : "desktop"}:${root}`;
  const cached = taskIndexCache.get(cacheKey);
  if (cached && Date.now() - cached.at < TASK_INDEX_TTL_MS) {
    return cached.items;
  }
  const notes = await listNotes(android, root);
  const groups = await mapWithLimit(notes, 6, async (note) => {
    try {
      const data = await readNote(android, root, note.path);
      return extractNoteTasks(note, data.content);
    } catch {
      return [] as LibraryTaskItem[];
    }
  });
  const items = groups.flat();
  taskIndexCache.set(cacheKey, { at: Date.now(), items });
  return items;
}

/** Formats a Date into Diary folder + filename following 1.0 spec: Diary/YYYY/YYYYMM/YYYY-MM-DD */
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
    yearDir: `Diary/${y}`,
    monthDir: `${y}${m}`,
    folder: `Diary/${y}/${y}${m}`,
    name: dateKey,
    dateKey,
  };
}

/** Matches a Note to a YYYY-MM-DD date key if it is a Diary note. */
export function extractDailyNoteDateKey(note: Note): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})$/.exec(note.name);
  if (!m) return null;
  if (note.folder === "" || note.folder.startsWith("Diary")) {
    return m[1];
  }
  return null;
}

/** Formats a Date into a monthly Diary note: Diary/YYYY/YYYY-MM (Markdown). */
export function formatMonthlyDiaryTarget(date: Date): {
  yearDir: string;
  folder: string;
  name: string;
  monthKey: string;
  dateKey: string;
} {
  const y = String(date.getFullYear());
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return {
    yearDir: `Diary/${y}`,
    folder: `Diary/${y}`,
    name: `${y}-${m}`,
    monthKey: `${y}-${m}`,
    dateKey: `${y}-${m}-${d}`,
  };
}

/** Returns YYYY-MM when the note is a monthly Diary Markdown file (Diary/YYYY/YYYY-MM.md). */
export function extractMonthlyDiaryMonthKey(note: Note): string | null {
  if (note.format !== "md") return null;
  const m = /^(\d{4})-(\d{2})$/.exec(note.name);
  if (!m) return null;
  if (note.folder !== `Diary/${m[1]}`) return null;
  return `${m[1]}-${m[2]}`;
}

export type MonthlyDiarySection = {
  dateKey: string;
  content: string;
};

const DATE_HEADING = /^#\s+(\d{4}-\d{2}-\d{2})\s*$/;

/** Splits a monthly Diary file into per-day sections by level-1 date headings. */
export function parseMonthlyDiarySections(raw: string): MonthlyDiarySection[] {
  const lines = raw.split(/\r?\n/);
  const sections: MonthlyDiarySection[] = [];
  let currentDate: string | null = null;
  let buffer: string[] = [];
  let inFence = false;

  const flush = () => {
    if (currentDate) {
      sections.push({ dateKey: currentDate, content: buffer.join("\n").trim() });
    }
    buffer = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }
    const match = !inFence ? DATE_HEADING.exec(trimmed) : null;
    if (match) {
      flush();
      currentDate = match[1];
      continue;
    }
    if (currentDate !== null) buffer.push(line);
  }
  flush();
  return sections;
}

/**
 * Ensures a day section exists in a monthly Diary file.
 * `body` seeds a newly inserted day (used when migrating a legacy daily note).
 * When `appendTask` is true, adds an empty `- [ ] ` item at the end of that day.
 */
export function ensureMonthlyDiaryDay(
  raw: string,
  dateKey: string,
  options: { appendTask?: boolean; body?: string } = {},
): { content: string; changed: boolean } {
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const isFence = (line: string) => /^(`{3,}|~{3,})/.test(line.trim());

  let headingIdx = -1;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (isFence(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      const match = DATE_HEADING.exec(lines[i].trim());
      if (match && match[1] === dateKey) {
        headingIdx = i;
        break;
      }
    }
  }

  if (headingIdx === -1) {
    let insertAt = lines.length;
    inFence = false;
    for (let i = 0; i < lines.length; i++) {
      if (isFence(lines[i])) {
        inFence = !inFence;
        continue;
      }
      if (!inFence) {
        const match = DATE_HEADING.exec(lines[i].trim());
        if (match && match[1] > dateKey) {
          insertAt = i;
          break;
        }
      }
    }

    const before = lines.slice(0, insertAt);
    while (before.length > 0 && before[before.length - 1].trim() === "") {
      before.pop();
    }
    const after = lines.slice(insertAt);
    while (after.length > 0 && after[0].trim() === "") {
      after.shift();
    }
    const block = [`# ${dateKey}`, ""];
    const bodyLines = options.body?.trim()
      ? options.body.trim().split(/\r?\n/)
      : [];
    if (bodyLines.length > 0) block.push(...bodyLines, "");
    if (options.appendTask) block.push("- [ ] ");
    const next = [...before];
    if (next.length > 0) next.push("");
    next.push(...block);
    if (after.length > 0) {
      next.push("", ...after);
    } else {
      next.push("");
    }
    return { content: next.join(newline), changed: true };
  }

  if (!options.appendTask) return { content: raw, changed: false };

  let sectionEnd = lines.length;
  inFence = false;
  for (let i = headingIdx + 1; i < lines.length; i++) {
    if (isFence(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && DATE_HEADING.test(lines[i].trim())) {
      sectionEnd = i;
      break;
    }
  }

  let lastContentIdx = -1;
  for (let i = sectionEnd - 1; i > headingIdx; i--) {
    if (lines[i].trim() !== "") {
      lastContentIdx = i;
      break;
    }
  }

  if (
    lastContentIdx !== -1 &&
    /^\s*[-*+]\s+\[\s*\]\s*$/.test(lines[lastContentIdx])
  ) {
    return { content: raw, changed: false };
  }

  const lastLine = lastContentIdx === -1 ? "" : lines[lastContentIdx];
  const needsBlank =
    lastLine !== "" &&
    !/^\s*(?:[-*+]|\d+\.)\s+/.test(lastLine) &&
    !/^\s*[#>]/.test(lastLine);
  const insertAt = lastContentIdx + 1;
  const insertion = needsBlank ? ["", "- [ ] "] : ["- [ ] "];
  const next = [
    ...lines.slice(0, insertAt),
    ...insertion,
    ...lines.slice(insertAt),
  ];
  return { content: next.join(newline), changed: true };
}

/**
 * Extracts Markdown tasks grouped by their level-1 date heading, preserving
 * global task indices so task toggling stays lossless.
 */
export function extractMonthlyDiarySectionTasks(
  note: Note,
  raw: string,
): Record<string, LibraryTaskItem[]> {
  const result: Record<string, LibraryTaskItem[]> = {};
  const lines = raw.split(/\r?\n/);
  let currentDate: string | null = null;
  let inFence = false;
  let idx = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const heading = DATE_HEADING.exec(trimmed);
    if (heading) {
      currentDate = heading[1];
      continue;
    }
    const task = /^(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+(.+)$/.exec(trimmed);
    if (!task) continue;
    const taskIndex = idx++;
    if (!currentDate) continue;
    const parsed = splitTaskTags(task[2].trim());
    if (!result[currentDate]) result[currentDate] = [];
    result[currentDate].push({
      id: `${note.path}#task-${taskIndex}`,
      index: taskIndex,
      note,
      text: parsed.text,
      checked: task[1].toLowerCase() === "x",
      tags: parsed.tags,
    });
  }

  return result;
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
