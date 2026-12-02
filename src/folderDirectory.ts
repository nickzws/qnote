import type { JSONContent } from "@tiptap/core";
import { decodeDocument } from "./model";
import { normalizeStepTitle } from "./stepTitle";
import type { Note } from "./types";

export const DIALOG_FOLDER_NAME = "问答";

export function isDialogPath(path: string): boolean {
  const clean = path.replace(/^\/+/, "");
  return clean === DIALOG_FOLDER_NAME || clean.startsWith(`${DIALOG_FOLDER_NAME}/`);
}

export type HeadingItem = {
  level: 1 | 2 | 3;
  text: string;
};

export type QAItem = {
  id: string;
  notePath: string;
  noteName: string;
  question: string;
  answer: string;
  answerFormat: "md" | "qingji";
  answerContent?: JSONContent[];
  answerHeadings: HeadingItem[];
};

export type StepSummary = {
  title: string;
  /** 步骤正文的首段纯文本，用于目录页的一行预览 */
  body: string;
};

export type DirectoryEntry = {
  note: Note;
  headings: HeadingItem[];
  qaItems: QAItem[];
  /** 笔记里的「步骤」块，目录页与导出的目录笔记都会列出来 */
  steps: StepSummary[];
  error?: string;
};

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** Parses simple Chinese numerals (一 ~ 九百九十九) into integers. */
export function parseChineseNumeral(text: string): number | null {
  if (!text) return null;
  let total = 0;
  let current = 0;
  let sawAny = false;

  for (const ch of text) {
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch];
      sawAny = true;
    } else if (ch === "十") {
      total += (current || 1) * 10;
      current = 0;
      sawAny = true;
    } else if (ch === "百") {
      total += (current || 1) * 100;
      current = 0;
      sawAny = true;
    } else {
      return null;
    }
  }
  total += current;
  return sawAny ? total : null;
}

type SortToken = { kind: "num"; value: number } | { kind: "str"; value: string };

function tokenizeNatural(input: string): SortToken[] {
  const tokens: SortToken[] = [];
  const regex = /(\d+)|([零〇一二两三四五六七八九十百]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "str", value: input.slice(lastIndex, match.index) });
    }
    if (match[1] !== undefined) {
      tokens.push({ kind: "num", value: Number.parseInt(match[1], 10) });
    } else if (match[2] !== undefined) {
      const parsed = parseChineseNumeral(match[2]);
      if (parsed !== null) {
        tokens.push({ kind: "num", value: parsed });
      } else {
        tokens.push({ kind: "str", value: match[2] });
      }
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < input.length) {
    tokens.push({ kind: "str", value: input.slice(lastIndex) });
  }
  return tokens;
}

/** Natural sort comparator supporting Arabic digits and Chinese numerals (e.g. 第二章 < 第十章). */
export function compareNaturalNames(a: string, b: string): number {
  const ta = tokenizeNatural(a);
  const tb = tokenizeNatural(b);
  const len = Math.min(ta.length, tb.length);

  for (let i = 0; i < len; i++) {
    const x = ta[i];
    const y = tb[i];
    if (x.kind === "num" && y.kind === "num") {
      if (x.value !== y.value) return x.value - y.value;
    } else if (x.kind === "str" && y.kind === "str") {
      const cmp = x.value.localeCompare(y.value, "zh-CN");
      if (cmp !== 0) return cmp;
    } else {
      return x.kind === "num" ? -1 : 1;
    }
  }
  return ta.length - tb.length;
}

function collectText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content.map(collectText).join("");
}

function collectBlockText(node: JSONContent | undefined): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (!Array.isArray(node.content)) return "";
  return node.content
    .map((child) => {
      if (child.type === "paragraph" || child.type === "heading") {
        return collectText(child);
      }
      return collectBlockText(child);
    })
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

