import { invoke, isTauri } from "@tauri-apps/api/core";
import { isAndroidWebPreview } from "./android/mockStorage";
import { listNotes, readNote, writeAndroidNote } from "./storage";

export type SuijiEntry = {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  content: string;
  tags: string[];
  hasTodo: boolean;
  hasImage: boolean;
  filePath: string;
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
  { id: "frequent", label: "常用", desc: "高频核心标签", color: "blue" },
  { id: "normal", label: "一般", desc: "常规分类标签", color: "amber" },
  { id: "rare", label: "不常用", desc: "低频归档标签", color: "slate" },
];

export const SUIJI_TAG_PALETTE: ReadonlyArray<{
  id: SuijiTagColorId;
  label: string;
  swatch: string;
}> = [
  { id: "blue", label: "清透蓝", swatch: "#3B82F6" },
  { id: "mint", label: "薄荷绿", swatch: "#10B981" },
  { id: "iris", label: "薰衣草", swatch: "#7C3AED" },
  { id: "rose", label: "蜜桃粉", swatch: "#EC4899" },
  { id: "amber", label: "柔暖橙", swatch: "#F59E0B" },
  { id: "cyan", label: "冰湖青", swatch: "#06B6D4" },
  { id: "coral", label: "珊瑚红", swatch: "#EF4444" },
  { id: "slate", label: "极简灰", swatch: "#94A3B8" },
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
  if (!level || level === "normal") return "amber";
  if (level === "frequent") return "blue";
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
 * Normalizes Feishu-style full-width Markdown prefixes (e.g. `》`, `＃`, `【】`)
 * to standard Markdown syntax so rendered output stays consistent.
 */
export function normalizeFeishuMarkdownLine(line: string): string {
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
  return clean === "随记" || clean.startsWith("随记/");
}

export function getSuijiDayPath(date: string): {
  rootFolder: string;
  yearFolder: string;
  monthFolder: string;
  fileName: string;
  filePath: string;
} {
  const [y = "2026", m = "01"] = date.split("-");
  const rootFolder = "随记";
  const yearFolder = `${rootFolder}/${y}`;
  const monthFolder = `${yearFolder}/${y}-${m}`;
  const fileName = `${date}.md`;
  const filePath = `${monthFolder}/${fileName}`;
  return { rootFolder, yearFolder, monthFolder, fileName, filePath };
}

export function extractSuijiTags(content: string): string[] {
  const tags = new Set<string>();
  const lines = content.split(/\r?\n/);
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    // Skip markdown heading lines (e.g. "## 14:52", "# 标题", "＃ 标题")
    if (/^\s*[#＃]{1,6}\s/.test(line)) continue;
    // Strip inline code and URLs so `#` inside code/URLs are not treated as tags
    const cleaned = line
      .replace(/`[^`]*`/g, " ")
      .replace(/https?:\/\/\S+/g, " ");
    const regex = /(?:^|[^A-Za-z0-9_#])#([^\s#`[\]()<>，。；、！？：:"']+)/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(cleaned)) !== null) {
      const tag = m[1].trim();
      if (tag) tags.add(tag);
    }
  }
  return Array.from(tags);
}

/** Strips inline `#tag` tokens from a prose line so rendered text stays clean without raw `#`. */
export function stripInlineSuijiTags(line: string): string {
  if (/^\s*#{1,6}\s/.test(line)) return line;
  return line
    .replace(/(^|[^A-Za-z0-9_#])#([^\s#`[\]()<>，。；、！？：:"']+)/g, "$1")
    .replace(/\s{2,}/g, " ")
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
  return /(?:^|\n)\s*[-*+]\s+\[[ xX]\]\s+/.test(content);
}

export function hasSuijiImage(content: string): boolean {
  return /!\[[^\]]*\]\([^)]+\)/.test(content);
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
    const body = buffer.join("\n").trim();
    if (!body) {
      buffer = [];
      return;
    }
    const time = currentTime || "00:00";
    entries.push({
      id: `${date}-${time}-${entryIdx++}`,
      date,
      time,
      content: body,
      tags: extractSuijiTags(body),
      hasTodo: hasSuijiTodo(body),
      hasImage: hasSuijiImage(body),
      filePath,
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
    parts.push(`## ${entry.time}\n${body}`);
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
      n.folder === "随记" || n.folder.startsWith("随记/");
    const isDateMd = /^\d{4}-\d{2}-\d{2}$/.test(n.name) && n.format === "md";
    return isUnderSuiji && isDateMd;
  });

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
    await writeAndroidNote(root, filePath, markdown);
    return;
  }

  const [y = "2026", m = "01"] = date.split("-");
  const { rootFolder, yearFolder, monthFolder, filePath } =
    getSuijiDayPath(date);

  await ensureFolder(root, "", rootFolder);
  await ensureFolder(root, rootFolder, y);
  await ensureFolder(root, yearFolder, `${y}-${m}`);

  let revision: string | null = null;
  try {
    const existing = await readNote(false, root, filePath);
    revision = existing.revision;
  } catch {
    // File does not exist yet — create it first
    await invoke<string>("create_note", {
      root,
      folder: monthFolder,
      name: date,
      format: "markdown",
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

const LOCAL_SUIJI_TAGS_PREFIX = "qingji.suiji.tags.v1:";

export function normalizeSuijiTag(raw: string): string {
  return raw
    .replace(/^#+/, "")
    .replace(/[\s，。；、！？：:"'<>()[\]`]/g, "")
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
