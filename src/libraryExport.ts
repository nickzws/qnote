import { invoke } from "@tauri-apps/api/core";
import { exportContentFor, exportPathFor } from "./markdownExport";
import type { Data, Note } from "./types";

export type LibraryExportResult = {
  written: number;
  skipped: number;
  failed: number;
  assets: number;
  errors: string[];
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 整库导出为 Markdown 文件夹。
 * QNote 笔记转换为 .md，原本就是 Markdown 的笔记与附件按原结构复制；
 * 同名文件一律跳过，不覆盖导出目录里已有的内容。
 */
export async function exportLibraryAsMarkdown(
  root: string,
  destination: string,
  notes: Note[],
  onProgress?: (done: number, total: number, name: string) => void,
): Promise<LibraryExportResult> {
  const result: LibraryExportResult = {
    written: 0,
    skipped: 0,
    failed: 0,
    assets: 0,
    errors: [],
  };
  for (const [index, note] of notes.entries()) {
    onProgress?.(index, notes.length, note.name);
    try {
      const data = await invoke<Data>("read_note", {
        root,
        path: note.path,
      });
      const content = exportContentFor(note, data.content);
      const written = await invoke<boolean>("write_export_file", {
        destination,
        relative: exportPathFor(note),
        content,
      });
      if (written) result.written += 1;
      else result.skipped += 1;
    } catch (e) {
      result.failed += 1;
      if (result.errors.length < 5) {
        result.errors.push(`${note.path}：${errorText(e)}`);
      }
    }
  }
  onProgress?.(notes.length, notes.length, "");
  try {
    result.assets = await invoke<number>("copy_export_assets", {
      root,
      destination,
    });
  } catch (e) {
    result.failed += 1;
    if (result.errors.length < 5) result.errors.push(errorText(e));
  }
  return result;
}
