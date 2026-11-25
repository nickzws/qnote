export type Note = {
  path: string;
  name: string;
  folder: string;
  format: "md" | "qingji";
  modifiedMs?: number;
};
export type Data = { content: string; revision: string };
export type SaveState =
  "已保存" | "等待保存" | "正在保存" | "正在导出" | "保存失败";
