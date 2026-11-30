import type { JSONContent } from "@tiptap/core";
import { decodeDocument, encodeDocument, noteNameFromFilename } from "./model";
import { resolveNoteLink } from "./links";

export const SUBPAGE_DIR_NAME = "subpages";

export type CreatedSubpageResult = {
  /** 相对于笔记库根目录的完整路径，如 "folder/subpages/标题.qn" */
  path: string;
  /** 相对于父笔记所在文件夹的路径，如 "subpages/标题.qn" 或 "标题.qn" */
  relative_path: string;
  /** 最终文件名 stem（可能含重名后缀，如 "标题-1"） */
  name: string;
  /** 子页面所在目录，相对于笔记库根目录，如 "folder/subpages" */
  folder: string;
};

export type SubpageRef = {
  /** 相对于笔记库根目录的路径 */
  path: string;
  /** 相对于父笔记所在目录的引用路径（与 pageCard.filename / link.href 一致） */
  relativePath: string;
  /** 显示标题 */
  title: string;
  /** 来源形态 */
  kind: "card" | "link";
};

/** 判断笔记路径或目录是否位于 subpages 目录下 */
export function isSubpagePath(path: string): boolean {
  const parts = path.split("/").filter(Boolean);
  return parts.includes(SUBPAGE_DIR_NAME);
}

/** 零打扰标题提取：取首行非空文本，裁剪至 20 字，清理非法文件名字符 */
export function deriveSubpageTitle(rawText: string, maxChars = 20): string {
  const firstLine =
    rawText
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .replace(/^#{1,6}\s+/, "")
          .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
          .replace(/^[-*+]\s+/, "")
          .replace(/^>\s*/, ""),
      )
      .find((line) => line.length > 0) || "";
  const cleaned = firstLine
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, " ")
    .replace(/^\.+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "未命名子页";
  const chars = Array.from(cleaned);
  return chars.slice(0, maxChars).join("").trim() || "未命名子页";
}

/** 将提取的块数组封装为标准 .qn 文档 JSON 字符串 */
export function buildSubpageDoc(blocks: JSONContent[] | null): string {
  const content: JSONContent[] =
    blocks && blocks.length > 0 ? blocks : [{ type: "paragraph" }];
  return encodeDocument({ type: "doc", content });
}

function collectRefsFromNode(
  node: JSONContent,
  parentFolder: string,
  seen: Set<string>,
  out: SubpageRef[],
): void {
  if (!node) return;
  if (node.type === "pageCard") {
    const filename = String(node.attrs?.filename || "").trim();
    if (filename) {
      const target = resolveNoteLink(parentFolder, filename);
      if (target && isSubpagePath(target.path) && !seen.has(target.path)) {
        seen.add(target.path);
        const title =
          String(node.attrs?.title || "").trim() ||
          noteNameFromFilename(target.path.split("/").pop() || filename);
        out.push({
          path: target.path,
          relativePath: filename,
          title,
          kind: "card",
        });
      }
    }
    return;
  }

  if (node.type === "text" && Array.isArray(node.marks)) {
    const linkMark = node.marks.find((m) => m.type === "link");
    const href = String(linkMark?.attrs?.href || "").trim();
    if (href) {
      const target = resolveNoteLink(parentFolder, href);
      if (target && isSubpagePath(target.path) && !seen.has(target.path)) {
        seen.add(target.path);
        const title =
          String(node.text || "").trim() ||
          noteNameFromFilename(target.path.split("/").pop() || href);
        out.push({
          path: target.path,
          relativePath: href,
          title,
          kind: "link",
        });
      }
    }
  }

  if (Array.isArray(node.content)) {
    for (const child of node.content) {
      collectRefsFromNode(child, parentFolder, seen, out);
    }
  }
}

/**
 * 从父文档内容中按出现顺序提取指向 subpages/ 的子页面引用。
 * 以父文档正文为唯一真相源（兼容 .qn 与 .md）。
 */
export function extractSubpageRefs(
  raw: string,
  format: string,
  parentFolder: string,
): SubpageRef[] {
  const seen = new Set<string>();
  const out: SubpageRef[] = [];

  if (format === "qingji") {
    try {
      const doc = decodeDocument(raw);
      collectRefsFromNode(doc.content, parentFolder, seen, out);
    } catch {
      /* ignore malformed */
    }
    return out;
  }

  // Markdown 兼容：匹配 [标题](路径)
  const mdLinkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdLinkRe.exec(raw)) !== null) {
    const title = match[1].trim();
    const href = match[2].trim();
    const target = resolveNoteLink(parentFolder, href);
    if (target && isSubpagePath(target.path) && !seen.has(target.path)) {
      seen.add(target.path);
      out.push({
        path: target.path,
        relativePath: href,
        title: title || target.name,
        kind: "link",
      });
    }
  }
  return out;
}

/** 计算从 parentFolder 指向 targetPath 的相对路径 */
export function computeRelativeSubpagePath(
  parentFolder: string,
  targetPath: string,
): string {
  const fromParts = parentFolder ? parentFolder.split("/").filter(Boolean) : [];
  const toParts = targetPath.split("/").filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const ups = fromParts.length - common;
  const rel = [...Array(ups).fill(".."), ...toParts.slice(common)].join("/");
  return rel;
}

/**
 * 将「整段只有一个子页面链接」的段落升级为页面卡片。
 * 仅用于 .qn 文档；行内夹杂其他文字的链接保持原样。
 */
export function upgradeSubpageLinks(
  content: JSONContent,
  parentFolder: string,
): { content: JSONContent; changed: boolean } {
  if (!Array.isArray(content.content)) return { content, changed: false };
  let changed = false;
  const next = content.content.map((node) => {
    if (node.type !== "paragraph" || !Array.isArray(node.content)) return node;
    const children = node.content;
    if (children.length === 0) return node;
    if (children.some((child) => child.type !== "text")) return node;
    const meaningful = children.filter(
      (child) => typeof child.text === "string" && child.text.trim().length > 0,
    );
    if (meaningful.length === 0) return node;
    const linkHref = (child: JSONContent): string =>
      String(
        child.marks?.find((mark) => mark.type === "link")?.attrs?.href || "",
      ).trim();
    const firstHref = linkHref(meaningful[0]);
    if (!firstHref) return node;
    if (!meaningful.every((child) => linkHref(child) === firstHref)) {
      return node;
    }
    const target = resolveNoteLink(parentFolder, firstHref);
    if (!target || !isSubpagePath(target.path)) return node;
    const linkTitle = meaningful
      .map((child) => child.text || "")
      .join("")
      .trim();
    const title =
      linkTitle ||
      noteNameFromFilename(target.path.split("/").pop() || firstHref);
    changed = true;
    return {
      type: "pageGrid",
      attrs: { columns: 1 },
      content: [
        {
          type: "pageCard",
          attrs: { title, filename: firstHref, preview: "" },
        },
      ],
    } satisfies JSONContent;
  });
  return changed
    ? { content: { ...content, content: next }, changed: true }
    : { content, changed: false };
}
