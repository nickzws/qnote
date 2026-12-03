import { invoke } from "@tauri-apps/api/core";
import { encodeMarkdownAsQNoteDocument } from "./qaDropbox";
import { decodeDocument, noteNameFromFilename } from "./model";
import { invalidateLibraryCache } from "./storage";
import { enqueueNoteSync } from "./syncStatus";

export type ImportSourceFile = {
  absPath: string;
  sourceDir: string;
  relPath: string;
  ext: string;
  text: string;
};

export type ImportSkippedFile = {
  relPath: string;
  reason: string;
};

export type ImportScanResult = {
  files: ImportSourceFile[];
  skipped: ImportSkippedFile[];
};

export type ImportConflictMode = "rename" | "skip" | "overwrite";

export type ImportProgress = {
  current: number;
  total: number;
  currentName: string;
};

export type LibraryImportResult = {
  importedPaths: string[];
  skippedCount: number;
  warnings: string[];
};

const EXTERNAL_IMAGE_SCHEME = /^(https?:|data:|asset:)/i;

/**
 * 扫描拖入或选择的本地文件/文件夹，过滤出可导入的 `.md` / `.markdown` / `.qn`。
 */
export async function scanImportSources(
  paths: string[],
): Promise<ImportScanResult> {
  return invoke<ImportScanResult>("scan_import_sources", { paths });
}

/**
 * 去掉 Markdown 顶部的 YAML Frontmatter，避免被误解析为分隔线与大标题。
 */
export function stripLeadingFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

function isLocalImageRef(ref: string): boolean {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith("#")) return false;
  return !EXTERNAL_IMAGE_SCHEME.test(trimmed);
}

function splitMarkdownTarget(rawTarget: string): {
  refPath: string;
  titlePart: string;
} {
  const trimmed = rawTarget.trim();
  if (trimmed.startsWith("<")) {
    const end = trimmed.indexOf(">");
    if (end > 0) {
      return {
        refPath: trimmed.slice(1, end),
        titlePart: trimmed.slice(end + 1),
      };
    }
  }
  const spaceMatch = /^(\S+)(\s+["'(].*)?$/.exec(trimmed);
  if (spaceMatch) {
    return {
      refPath: spaceMatch[1],
      titlePart: spaceMatch[2] || "",
    };
  }
  return { refPath: trimmed, titlePart: "" };
}

/**
 * 迁移 Markdown 中引用的本地图片到目标笔记同级 `assets/`，并重写为相对路径。
 */
export async function migrateMarkdownLocalImages(params: {
  root: string;
  notePath: string;
  sourceDir: string;
  markdown: string;
}): Promise<{ markdown: string; warnings: string[] }> {
  const { root, notePath, sourceDir, markdown } = params;
  const warnings: string[] = [];
  const cache = new Map<string, string>();

  const migrateRef = async (rawRef: string): Promise<string | null> => {
    const cleanRef = rawRef.trim();
    if (!isLocalImageRef(cleanRef)) return null;
    if (cache.has(cleanRef)) return cache.get(cleanRef) ?? null;
    try {
      const assetRel = await invoke<string>("import_markdown_image", {
        root,
        path: notePath,
        sourceDir,
        refPath: cleanRef,
      });
      cache.set(cleanRef, assetRel);
      return assetRel;
    } catch (e) {
      warnings.push(
        `${notePath}：图片「${cleanRef}」未迁移（${e instanceof Error ? e.message : String(e)}）`,
      );
      return null;
    }
  };

  // 1. Obsidian 风格 ![[image.png]] 或 ![[image.png|300]]
  let next = "";
  let cursor = 0;
  const wikiRe = /!\[\[([^\]|\n]+?)(?:\|([^\]]*))?\]\]/g;
  for (const m of markdown.matchAll(wikiRe)) {
    const idx = m.index ?? 0;
    next += markdown.slice(cursor, idx);
    const refPath = m[1].trim();
    const migrated = await migrateRef(refPath);
    if (migrated) {
      const alt = refPath.split(/[\\/]/).pop() || "image";
      next += `![${alt}](${migrated})`;
    } else {
      next += m[0];
    }
    cursor = idx + m[0].length;
  }
  next += markdown.slice(cursor);

  // 2. 标准 Markdown ![alt](path "title")
  const mdImgRe = /!\[([^\]]*)\]\(([^)\n]+)\)/g;
  let mdOut = "";
  cursor = 0;
  for (const m of next.matchAll(mdImgRe)) {
    const idx = m.index ?? 0;
    mdOut += next.slice(cursor, idx);
    const alt = m[1];
    const { refPath, titlePart } = splitMarkdownTarget(m[2]);
    const migrated = await migrateRef(refPath);
    if (migrated) {
      mdOut += `![${alt}](${migrated}${titlePart})`;
    } else {
      mdOut += m[0];
    }
    cursor = idx + m[0].length;
  }
  mdOut += next.slice(cursor);

  // 3. HTML <img src="...">
  const htmlImgRe = /(<img\b[^>]*?\bsrc=["'])([^"']+)(["'][^>]*>)/gi;
  let htmlOut = "";
  cursor = 0;
  for (const m of mdOut.matchAll(htmlImgRe)) {
    const idx = m.index ?? 0;
    htmlOut += mdOut.slice(cursor, idx);
    const migrated = await migrateRef(m[2]);
    htmlOut += migrated ? `${m[1]}${migrated}${m[3]}` : m[0];
    cursor = idx + m[0].length;
  }
  htmlOut += mdOut.slice(cursor);

  return { markdown: htmlOut, warnings };
}

