import type { JSONContent } from "@tiptap/core";
import { decodeDocument, encodeDocument } from "./model";
import type { Note } from "./types";

export type LibraryTaskItem = {
  id: string;
  index: number;
  note: Note;
  text: string;
  checked: boolean;
};

function collectInlineText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectInlineText).join("");
}

/** Extracts task items from both .qingji JSON documents and standard .md files. */
export function extractNoteTasks(note: Note, raw: string): LibraryTaskItem[] {
  const tasks: LibraryTaskItem[] = [];
  if (note.format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      let idx = 0;
      const visit = (node: JSONContent) => {
        if (node.type === "taskItem") {
          const checked = Boolean(node.attrs?.checked);
          const text = collectInlineText(node).trim();
          if (text) {
            const taskIndex = idx++;
            tasks.push({
              id: `${note.path}#task-${taskIndex}`,
              index: taskIndex,
              note,
              text,
              checked,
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
      const taskIndex = idx++;
      tasks.push({
        id: `${note.path}#task-${taskIndex}`,
        index: taskIndex,
        note,
        text: m[2].trim(),
        checked: m[1].toLowerCase() === "x",
      });
    }
  }
  return tasks;
}

/** Toggles the N-th task item losslessly in either .qingji JSON or standard .md content. */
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
