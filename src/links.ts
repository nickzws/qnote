import type { Note } from "./types";

/** Resolve a Markdown link relative to its note and keep it inside the library. */
export function resolveNoteLink(folder: string, href: string): Note | null {
  const raw = href.trim().split("#", 1)[0];
  if (
    !raw ||
    raw.startsWith("/") ||
    raw.includes("?") ||
    /^[a-z][a-z\d+.-]*:/i.test(raw)
  )
    return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (
    decoded.startsWith("/") ||
    decoded.includes("\\") ||
    decoded.includes("\0")
  )
    return null;
  const parts = folder ? folder.split("/") : [];
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  const filename = parts.pop();
  if (!filename) return null;
  const format = filename.endsWith(".qingji")
    ? "qingji"
    : filename.endsWith(".md")
      ? "md"
      : null;
  if (!format) return null;
  const parent = parts.join("/");
  return {
    path: [...parts, filename].join("/"),
    name: filename.replace(/\.(qingji|md)$/, ""),
    folder: parent,
    format,
  };
}

export function isExternalLink(href: string): boolean {
  try {
    const url = new URL(href);
    return (
      (url.protocol === "https:" || url.protocol === "http:") && !!url.hostname
    );
  } catch {
    return false;
  }
}
