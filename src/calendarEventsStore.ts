import { invoke, isTauri } from "@tauri-apps/api/core";
import { isAndroidWebPreview } from "./android/mockStorage";
import {
  invalidateLibraryCache,
  invalidateNoteCache,
  readNote,
  writeAndroidNote,
} from "./storage";
import type { RemoteEvent } from "./sync";
import { enqueueNoteSync } from "./syncStatus";

export const CALENDAR_EVENTS_PATH = "每日笔记/_calendar-events.qn";

export function isCalendarEventsPath(path: string): boolean {
  const norm = path.replace(/\\/g, "/").replace(/^\/+/, "");
  return (
    norm === "_calendar-events.qn" || norm.endsWith("/_calendar-events.qn")
  );
}

export type SyncedCalendarEventsDoc = {
  format: "qingji-calendar-events";
  version: 1;
  events: RemoteEvent[];
  deleted: Record<string, number>;
};

export function localEventsStorageKey(root: string): string {
  return `qingji.calendar-local-events.v1:${root || "default"}`;
}

export function loadLocalEventsCache(root: string): RemoteEvent[] {
  try {
    const raw = localStorage.getItem(localEventsStorageKey(root));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RemoteEvent[]) : [];
  } catch {
    return [];
  }
}

export function saveLocalEventsCache(
  root: string,
  events: RemoteEvent[],
): void {
  try {
    localStorage.setItem(localEventsStorageKey(root), JSON.stringify(events));
  } catch {
    // Ignore storage quota errors
  }
}

export function parseCalendarEventsDoc(raw: string): SyncedCalendarEventsDoc {
  try {
    const parsed = JSON.parse(raw) as Partial<SyncedCalendarEventsDoc>;
    const events = Array.isArray(parsed?.events)
      ? parsed.events.filter((ev): ev is RemoteEvent =>
          Boolean(ev && typeof ev.uid === "string" && ev.uid),
        )
      : [];
    const deleted: Record<string, number> = {};
    if (parsed?.deleted && typeof parsed.deleted === "object") {
      for (const [uid, ts] of Object.entries(parsed.deleted)) {
        if (uid && typeof ts === "number" && Number.isFinite(ts)) {
          deleted[uid] = ts;
        }
      }
    }
    return {
      format: "qingji-calendar-events",
      version: 1,
      events,
      deleted,
    };
  } catch {
    return {
      format: "qingji-calendar-events",
      version: 1,
      events: [],
      deleted: {},
    };
  }
}

export function serializeCalendarEventsDoc(
  doc: SyncedCalendarEventsDoc,
): string {
  const cleanEvents = [...doc.events].sort((a, b) =>
    (a.start || "").localeCompare(b.start || "") ||
    a.uid.localeCompare(b.uid),
  );
  return JSON.stringify(
    {
      format: "qingji-calendar-events",
      version: 1,
      events: cleanEvents,
      deleted: doc.deleted,
    } satisfies SyncedCalendarEventsDoc,
    null,
    2,
  );
}

export async function saveSyncedCalendarEvents(
  android: boolean,
  root: string,
  doc: SyncedCalendarEventsDoc,
): Promise<void> {
  saveLocalEventsCache(root, doc.events);
  if ((!isTauri() && !isAndroidWebPreview()) || !root) return;

  const content = serializeCalendarEventsDoc(doc);
  if (android) {
    await writeAndroidNote(root, CALENDAR_EVENTS_PATH, content);
  } else {
    await invoke<string>("write_sync_note", {
      root,
      path: CALENDAR_EVENTS_PATH,
      content,
    });
  }
  invalidateNoteCache(root, CALENDAR_EVENTS_PATH);
  invalidateLibraryCache(root);
  enqueueNoteSync(android, root, CALENDAR_EVENTS_PATH);
}

export async function loadSyncedCalendarEvents(
  android: boolean,
  root: string,
): Promise<SyncedCalendarEventsDoc> {
  const cachedEvents = loadLocalEventsCache(root);
  if ((!isTauri() && !isAndroidWebPreview()) || !root) {
    return {
      format: "qingji-calendar-events",
      version: 1,
      events: cachedEvents,
      deleted: {},
    };
  }

  try {
    const data = await readNote(android, root, CALENDAR_EVENTS_PATH);
    const doc = parseCalendarEventsDoc(data.content);
    const byUid = new Map<string, RemoteEvent>();
    for (const ev of doc.events) {
      if (!doc.deleted[ev.uid]) byUid.set(ev.uid, ev);
    }
    let mergedLegacy = false;
    for (const legacy of cachedEvents) {
      if (!legacy?.uid || doc.deleted[legacy.uid]) continue;
      if (!byUid.has(legacy.uid)) {
        byUid.set(legacy.uid, legacy);
        mergedLegacy = true;
      }
    }
    const nextDoc: SyncedCalendarEventsDoc = {
      format: "qingji-calendar-events",
      version: 1,
      events: Array.from(byUid.values()),
      deleted: doc.deleted,
    };
    saveLocalEventsCache(root, nextDoc.events);
    if (mergedLegacy) {
      void saveSyncedCalendarEvents(android, root, nextDoc).catch(() => {});
    }
    return nextDoc;
  } catch {
    const nextDoc: SyncedCalendarEventsDoc = {
      format: "qingji-calendar-events",
      version: 1,
      events: cachedEvents,
      deleted: {},
    };
    if (cachedEvents.length > 0) {
      await saveSyncedCalendarEvents(android, root, nextDoc).catch(() => {});
    }
    return nextDoc;
  }
}
