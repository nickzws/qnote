import { getSchema, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import type { Schema } from "@tiptap/pm/model";
import type { FitWidth } from "./tableOperations";
import {
  polishDocument,
  type PolishCounts,
  type PolishRuleId,
} from "./documentPolish";
import { decodeDocument, encodeDocument } from "./model";
import { mapWithLimit } from "./libraryViews";
import { listNotes, readNote } from "./storage";
import type { Note } from "./types";
import { Highlight } from "./extensions/Highlight";
import { BlockStyle } from "./extensions/BlockStyle";
import { mathFormula } from "./extensions/MathFormula";
import { QNoteCodeBlock } from "./extensions/QNoteCodeBlock";
import { ToggleBlock } from "./extensions/ToggleBlock";
import { TodoProgressBar } from "./extensions/TodoProgressBar";
import { Callout } from "./Callout";
import { QABlock } from "./QABlock";
import { ImageGrid } from "./ImageGrid";
import { noteImage } from "./NoteImage";
import { pageCards } from "./PageCards";

/** 整库批量整理：只处理 QNote 格式（.qn），Markdown 笔记保持只读不动。 */

export type LibraryPolishCandidate = {
  note: Note;
  revision: string;
  original: string;
  next: string;
  counts: PolishCounts;
  total: number;
};

let cachedSchema: Schema | null = null;

/** 与编辑器一致的 QNote 节点集合，供批量扫描时解析文档结构。 */
function polishSchema(): Schema {
  if (!cachedSchema) {
    cachedSchema = getSchema([
      StarterKit.configure({
        link: { openOnClick: false },
        codeBlock: false,
      }),
      TextStyle,
      Color,
      Highlight,
      BlockStyle,
      QNoteCodeBlock,
      mathFormula(),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({
        table: { resizable: true, cellMinWidth: 60, handleWidth: 8 },
      }),
      Callout,
      QABlock,
      ToggleBlock,
      TodoProgressBar,
      ImageGrid,
      noteImage("", "", true),
      ...pageCards("", "", true, () => {}),
    ]);
  }
  return cachedSchema;
}

export async function scanLibraryPolish(
  root: string,
  options: {
    rules: PolishRuleId[];
    tableFit: FitWidth;
    availableWidth: number;
    excludePath?: string | null;
    onProgress?: (done: number, total: number) => void;
  },
): Promise<{
  candidates: LibraryPolishCandidate[];
  scanned: number;
  skipped: number;
  skippedDetails: { path: string; reason: string }[];
}> {
  const notes = await listNotes(false, root);
  const targets = notes.filter(
    (note) => note.format === "qingji" && note.path !== options.excludePath,
  );
  const schema = polishSchema();
  let done = 0;
  // 原来逐篇 await，1000 篇就是 1000 次串行 IPC。按结果下标收集，
  // 并发跑完仍保持与 targets 相同的顺序，候选列表顺序不变。
  const outcomes = await mapWithLimit(targets, 6, async (note) => {
    options.onProgress?.(done++, targets.length);
    try {
      const data = await readNote(false, root, note.path);
      const original = decodeDocument(data.content);
      const parsed = schema.nodeFromJSON(original.content);
      const result = polishDocument(parsed, schema, {
        rules: options.rules,
        tableFit: options.tableFit,
        availableWidth: options.availableWidth,
      });
      const total = Object.values(result.counts).reduce(
        (sum, value) => sum + (value || 0),
        0,
      );
      if (total === 0) return { candidate: null, failure: null };
      const next = encodeDocument(
        result.doc.toJSON() as JSONContent,
        original,
      );
      if (next === data.content) return { candidate: null, failure: null };
      return {
        candidate: {
          note,
          revision: data.revision,
          original: data.content,
          next,
          counts: result.counts,
          total,
        } as LibraryPolishCandidate,
        failure: null,
      };
    } catch (reason) {
      // 吞掉异常会让「格式升级后整库被跳过」无从发现，保留路径与原因。
      return {
        candidate: null,
        failure: {
          path: note.path,
          reason: reason instanceof Error ? reason.message : String(reason),
        },
      };
    }
  });
  const candidates = outcomes.flatMap((item) =>
    item.candidate ? [item.candidate] : [],
  );
  const failures = outcomes.flatMap((item) =>
    item.failure ? [item.failure] : [],
  );
  options.onProgress?.(targets.length, targets.length);
  return {
    candidates,
    scanned: targets.length,
    skipped: failures.length,
    skippedDetails: failures,
  };
}

export type DiffRow = {
  kind: "same" | "add" | "remove";
  text: string;
};

/** 轻量行级 diff：保留前后文，中间差异整段标记。 */
export function diffLines(before: string, after: string, context = 3): DiffRow[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const rows: DiffRow[] = [];
  const from = Math.max(0, start - context);
  for (let index = from; index < start; index++) {
    rows.push({ kind: "same", text: a[index] });
  }
  for (let index = start; index <= endA; index++) {
    rows.push({ kind: "remove", text: a[index] });
  }
  for (let index = start; index <= endB; index++) {
    rows.push({ kind: "add", text: b[index] });
  }
  const until = Math.min(a.length, endA + 1 + context);
  for (let index = endA + 1; index < until; index++) {
    rows.push({ kind: "same", text: a[index] });
  }
  return rows;
}
