/**
 * 打开中的笔记登记表。
 *
 * 同步器在下载/上传前先问一句：这篇笔记现在是否还有没落盘的改动？
 * 有就跳过自动覆盖，把对方版本留成冲突副本，避免“同步把正在写的内容冲掉”。
 */
type OpenNoteEntry = {
  isDirty: () => boolean;
  /** 尝试把编辑器里的最新内容落盘；返回后再次用 isDirty 判断是否真的干净 */
  flush?: () => Promise<void> | void;
};

const openNotes = new Map<string, OpenNoteEntry>();

function key(root: string, path: string): string {
  return `${root}::${path}`;
}

export function registerOpenNote(
  root: string,
  path: string,
  entry: OpenNoteEntry,
): () => void {
  const id = key(root, path);
  openNotes.set(id, entry);
  return () => {
    if (openNotes.get(id) === entry) openNotes.delete(id);
  };
}

export function getOpenNote(
  root: string,
  path: string,
): OpenNoteEntry | undefined {
  return openNotes.get(key(root, path));
}

export function isOpenNoteDirty(root: string, path: string): boolean {
  try {
    return openNotes.get(key(root, path))?.isDirty() ?? false;
  } catch {
    return false;
  }
}

export async function flushOpenNote(
  root: string,
  path: string,
): Promise<boolean> {
  const entry = openNotes.get(key(root, path));
  if (!entry) return true;
  try {
    await entry.flush?.();
  } catch {
    /* ignore */
  }
  return !entry.isDirty();
}
