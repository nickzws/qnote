import { invoke } from "@tauri-apps/api/core";
import { buildDirectoryMarkdown, type DirectoryEntry } from "./folderDirectory";
import { loadDirectoryEntry } from "./folderDirectoryCache";
import { isSameDocumentContent } from "./model";
import { isOpenNoteDirty } from "./openNotesRegistry";
import { encodeMarkdownAsQNoteDocument } from "./qaDropbox";
import {
  invalidateLibraryCache,
  listNotes,
  primeNoteCache,
  readNote,
} from "./storage";
import type { Note } from "./types";

/** 自动生成的目录笔记名；手动「导出目录」产生的「目录 2」等也认作目录笔记，就地更新。 */
export const DIRECTORY_NOTE_NAME = "目录";

const DIRECTORY_NOTE_PATTERN = /^目录(?:\s\d+)?\.(?:qn|md)$/i;

/** buildDirectoryMarkdown 写在正文里的固定标记：用来判断同名笔记是不是我们生成的 */
const DIRECTORY_NOTE_MARKER = "由 QNote 按文件夹内容生成";

/** 是否是本文件夹的目录笔记（用于把它从目录内容里排除，避免自己列自己）。 */
export function isDirectoryNotePath(path: string): boolean {
  const filename = path.split("/").pop() ?? "";
  return DIRECTORY_NOTE_PATTERN.test(filename);
}

export function isDirectoryNote(note: Note): boolean {
  return isDirectoryNotePath(note.path);
}

/**
 * 按文件夹当前内容生成/更新一篇「目录」笔记（folder note）。
 *
 * - 只处理桌面端、只处理非根目录（根目录放一篇目录笔记意义不大，且容易误写整库）；
 * - 已存在「目录 / 目录 2」等笔记时就地更新，不会越建越多；
 * - 内容与磁盘一致时直接跳过，不产生无意义的写盘与同步；
 * - 目录笔记正在编辑器里编辑（有未落盘改动）时跳过，避免把人写的内容冲掉。
 */
export async function syncFolderDirectoryNote(options: {
  root: string;
  folder: string;
  android?: boolean;
  /** 复用调用方已经拿到的笔记列表，省一次 list_notes */
  notes?: Note[];
}): Promise<{ path: string; updated: boolean } | null> {
  const { root, folder, android = false, notes: providedNotes } = options;
  if (!root || android) return null;
  if (!folder.trim() || folder === "/") return null;

  const allNotes = providedNotes ?? (await listNotes(false, root));
  const folderNotes = allNotes.filter((note) => note.folder === folder);
  const existing = folderNotes.find(isDirectoryNote);
  const sourceNotes = folderNotes.filter((note) => !isDirectoryNote(note));
  if (sourceNotes.length === 0) return null;

  const entries: DirectoryEntry[] = [];
  for (const note of sourceNotes) {
    entries.push(await loadDirectoryEntry(false, root, note));
  }
  const title = folder.split("/").pop() || folder;
  const markdown = buildDirectoryMarkdown(title, entries);

  let path = existing?.path;
  if (!path) {
    path = await invoke<string>("create_note", {
      root,
      folder,
      name: DIRECTORY_NOTE_NAME,
      format: "qingji",
    });
    invalidateLibraryCache(root);
  }
  if (isOpenNoteDirty(root, path)) return { path, updated: false };

  const current = await readNote(false, root, path);
  // 同名但不是 QNote 生成的目录笔记（用户自己写的），不覆盖
  if (existing && !current.content.includes(DIRECTORY_NOTE_MARKER)) {
    return { path, updated: false };
  }
  const next = encodeMarkdownAsQNoteDocument(markdown);
  if (isSameDocumentContent(current.content, next)) {
    return { path, updated: false };
  }
  const revision = await invoke<string>("save_note", {
    root,
    path,
    content: next,
    expectedRevision: current.revision,
  });
  primeNoteCache(root, path, { content: next, revision });
  invalidateLibraryCache(root);
  return { path, updated: true };
}
