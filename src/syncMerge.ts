import { parseSuijiMarkdown, serializeSuijiDay, type SuijiEntry } from "./suiji";

export type MergeOutcome =
  | { status: "merged"; content: string; autoMerged: boolean }
  | { status: "conflict"; reason: string };

export type PendingSyncConflict = {
  id: string;
  root: string;
  path: string;
  localContent: string;
  remoteContent: string;
  baseContent: string | null;
  reason: string;
  detectedAt: number;
};

// ── 1. Base 底座缓存（IndexedDB + 内存兜底，容量大且跨 macOS/Android/Vitest 一致） ──
const IDB_NAME = "qingji-sync-base-v1";
const IDB_STORE = "bases";
const memoryBaseFallback = new Map<string, string>();

function baseKey(root: string, relPath: string): string {
  return `${root}::${relPath}`;
}

function openBaseDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadSyncBase(
  root: string,
  relPath: string,
): Promise<string | null> {
  const key = baseKey(root, relPath);
  if (memoryBaseFallback.has(key)) {
    return memoryBaseFallback.get(key) ?? null;
  }
  const db = await openBaseDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const val = typeof req.result === "string" ? req.result : null;
        if (val !== null) memoryBaseFallback.set(key, val);
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveSyncBase(
  root: string,
  relPath: string,
  content: string,
): Promise<void> {
  const key = baseKey(root, relPath);
  memoryBaseFallback.set(key, content);
  const db = await openBaseDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(content, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// ── 2. 待处理可视化冲突队列（不再向目录树扔冲突副本垃圾文件） ──
const CONFLICTS_KEY_PREFIX = "qingji.sync.conflicts.v1:";

function conflictsStorageKey(root: string): string {
  return `${CONFLICTS_KEY_PREFIX}${root || "global"}`;
}

export function loadPendingConflicts(root: string): PendingSyncConflict[] {
  try {
    const raw = localStorage.getItem(conflictsStorageKey(root));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((c): c is PendingSyncConflict => Boolean(c?.path && c?.id))
      : [];
  } catch {
    return [];
  }
}

export function savePendingConflicts(
  root: string,
  items: PendingSyncConflict[],
): void {
  try {
    localStorage.setItem(conflictsStorageKey(root), JSON.stringify(items));
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("qingji-sync-conflicts-changed", { detail: { root, count: items.length } }),
      );
    }
  } catch {
    /* ignore */
  }
}

export function upsertPendingConflict(
  root: string,
  conflict: Omit<PendingSyncConflict, "id">,
): void {
  const prev = loadPendingConflicts(root).filter((c) => c.path !== conflict.path);
  const next: PendingSyncConflict[] = [
    { ...conflict, id: `${conflict.path}:${conflict.detectedAt}` },
    ...prev,
  ];
  savePendingConflicts(root, next);
}

export function removePendingConflict(root: string, path: string): void {
  const next = loadPendingConflicts(root).filter((c) => c.path !== path);
  savePendingConflicts(root, next);
}

// ── 3. 通用 LCS 序列三路合并（用于 .qn ProseMirror 块数组 & Markdown 行数组） ──
function computeLcsPairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (n * m > 250_000) {
    // 极大文档安全回退：只做头尾锚定，避免 O(N*M) 内存尖峰
    let prefix = 0;
    while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < n - prefix &&
      suffix < m - prefix &&
      a[n - 1 - suffix] === b[m - 1 - suffix]
    ) {
      suffix++;
    }
    const pairs: Array<[number, number]> = [];
    for (let i = 0; i < prefix; i++) pairs.push([i, i]);
    for (let s = suffix; s > 0; s--) pairs.push([n - s, m - s]);
    return pairs;
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () =>
    new Array<number>(m + 1).fill(0),
  );
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

type DiffSegment = {
  baseStart: number;
  baseEnd: number;
  items: string[];
};

