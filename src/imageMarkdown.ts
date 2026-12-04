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

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function normalizeDimAttr(raw: unknown): string {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return `${Math.round(raw)}px`;
  }
  if (typeof raw === "string") {
    return raw.trim();
  }
  return "";
}

export function renderImageMarkdown(node: JSONContent): string {
  const rawSrc = String(node.attrs?.src || "");
  const src = rawSrc.replace(/[\s()<>#?]/g, (c) =>
    encodeURIComponent(c).replace(
      /[()]/g,
      (v) => `%${v.charCodeAt(0).toString(16).toUpperCase()}`,
    ),
  );
  const rawAlt = String(node.attrs?.alt || "");
  const rawTitle = String(node.attrs?.title || "");

  const width = normalizeDimAttr(node.attrs?.width);
  const height = normalizeDimAttr(node.attrs?.height);
  const rawAlign = String(node.attrs?.align || "").trim();
  const align =
    rawAlign === "left" || rawAlign === "center" || rawAlign === "right"
      ? rawAlign
      : "";
  const caption = String(node.attrs?.caption || "").trim();
  const bordered = Boolean(node.attrs?.bordered);

  if (!width && !height && !align && !caption && !bordered) {
    const alt = rawAlt.replace(/[\\\[\]]/g, "\\$&");
    const title = rawTitle.replace(/[\\"]/g, "\\$&");
    return title ? `![${alt}](${src} "${title}")` : `![${alt}](${src})`;
  }

  const attrs: string[] = [
    `src="${escapeHtmlAttr(src)}"`,
    `alt="${escapeHtmlAttr(rawAlt)}"`,
  ];
  if (rawTitle) {
    attrs.push(`title="${escapeHtmlAttr(rawTitle)}"`);
  }
  if (width) {
    attrs.push(`width="${escapeHtmlAttr(width)}"`);
  }
  if (height) {
    attrs.push(`height="${escapeHtmlAttr(height)}"`);
  }
  if (align) {
    attrs.push(`data-align="${align}"`);
  }
  if (caption) {
    attrs.push(`data-caption="${escapeHtmlAttr(caption)}"`);
  }
  if (bordered) {
    attrs.push(`data-bordered="true"`);
  }

  const styles: string[] = ["max-width:100%"];
  if (width) styles.push(`width:${width}`);
  if (height) styles.push(`height:${height}`);
  if (align === "center") {
    styles.push("display:block", "margin-left:auto", "margin-right:auto");
  } else if (align === "right") {
    styles.push("display:block", "margin-left:auto", "margin-right:0");
  } else if (align === "left") {
    styles.push("display:block", "margin-left:0", "margin-right:auto");
  }
  if (bordered) {
    styles.push("border:1px solid rgba(15,23,42,0.14)", "border-radius:8px");
  }
  attrs.push(`style="${escapeHtmlAttr(styles.join(";"))}"`);

  return `<img ${attrs.join(" ")} />`;
}
