import type { Note } from "./types";

export function readLastOpened(
  value: string | null,
  root: string,
): Note | null {
  if (!value || !root) return null;
  try {
    const stored: unknown = JSON.parse(value);
    if (!stored || typeof stored !== "object") return null;
    const candidate = stored as { root?: unknown; path?: unknown };
    if (candidate.root !== root || typeof candidate.path !== "string")
      return null;
    const path = candidate.path;
    if (
      !path ||
      path.startsWith("/") ||
      path.includes("\\") ||
      path.includes("\0")
    )
      return null;
    const parts = path.split("/");
    if (parts.some((part) => !part || part === "." || part === ".."))
      return null;
    const filename = parts.pop()!;
    const format = filename.endsWith(".qingji")
      ? "qingji"
      : filename.endsWith(".md")
        ? "md"
        : null;
    if (!format) return null;
    return {
      path,
      name: filename.replace(/\.(qingji|md)$/, ""),
      folder: parts.join("/"),
      format,
    };
  } catch {
    return null;
  }
}
