export type Note = {
  path: string;
  name: string;
  folder: string;
  format: "md" | "qingji" | "pdf" | "html";
  modifiedMs?: number;
};

export function isAttachmentFormat(
  format: Note["format"],
): format is "pdf" | "html" {
  return format === "pdf" || format === "html";
}

export function isAttachmentNote(
  note: Note | null | undefined,
): note is Note & { format: "pdf" | "html" } {
  return Boolean(note && isAttachmentFormat(note.format));
}

export type Data = { content: string; revision: string };
export type SaveState =
  "已保存" | "等待保存" | "正在保存" | "正在导出" | "保存失败";
