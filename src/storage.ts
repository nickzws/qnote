import { recordDeletedNote } from "./syncTombstones";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import {
  isAndroidWebPreview,
  MOCK_ANDROID_ROOT,
  mockCreateDirectory,
  mockListDirectory,
  mockListNotes,
  mockReadNote,
  mockWriteNote,
} from "./android/mockStorage";
import type { Data, Note } from "./types";
import type { CreatedSubpageResult } from "./subpages";
import { isTaskLibraryPath } from "./taskDates";
import { isCalendarEventsPath } from "./calendarEventsStore";

// ===== 轻量安全内存缓存（LRU 笔记内容 + 短 TTL 目录/列表缓存，写入与同步时精确失效） =====
const NOTE_CACHE_LIMIT = 80;
const LIST_CACHE_TTL_MS = 2500;

const noteContentCache = new Map<string, Data>();
const dirListingCache = new Map<
  string,
  { at: number; value: { folders: string[]; notes: Note[] } }
>();
const notesListCache = new Map<string, { at: number; value: Note[] }>();

function noteCacheKey(root: string, path: string): string {
  return `${root}::${path}`;
}

export function primeNoteCache(root: string, path: string, data: Data): void {
  if (!root || !path) return;
  const key = noteCacheKey(root, path);
  if (noteContentCache.has(key)) noteContentCache.delete(key);
  noteContentCache.set(key, data);
  if (noteContentCache.size > NOTE_CACHE_LIMIT) {
    const oldest = noteContentCache.keys().next().value;
    if (oldest !== undefined) noteContentCache.delete(oldest);
  }
}

export function invalidateNoteCache(root?: string, path?: string): void {
  if (!root) {
    noteContentCache.clear();
    return;
  }
  if (path) {
    noteContentCache.delete(noteCacheKey(root, path));
    return;
  }
  const prefix = `${root}::`;
  for (const key of Array.from(noteContentCache.keys())) {
    if (key.startsWith(prefix)) noteContentCache.delete(key);
  }
}

export function invalidateLibraryCache(root?: string): void {
  if (!root) {
    dirListingCache.clear();
    notesListCache.clear();
    return;
  }
  const prefix = `${root}::`;
  for (const key of Array.from(dirListingCache.keys())) {
    if (key.startsWith(prefix)) dirListingCache.delete(key);
  }
  for (const key of Array.from(notesListCache.keys())) {
    if (key.startsWith(prefix)) notesListCache.delete(key);
  }
}

/** 任务库与日历日程同步文件默认不出现在文件树、搜索、标签与统计里。 */
function withoutTaskLibrary(notes: Note[]): Note[] {
  return notes.filter(
    (note) =>
      !isTaskLibraryPath(note.path) &&
      !isTaskLibraryPath(note.folder) &&
      !isCalendarEventsPath(note.path),
  );
}
export function createSubpage(
  root: string,
  folder: string,
  title: string,
  content: string,
): Promise<CreatedSubpageResult> {
  return invoke<CreatedSubpageResult>("create_subpage", {
    root,
    folder,
    title,
    content,
  }).then((res) => {
    invalidateLibraryCache(root);
    return res;
  });
}
export async function chooseLibrary(android: boolean): Promise<string | null> {
  if (isAndroidWebPreview()) return MOCK_ANDROID_ROOT;
  if (android) {
    const result = await invoke<{ uri: string }>("plugin:notes-saf|pick");
    return result.uri || null;
  }
  const result = await open({ directory: true, multiple: false });
  return typeof result === "string" ? result : null;
}
export function listDirectory(
  android: boolean,
  root: string,
  folder: string,
  options: { force?: boolean } = {},
) {
  const cacheKey = `${root}::${android ? "a" : "d"}::${folder}`;
  const cached = options.force ? undefined : dirListingCache.get(cacheKey);
  if (cached && Date.now() - cached.at < LIST_CACHE_TTL_MS) {
    return Promise.resolve({
      folders: [...cached.value.folders],
      notes: [...cached.value.notes],
    });
  }
  const request = isAndroidWebPreview()
    ? mockListDirectory(folder)
    : invoke<{ folders: string[]; notes: Note[] }>(
        android ? "plugin:notes-saf|list_directory" : "list_directory",
        { root, folder },
      );
  return request.then((listing) => {
    const value = {
      folders: listing.folders.filter((item) => !isTaskLibraryPath(item)),
      notes: withoutTaskLibrary(listing.notes),
    };
    dirListingCache.set(cacheKey, { at: Date.now(), value });
    return value;
  });
}
export async function listNotes(
  android: boolean,
  root: string,
  options: { includeTaskFiles?: boolean } = {},
): Promise<Note[]> {
  const cacheKey = `${root}::${android ? "a" : "d"}::${options.includeTaskFiles ? "all" : "std"}`;
  const cached = notesListCache.get(cacheKey);
  if (cached && Date.now() - cached.at < LIST_CACHE_TTL_MS) {
    return [...cached.value];
  }
  let notes: Note[];
  if (isAndroidWebPreview()) {
    notes = await mockListNotes();
  } else if (android) {
    notes = (
      await invoke<{ notes: Note[] }>("plugin:notes-saf|list_notes", { root })
    ).notes;
  } else {
    notes = await invoke<Note[]>("list_notes", { root });
  }
  const result = options.includeTaskFiles ? notes : withoutTaskLibrary(notes);
  notesListCache.set(cacheKey, { at: Date.now(), value: result });
  return result;
}
export function readNote(
  android: boolean,
  root: string,
  path: string,
  options: { useCache?: boolean } = {},
) {
  const key = noteCacheKey(root, path);
  if (options.useCache) {
    const cached = noteContentCache.get(key);
    if (cached) {
      noteContentCache.delete(key);
      noteContentCache.set(key, cached);
      return Promise.resolve(cached);
    }
  }
  const req = isAndroidWebPreview()
    ? mockReadNote(path)
    : invoke<Data>(android ? "plugin:notes-saf|read_note" : "read_note", {
        root,
        path,
      });
  return req.then((data) => {
    primeNoteCache(root, path, data);
    return data;
  });
}
export class NoteSaveConflictError extends Error {
  constructor(public readonly currentRevision: string) {
    super("REVISION_CONFLICT");
    this.name = "NoteSaveConflictError";
  }
}