function extractHeadingsFromJSON(nodes: JSONContent[] | undefined): HeadingItem[] {
  const result: HeadingItem[] = [];
  if (!Array.isArray(nodes)) return result;
  const walk = (node: JSONContent) => {
    if (node.type === "heading") {
      const rawLevel = Number(node.attrs?.level ?? 1);
      const level = (rawLevel <= 1 ? 1 : rawLevel === 2 ? 2 : 3) as 1 | 2 | 3;
      const text = collectText(node).trim();
      if (text) result.push({ level, text });
    }
    if (Array.isArray(node.content)) {
      for (const ch of node.content) walk(ch);
    }
  };
  for (const n of nodes) walk(n);
  return result;
}

function extractHeadingsFromMarkdownText(raw: string): HeadingItem[] {
  const result: HeadingItem[] = [];
  const lines = raw.split(/\r?\n/);
  let inFence = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
    if (m) {
      result.push({
        level: m[1].length as 1 | 2 | 3,
        text: m[2].trim(),
      });
    }
  }
  return result;
}

function extractFromQNote(
  note: Note,
  raw: string,
): { headings: HeadingItem[]; qaItems: QAItem[]; steps: StepSummary[] } {
  const doc = decodeDocument(raw);
  const headings: HeadingItem[] = [];
  const qaItems: QAItem[] = [];
  const steps: StepSummary[] = [];
  let qaIdx = 0;

  const visit = (node: JSONContent) => {
    if (node.type === "heading") {
      const rawLevel = Number(node.attrs?.level ?? 1);
      const level = (rawLevel <= 1 ? 1 : rawLevel === 2 ? 2 : 3) as 1 | 2 | 3;
      const text = collectText(node).trim();
      if (text) headings.push({ level, text });
    } else if (node.type === "qaBlock") {
      const question = String(node.attrs?.question ?? "").trim();
      const answer = collectBlockText(node).trim();
      const answerContent = Array.isArray(node.content) ? node.content : undefined;
      const jsonHeadings = extractHeadingsFromJSON(answerContent);
      const answerHeadings =
        jsonHeadings.length > 0
          ? jsonHeadings
          : extractHeadingsFromMarkdownText(answer);
      if (question || answer) {
        qaItems.push({
          id: `${note.path}#qa-${qaIdx++}`,
          notePath: note.path,
          noteName: note.name,
          question: question || "未命名问题",
          answer: answer || "（暂无答案）",
          answerFormat: "qingji",
          answerContent,
          answerHeadings,
        });
      }
      return;
    } else if (node.type === "stepsGroup") {
      const children = Array.isArray(node.content) ? node.content : [];
      children.forEach((child, index) => {
        if (child.type !== "stepItem") return;
        const title = normalizeStepTitle(
          String(child.attrs?.title ?? ""),
          index,
        );
        const body = collectBlockText(child).trim();
        steps.push({ title, body });
      });
      return;
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) {
        visit(child);
      }
    }
  };

  visit(doc.content);
  return { headings, qaItems, steps };
}