function buildDiffSegments(base: string[], target: string[]): DiffSegment[] {
  const pairs = computeLcsPairs(base, target);
  const segs: DiffSegment[] = [];
  let bi = 0;
  let ti = 0;
  for (const [pb, pt] of pairs) {
    if (pb > bi || pt > ti) {
      segs.push({ baseStart: bi, baseEnd: pb, items: target.slice(ti, pt) });
    }
    bi = pb + 1;
    ti = pt + 1;
  }
  if (bi < base.length || ti < target.length) {
    segs.push({
      baseStart: bi,
      baseEnd: base.length,
      items: target.slice(ti),
    });
  }
  return segs;
}

export function threeWayMergeSequence(
  base: string[],
  local: string[],
  remote: string[],
): { ok: true; merged: string[] } | { ok: false } {
  const localSegs = buildDiffSegments(base, local);
  const remoteSegs = buildDiffSegments(base, remote);

  const out: string[] = [];
  let basePos = 0;
  let li = 0;
  let ri = 0;

  while (li < localSegs.length || ri < remoteSegs.length) {
    const ls = localSegs[li];
    const rs = remoteSegs[ri];

    // 找出下一个变更起点
    const nextL = ls ? ls.baseStart : base.length + 1;
    const nextR = rs ? rs.baseStart : base.length + 1;

    if (nextL < nextR) {
      if (ls.baseEnd <= nextR) {
        // 仅 local 改动且与 remote 不重叠
        while (basePos < ls.baseStart) out.push(base[basePos++]);
        out.push(...ls.items);
        basePos = ls.baseEnd;
        li++;
        continue;
      }
    } else if (nextR < nextL) {
      if (rs.baseEnd <= nextL) {
        // 仅 remote 改动且与 local 不重叠
        while (basePos < rs.baseStart) out.push(base[basePos++]);
        out.push(...rs.items);
        basePos = rs.baseEnd;
        ri++;
        continue;
      }
    } else if (ls && rs) {
      // 同一点插入（baseStart == baseEnd）
      if (ls.baseStart === ls.baseEnd && rs.baseStart === rs.baseEnd) {
        while (basePos < ls.baseStart) out.push(base[basePos++]);
        if (JSON.stringify(ls.items) === JSON.stringify(rs.items)) {
          out.push(...ls.items);
        } else {
          out.push(...ls.items, ...rs.items);
        }
        li++;
        ri++;
        continue;
      }
      // 完全一致的修改
      if (
        ls.baseEnd === rs.baseEnd &&
        JSON.stringify(ls.items) === JSON.stringify(rs.items)
      ) {
        while (basePos < ls.baseStart) out.push(base[basePos++]);
        out.push(...ls.items);
        basePos = ls.baseEnd;
        li++;
        ri++;
        continue;
      }
    }

    // 同一区域两边做了不同修改 → 冲突，交给可视化合并器
    return { ok: false };
  }

  while (basePos < base.length) {
    out.push(base[basePos++]);
  }
  return { ok: true, merged: out };
}

// ── 4. 闪念条目级合并（同天不同条目 100% 自动合并） ──
function extractSuijiDate(relPath: string): string | null {
  const m = relPath.match(/(\d{4}-\d{2}-\d{2})\.md$/);
  return m ? m[1] : null;
}

function entryKey(e: SuijiEntry): string {
  return e.id || `${e.time}::${e.content.slice(0, 32)}`;
}

