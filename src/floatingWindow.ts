import { invoke, isTauri } from "@tauri-apps/api/core";
import { LogicalPosition } from "@tauri-apps/api/dpi";
import { emit } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Note } from "./types";

export type SecondaryOpenMode = "split" | "floating";

const SECONDARY_OPEN_MODE_KEY = "qingji.secondary-open-mode";

export const FLOATING_NOTE_SAVED_EVENT = "qingji://note-saved";
export const FLOATING_DOCK_EVENT = "qingji://dock-note";

export type NoteSavedPayload = {
  root: string;
  path: string;
  revision: string;
  sourceWindow: string;
};

export type DockNotePayload = {
  root: string;
  note: Note;
};

export function loadSecondaryOpenMode(): SecondaryOpenMode {
  try {
    const raw = localStorage.getItem(SECONDARY_OPEN_MODE_KEY);
    return raw === "floating" ? "floating" : "split";
  } catch {
    return "split";
  }
}

export function saveSecondaryOpenMode(mode: SecondaryOpenMode): void {
  try {
    localStorage.setItem(SECONDARY_OPEN_MODE_KEY, mode);
  } catch {
    // Ignore storage errors in restricted environments
  }
}

/**
 * Decides whether a secondary/split-open action should open in the right split pane
 * or pop out into an independent floating window:
 * - When user prefers "floating", always open a floating window.
 * - When user prefers "split", open in right split if empty (or reloading the same right note);
 *   if two panes are already occupied and user opens a 3rd note, auto-float it.
 */
export function resolveSecondaryOpenAction(
  mode: SecondaryOpenMode,
  hasRightPane: boolean,
  targetPath: string,
  currentRightPath?: string | null,
): SecondaryOpenMode {
  if (mode === "floating") return "floating";
  if (hasRightPane && currentRightPath && currentRightPath !== targetPath) {
    return "floating";
  }
  return "split";
}

/** Deterministic Tauri window label for a (root, notePath) pair (a-z0-9-_ only). */
export function floatingWindowLabel(root: string, notePath: string): string {
  const input = `${root}::${notePath}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `float-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function buildFloatingWindowUrl(root: string, note: Note): string {
  const params = new URLSearchParams({
    floating: "1",
    root,
    path: note.path,
    name: note.name,
    folder: note.folder,
    format: note.format,
  });
  return `/?${params.toString()}`;
}

export function readFloatingWindowParams(
  search: string,
): { root: string; note: Note } | null {
  const params = new URLSearchParams(search);
  if (params.get("floating") !== "1") return null;
  const root = params.get("root") || "";
  const path = params.get("path") || "";
  if (!root || !path) return null;
  const name = params.get("name") || path.split("/").pop() || path;
  const folder = params.get("folder") || "";
  const rawFormat = params.get("format");
  const format: Note["format"] = rawFormat === "md" ? "md" : "qingji";
  return {
    root,
    note: { path, name, folder, format },
  };
}

function inTauriRuntime(): boolean {
  try {
    return typeof isTauri === "function" && isTauri();
  } catch {
    return false;
  }
}

export function currentWindowLabel(): string {
  if (!inTauriRuntime()) return "web";
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

/**
 * 关闭当前窗口。优先走 Rust 侧命令——前端的 window.close() 一旦缺少对应
 * capability 会静默 reject，表现为「点叉、⌘W、收回主窗口全都关不掉」。
 */
export async function closeCurrentWindow(): Promise<void> {
  if (!inTauriRuntime()) {
    window.close();
    return;
  }
  try {
    await invoke("close_current_window");
    return;
  } catch {
    // 命令不可用时退回前端 API
  }
  try {
    await getCurrentWindow().destroy();
    return;
  } catch {
    // fallback to close
  }
  try {
    await getCurrentWindow().close();
  } catch {
    window.close();
  }
}

/** 主窗口是否仍然存在（用于判断「收回主窗口」是直接关闭还是唤起主窗口）。 */
export async function hasMainWindow(): Promise<boolean> {
  if (!inTauriRuntime()) return false;
  try {
    const main = await WebviewWindow.getByLabel("main");
    return Boolean(main);
  } catch {
    return false;
  }
}

export async function emitNoteSaved(
  root: string,
  path: string,
  revision: string,
): Promise<void> {
  if (!inTauriRuntime()) return;
  try {
    const payload: NoteSavedPayload = {
      root,
      path,
      revision,
      sourceWindow: currentWindowLabel(),
    };
    await emit(FLOATING_NOTE_SAVED_EVENT, payload);
  } catch {
    // Ignore cross-window event failures
  }
}

export async function emitDockNote(root: string, note: Note): Promise<void> {
  if (!inTauriRuntime()) return;
  try {
    const payload: DockNotePayload = { root, note };
    await emit(FLOATING_DOCK_EVENT, payload);
  } catch {
    // Ignore cross-window event failures
  }
}

/**
 * Opens a note in an independent floating window (Tauri WebviewWindow on desktop,
 * browser popup fallback in web preview). Re-focuses if already open.
 */
export async function openFloatingNoteWindow(
  root: string,
  note: Note,
): Promise<boolean> {
  const label = floatingWindowLabel(root, note.path);
  const url = buildFloatingWindowUrl(root, note);

  if (!inTauriRuntime()) {
    window.open(url, label, "width=760,height=680,noopener");
    return true;
  }

  try {
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
      await existing.unminimize().catch(() => {});
      await existing.show().catch(() => {});
      await existing.setFocus().catch(() => {});
      return true;
    }
  } catch {
    // Proceed to create a new window
  }

  return new Promise<boolean>((resolve) => {
    const win = new WebviewWindow(label, {
      url,
      title: note.name || "QNote",
      width: 760,
      height: 680,
      minWidth: 420,
      minHeight: 360,
      alwaysOnTop: true,
      titleBarStyle: "overlay",
      hiddenTitle: true,
      trafficLightPosition: new LogicalPosition(14, 15),
      center: true,
    });
    void win.once("tauri://created", () => resolve(true));
    void win.once("tauri://error", () => resolve(false));
  });
}