function buildNameCandidates(rawFilename: string, conflictMode: ImportConflictMode): string[] {
  const leaf = (rawFilename.split("/").pop() || rawFilename).replace(
    /\.(?:qn|markdown|md)$/i,
    "",
  );
  const base = noteNameFromFilename(leaf).trim() || "未命名笔记";
  if (conflictMode !== "rename") return [base];
  const out = [base];
  for (let i = 1; i <= 50; i++) {
    out.push(`${base} (${i})`);
  }
  return out;
}

async function ensureFolderChain(
  root: string,
  folderPath: string,
  ensured: Set<string>,
): Promise<void> {
  if (!folderPath || ensured.has(folderPath)) return;
  const parts = folderPath.split("/").filter(Boolean);
  let parent = "";
  for (const part of parts) {
    const cur = parent ? `${parent}/${part}` : part;
    if (!ensured.has(cur)) {
      try {
        await invoke("create_directory", {
          root,
          folder: parent,
          name: part,
        });
      } catch {
        // 目录已存在时忽略
      }
      ensured.add(cur);
    }
    parent = cur;
  }
}

/**
 * 批量导入 `.md` / `.markdown` / `.qn` 文件到指定目标目录：
 * - `.md` / `.markdown` 迁移本地图片至 `assets/` 并 100% 转为 `.qn`；
 * - `.qn` 校验结构后直接落盘；
 * - 全程保留子目录层级。
 */
export async function importFilesToLibrary(params: {
  root: string;
  targetFolder: string;
  files: ImportSourceFile[];
  conflictMode?: ImportConflictMode;
  onProgress?: (progress: ImportProgress) => void;
}): Promise<LibraryImportResult> {
  const {
    root,
    targetFolder,
    files,
    conflictMode = "rename",
    onProgress,
  } = params;
  const importedPaths: string[] = [];
  const warnings: string[] = [];
  let skippedCount = 0;
  const ensuredDirs = new Set<string>();
  if (targetFolder) {
    await ensureFolderChain(root, targetFolder, ensuredDirs);
  }

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const relParts = file.relPath.split("/").filter(Boolean);
    const filename = relParts[relParts.length - 1] || "未命名笔记";
    const subFolder = relParts.slice(0, -1).join("/");
    const destFolder = [targetFolder, subFolder].filter(Boolean).join("/");
    onProgress?.({
      current: i + 1,
      total: files.length,
      currentName: filename,
    });

    if (destFolder) {
      await ensureFolderChain(root, destFolder, ensuredDirs);
    }

    // 校验 .qn 格式合法性
    if (file.ext === "qn") {
      try {
        decodeDocument(file.text);
      } catch (e) {
        skippedCount++;
        warnings.push(
          `${file.relPath}：格式无效已跳过（${e instanceof Error ? e.message : String(e)}）`,
        );
        continue;
      }
    }

    const candidates = buildNameCandidates(filename, conflictMode);
    const baseName = candidates[0];
    const overwritePath = destFolder ? `${destFolder}/${baseName}.qn` : `${baseName}.qn`;

    let createdPath = "";
    let expectedRevision = "";
    let existed = false;

    for (const candidate of candidates) {
      try {
        createdPath = await invoke<string>("create_note", {
          root,
          folder: destFolder,
          name: candidate,
          format: "qingji",
        });
        const created = await invoke<{ content: string; revision: string }>(
          "read_note",
          { root, path: createdPath },
        );
        expectedRevision = created.revision;
        break;
      } catch {
        // 重名时尝试下一候选或按策略处理
      }
    }

    if (!createdPath) {
      if (conflictMode === "skip") {
        skippedCount++;
        continue;
      }
      if (conflictMode === "overwrite") {
        try {
          const existing = await invoke<{ content: string; revision: string }>(
            "read_note",
            { root, path: overwritePath },
          );
          createdPath = overwritePath;
          expectedRevision = existing.revision;
          existed = true;
        } catch {
          skippedCount++;
          warnings.push(`${file.relPath}：无法覆盖写入`);
          continue;
        }
      } else {
        skippedCount++;
        warnings.push(`${file.relPath}：同名文件过多，已跳过`);
        continue;
      }
    }

    let finalContent = file.text;
    if (file.ext !== "qn") {
      const cleanedMd = stripLeadingFrontmatter(file.text);
      const migrated = await migrateMarkdownLocalImages({
        root,
        notePath: createdPath,
        sourceDir: file.sourceDir,
        markdown: cleanedMd,
      });
      if (migrated.warnings.length > 0) {
        warnings.push(...migrated.warnings);
      }
      finalContent = encodeMarkdownAsQNoteDocument(migrated.markdown);
    }

    try {
      await invoke<string>("save_note", {
        root,
        path: createdPath,
        content: finalContent,
        expectedRevision,
      });
      enqueueNoteSync(false, root, createdPath);
      importedPaths.push(createdPath);
    } catch (e) {
      if (!existed) {
        try {
          await invoke("trash_note", { root, path: createdPath });
        } catch {
          /* ignore */
        }
      }
      skippedCount++;
      warnings.push(
        `${file.relPath}：保存失败（${e instanceof Error ? e.message : String(e)}）`,
      );
    }
  }

  if (importedPaths.length > 0) {
    invalidateLibraryCache(root);
  }

  return { importedPaths, skippedCount, warnings };
}
