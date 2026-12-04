import { invoke } from "@tauri-apps/api/core";
import { encodeMarkdownAsQNoteDocument } from "./qaDropbox";
import { isSuijiPath } from "./suiji";
import { isTaskLibraryPath } from "./taskDates";
import { noteNameFromFilename } from "./model";
import {
  deleteAndroidNote,
  invalidateLibraryCache,
  invalidateNoteCache,
  readNote,
  writeAndroidNote,
} from "./storage";
import { renameNoteMeta } from "./tags";
import type { Data, Note } from "./types";

/** 判断一条笔记是否为可自动升级为唯一 `.qn` 格式的用户 Markdown 笔记。 */
export function canAutoConvertMdNote(note: Pick<Note, "path" | "format">): boolean {
  return (
    note.format === "md" &&
    !isSuijiPath(note.path) &&
    !isTaskLibraryPath(note.path)
  );
}

function buildNameCandidates(baseName: string): string[] {
  const clean = baseName.replace(/\.(?:md|markdown|txt|qn)$/i, "").trim() || "导入笔记";
  const out = [clean, `${clean} (QNote)`];
  for (let i = 2; i <= 20; i++) {
    out.push(`${clean} ${i}`);
  }
  return out;
}

/**
 * 将磁盘上的外部 `.md` 用户笔记无损转换为 QNote 唯一格式 `.qn`，并清理原 `.md` 文件。
 */
export async function convertMarkdownNoteToQNote({
  android,
  root,
  note,
  mdContent,
  mdRevision,
}: {
  android: boolean;
  root: string;
  note: Note;
  mdContent: string;
  mdRevision: string;
}): Promise<{ note: Note; data: Data }> {
  const qnContent = encodeMarkdownAsQNoteDocument(mdContent);
  const candidates = buildNameCandidates(note.name);

  if (!android) {
    let createdPath = "";
    let createdName = candidates[0];
    let lastError: unknown = null;
    for (const candidate of candidates) {
      try {
        createdPath = await invoke<string>("create_note", {
          root,
          folder: note.folder,
          name: candidate,
          format: "qingji",
        });
        createdName = candidate;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!createdPath) {
      throw lastError ?? new Error("无法创建 .qn 笔记");
    }
    const created = await invoke<Data>("read_note", { root, path: createdPath });
    const nextRevision = await invoke<string>("save_note", {
      root,
      path: createdPath,
      content: qnContent,
      expectedRevision: created.revision,
    });
    const nextName = noteNameFromFilename(createdPath.split("/").pop() || createdName);
    renameNoteMeta(root, note.path, createdPath, nextName);
    try {
      await invoke("trash_note", {
        root,
        path: note.path,
        expectedRevision: mdRevision,
      });
    } catch {
      /* 若原 .md 已被外部清理则忽略 */
    }
    invalidateNoteCache(root, note.path);
    invalidateLibraryCache(root);
    return {
      note: {
        path: createdPath,
        name: nextName,
        folder: note.folder,
        format: "qingji",
      },
      data: { content: qnContent, revision: nextRevision },
    };
  }

  const prefix = note.folder ? `${note.folder}/` : "";
  let targetPath = "";
  let targetName = candidates[0];
  for (const candidate of candidates) {
    const candidatePath = `${prefix}${candidate}.qn`;
    try {
      await readNote(true, root, candidatePath);
    } catch {
      targetPath = candidatePath;
      targetName = candidate;
      break;
    }
  }
  if (!targetPath) {
    targetName = `${candidates[0]}-${Date.now()}`;
    targetPath = `${prefix}${targetName}.qn`;
  }
  const saved = await writeAndroidNote(root, targetPath, qnContent);
  renameNoteMeta(root, note.path, targetPath, targetName);
  try {
    await deleteAndroidNote(root, note.path);
  } catch {
    /* 若原 .md 已被清理则忽略 */
  }
  return {
    note: {
      path: targetPath,
      name: targetName,
      folder: note.folder,
      format: "qingji",
    },
    data: { content: qnContent, revision: saved.revision },
  };
}

/**
 * 将从外部拖入 / 导入的一组 Markdown / 纯文本文件直接落盘为 `.qn` QNote 笔记。
 */
export async function importMarkdownFilesAsQNote({
  root,
  folder,
  files,
}: {
  root: string;
  folder: string;
  files: Array<{ name: string; text: string }>;
}): Promise<Array<{ note: Note; data: Data }>> {
  const imported: Array<{ note: Note; data: Data }> = [];
  for (const file of files) {
    const qnContent = encodeMarkdownAsQNoteDocument(file.text);
    const candidates = buildNameCandidates(file.name);
    let createdPath = "";
    let createdName = candidates[0];
    for (const candidate of candidates) {
      try {
        createdPath = await invoke<string>("create_note", {
          root,
          folder,
          name: candidate,
          format: "qingji",
        });
        createdName = candidate;
        break;
      } catch {
        /* 尝试下一个不重名标题 */
      }
    }
    if (!createdPath) continue;
    const created = await invoke<Data>("read_note", { root, path: createdPath });
    const nextRevision = await invoke<string>("save_note", {
      root,
      path: createdPath,
      content: qnContent,
      expectedRevision: created.revision,
    });
    imported.push({
      note: {
        path: createdPath,
        name: noteNameFromFilename(createdPath.split("/").pop() || createdName),
        folder,
        format: "qingji",
      },
      data: { content: qnContent, revision: nextRevision },
    });
  }
  if (imported.length > 0) {
    invalidateLibraryCache(root);
  }
  return imported;
}
