import type { JSONContent } from "@tiptap/core";

const CLIP_LINKS_STORAGE_PREFIX = "qingji.clip-links.v1:";

export type ClipLinkRecord = {
  activeTarget: string | null;
  targets: string[];
};

type ClipLinkMap = Record<string, ClipLinkRecord>;

function storageKey(root: string): string {
  return `${CLIP_LINKS_STORAGE_PREFIX}${root || "default"}`;
}

function readMap(root: string): ClipLinkMap {
  try {
    const raw = localStorage.getItem(storageKey(root));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as ClipLinkMap;
  } catch {
    return {};
  }
}

function writeMap(root: string, map: ClipLinkMap): void {
  try {
    localStorage.setItem(storageKey(root), JSON.stringify(map));
  } catch {
    /* ignore quota errors */
  }
}

export function isClipNotePath(root: string, path: string): boolean {
  if (!path) return false;
  if (/\s-\s剪摘(?:\s+\d+)?\.qn$/i.test(path)) return true;
  const map = readMap(root);
  for (const rec of Object.values(map)) {
    if (rec.activeTarget === path || rec.targets?.includes(path)) {
      return true;
    }
  }
  return false;
}

export function getClipLinkRecord(
  root: string,
  sourcePath: string,
): ClipLinkRecord {
  if (!sourcePath) return { activeTarget: null, targets: [] };
  const map = readMap(root);
  const rec = map[sourcePath];
  if (!rec || !Array.isArray(rec.targets)) {
    return { activeTarget: null, targets: [] };
  }
  const targets = Array.from(
    new Set(rec.targets.filter((p) => typeof p === "string" && p.length > 0)),
  );
  const activeTarget =
    typeof rec.activeTarget === "string" && rec.activeTarget.length > 0
      ? rec.activeTarget
      : targets[0] ?? null;
  return { activeTarget, targets };
}

export function setClipActiveTarget(
  root: string,
  sourcePath: string,
  targetPath: string,
): ClipLinkRecord {
  if (!sourcePath || !targetPath) {
    return { activeTarget: null, targets: [] };
  }
  const map = readMap(root);
  const prev = getClipLinkRecord(root, sourcePath);
  const targets = [
    targetPath,
    ...prev.targets.filter((p) => p !== targetPath),
  ];
  const next: ClipLinkRecord = { activeTarget: targetPath, targets };
  map[sourcePath] = next;
  writeMap(root, map);
  return next;
}

export function removeClipTarget(
  root: string,
  sourcePath: string,
  targetPath: string,
): ClipLinkRecord {
  if (!sourcePath || !targetPath) {
    return { activeTarget: null, targets: [] };
  }
  const map = readMap(root);
  const prev = getClipLinkRecord(root, sourcePath);
  const targets = prev.targets.filter((p) => p !== targetPath);
  const activeTarget =
    prev.activeTarget === targetPath
      ? targets[0] ?? null
      : prev.activeTarget;
  const next: ClipLinkRecord = { activeTarget, targets };
  if (targets.length === 0) {
    delete map[sourcePath];
  } else {
    map[sourcePath] = next;
  }
  writeMap(root, map);
  return next;
}

function rewritePathPrefix(
  value: string,
  oldPath: string,
  newPath: string,
): string {
  if (value === oldPath) return newPath;
  if (value.startsWith(`${oldPath}/`)) {
    return `${newPath}${value.slice(oldPath.length)}`;
  }
  return value;
}

/**
 * 在重命名或拖拽移动笔记/文件夹后，同步更新源笔记与剪摘成文路径的映射，
 * 确保给成文改名或归档到其他文件夹后依然保持关联不断链。
 */
export function remapClipTargetPath(
  root: string,
  oldPath: string,
  newPath: string,
): void {
  if (!oldPath || !newPath || oldPath === newPath) return;
  const map = readMap(root);
  let changed = false;
  const nextMap: ClipLinkMap = {};

  for (const [src, rec] of Object.entries(map)) {
    const nextSrc = rewritePathPrefix(src, oldPath, newPath);
    if (nextSrc !== src) changed = true;
    const nextTargets = Array.from(
      new Set(
        (rec.targets || []).map((t) => {
          const updated = rewritePathPrefix(t, oldPath, newPath);
          if (updated !== t) changed = true;
          return updated;
        }),
      ),
    );
    const nextActive = rec.activeTarget
      ? rewritePathPrefix(rec.activeTarget, oldPath, newPath)
      : null;
    if (nextActive !== rec.activeTarget) changed = true;
    nextMap[nextSrc] = {
      activeTarget: nextActive,
      targets: nextTargets,
    };
  }

  if (changed) {
    writeMap(root, nextMap);
  }
}

/** 判断剪摘成文 JSON 是否包含实质内容（排除默认单个空段落），用于未剪摘任何内容时不生成空文件。 */
export function hasClipJsonContent(doc: JSONContent | null | undefined): boolean {
  const children = doc?.content;
  if (!Array.isArray(children) || children.length === 0) return false;
  if (children.length > 1) return true;
  const first = children[0];
  if (!first || first.type !== "paragraph") return true;
  return Array.isArray(first.content) && first.content.length > 0;
}
