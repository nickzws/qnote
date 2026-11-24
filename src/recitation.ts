export type RecitationProgress = {
  masteredIds: string[];
  lastIndex: number;
  lastNoteName?: string;
  updatedAt: number;
};

const STORAGE_PREFIX = "qingji.recite.";

function storageKey(root: string, folder: string): string {
  return `${STORAGE_PREFIX}${root}::${folder}`;
}

export function loadRecitationProgress(
  root: string,
  folder: string,
): RecitationProgress {
  try {
    const raw = localStorage.getItem(storageKey(root, folder));
    if (!raw) return { masteredIds: [], lastIndex: 0, updatedAt: 0 };
    const parsed = JSON.parse(raw) as Partial<RecitationProgress>;
    return {
      masteredIds: Array.isArray(parsed.masteredIds)
        ? parsed.masteredIds.filter((x): x is string => typeof x === "string")
        : [],
      lastIndex:
        typeof parsed.lastIndex === "number" && parsed.lastIndex >= 0
          ? parsed.lastIndex
          : 0,
      lastNoteName:
        typeof parsed.lastNoteName === "string"
          ? parsed.lastNoteName
          : undefined,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    return { masteredIds: [], lastIndex: 0, updatedAt: 0 };
  }
}

export function saveRecitationProgress(
  root: string,
  folder: string,
  progress: RecitationProgress,
): void {
  try {
    localStorage.setItem(
      storageKey(root, folder),
      JSON.stringify({ ...progress, updatedAt: Date.now() }),
    );
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}
