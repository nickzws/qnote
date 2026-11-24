import type { JSONContent } from "@tiptap/core";

/** Encode a filesystem path once before storing it as a Markdown-compatible URL. */
export function encodeAssetPath(path: string): string {
  return path
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");
}

export function renderImageMarkdown(node: JSONContent): string {
  const src = String(node.attrs?.src || "").replace(/[\s()<>#?]/g, (c) =>
    encodeURIComponent(c).replace(
      /[()]/g,
      (v) => `%${v.charCodeAt(0).toString(16).toUpperCase()}`,
    ),
  );
  const alt = String(node.attrs?.alt || "").replace(/[\\\[\]]/g, "\\$&");
  const title = String(node.attrs?.title || "").replace(/[\\"]/g, "\\$&");
  return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
}
