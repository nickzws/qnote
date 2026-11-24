import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Data, Note } from "./types";
export async function chooseLibrary(android: boolean): Promise<string | null> {
  if (android) {
    const result = await invoke<{ uri: string }>("plugin:notes-saf|pick");
    return result.uri || null;
  }
  const result = await open({ directory: true, multiple: false });
  return typeof result === "string" ? result : null;
}
export function listDirectory(android: boolean, root: string, folder: string) {
  return invoke<{ folders: string[]; notes: Note[] }>(
    android ? "plugin:notes-saf|list_directory" : "list_directory",
    { root, folder },
  );
}
export async function listNotes(
  android: boolean,
  root: string,
): Promise<Note[]> {
  if (android)
    return (
      await invoke<{ notes: Note[] }>("plugin:notes-saf|list_notes", { root })
    ).notes;
  return invoke<Note[]>("list_notes", { root });
}
export function readNote(android: boolean, root: string, path: string) {
  return invoke<Data>(android ? "plugin:notes-saf|read_note" : "read_note", {
    root,
    path,
  });
}