function extractFromMarkdown(
  note: Note,
  raw: string,
): { headings: HeadingItem[]; qaItems: QAItem[]; steps: StepSummary[] } {
  const headings: HeadingItem[] = [];
  const qaItems: QAItem[] = [];
  const steps: StepSummary[] = [];
  const lines = raw.split(/\r?\n/);
  let inFence = false;
  let qaIdx = 0;

  // Track Q:/问： pairs for lightweight Markdown recitation support
  let pendingQ: string | null = null;
  let pendingALines: string[] = [];

  // QNote 把步骤块序列化成 `1. **标题**` + 三空格缩进正文，这里还原成目录页的步骤摘要
  let pendingStep: { title: string; lines: string[] } | null = null;
  const flushStep = () => {
    if (!pendingStep) return;
    const body = pendingStep.lines.join("\n").trim();
    if (pendingStep.title || body) {
      steps.push({ title: pendingStep.title || `步骤 ${steps.length + 1}`, body });
    }
    pendingStep = null;
  };

  const flushQA = () => {
    if (pendingQ !== null) {
      const answer = pendingALines.join("\n").trim();
      qaItems.push({
        id: `${note.path}#qa-${qaIdx++}`,
        notePath: note.path,
        noteName: note.name,
        question: pendingQ,
        answer: answer || "（暂无答案）",
        answerFormat: "md",
        answerHeadings: extractHeadingsFromMarkdownText(answer),
      });
      pendingQ = null;
      pendingALines = [];
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      if (pendingQ !== null) pendingALines.push(line);
      continue;
    }
    if (inFence) {
      if (pendingQ !== null) pendingALines.push(line);
      continue;
    }

    const stepMatch = /^\d+[.)]\s+\*\*(.+?)\*\*\s*$/.exec(trimmed);
    if (stepMatch) {
      flushStep();
      pendingStep = { title: stepMatch[1].trim(), lines: [] };
      continue;
    }
    if (pendingStep) {
      if (trimmed === "" || /^\s{2,}/.test(line)) {
        pendingStep.lines.push(line.replace(/^\s{2,3}/, "").trimEnd());
        continue;
      }
      flushStep();
    }

    const headingMatch = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
    if (headingMatch) {
      flushQA();
      const level = headingMatch[1].length as 1 | 2 | 3;
      const text = headingMatch[2].trim();
      if (text) headings.push({ level, text });
      continue;
    }

    const qMatch = /^(?:Q|问)\s*[:：]\s*(.+)$/.exec(trimmed);
    if (qMatch) {
      flushQA();
      pendingQ = qMatch[1].trim();
      pendingALines = [];
      continue;
    }

    const aMatch = /^(?:A|答)\s*[:：]\s*(.*)$/.exec(trimmed);
    if (aMatch && pendingQ !== null) {
      if (aMatch[1].trim()) pendingALines.push(aMatch[1].trim());
      continue;
    }

    if (pendingQ !== null) {
      if (trimmed === "" && pendingALines.length > 0) {
        flushQA();
      } else if (trimmed !== "") {
        pendingALines.push(trimmed);
      }
    }
  }
  flushStep();
  flushQA();

  return { headings, qaItems, steps };
}

export function extractNoteSummary(note: Note, raw: string): DirectoryEntry {
  try {
    const result =
      note.format === "qingji"
        ? extractFromQNote(note, raw)
        : extractFromMarkdown(note, raw);
    return {
      note,
      headings: result.headings,
      qaItems: result.qaItems,
      steps: result.steps,
    };
  } catch (e) {
    return {
      note,
      headings: [],
      qaItems: [],
      steps: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export function sortDirectoryNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => compareNaturalNames(a.name, b.name));
}

export function buildDirectoryMarkdown(
  folderTitle: string,
  entries: DirectoryEntry[],
): string {
  const lines: string[] = [
    `# ${folderTitle} · 目录`,
    "",
    `> 共 ${entries.length} 篇笔记，由 QNote 按文件夹内容生成。`,
    "",
  ];

  entries.forEach((entry, index) => {
    const filename = entry.note.path.split("/").pop() || entry.note.path;
    const encoded = encodeURIComponent(filename);
    const badge = entry.note.format === "md" ? " `.md`" : "";
    lines.push(`${index + 1}. [${entry.note.name}](./${encoded})${badge}`);
    for (const h of entry.headings) {
      const indent = h.level === 1 ? "   " : h.level === 2 ? "     " : "       ";
      lines.push(`${indent}- ${h.text}`);
    }
    entry.qaItems.forEach((qa, qaIdx) => {
      lines.push(`   - ${qaIdx + 1}-${qa.question}`);
      for (const ah of qa.answerHeadings) {
        const indent = ah.level === 1 ? "     " : "       ";
        lines.push(`${indent}- ${ah.text}`);
      }
    });
    if (entry.steps.length > 0) {
      const titles = entry.steps
        .map((step) => step.title.trim())
        .filter(Boolean);
      if (titles.length > 0) {
        lines.push(`     - 步骤：${titles.join(" / ")}`);
      }
    }
  });

  lines.push("");
  return lines.join("\n");
}