export function isNoteSaveConflict(error: unknown): error is NoteSaveConflictError {
  return error instanceof NoteSaveConflictError;
}

export function writeAndroidNote(
  root: string,
  path: string,
  content: string,
  expectedRevision = "",
) {
  const req = isAndroidWebPreview()
    ? mockWriteNote(path, content)
    : invoke<{ path: string; revision: string }>(
        "plugin:notes-saf|write_note",
        { root, path, content, expectedRevision },
      ).catch((error) => {
        const text = typeof error === "string" ? error : String(error ?? "");
        const match = /REVISION_CONFLICT\|([^\s"']+)/.exec(text);
        if (match) throw new NoteSaveConflictError(match[1]);
        throw error;
      });
  return req.then((res) => {
    // 只有底层确认写入成功后才更新缓存，避免“缓存里是新内容、磁盘上还是旧内容”
    primeNoteCache(root, path, { content, revision: res.revision });
    invalidateLibraryCache(root);
    return res;
  });
}
export function createAndroidDirectory(
  root: string,
  folder: string,
  name: string,
) {
  const req = isAndroidWebPreview()
    ? mockCreateDirectory(folder, name)
    : invoke<{ path: string }>("plugin:notes-saf|create_directory", {
        root,
        folder,
        name,
      });
  return req.then((res) => {
    invalidateLibraryCache(root);
    return res;
  });
}
export function deleteAndroidNote(
  root: string,
  path: string,
  options?: { recordTombstone?: boolean },
) {
  const req = isAndroidWebPreview()
    ? Promise.resolve({ deleted: true })
    : invoke<{ deleted: boolean }>("plugin:notes-saf|delete_note", {
        root,
        path,
      });
  return req.then((res) => {
    invalidateNoteCache(root, path);
    invalidateLibraryCache(root);
    // 登记删除墓碑：下次同步把云端那份也删掉（同步引擎自己删本地时传 false，避免自我循环）
    if (options?.recordTombstone !== false) recordDeletedNote(root, path);
    return res;
  });
}

export function deleteAndroidDirectory(
  root: string,
  folder: string,
): Promise<{ deleted: boolean; deletedPaths: string[] }> {
  const req = isAndroidWebPreview()
    ? Promise.resolve({ deleted: true, deletedPaths: [] as string[] })
    : invoke<{ deleted: boolean; deletedPaths?: string[] }>(
        "plugin:notes-saf|delete_directory",
        { root, folder },
      );
  return req.then((res) => {
    const deletedPaths = Array.isArray(res?.deletedPaths) ? res.deletedPaths : [];
    invalidateNoteCache(root);
    invalidateLibraryCache(root);
    for (const p of deletedPaths) {
      recordDeletedNote(root, p);
    }
    return { deleted: Boolean(res?.deleted), deletedPaths };
  });
}

export async function pickAndroidMarkdownFiles(): Promise<
  Array<{ name: string; content: string }>
> {
  if (isAndroidWebPreview()) {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".md,.markdown,.txt";
      input.multiple = true;
      input.onchange = async () => {
        const list = Array.from(input.files || []);
        const out: Array<{ name: string; content: string }> = [];
        for (const f of list.slice(0, 30)) {
          out.push({ name: f.name, content: await f.text() });
        }
        resolve(out);
      };
      input.click();
    });
  }
  const res = await invoke<{ files?: Array<{ name: string; content: string }> }>(
    "plugin:notes-saf|pick_markdown_files",
  );
  return Array.isArray(res?.files) ? res.files : [];
}

export type NoteSnapshot = {
  id: string;
  createdAtMs: number;
  bytes: number;
};

export function listNoteSnapshots(root: string, path: string) {
  return invoke<NoteSnapshot[]>("list_note_snapshots", { root, path });
}

export function readNoteSnapshot(root: string, path: string, id: string) {
  return invoke<string>("read_note_snapshot", { root, path, id });
}

export function recordNoteSnapshot(root: string, path: string, content: string) {
  return invoke<boolean>("record_note_snapshot", { root, path, content });
}

export type NoteHistoryEntry = {
  id: string;
  createdAtMs: number;
  kind: "keyframe" | "delta";
  baseId?: string | null;
  trigger: "auto" | "manual" | "pre_qa" | "pre_sync" | "pre_restore" | "pre_ai" | string;
  label: string;
  pinned: boolean;
  sha256: string;
  wordCount: number;
  deltaChars: number;
  bytes: number;
};

export function listNoteHistory(root: string, path: string) {
  return invoke<NoteHistoryEntry[]>("list_note_history", { root, path });
}

export function readNoteHistoryVersion(root: string, path: string, id: string) {
  return invoke<string>("read_note_history_version", { root, path, id });
}

export function recordNoteHistoryVersion(
  root: string,
  path: string,
  content: string,
  trigger: string,
  label?: string,
) {
  return invoke<NoteHistoryEntry | null>("record_note_history_version", {
    root,
    path,
    content,
    trigger,
    label,
  });
}

export function deleteNoteHistoryVersion(root: string, path: string, id: string) {
  return invoke<boolean>("delete_note_history_version", { root, path, id });
}
