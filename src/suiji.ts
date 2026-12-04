import { invoke, isTauri } from "@tauri-apps/api/core";
import { isAndroidWebPreview } from "./android/mockStorage";
import {
  createAndroidDirectory,
  invalidateLibraryCache,
  invalidateNoteCache,
  listNotes,
  readNote,
  writeAndroidNote,
} from "./storage";
import { enqueueNoteSync } from "./syncStatus";

export type SuijiReply = {
  id: string;
  /** YYYY-MM-DD HH:mm */
  timestamp: string;
  content: string;
  /** 在闪念详情内置顶显示 */
  pinned?: boolean;
};

export type SuijiEntry = {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  content: string;
  tags: string[];
  hasTodo: boolean;
  hasImage: boolean;
  filePath: string;
  /** 单层扁平的「碎碎念」追记列表（不支持嵌套回复） */
  replies?: SuijiReply[];
};

export type SuijiDayGroup = {
  date: string;
  fileName: string;
  filePath: string;
  entries: SuijiEntry[];
};

export const MAX_SUIJI_TAGS = 10;

export type SuijiTagColorId =
  | "blue"
  | "mint"
  | "iris"
  | "rose"
  | "amber"
  | "cyan"
  | "coral"
  | "slate";

export type SuijiTagLevel = "frequent" | "normal" | "rare" | SuijiTagColorId;

export const SUIJI_TAG_LEVELS: ReadonlyArray<{
  id: "frequent" | "normal" | "rare";
  label: string;
  desc: string;
  color: SuijiTagColorId;
}> = [
  { id: "normal", label: "蓝", desc: "主题强调色", color: "blue" },
  { id: "frequent", label: "绿", desc: "柔和辅助色", color: "mint" },
  { id: "rare", label: "灰", desc: "中性弱化色", color: "slate" },
];

const VALID_TAG_LEVELS = new Set<string>([
  "frequent",
  "normal",
  "rare",
  "blue",
  "mint",
  "iris",
  "rose",
  "amber",
  "cyan",
  "coral",
  "slate",
]);

const LOCAL_SUIJI_TAG_LEVELS_PREFIX = "qingji.suiji.tagLevels.v1:";

export function resolveSuijiTagColor(level: SuijiTagLevel | undefined): SuijiTagColorId {
  if (!level || level === "normal") return "blue";
  if (level === "frequent") return "mint";
  if (level === "rare") return "slate";
  return level;
}

