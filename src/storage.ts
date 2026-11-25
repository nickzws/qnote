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
export async function chooseLibrary(android: boolean): Promise<string | null> {
  if (isAndroidWebPreview()) return MOCK_ANDROID_ROOT;
  if (android) {
    const result = await invoke<{ uri: string }>("plugin:notes-saf|pick");
    return result.uri || null;
  }
  const result = await open({ directory: true, multiple: false });
  return typeof result === "string" ? result : null;
}
export function listDirectory(android: boolean, root: string, folder: string) {
  if (isAndroidWebPreview()) return mockListDirectory(folder);
  return invoke<{ folders: string[]; notes: Note[] }>(
    android ? "plugin:notes-saf|list_directory" : "list_directory",
    { root, folder },
  );
}
export async function listNotes(
  android: boolean,
  root: string,
): Promise<Note[]> {
  if (isAndroidWebPreview()) return mockListNotes();
  if (android)
    return (
      await invoke<{ notes: Note[] }>("plugin:notes-saf|list_notes", { root })
    ).notes;
  return invoke<Note[]>("list_notes", { root });
}
export function readNote(android: boolean, root: string, path: string) {
  if (isAndroidWebPreview()) return mockReadNote(path);
  return invoke<Data>(android ? "plugin:notes-saf|read_note" : "read_note", {
    root,
    path,
  });
}
export function writeAndroidNote(root: string, path: string, content: string) {
  if (isAndroidWebPreview()) return mockWriteNote(path, content);
  return invoke<{ path: string; revision: string }>(
    "plugin:notes-saf|write_note",
    { root, path, content },
  );
}
export function createAndroidDirectory(
  root: string,
  folder: string,
  name: string,
) {
  if (isAndroidWebPreview()) return mockCreateDirectory(folder, name);
  return invoke<{ path: string }>("plugin:notes-saf|create_directory", {
    root,
    folder,
    name,
  });
}
