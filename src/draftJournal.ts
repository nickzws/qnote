/**
 * 本地草稿保险：输入过程中把最新内容同步写进 localStorage。
 *
 * 它不替代落盘，只解决最坏情况：Android SAF 写入失败、进程被系统杀掉、
 * 退出时异步写还没完成——下次打开仍能把这段内容捞回来。
 */
export type NoteDraft = {
  root: string;
  path: string;
  content: string;
  /** 草稿基于哪个文件版本写的；与当前文件版本一致才提示恢复 */
  baseRevision: string;
  at: number;
};

const PREFIX = "qingji.note-draft.v1::";
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 12;

let maxAgeMs = DEFAULT_MAX_AGE_MS;

/**
 * 设置草稿保留时长。settings → 编辑器 → 保存与恢复 里可调。
 * 传入非法值时保持当前值，避免误把兜底关掉。
 */
export function setDraftMaxAgeMs(ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return;
  maxAgeMs = Math.round(ms);
}

export function getDraftMaxAgeMs(): number {
  return maxAgeMs;
}

function storageKey(root: string, path: string): string {
  return `${PREFIX}${encodeURIComponent(root)}::${encodeURIComponent(path)}`;
}

function canUseStorage(): boolean {
  try {
    return typeof window !== "undefined" && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function listDraftKeys(): string[] {
  if (!canUseStorage()) return [];
  const keys: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
  } catch {
    /* ignore */
  }
  return keys;
}

function prune(now: number): void {
  if (!canUseStorage()) return;
  const entries: Array<{ key: string; at: number }> = [];
  for (const key of listDraftKeys()) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const draft = JSON.parse(raw) as NoteDraft;
      if (!draft?.at || now - draft.at > maxAgeMs) {
        window.localStorage.removeItem(key);
      } else {
        entries.push({ key, at: draft.at });
      }
    } catch {
      window.localStorage.removeItem(key);
    }
  }
  entries.sort((a, b) => b.at - a.at);
  entries.slice(MAX_ENTRIES).forEach((entry) => {
    window.localStorage.removeItem(entry.key);
  });
}

export function saveNoteDraft(
  root: string,
  path: string,
  content: string,
  baseRevision: string,
): void {
  if (!canUseStorage() || !root || !path) return;
  const draft: NoteDraft = {
    root,
    path,
    content,
    baseRevision,
    at: Date.now(),
  };
  const key = storageKey(root, path);
  try {
    window.localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // 容量不足时先清理旧草稿再试一次
    prune(Date.now());
    try {
      window.localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      /* 超大文档写不进 localStorage，交给落盘与快照兜底 */
    }
  }
}

export function loadNoteDraft(root: string, path: string): NoteDraft | null {
  if (!canUseStorage()) return null;
  try {
    const raw = window.localStorage.getItem(storageKey(root, path));
    if (!raw) return null;
    const draft = JSON.parse(raw) as NoteDraft;
    if (!draft?.content || !draft.at) return null;
    if (Date.now() - draft.at > maxAgeMs) {
      window.localStorage.removeItem(storageKey(root, path));
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function clearNoteDraft(root: string, path: string): void {
  if (!canUseStorage()) return;
  try {
    window.localStorage.removeItem(storageKey(root, path));
  } catch {
    /* ignore */
  }
}

export function pruneNoteDrafts(): void {
  prune(Date.now());
}