export function loadSuijiTagLevels(root: string): Record<string, SuijiTagLevel> {
  try {
    const raw = localStorage.getItem(
      `${LOCAL_SUIJI_TAG_LEVELS_PREFIX}${root || "default"}`,
    );
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, SuijiTagLevel> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && VALID_TAG_LEVELS.has(v)) {
        result[k] = v as SuijiTagLevel;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveSuijiTagLevels(
  root: string,
  levels: Record<string, SuijiTagLevel>,
): void {
  try {
    localStorage.setItem(
      `${LOCAL_SUIJI_TAG_LEVELS_PREFIX}${root || "default"}`,
      JSON.stringify(levels),
    );
  } catch {
    // Ignore storage errors
  }
}

export function getSuijiTagLevel(
  levels: Record<string, SuijiTagLevel> | undefined,
  tag: string,
): SuijiTagLevel {
  return levels?.[tag] || "normal";
}

/**
 * Normalizes full-width full-width Markdown prefixes (e.g. `》`, `＃`, `【】`)
 * to standard Markdown syntax so rendered output stays consistent.
 */
export function normalizeFullWidthMarkdownLine(line: string): string {
  // Full-width quote: `》 text` or `》text` -> `> text`
  if (/^\s*》/.test(line)) {
    return line.replace(/^(\s*)》\s*/, "$1> ");
  }
  // Full-width headings: `＃ 标题`, `＃＃ 标题` -> `# 标题`, `## 标题`
  if (/^\s*＃{1,6}\s+/.test(line)) {
    return line.replace(/^(\s*)(＃{1,6})(\s+)/, (_m, indent: string, hashes: string, sp: string) => {
      return `${indent}${"#".repeat(hashes.length)}${sp}`;
    });
  }
  // Full-width todo: `- 【】 任务` or `【】 任务` -> `- [ ] 任务`
  if (/^\s*(?:[-*+]\s+)?【\s*】\s+/.test(line)) {
    return line.replace(/^(\s*)(?:[-*+]\s+)?【\s*】\s+/, "$1- [ ] ");
  }
  return line;
}

export type SuijiTimelineDay = {
  date: string;
  day: number;
  label: string;
  sublabel: string;
  count: number;
  fileName: string;
};

export type SuijiTimelineMonth = {
  key: string; // YYYY-MM
  year: number;
  month: number;
  label: string; // e.g. "11月"
  count: number;
  days: SuijiTimelineDay[];
};

export type SuijiTimelineYear = {
  year: number;
  label: string; // e.g. "2026年"
  count: number;
  months: SuijiTimelineMonth[];
};

const WEEKDAYS = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

const LOCAL_SUIJI_PREFIX = "qingji.suiji.v1:";

export function todayDateString(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function currentTimeString(now = new Date()): string {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function isSuijiPath(path: string): boolean {
  const clean = path.replace(/^\/+/, "");
  return clean === "闪念" || clean.startsWith("闪念/");
}

export function getSuijiDayPath(date: string): {
  rootFolder: string;
  yearFolder: string;
  monthFolder: string;
  fileName: string;
  filePath: string;
} {
  const [y = "2026", m = "01"] = date.split("-");
  const rootFolder = "闪念";
  const yearFolder = `${rootFolder}/${y}`;
  const monthFolder = `${yearFolder}/${y}-${m}`;
  const fileName = `${date}.md`;
  const filePath = `${monthFolder}/${fileName}`;
  return { rootFolder, yearFolder, monthFolder, fileName, filePath };
}

const FENCE_RE = /^\s*```/;
const HEADING_PREFIX_RE = /^\s*[#＃]{1,6}\s/;
const STD_HEADING_PREFIX_RE = /^\s*#{1,6}\s/;
const INLINE_CODE_RE = /`[^`]*`/g;
const URL_RE = /https?:\/\/\S+/g;
const INLINE_TAG_RE_SOURCE =
  "(?:^|[^A-Za-z0-9_#])#([^\\s#`[\\]()<>，。；、！？：:\"' ]+)";
const STRIP_INLINE_TAG_RE =
  /(^|[^A-Za-z0-9_#])#([^\s#`[\]()<>，。；、！？：:"']+)/g;
const MULTI_SPACE_RE = /\s{2,}/g;
const TODO_MD_RE = /(?:^|\n)\s*[-*+]\s+\[[ xX]\]\s+/;
const IMAGE_MD_RE = /!\[[^\]]*\]\([^)]+\)/;
const TAG_STRIP_CHARS_RE = /[\s，。；、！？：:"'<>()[\]`]/g;

export function extractSuijiTags(content: string): string[] {
  const tags = new Set<string>();
  const lines = content.split(/\r?\n/);
  let inFence = false;
  const tagRe = new RegExp(INLINE_TAG_RE_SOURCE, "g");
  for (const line of lines) {
    if (FENCE_RE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // Skip markdown heading lines (e.g. "## 14:52", "# 标题", "＃ 标题")
    if (HEADING_PREFIX_RE.test(line)) continue;
    if (!line.includes("#")) continue;
    // Strip inline code and URLs so `#` inside code/URLs are not treated as tags
    const cleaned = line
      .replace(INLINE_CODE_RE, " ")
      .replace(URL_RE, " ");
    tagRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(cleaned)) !== null) {
      const tag = m[1].trim();
      if (tag) tags.add(tag);
    }
  }
  return Array.from(tags);
}

/** Strips inline `#tag` tokens from a prose line so rendered text stays clean without raw `#`. */
export function stripInlineSuijiTags(line: string): string {
  if (!line.includes("#") || STD_HEADING_PREFIX_RE.test(line)) return line;
  return line
    .replace(STRIP_INLINE_TAG_RE, "$1")
    .replace(MULTI_SPACE_RE, " ")
    .trim();
}

/** Merges tag-picker selections with any inline tags in `body` into clean Markdown content. */
export function composeSuijiContentWithTags(
  body: string,
  selectedTags: string[],
): string {
  const trimmed = body.trim();
  const inline = new Set(extractSuijiTags(trimmed));
  const extra = selectedTags
    .map((t) => t.replace(/^#+/, "").trim())
    .filter((t) => t && !inline.has(t));
  if (extra.length === 0) return trimmed;
  const tagLine = extra.map((t) => `#${t}`).join(" ");
  return trimmed ? `${trimmed}\n${tagLine}` : tagLine;
}

/** Validates that adding `candidateTags` will not exceed `MAX_SUIJI_TAGS` (10) total distinct tags. */
export function validateSuijiTagBudget(
  existingTags: string[],
  candidateTags: string[],
  maxTags = MAX_SUIJI_TAGS,
): { ok: boolean; added: string[]; overflow: string[]; totalAfter: number } {
  const existingSet = new Set(existingTags);
  const added: string[] = [];
  for (const raw of candidateTags) {
    const tag = raw.replace(/^#+/, "").trim();
    if (!tag || existingSet.has(tag) || added.includes(tag)) continue;
    added.push(tag);
  }
  const totalAfter = existingSet.size + added.length;
  const remaining = Math.max(0, maxTags - existingSet.size);
  const overflow = added.slice(remaining);
  return {
    ok: totalAfter <= maxTags,
    added,
    overflow,
    totalAfter,
  };
}

/** Removes a specific `#tag` from an entry's Markdown content. */
export function removeTagFromContent(content: string, targetTag: string): string {
  const escaped = targetTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|[\\s，。；、])#${escaped}(?=$|[\\s，。；、！？：:"'])`, "g");
  return content
    .split(/\r?\n/)
    .map((line) => line.replace(re, "$1").replace(/\s{2,}/g, " ").trim())
    .filter((line, idx, arr) => {
      // Drop trailing empty lines created by removing a tag-only line
      if (line.trim() === "" && (idx === arr.length - 1 || arr[idx + 1]?.trim() === "")) {
        return false;
      }
      return true;
    })
    .join("\n")
    .trim();
}

/** Builds a Year -> Month -> Day timeline containing ONLY dates that have Suiji entries. */
export function buildSuijiTimeline(
  days: SuijiDayGroup[],
  now = new Date(),
): SuijiTimelineYear[] {
  const todayStr = todayDateString(now);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(now.getDate() - 1);
  const yesterdayStr = todayDateString(yesterdayDate);

  const yearsMap = new Map<number, Map<number, SuijiTimelineDay[]>>();

  for (const group of days) {
    if (!group.entries.length) continue;
    const [yStr, mStr, dStr] = group.date.split("-");
    const year = Number(yStr);
    const month = Number(mStr);
    const day = Number(dStr);
    if (!year || !month || !day) continue;

    const parsed = new Date(year, month - 1, day);
    const shortWeekday = (WEEKDAYS[parsed.getDay()] || "").replace("星期", "周");
    const sublabel =
      group.date === todayStr
        ? "今天"
        : group.date === yesterdayStr
          ? "昨天"
          : shortWeekday;

    let monthsMap = yearsMap.get(year);
    if (!monthsMap) {
      monthsMap = new Map();
      yearsMap.set(year, monthsMap);
    }
    let dayList = monthsMap.get(month);
    if (!dayList) {
      dayList = [];
      monthsMap.set(month, dayList);
    }
    dayList.push({
      date: group.date,
      day,
      label: `${day}日`,
      sublabel,
      count: group.entries.length,
      fileName: group.fileName,
    });
  }

  const years: SuijiTimelineYear[] = [];
  const sortedYears = Array.from(yearsMap.keys()).sort((a, b) => b - a);
  for (const year of sortedYears) {
    const monthsMap = yearsMap.get(year)!;
    const months: SuijiTimelineMonth[] = [];
    const sortedMonths = Array.from(monthsMap.keys()).sort((a, b) => b - a);
    let yearCount = 0;
    for (const month of sortedMonths) {
      const dayList = monthsMap.get(month)!.sort((a, b) => b.day - a.day);
      const monthCount = dayList.reduce((acc, d) => acc + d.count, 0);
      yearCount += monthCount;
      months.push({
        key: `${year}-${String(month).padStart(2, "0")}`,
        year,
        month,
        label: `${month}月`,
        count: monthCount,
        days: dayList,
      });
    }
    years.push({
      year,
      label: `${year}年`,
      count: yearCount,
      months,
    });
  }
  return years;
}

export function hasSuijiTodo(content: string): boolean {
  return TODO_MD_RE.test(content);
}

export function hasSuijiImage(content: string): boolean {
  return IMAGE_MD_RE.test(content);
}

const REPLY_HEADING_RE =
  /^###\s+↳\s+(?:\[(pin|置顶)\]\s+)?(\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2})\s*$/i;

export function formatReplyTimestamp(now = new Date()): string {
  return `${todayDateString(now)} ${currentTimeString(now)}`;
}

export function formatReplyDisplayTime(
  timestamp: string,
  todayKey = todayDateString(),
): string {
  const clean = timestamp.trim();
  const [datePart, timePart] = clean.split(/\s+/);
  if (!datePart || !timePart) return clean;
  if (datePart === todayKey) return `今天 ${timePart}`;
  if (datePart.slice(0, 4) === todayKey.slice(0, 4)) {
    return `${datePart.slice(5)} ${timePart}`;
  }
  return clean;
}

export function parseSuijiMarkdown(
  date: string,
  filePath: string,
  raw: string,
): SuijiEntry[] {
  const lines = raw.split(/\r?\n/);
  const entries: SuijiEntry[] = [];
  let currentTime: string | null = null;
  let buffer: string[] = [];
  let entryIdx = 0;

  const flush = () => {
    // Split buffer into main body and flat `### ↳ YYYY-MM-DD HH:mm` replies
    const mainLines: string[] = [];
    const replies: SuijiReply[] = [];
    let activeReplyTs: string | null = null;
    let activeReplyPinned = false;
    let replyBuf: string[] = [];
    let inFence = false;
    let replyIdx = 0;
    const entryId = `${date}-${currentTime || "00:00"}-${entryIdx}`;

    const flushReply = () => {
      if (!activeReplyTs) return;
      const text = replyBuf.join("\n").trim();
      if (text) {
        replies.push({
          id: `${entryId}-r${replyIdx++}`,
          timestamp: activeReplyTs,
          content: text,
          ...(activeReplyPinned ? { pinned: true } : {}),
        });
      }
      replyBuf = [];
      activeReplyPinned = false;
    };

    for (const line of buffer) {
      if (/^(`{3,}|~{3,})/.test(line.trim())) {
        inFence = !inFence;
      }
      const replyMatch = !inFence ? line.trim().match(REPLY_HEADING_RE) : null;
      if (replyMatch) {
        flushReply();
        activeReplyTs = replyMatch[2];
        activeReplyPinned = Boolean(replyMatch[1]);
        continue;
      }
      if (activeReplyTs !== null) {
        replyBuf.push(line);
      } else {
        mainLines.push(line);
      }
    }
    flushReply();

    const body = mainLines.join("\n").trim();
    if (!body) {
      buffer = [];
      return;
    }
    const time = currentTime || "00:00";
    const id = `${date}-${time}-${entryIdx++}`;
    entries.push({
      id,
      date,
      time,
      content: body,
      tags: extractSuijiTags(body),
      hasTodo: hasSuijiTodo(body),
      hasImage: hasSuijiImage(body),
      filePath,
      ...(replies.length > 0 ? { replies } : {}),
    });
    buffer = [];
  };

  for (const line of lines) {
    // Ignore top-level date title `# 2026-11-24`
    if (
      currentTime === null &&
      buffer.length === 0 &&
      /^#\s+\d{4}-\d{2}-\d{2}\s*$/.test(line.trim())
    ) {
      continue;
    }
    const timeMatch = line.match(/^##\s+(\d{1,2}:\d{2})\s*$/);
    if (timeMatch) {
      flush();
      currentTime = timeMatch[1].padStart(5, "0");
      continue;
    }
    buffer.push(line);
  }
  flush();

  // Sort entries newest time first within a day
  entries.sort((a, b) => b.time.localeCompare(a.time));
  return entries;
}

export function serializeSuijiDay(date: string, entries: SuijiEntry[]): string {
  const sorted = [...entries].sort((a, b) => b.time.localeCompare(a.time));
  const parts = [`# ${date}`];
  for (const entry of sorted) {
    const body = entry.content.trim();
    if (!body) continue;
    let block = `## ${entry.time}\n${body}`;
    const replies = entry.replies?.filter((r) => r.content.trim()) || [];
    for (const reply of replies) {
      block += `\n\n### ↳ ${reply.pinned ? "[pin] " : ""}${reply.timestamp}\n${reply.content.trim()}`;
    }
    parts.push(block);
  }
  return parts.join("\n\n") + "\n";
}

export function toggleSuijiTodoInEntry(
  content: string,
  targetTodoIndex: number,
): string {
  let idx = 0;
  return content
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/^(\s*[-*+]\s+\[)([ xX])(\]\s+.*)$/);
      if (!m) return line;
      if (idx++ === targetTodoIndex) {
        const nextMark = m[2].toLowerCase() === "x" ? " " : "x";
        return `${m[1]}${nextMark}${m[3]}`;
      }
      return line;
    })
    .join("\n");
}

export function formatSuijiDateHeading(
  date: string,
  now = new Date(),
): { primary: string; secondary: string } {
  const todayStr = todayDateString(now);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(now.getDate() - 1);
  const yesterdayStr = todayDateString(yesterdayDate);

  const [yStr, mStr, dStr] = date.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const parsed = new Date(y, (m || 1) - 1, d || 1);
  const weekday = WEEKDAYS[parsed.getDay()] || "";
  const monthDay = `${m}月${d}日`;

  if (date === todayStr) {
    return { primary: "今天", secondary: `${monthDay} · ${weekday}` };
  }
  if (date === yesterdayStr) {
    return { primary: "昨天", secondary: `${monthDay} · ${weekday}` };
  }
  return {
    primary: monthDay,
    secondary: `${y}年 · ${weekday}`,
  };
}

function localStorageKey(root: string): string {
  return `${LOCAL_SUIJI_PREFIX}${root || "local"}`;
}

function readLocalSuijiMap(root: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(localStorageKey(root));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalSuijiMap(root: string, map: Record<string, string>) {
  try {
    localStorage.setItem(localStorageKey(root), JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadAllSuijiDays(
  android: boolean,
  root: string,
): Promise<SuijiDayGroup[]> {
  if ((!isTauri() && !isAndroidWebPreview()) || !root) {
    const map = readLocalSuijiMap(root);
    const groups: SuijiDayGroup[] = [];
    for (const [date, raw] of Object.entries(map)) {
      const { fileName, filePath } = getSuijiDayPath(date);
      const entries = parseSuijiMarkdown(date, filePath, raw);
      if (entries.length > 0) {
        groups.push({ date, fileName, filePath, entries });
      }
    }
    groups.sort((a, b) => b.date.localeCompare(a.date));
    return groups;
  }

  const allNotes = await listNotes(android, root);
  const suijiNotes = allNotes.filter((n) => {
    const isUnderSuiji =
      n.folder === "闪念" || n.folder.startsWith("闪念/");
    const isDateMd = /^\d{4}-\d{2}-\d{2}$/.test(n.name) && n.format === "md";
    return isUnderSuiji && isDateMd;
  });

  // 如果用户误删了「闪念」文件夹，打开闪念时自动补建根目录，保证后续功能正常
  if (suijiNotes.length === 0) {
    await ensureSuijiRootFolder(android, root);
  }

  const groups: SuijiDayGroup[] = [];
  await Promise.all(
    suijiNotes.map(async (n) => {
      try {
        const data = await readNote(android, root, n.path);
        const entries = parseSuijiMarkdown(n.name, n.path, data.content);
        if (entries.length > 0) {
          groups.push({
            date: n.name,
            fileName: `${n.name}.md`,
            filePath: n.path,
            entries,
          });
        }
      } catch {
        // Ignore unreadable files
      }
    }),
  );

  groups.sort((a, b) => b.date.localeCompare(a.date));
  return groups;
}

async function ensureFolder(root: string, parent: string, name: string) {
  try {
    await invoke("create_directory", { root, folder: parent, name });
  } catch {
    // Directory likely already exists
  }
}

/** 确保笔记库根目录下的「闪念」文件夹存在；被用户误删后自动重建。 */
export async function ensureSuijiRootFolder(
  android: boolean,
  root: string,
): Promise<void> {
  if ((!isTauri() && !isAndroidWebPreview()) || !root) return;
  if (android) {
    try {
      await createAndroidDirectory(root, "", "闪念");
    } catch {
      // Directory already exists or storage is read-only
    }
    return;
  }
  await ensureFolder(root, "", "闪念");
}

async function ensureSuijiDateFoldersDesktop(
  root: string,
  date: string,
): Promise<{ monthFolder: string; filePath: string }> {
  const [y = "2026", m = "01"] = date.split("-");
  const { rootFolder, yearFolder, monthFolder, filePath } =
    getSuijiDayPath(date);
  await ensureFolder(root, "", rootFolder);
  await ensureFolder(root, rootFolder, y);
  await ensureFolder(root, yearFolder, `${y}-${m}`);
  return { monthFolder, filePath };
}

async function writeSuijiDayDesktopOnce(
  root: string,
  date: string,
  markdown: string,
): Promise<void> {
  const { monthFolder, filePath } = await ensureSuijiDateFoldersDesktop(
    root,
    date,
  );
  let revision: string | null = null;
  try {
    const existing = await readNote(false, root, filePath);
    revision = existing.revision;
  } catch {
    // File (or parent folder before ensure) did not exist yet — create it first
    await invoke<string>("create_note", {
      root,
      folder: monthFolder,
      name: date,
      format: "md",
    });
    const created = await readNote(false, root, filePath);
    revision = created.revision;
  }

  await invoke<string>("save_note", {
    root,
    path: filePath,
    content: markdown,
    expectedRevision: revision,
  });
}

export async function saveSuijiDay(
  android: boolean,
  root: string,
  date: string,
  entries: SuijiEntry[],
): Promise<void> {
  const markdown = serializeSuijiDay(date, entries);

  if ((!isTauri() && !isAndroidWebPreview()) || !root) {
    const map = readLocalSuijiMap(root);
    if (entries.length === 0) {
      delete map[date];
    } else {
      map[date] = markdown;
    }
    writeLocalSuijiMap(root, map);
    return;
  }

  if (android) {
    const { filePath } = getSuijiDayPath(date);
    try {
      await writeAndroidNote(root, filePath, markdown);
    } catch {
      // 若「闪念」目录在外部被删除导致写入失败，自动重建后重试一次
      await ensureSuijiRootFolder(true, root);
      await writeAndroidNote(root, filePath, markdown);
    }
    invalidateNoteCache(root, filePath);
    invalidateLibraryCache(root);
    enqueueNoteSync(true, root, filePath);
    return;
  }

  const { filePath } = getSuijiDayPath(date);
  try {
    await writeSuijiDayDesktopOnce(root, date, markdown);
  } catch {
    // 若「闪念」目录或当日文件在保存中途被外部删除，重建目录并重试一次
    await writeSuijiDayDesktopOnce(root, date, markdown);
  }
  invalidateNoteCache(root, filePath);
  invalidateLibraryCache(root);
  enqueueNoteSync(false, root, filePath);
}

/** 将未选定笔记库前暂存在 localStorage 的闪念自动合并迁入当前笔记库。 */
export async function migrateLocalStorageSuijiToVault(
  android: boolean,
  root: string,
): Promise<number> {
  if ((!isTauri() && !isAndroidWebPreview()) || !root) return 0;
  let migratedCount = 0;
  const keysToInspect = Array.from(new Set(["", root]));

  for (const mapKey of keysToInspect) {
    const map = readLocalSuijiMap(mapKey);
    const dates = Object.keys(map);
    if (dates.length === 0) continue;
    const remaining: Record<string, string> = {};
    for (const date of dates) {
      const raw = map[date];
      if (!raw) continue;
      const { filePath } = getSuijiDayPath(date);
      const localEntries = parseSuijiMarkdown(date, filePath, raw);
      if (localEntries.length === 0) continue;

      try {
        let existingEntries: SuijiEntry[] = [];
        try {
          const existing = await readNote(android, root, filePath);
          existingEntries = parseSuijiMarkdown(date, filePath, existing.content);
        } catch {
          existingEntries = [];
        }
        const bySig = new Map<string, SuijiEntry>();
        for (const e of [...existingEntries, ...localEntries]) {
          const sig = `${e.time}::${e.content.replace(/\s+/g, " ").trim()}`;
          if (!bySig.has(sig)) bySig.set(sig, e);
        }
        const merged = Array.from(bySig.values()).sort((a, b) =>
          b.time.localeCompare(a.time),
        );
        await saveSuijiDay(android, root, date, merged);
        migratedCount += localEntries.length;
      } catch {
        remaining[date] = raw;
      }
    }
    if (Object.keys(remaining).length === 0) {
      try {
        localStorage.removeItem(localStorageKey(mapKey));
      } catch {
        /* ignore */
      }
    } else {
      writeLocalSuijiMap(mapKey, remaining);
    }
  }
  return migratedCount;
}

const LOCAL_SUIJI_TAGS_PREFIX = "qingji.suiji.tags.v1:";

export function normalizeSuijiTag(raw: string): string {
  return raw
    .replace(/^#+/, "")
    .replace(TAG_STRIP_CHARS_RE, "")
    .trim();
}

export function loadSuijiTagCollection(root: string): string[] {
  try {
    const raw = localStorage.getItem(
      `${LOCAL_SUIJI_TAGS_PREFIX}${root || "default"}`,
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const clean = normalizeSuijiTag(item);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        result.push(clean);
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function saveSuijiTagCollection(root: string, tags: string[]): void {
  try {
    const seen = new Set<string>();
    const cleanList: string[] = [];
    for (const t of tags) {
      const clean = normalizeSuijiTag(t);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        cleanList.push(clean);
      }
    }
    localStorage.setItem(
      `${LOCAL_SUIJI_TAGS_PREFIX}${root || "default"}`,
      JSON.stringify(cleanList.slice(0, MAX_SUIJI_TAGS)),
    );
  } catch {
    // Ignore storage errors
  }
}

export type SuijiTagStat = {
  tag: string;
  count: number;
};

/**
 * Merges tags extracted from entries with user-created persistent tags in the tag collection.
 * Tags with entries sort by count descending; newly created 0-count tags appear neatly at the end.
 */
export function mergeSuijiTagStats(
  days: SuijiDayGroup[],
  savedTags: string[],
): SuijiTagStat[] {
  const map = new Map<string, number>();
  for (const raw of savedTags) {
    const clean = normalizeSuijiTag(raw);
    if (clean && !map.has(clean)) {
      map.set(clean, 0);
    }
  }
  for (const day of days) {
    for (const entry of day.entries) {
      for (const tag of entry.tags) {
        map.set(tag, (map.get(tag) || 0) + 1);
      }
    }
  }
  return Array.from(map.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count);
}

export type SuijiTagSummary = {
  tag: string;
  count: number;
  earliestDate: string | null;
  latestDate: string | null;
  latestTime: string | null;
  spanLabel: string;
  latestLabel: string;
};

export function computeSuijiTagSummary(
  days: SuijiDayGroup[],
  tag: string,
  now = new Date(),
): SuijiTagSummary {
  const matched: SuijiEntry[] = [];
  for (const day of days) {
    for (const entry of day.entries) {
      if (entry.tags.includes(tag)) {
        matched.push(entry);
      }
    }
  }

  if (matched.length === 0) {
    return {
      tag,
      count: 0,
      earliestDate: null,
      latestDate: null,
      latestTime: null,
      spanLabel: "尚未记录",
      latestLabel: "暂无记录",
    };
  }

  // Sort descending by date + time
  matched.sort((a, b) => {
    const cmp = b.date.localeCompare(a.date);
    if (cmp !== 0) return cmp;
    return b.time.localeCompare(a.time);
  });

  const latest = matched[0];
  const earliest = matched[matched.length - 1];

  const [ey, em] = earliest.date.split("-");
  const [ly, lm] = latest.date.split("-");
  let spanLabel = "";
  if (earliest.date === latest.date) {
    spanLabel = `${Number(ly)}年${Number(lm)}月${Number(latest.date.split("-")[2])}日`;
  } else if (ey === ly && em === lm) {
    spanLabel = `${Number(ly)}年${Number(lm)}月`;
  } else if (ey === ly) {
    spanLabel = `跨越 ${Number(ey)}年${Number(em)}月 – ${Number(lm)}月`;
  } else {
    spanLabel = `跨越 ${Number(ey)}年${Number(em)}月 – ${Number(ly)}年${Number(lm)}月`;
  }

  const todayStr = todayDateString(now);
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(now.getDate() - 1);
  const yesterdayStr = todayDateString(yesterdayDate);
  const latestDayPart =
    latest.date === todayStr
      ? "今天"
      : latest.date === yesterdayStr
        ? "昨天"
        : `${Number(lm)}月${Number(latest.date.split("-")[2])}日`;

  return {
    tag,
    count: matched.length,
    earliestDate: earliest.date,
    latestDate: latest.date,
    latestTime: latest.time,
    spanLabel,
    latestLabel: `最近一次 ${latestDayPart} ${latest.time}`,
  };
}

/* ---------------- 置顶 ---------------- */

const LOCAL_SUIJI_PINS_PREFIX = "qingji.suiji.pins.v1:";

/** 置顶上限：最多同时置顶 10 条闪念。 */
export const MAX_SUIJI_PINS = 10;

/** 置顶按「日期 + 时间」定位：编辑正文不会失效，新增更晚的闪念也不会打乱。 */
export function suijiPinKey(entry: Pick<SuijiEntry, "date" | "time">): string {
  return `${entry.date}#${entry.time}`;
}

export function loadSuijiPins(root: string): string[] {
  try {
    const raw = localStorage.getItem(
      `${LOCAL_SUIJI_PINS_PREFIX}${root || "default"}`,
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((item): item is string => typeof item === "string")
          .slice(0, MAX_SUIJI_PINS)
      : [];
  } catch {
    return [];
  }
}

export function saveSuijiPins(root: string, keys: string[]): void {
  try {
    localStorage.setItem(
      `${LOCAL_SUIJI_PINS_PREFIX}${root || "default"}`,
      JSON.stringify(keys.slice(0, MAX_SUIJI_PINS)),
    );
  } catch {
    // Ignore storage errors
  }
}
