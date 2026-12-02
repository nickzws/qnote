import { extractNoteSummary, type DirectoryEntry } from "./folderDirectory";
import { readNote } from "./storage";
import type { Note } from "./types";

const SUMMARY_CACHE_LIMIT = 400;
const PIN_PREFIX = "qingji.dirPin.";

const summaryCache = new Map<
  string,
  { signature: number; entry: DirectoryEntry }
>();
const pendingReads = new Map<string, Promise<DirectoryEntry>>();

function cacheKey(root: string, note: Note): string {
  return `${root}::${note.path}`;
}

function noteSignature(note: Note): number {
  return typeof note.modifiedMs === "number" ? note.modifiedMs : -1;
}

function trimSummaryCache(): void {
  while (summaryCache.size > SUMMARY_CACHE_LIMIT) {
    const oldest = summaryCache.keys().next().value;
    if (oldest === undefined) return;
    summaryCache.delete(oldest);
  }
}

/** Returns a cached outline for the exact note revision, if one exists. */
export function getCachedDirectoryEntry(
  root: string,
  note: Note,
): DirectoryEntry | null {
  const cached = summaryCache.get(cacheKey(root, note));
  if (!cached || cached.signature !== noteSignature(note)) return null;
  return cached.entry;
}

/** Reads a note and extracts its outline, reusing the in-memory summary cache. */
export async function loadDirectoryEntry(
  android: boolean,
  root: string,
  note: Note,
): Promise<DirectoryEntry> {
  const key = cacheKey(root, note);
  const signature = noteSignature(note);
  const cached = summaryCache.get(key);
  if (cached && cached.signature === signature) return cached.entry;

  const pending = pendingReads.get(key);
  if (pending) return pending;

  const request = (async () => {
    try {
      const data = await readNote(android, root, note.path);
      const entry = extractNoteSummary(note, data.content);
      summaryCache.delete(key);
      summaryCache.set(key, { signature, entry });
      trimSummaryCache();
      return entry;
    } catch (error) {
      return {
        note,
        headings: [],
        qaItems: [],
        steps: [],
        error: error instanceof Error ? error.message : String(error),
      } satisfies DirectoryEntry;
    } finally {
      pendingReads.delete(key);
    }
  })();

  pendingReads.set(key, request);
  return request;
}

function pinStorageKey(root: string, folder: string): string {
  return `${PIN_PREFIX}${root}::${folder}`;
}

/** Returns the note path pinned as the default outline for this folder. */
export function readPinnedNotePath(root: string, folder: string): string | null {
  try {
    return localStorage.getItem(pinStorageKey(root, folder));
  } catch {
    return null;
  }
}

export function writePinnedNotePath(
  root: string,
  folder: string,
  path: string | null,
): void {
  try {
    if (path) {
      localStorage.setItem(pinStorageKey(root, folder), path);
    } else {
      localStorage.removeItem(pinStorageKey(root, folder));
    }
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}