function mergeSuiji(
  relPath: string,
  base: string,
  local: string,
  remote: string,
): MergeOutcome {
  const date = extractSuijiDate(relPath);
  if (!date) return { status: "conflict", reason: "无法识别闪念日期" };

  const bEntries = parseSuijiMarkdown(date, relPath, base);
  const lEntries = parseSuijiMarkdown(date, relPath, local);
  const rEntries = parseSuijiMarkdown(date, relPath, remote);

  const bMap = new Map(bEntries.map((e) => [entryKey(e), e]));
  const lMap = new Map(lEntries.map((e) => [entryKey(e), e]));
  const rMap = new Map(rEntries.map((e) => [entryKey(e), e]));

  const allKeys = Array.from(
    new Set([...bMap.keys(), ...lMap.keys(), ...rMap.keys()]),
  );
  const merged: SuijiEntry[] = [];

  for (const k of allKeys) {
    const b = bMap.get(k);
    const l = lMap.get(k);
    const r = rMap.get(k);

    if (!b) {
      // 新增条目
      if (l && r) {
        if (JSON.stringify(l) === JSON.stringify(r)) merged.push(l);
        else return { status: "conflict", reason: "同时间闪念条目在双端均被修改" };
      } else if (l) {
        merged.push(l);
      } else if (r) {
        merged.push(r);
      }
      continue;
    }

    const bJson = JSON.stringify(b);
    const lJson = l ? JSON.stringify(l) : null;
    const rJson = r ? JSON.stringify(r) : null;

    if (lJson === bJson && rJson === bJson) {
      merged.push(b);
    } else if (lJson === bJson) {
      if (r) merged.push(r); // 仅 remote 改动或删除
    } else if (rJson === bJson) {
      if (l) merged.push(l); // 仅 local 改动或删除
    } else if (lJson === rJson) {
      if (l) merged.push(l);
    } else {
      return { status: "conflict", reason: "同一条闪念在双端均被修改" };
    }
  }

  merged.sort((a, b) => a.time.localeCompare(b.time));
  return {
    status: "merged",
    content: serializeSuijiDay(date, merged),
    autoMerged: true,
  };
}

// ── 5. 统一入口：按文件类型执行语义三路合并 ──
export function threeWayMergeNote(
  relPath: string,
  base: string | null,
  local: string,
  remote: string,
): MergeOutcome {
  if (local === remote) {
    return { status: "merged", content: local, autoMerged: false };
  }
  if (base === null) {
    return { status: "conflict", reason: "首次双端同步且两端均有不同内容" };
  }
  if (local === base) {
    return { status: "merged", content: remote, autoMerged: false };
  }
  if (remote === base) {
    return { status: "merged", content: local, autoMerged: false };
  }

  const normalized = relPath.replace(/\\/g, "/");
  if (
    (normalized.startsWith("闪念/") || normalized.startsWith("随记/")) &&
    normalized.endsWith(".md")
  ) {
    return mergeSuiji(normalized, base, local, remote);
  }

  if (normalized.toLowerCase().endsWith(".qn")) {
    try {
      const bDoc = JSON.parse(base);
      const lDoc = JSON.parse(local);
      const rDoc = JSON.parse(remote);
      const bBlocks = Array.isArray(bDoc?.content?.content)
        ? bDoc.content.content.map((x: unknown) => JSON.stringify(x))
        : null;
      const lBlocks = Array.isArray(lDoc?.content?.content)
        ? lDoc.content.content.map((x: unknown) => JSON.stringify(x))
        : null;
      const rBlocks = Array.isArray(rDoc?.content?.content)
        ? rDoc.content.content.map((x: unknown) => JSON.stringify(x))
        : null;

      if (bBlocks && lBlocks && rBlocks) {
        const res = threeWayMergeSequence(bBlocks, lBlocks, rBlocks);
        if (res.ok) {
          const mergedDoc = {
            ...lDoc,
            content: {
              ...lDoc.content,
              content: res.merged.map((s) => JSON.parse(s)),
            },
          };
          return {
            status: "merged",
            content: JSON.stringify(mergedDoc),
            autoMerged: true,
          };
        }
        return { status: "conflict", reason: "同一段落或问答块在双端均被修改" };
      }
    } catch {
      return { status: "conflict", reason: "笔记结构解析失败" };
    }
  }

  // 普通 Markdown 行级三路合并
  const res = threeWayMergeSequence(
    base.split("\n"),
    local.split("\n"),
    remote.split("\n"),
  );
  if (res.ok) {
    return {
      status: "merged",
      content: res.merged.join("\n"),
      autoMerged: true,
    };
  }
  return { status: "conflict", reason: "同一段落文本在双端均被修改" };
}
