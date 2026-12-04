import type { Editor, JSONContent } from "@tiptap/core";
import { decorateMarkdownAlerts } from "./markdownAlerts";
import type { Note } from "./types";

export type PasteImageMode = "remote" | "local";

export const PASTE_IMAGE_MODE_KEY = "qingji.paste-image-mode";

let plainTextPasteUntil = 0;

/**
 * Call from keydown when the user presses `Cmd/Ctrl + Shift + V` so the
 * immediately following `paste` event bypasses smart Markdown parsing.
 */
export function markNextPastePlainText(windowMs = 600): void {
  plainTextPasteUntil = Date.now() + windowMs;
}

export function isPlainTextPasteRequested(): boolean {
  if (Date.now() <= plainTextPasteUntil) {
    plainTextPasteUntil = 0;
    return true;
  }
  return false;
}

/**
 * Computes a relative path from `fromFolder` to `targetPath` (both using `/` separators).
 */
function relativeNotePath(fromFolder: string, targetPath: string): string {
  const fromParts = fromFolder ? fromFolder.split("/").filter(Boolean) : [];
  const toParts = targetPath.split("/").filter(Boolean);
  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length - 1 &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }
  const ups = Array(fromParts.length - common).fill("..");
  return [...ups, ...toParts.slice(common)].join("/");
}

/**
 * Builds a resolver for 第三方 `[[wikilinks]]` 双链 against the notes currently
 * in the library. Returns a relative path if a matching note exists, or null.
 */
export function buildWikiLinkResolver(
  currentFolder: string,
  notes?: Note[],
): ((target: string) => string | null) | undefined {
  if (!notes || notes.length === 0) return undefined;
  return (rawTarget: string) => {
    const cleaned = rawTarget.trim().replace(/^\/+/, "");
    if (!cleaned) return null;
    const lower = cleaned.toLowerCase();
    const stripExt = lower.replace(/\.(?:qn|md)$/i, "");

    // 1. Exact path match (with or without extension)
    const byPath = notes.find((n) => {
      const p = n.path.toLowerCase();
      return p === lower || p.replace(/\.(?:qn|md)$/i, "") === stripExt;
    });
    if (byPath) return relativeNotePath(currentFolder, byPath.path);

    // 2. Same-folder name match first, then library-wide name match
    const basename = stripExt.split("/").pop() || stripExt;
    const sameFolder = notes.find(
      (n) => n.folder === currentFolder && n.name.toLowerCase() === basename,
    );
    if (sameFolder) return relativeNotePath(currentFolder, sameFolder.path);

    const anyNote = notes.find((n) => n.name.toLowerCase() === basename);
    if (anyNote) return relativeNotePath(currentFolder, anyNote.path);

    return null;
  };
}

export function readPasteImageMode(value: string | null | undefined): PasteImageMode {
  return value === "local" ? "local" : "remote";
}

export function isRemoteImageSrc(src: string): boolean {
  return /^https?:\/\//i.test(src.trim());
}

export function isInlineDataImageSrc(src: string): boolean {
  return /^data:image\//i.test(src.trim());
}

export type MarkdownPreprocessOptions = {
  /** Resolves an wikilink target (without brackets/alias) to a relative note path, or null if not found. */
  resolveWikiLink?: (target: string) => string | null;
  /** When false (e.g. lightweight Suiji editor without TableKit), flatten GFM tables into readable lines. */
  supportsTable?: boolean;
};

const CJK_BOLD_SPACE_AFTER = " \uE002";
const CJK_BOLD_SPACE_BEFORE = "\uE002 ";

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif)$/i;

/**
 * Strips a valid YAML frontmatter block (`---\n...\n---`) at the very start of
 * a Markdown document, while leaving normal `---` horizontal rules untouched.
 */
export function stripYamlFrontmatter(text: string): string {
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n+|$)/.exec(text);
  if (!match) return text;
  const body = match[1];
  const lines = body.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0) return text;
  const hasKeyValue = lines.some((l) => /^[A-Za-z0-9_\-\u4e00-\u9fff]+\s*:/.test(l));
  if (!hasKeyValue) return text;
  const allLookYaml = lines.every(
    (l) =>
      /^[A-Za-z0-9_\-\u4e00-\u9fff]+\s*:/.test(l) ||
      /^[ \t]+/.test(l) ||
      /^[ \t]*-\s+/.test(l) ||
      /^[ \t]*#/.test(l),
  );
  if (!allLookYaml) return text;
  return text.slice(match[0].length);
}

/**
 * Normalizes invisible Android/WebView whitespace characters (NBSP, zero-width
 * spaces, BOM, CRLF) so Markdown markers like `# 标题` or `- 列表` parse reliably.
 */
function normalizeClipboardMarkdownText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/[\u200B\u200C\u200D\uFEFF]/g, "");
}

/**
 * Extracts visible plain text from an HTML clipboard snippet while preserving
 * line breaks across block elements.
 */
function extractVisibleTextFromHtml(html: string): string {
  return normalizeClipboardMarkdownText(
    html
      .replace(/<style\b[\s\S]*?<\/style>/gi, "")
      .replace(/<script\b[\s\S]*?<\/script>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|tr|h[1-6]|pre|blockquote)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'"),
  );
}

/**
 * Detects whether a plain-text string contains recognizable Markdown syntax.
 */
export function looksLikeMarkdown(raw: string): boolean {
  const text = normalizeClipboardMarkdownText(raw).trim();
  if (!text) return false;

  // Block-level strong signals
  if (/^---[ \t]*\n[\s\S]+?\n---[ \t]*(?:\n|$)/.test(text) && stripYamlFrontmatter(text) !== text) {
    return true;
  }
  if (/^#{1,6}[ \t]+\S/m.test(text)) return true;
  if (/^[ \t]*(?:```|~~~)/m.test(text)) return true;
  if (/^>[ \t]?\S/m.test(text)) return true;
  if (/^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/m.test(text)) return true;
  if (/^[ \t]*[-*+][ \t]+\S/m.test(text)) return true;
  if (/^[ \t]*[·•●▪◦‣⁃∙・][ \t]+\S/m.test(text)) return true;
  if ((text.match(/^[ \t]*[·•●▪◦‣⁃∙・]\S/gm) || []).length >= 2) return true;
  if (/^[ \t]*\d+\.[ \t]+\S/m.test(text)) return true;
  if ((text.match(/^[ \t]*\d+[．、）][ \t]*\S/gm) || []).length >= 2) return true;
  if ((text.match(/^[ \t]*\d+\.(?=[\u4e00-\u9fffA-Za-z“"「『(（])/gm) || []).length >= 2) {
    return true;
  }
  if (/^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/m.test(text) && text.includes("\n")) return true;
  // GFM table: header row with pipe followed by separator row
  if (/\|.+\n[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*(?:\n|$)/.test(text)) {
    return true;
  }
  // Block math $$...$$ or \[...\]
  if (/\$\$[\s\S]+?\$\$/.test(text) || /\\\[[\s\S]+?\\\]/.test(text)) return true;
  // HTML toggle block <details>
  if (/<details\b[\s\S]*?<\/details>/i.test(text)) return true;

  // Inline strong signals
  if (/\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*/.test(text)) return true;
  if (/~~[^\s~](?:[^~\n]*[^\s~])?~~/.test(text)) return true;
  if (/==[^\s=](?:[^=\n]*[^\s=])?==/.test(text)) return true;
  if (/`[^`\n]+`/.test(text)) return true;
  if (/!?\[[^\]\n]+\]\([^)\s\n]+(?:\s+"[^"]*")?\)/.test(text)) return true;
  if (/!?\[\[[^\]\n]+\]\]/.test(text)) return true;
  if (/\\\([^\n]+?\\\)/.test(text)) return true;
  if (/<(?:u|mark)(?:\s[^>]*)?>[\s\S]+?<\/(?:u|mark)>/i.test(text)) return true;
  // Inline math $...$ (excluding currency like "$100 到 $200")
  const mathMatch = /\$(?!\$)(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(text);
  if (
    mathMatch &&
    !/^\d+(?:[.,]\d+)?\s+[^+\-*/=<>^_\\]/.test(mathMatch[1]) &&
    /[a-zA-Z\\^_=+\-*/]/.test(mathMatch[1])
  ) {
    return true;
  }

  return false;
}

/**
 * Checks whether `text/html` is merely a syntax-highlighted code/plain wrapper
 * (e.g. copied from VS Code, JetBrains, or a plain `<pre>`/`<span>` wrapper)
 * rather than genuine semantic rich-text HTML from a webpage or document app.
 */
export function isCodeEditorOrPlainHtml(html: string): boolean {
  const trimmed = html.trim();
  if (!trimmed) return true;
  const cleaned = trimmed
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<meta\b[^>]*>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .trim();
  if (!cleaned) return true;

  // Semantic rich-text tags indicate a real webpage / rich document
  const hasSemanticRichTags =
    /<(?:h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|strong|b|em|i|a|img|details|summary|mark|u|del|s|hr)\b/i.test(
      cleaned,
    );
  if (hasSemanticRichTags) return false;

  return true;
}

/**
 * Checks whether plain text has unmistakable block-level Markdown syntax that
 * should override incidental HTML wrappers.
 */
function hasStrongBlockMarkdown(plain: string): boolean {
  const text = plain.replace(/\r\n?/g, "\n");
  if (/^[ \t]*```/m.test(text)) return true;
  if (/^#{1,6}[ \t]+\S/m.test(text)) return true;
  if (/^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/m.test(text)) return true;
  if (/^>[ \t]*\[![a-zA-Z]+\]/m.test(text)) return true;
  if (/\|.+\n[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*(?:\n|$)/.test(text)) {
    return true;
  }
  if (/^\$\$[ \t]*$/m.test(text)) return true;
  return false;
}

/**
 * Decides whether a clipboard paste should be routed through the Markdown
 * parser instead of ProseMirror's default HTML/plain-text paste handler.
 */
export function shouldParseClipboardAsMarkdown(
  plain: string,
  html: string,
): boolean {
  const normalizedPlain = normalizeClipboardMarkdownText(plain);
  if (!normalizedPlain.trim()) {
    if (!html.trim()) return false;
    const htmlVisible = extractVisibleTextFromHtml(html);
    return (
      looksLikeMarkdown(htmlVisible) &&
      !/<(?:h[1-6]|table|thead|tbody)\b/i.test(html)
    );
  }
  if (!html.trim() || isCodeEditorOrPlainHtml(html)) {
    return looksLikeMarkdown(normalizedPlain);
  }
  // 安卓端微信 / AI 对话 App / 浏览器复制 Markdown 时，剪贴板常附带一层带 <a>/<b>/<p>/<div> 的外包 HTML，
  // 但 HTML 剥离标签后的可见文本里依然带着原始 Markdown 标记（如 ##、**、- [ ]、```）；
  // 只要 HTML 尚未把这些标记渲染成对应语义标签，就应优先走 Markdown 解析。
  const htmlVisibleText = extractVisibleTextFromHtml(html);
  if (looksLikeMarkdown(normalizedPlain) && looksLikeMarkdown(htmlVisibleText)) {
    // 若 HTML 里依然残留原始 Markdown 语法符号，说明 HTML 并未真正完成 Markdown 渲染
    if (
      hasStrongBlockMarkdown(htmlVisibleText) ||
      !/<(?:h[1-6]|table|thead|tbody|blockquote)\b/i.test(html)
    ) {
      return true;
    }
  }
  // Even if HTML has semantic tags (e.g. Google Gemini / AI chats copying both
  // rich HTML with <button>/<svg> noise and full Markdown source in text/plain),
  // prefer Markdown when plain text has unmistakable block-level Markdown syntax
  // and HTML won't lose exclusive rich formatting (unrepresented images / highlights).
  if (hasStrongBlockMarkdown(normalizedPlain)) {
    const hasUiNoise =
      INTERACTIVE_WIDGET_HTML_RE.test(html) ||
      /<button\b|<input\b|<svg\b/i.test(html);
    const hasUnrepresentedImg =
      /<img\b/i.test(html) &&
      !/!\[[^\]]*\]\([^)]+\)|!\[\[[^\]]+\]\]/.test(normalizedPlain);
    const hasRichHighlight = /<(?:mark|u)\b|background-color/i.test(html);
    if (
      hasUiNoise ||
      !/<(?:h[1-6]|table|blockquote|ul|ol)\b/i.test(html) ||
      (!hasUnrepresentedImg && !hasRichHighlight)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Preprocesses external Markdown (AI chats and other editors) into
 * clean Markdown that parses reliably through `@tiptap/markdown`.
 */
export function preprocessExternalMarkdown(
  raw: string,
  options?: MarkdownPreprocessOptions,
): string {
  let text = normalizeClipboardMarkdownText(raw);
  text = stripYamlFrontmatter(text);

  // Protect fenced code blocks and inline code spans from preprocessing
  const codePlaceholders: string[] = [];
  const stash = (segment: string) => {
    const id = `\uE000QJCODE${codePlaceholders.length}\uE001`;
    codePlaceholders.push(segment);
    return id;
  };

  text = text.replace(
    /(^|\n)([ \t]*(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*(?:`{3,}|~{3,})[ \t]*(?=\n|$))/g,
    (_, lead: string, block: string) => `${lead}${stash(block)}`,
  );
  text = text.replace(/(`+)([^`\n]+?)\1/g, (m) => stash(m));

  // Convert ChatGPT / DeepSeek LaTeX delimiters: \[...\] -> $$...$$ and \(...\) -> $...$
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => {
    const trimmed = expr.trim();
    return `\n$$\n${trimmed}\n$$\n`;
  });
  text = text.replace(/\\\(([^\n]+?)\\\)/g, (_, expr: string) => {
    const trimmed = expr.trim();
    return `$${trimmed}$`;
  });

  // wiki embeds ![[image.png]] or ![[image.png|alt]]
  text = text.replace(/!\[\[([^\]\n]+)\]\]/g, (full, inner: string) => {
    const [rawTarget, rawAlias] = inner.split("|");
    const target = rawTarget.trim();
    if (!target) return full;
    if (IMAGE_EXT_RE.test(target)) {
      const alias =
        rawAlias && !/^\d+(?:x\d+)?$/i.test(rawAlias.trim())
          ? rawAlias.trim()
          : "";
      const encoded = target.replace(/\s/g, "%20");
      return `![${alias}](${encoded})`;
    }
    return rawAlias?.trim() || target;
  });

  // wikilinks [[Note]] / [[Note|Alias]] / [[Note#Heading|Alias]]
  text = text.replace(/\[\[([^\]\n]+)\]\]/g, (full, inner: string) => {
    const [rawTarget, rawAlias] = inner.split("|");
    const targetWithoutAnchor = rawTarget.split("#")[0].trim();
    if (!targetWithoutAnchor) return full;
    const display =
      rawAlias?.trim() ||
      targetWithoutAnchor.split("/").pop() ||
      targetWithoutAnchor;
    const resolved = options?.resolveWikiLink?.(targetWithoutAnchor);
    if (resolved) {
      const encoded = resolved.replace(/[\s()<>]/g, (c) =>
        encodeURIComponent(c).replace(
          /[()]/g,
          (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
        ),
      );
      return `[${display}](${encoded})`;
    }
    return display;
  });

  // Normalize Unicode bullets (· / • / ● / ▪ / ◦) & Chinese/compact ordered markers (1、 / 1． / 1.中文)
  text = text.replace(/^([ \t]*)[·•●▪◦‣⁃∙・][ \t]+(?=\S)/gm, "$1- ");
  text = text.replace(/^([ \t]*)[·•●▪◦‣⁃∙・](?=[\u4e00-\u9fffA-Za-z])/gm, "$1- ");
  text = text.replace(/^([ \t]*)(\d+)[．、）][ \t]*(?=\S)/gm, "$1$2. ");
  text = text.replace(
    /^([ \t]*)(\d+)\.(?=[\u4e00-\u9fffA-Za-z“"「『(（])/gm,
    "$1$2. ",
  );

  // Collapse single blank lines between consecutive list items pasted from AI chats
  const tightenLines = text.split("\n");
  const tightened: string[] = [];
  const isOrderedLine = (l: string) => /^[ \t]*\d+\.[ \t]+\S/.test(l);
  const isBulletLine = (l: string) => /^[ \t]*[-*+][ \t]+\S/.test(l);
  for (let i = 0; i < tightenLines.length; i++) {
    const cur = tightenLines[i];
    if (
      cur.trim() === "" &&
      tightened.length > 0 &&
      i + 1 < tightenLines.length
    ) {
      const prev = tightened[tightened.length - 1];
      const next = tightenLines[i + 1];
      if (
        (isOrderedLine(prev) && isOrderedLine(next)) ||
        (isBulletLine(prev) && isBulletLine(next))
      ) {
        continue;
      }
    }
    tightened.push(cur);
  }
  text = tightened.join("\n");

  // Fix CommonMark flanking delimiter failures when **bold** touches CJK punctuation
  // (e.g. `**结论：**内容` or `支持**“无缝粘贴”**后文`).
  // Inserting a temporary space+sentinel outside `**` lets marked parse bold cleanly,
  // and the post-parse pass strips the sentinel + space with zero visible whitespace added.
  const edgePunct = /[“”‘’「」『』（）()【】《》：:，,。；;！!？?、]/;
  text = text.replace(
    /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g,
    (match, inner: string, offset: number, full: string) => {
      const prev = offset > 0 ? full[offset - 1] : "";
      const next =
        offset + match.length < full.length ? full[offset + match.length] : "";
      const prefix =
        prev && !/\s/.test(prev) && edgePunct.test(inner[0])
          ? CJK_BOLD_SPACE_BEFORE
          : "";
      const suffix =
        next && !/\s/.test(next) && edgePunct.test(inner[inner.length - 1])
          ? CJK_BOLD_SPACE_AFTER
          : "";
      return prefix || suffix ? `${prefix}${match}${suffix}` : match;
    },
  );

  // If the target editor doesn't support tables (e.g. Suiji), flatten GFM tables into readable paragraphs
  if (options?.supportsTable === false) {
    text = text.replace(
      /(^|\n)(\|.+\n[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*(?:\n\|.+)*)/g,
      (_, lead: string, tableBlock: string) => {
        const lines = tableBlock
          .split("\n")
          .filter(
            (line) =>
              !/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*$/.test(
                line,
              ),
          )
          .map((line) =>
            line
              .trim()
              .replace(/^\|/, "")
              .replace(/\|$/, "")
              .split("|")
              .map((cell) => cell.trim())
              .join(" | "),
          )
          .filter(Boolean);
        return `${lead}${lines.join("\n\n")}`;
      },
    );
  }

  // Restore code placeholders
  text = text.replace(
    /\uE000QJCODE(\d+)\uE001/g,
    (_, idx: string) => codePlaceholders[Number(idx)] ?? "",
  );

  return text;
}

/**
 * Strips temporary CJK bold helper sentinels and fixes any remaining unparsed
 * `**bold**` spans outside code blocks/inline code.
 */
function fixUnparsedCjkBold(node: JSONContent, hasBoldMark: boolean): JSONContent[] {
  if (node.type === "codeBlock") return [node];
  if (node.type === "text" && typeof node.text === "string") {
    const cleanedText = node.text
      .replaceAll(CJK_BOLD_SPACE_AFTER, "")
      .replaceAll(CJK_BOLD_SPACE_BEFORE, "")
      .replaceAll("\uE002", "");
    const nextNode =
      cleanedText === node.text ? node : { ...node, text: cleanedText };
    if (!cleanedText) return [];
    if (!hasBoldMark) return [nextNode];

    const marks = nextNode.marks || [];
    if (marks.some((m) => m.type === "code" || m.type === "bold")) {
      return [nextNode];
    }
    if (!cleanedText.includes("**")) return [nextNode];
    const re = /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g;
    let last = 0;
    let matched = false;
    const out: JSONContent[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(cleanedText)) !== null) {
      matched = true;
      if (m.index > last) {
        out.push({
          ...nextNode,
          text: cleanedText.slice(last, m.index),
        });
      }
      out.push({
        type: "text",
        text: m[1],
        marks: [...marks, { type: "bold" }],
      });
      last = m.index + m[0].length;
    }
    if (!matched) return [nextNode];
    if (last < cleanedText.length) {
      out.push({
        ...nextNode,
        text: cleanedText.slice(last),
      });
    }
    return out;
  }
  if (!node.content) return [node];
  return [
    {
      ...node,
      content: node.content.flatMap((child) =>
        fixUnparsedCjkBold(child, hasBoldMark),
      ),
    },
  ];
}

/**
 * Recursively degrades JSONContent nodes/marks that are not registered in the
 * target editor's schema (for example, when pasting rich Markdown into the
 * lightweight Suiji editor).
 */
export function sanitizeNodesForSchema(
  node: JSONContent,
  editor: Editor,
): JSONContent[] {
  const schema = editor.schema;
  const nextChildren = node.content
    ? node.content.flatMap((child) => sanitizeNodesForSchema(child, editor))
    : undefined;

  if (node.type === "text") {
    const seenMarks = new Set<string>();
    const validMarks = node.marks?.filter((m) => {
      if (!schema.marks[m.type] || seenMarks.has(m.type)) return false;
      seenMarks.add(m.type);
      return true;
    });
    return [
      {
        ...node,
        ...(validMarks && validMarks.length > 0
          ? { marks: validMarks }
          : { marks: undefined }),
      },
    ];
  }

  if (node.type && schema.nodes[node.type]) {
    // If a paragraph contains block-level image nodes (TipTap Image defaults to block),
    // split the paragraph around each block image so ProseMirror schema stays valid.
    if (
      node.type === "paragraph" &&
      nextChildren &&
      nextChildren.some(
        (c) =>
          c.type &&
          schema.nodes[c.type] &&
          !schema.nodes[c.type].isInline,
      )
    ) {
      const result: JSONContent[] = [];
      let inlineBuf: JSONContent[] = [];
      const flushBuf = () => {
        const hasMeaningful = inlineBuf.some(
          (c) => c.type !== "text" || Boolean(c.text?.trim()),
        );
        if (hasMeaningful) {
          result.push({ ...node, content: inlineBuf });
        }
        inlineBuf = [];
      };
      for (const child of nextChildren) {
        if (
          child.type &&
          schema.nodes[child.type] &&
          !schema.nodes[child.type].isInline
        ) {
          flushBuf();
          result.push(child);
        } else {
          inlineBuf.push(child);
        }
      }
      flushBuf();
      return result;
    }
    return [
      {
        ...node,
        ...(nextChildren !== undefined ? { content: nextChildren } : {}),
      },
    ];
  }

  // Graceful fallbacks for known extended block/inline nodes
  if (node.type === "callout") {
    if (schema.nodes.blockquote) {
      return [
        {
          type: "blockquote",
          content: nextChildren?.length ? nextChildren : [{ type: "paragraph" }],
        },
      ];
    }
    return nextChildren?.length ? nextChildren : [];
  }
  if (node.type === "toggleBlock") {
    const title = String(node.attrs?.title || "").trim();
    const result: JSONContent[] = [];
    if (title) {
      result.push({
        type: "paragraph",
        content: [{ type: "text", marks: schema.marks.bold ? [{ type: "bold" }] : undefined, text: title }],
      });
    }
    if (nextChildren?.length) result.push(...nextChildren);
    return result;
  }
  if (node.type === "mathBlock") {
    const latex = String(node.attrs?.latex || "").trim();
    return latex
      ? [{ type: "paragraph", content: [{ type: "text", text: `$$${latex}$$` }] }]
      : [];
  }
  if (node.type === "mathFormula") {
    const latex = String(node.attrs?.latex || "");
    return latex ? [{ type: "text", text: `$${latex}$` }] : [];
  }
  if (node.type === "table") {
    const rows: JSONContent[] = [];
    for (const row of node.content || []) {
      const cells = (row.content || [])
        .map((cell) => extractPlainText(cell).trim())
        .filter(Boolean);
      if (cells.length > 0) {
        rows.push({
          type: "paragraph",
          content: [{ type: "text", text: cells.join(" | ") }],
        });
      }
    }
    return rows;
  }
  if (node.type === "image") {
    const alt = String(node.attrs?.alt || "").trim();
    const src = String(node.attrs?.src || "").trim();
    const label = alt ? `${alt} (${src})` : src;
    return label ? [{ type: "paragraph", content: [{ type: "text", text: label }] }] : [];
  }

  // Generic fallback: unwrap children if any
  return nextChildren || [];
}

function extractPlainText(node: JSONContent): string {
  if (node.type === "text" && typeof node.text === "string") return node.text;
  if (!node.content) return "";
  return node.content.map(extractPlainText).join(" ");
}

/**
 * Collects all unique remote `http(s)://` image URLs from a JSONContent tree.
 */
export function collectRemoteImageUrls(nodes: JSONContent[]): string[] {
  const seen = new Set<string>();
  const visit = (node: JSONContent) => {
    if (
      node.type === "image" &&
      typeof node.attrs?.src === "string" &&
      isRemoteImageSrc(node.attrs.src)
    ) {
      seen.add(node.attrs.src);
    }
    node.content?.forEach(visit);
  };
  nodes.forEach(visit);
  return Array.from(seen);
}

/**
 * Replaces every `image` node whose `src` matches `oldSrc` with `newSrc`
 * without disturbing the user's current selection.
 */
export function replaceImageSrcInEditor(
  editor: Editor,
  oldSrc: string,
  newSrc: string,
): boolean {
  if (editor.isDestroyed) return false;
  const { tr } = editor.state;
  let changed = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "image" && node.attrs.src === oldSrc) {
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: newSrc });
      changed = true;
    }
  });
  if (changed) {
    editor.view.dispatch(tr);
  }
  return changed;
}

/**
 * Parses an external Markdown string into schema-safe TipTap `JSONContent[]`
 * using the editor's `@tiptap/markdown` manager + QNote post-processors.
 */
export function parseExternalMarkdownForEditor(
  editor: Editor,
  rawMarkdown: string,
  options?: MarkdownPreprocessOptions,
): JSONContent[] | null {
  const manager = editor.markdown;
  if (!manager) return null;
  const preprocessed = preprocessExternalMarkdown(rawMarkdown, {
    ...options,
    supportsTable: Boolean(editor.schema.nodes.table),
  });
  if (!preprocessed.trim()) return null;

  const parsedDoc = manager.parse(preprocessed) as JSONContent;
  const withAlerts = decorateMarkdownAlerts(parsedDoc);
  const rawContent = Array.isArray(withAlerts.content) ? withAlerts.content : [];
  if (rawContent.length === 0) return null;

  const hasBold = Boolean(editor.schema.marks.bold);
  const fixedBold = rawContent.flatMap((child) =>
    fixUnparsedCjkBold(child, hasBold),
  );
  const sanitized = fixedBold.flatMap((child) =>
    sanitizeNodesForSchema(child, editor),
  );
  return sanitized.length > 0 ? sanitized : null;
}

export type PasteFeedbackPayload = {
  plain: string;
  standaloneUrl?: string;
  insertedRange: { from: number; to: number };
};

export type HandleMarkdownPasteOptions = MarkdownPreprocessOptions & {
  /** Optional handler to localize remote image URLs after insertion. */
  onRemoteImages?: (urls: string[]) => void;
  /** Optional callback to show a brief paste format switcher capsule. */
  onPasteFeedback?: (payload: PasteFeedbackPayload) => void;
};

const INTERACTIVE_WIDGET_HTML_RE =
  /role\s*=\s*["'](?:tablist|tabpanel|tab|checkbox)["']|<input\b[^>]*type\s*=\s*["']checkbox["']|aria-checked\s*=|data-tab-group/i;

function makeParagraphNode(text: string): JSONContent {
  return text.trim()
    ? { type: "paragraph", content: [{ type: "text", text }] }
    : { type: "paragraph" };
}

function makeTaskListFromItems(
  items: { text: string; checked: boolean }[],
): JSONContent {
  return {
    type: "taskList",
    content: items.map((item) => ({
      type: "taskItem",
      attrs: { checked: item.checked },
      content: [makeParagraphNode(item.text)],
    })),
  };
}

function extractCheckboxesFromElement(
  el: Element,
): { text: string; checked: boolean }[] {
  const inputs = Array.from(
    el.querySelectorAll('input[type="checkbox"], [role="checkbox"]'),
  );
  if (inputs.length === 0) return [];
  const results: { text: string; checked: boolean }[] = [];
  const seen = new Set<string>();
  for (const box of inputs) {
    const checked =
      box instanceof HTMLInputElement
        ? box.checked || box.hasAttribute("checked")
        : box.getAttribute("aria-checked") === "true";
    const row =
      box.closest("li, label, [data-task-item], div") || box.parentElement;
    const text = (row?.textContent || "")
      .replace(/^\s*(?:\[[ xX]?\]|[☐☑✓✔○●])\s*/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    const sig = `${checked ? 1 : 0}:${text}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    results.push({ text, checked });
  }
  return results;
}

/**
 * 从外部交互式 HTML（如 AI 生成的多 Tab 分组待办小组件、网页复选列表）中
 * 无损提取结构化 TipTap 节点，避免 ProseMirror 过滤非标准标签导致内容丢失。
 */
export function extractInteractiveHtmlNodes(
  html: string,
  supportsTabGroup = true,
): JSONContent[] | null {
  if (!html || !INTERACTIVE_WIDGET_HTML_RE.test(html)) return null;
  if (typeof DOMParser === "undefined") return null;

  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const root = doc.body;
    if (!root) return null;

    // 1. 识别多 Tab 组件（role="tablist" + role="tabpanel"）
    const tablist = root.querySelector('[role="tablist"]');
    const panels = Array.from(root.querySelectorAll('[role="tabpanel"]'));
    if (tablist && panels.length > 0) {
      const tabEls = Array.from(tablist.querySelectorAll('[role="tab"]'));
      const builtPanels: JSONContent[] = panels.map((panel, idx) => {
        const title =
          tabEls[idx]?.textContent?.trim() ||
          panel.getAttribute("aria-label")?.trim() ||
          `标签 ${idx + 1}`;
        const tasks = extractCheckboxesFromElement(panel);
        if (tasks.length > 0) {
          return {
            type: "tabPanel",
            attrs: { title },
            content: [makeTaskListFromItems(tasks)],
          };
        }
        const lines = (panel.textContent || "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        return {
          type: "tabPanel",
          attrs: { title },
          content:
            lines.length > 0
              ? lines.map((l) => makeParagraphNode(l))
              : [{ type: "paragraph" }],
        };
      });

      if (supportsTabGroup && builtPanels.length > 0) {
        return [
          {
            type: "tabGroup",
            attrs: { activeIndex: 0 },
            content: builtPanels,
          },
        ];
      }
      const flat: JSONContent[] = [];
      for (const p of builtPanels) {
        flat.push({
          type: "heading",
          attrs: { level: 3 },
          content: [{ type: "text", text: String(p.attrs?.title || "标签") }],
        });
        if (Array.isArray(p.content)) flat.push(...p.content);
      }
      return flat.length > 0 ? flat : null;
    }

    // 2. 识别交互式复选框列表
    const tasks = extractCheckboxesFromElement(root);
    if (tasks.length > 0) {
      return [makeTaskListFromItems(tasks)];
    }
  } catch {
    return null;
  }
  return null;
}

export function isStandaloneHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\/[^\s]+$/i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

const UNICODE_BULLET_PREFIX_RE =
  /^[ \t]*[·•●▪◦‣⁃∙・](?:[ \t]+|(?=[\u4e00-\u9fffA-Za-z]))/;
const FAKE_ORDERED_PREFIX_RE =
  /^[ \t]*(\d+)(?:[.．、）][ \t]+|\.(?=[\u4e00-\u9fffA-Za-z“"「『(（])|[．、）](?=\S))/;

function findFirstTextNode(root: Node): Text | null {
  const walker = root.ownerDocument?.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
  );
  if (!walker) return null;
  let cur = walker.nextNode();
  while (cur) {
    if ((cur.textContent || "").length > 0) return cur as Text;
    cur = walker.nextNode();
  }
  return null;
}

function stripLeadingListMarker(el: Element, re: RegExp): void {
  const firstText = findFirstTextNode(el);
  if (!firstText || !firstText.textContent) return;
  const cleaned = firstText.textContent.replace(re, "");
  if (cleaned !== firstText.textContent) {
    firstText.textContent = cleaned;
  }
}

function detectFakeListItem(
  el: Element,
): { kind: "ol" | "ul"; start?: number } | null {
  const tag = el.tagName.toLowerCase();
  if (tag !== "p" && tag !== "div") return null;
  if (el.querySelector("p, div, ul, ol, table, pre, blockquote, h1, h2, h3, h4, h5, h6")) {
    return null;
  }
  const text = normalizeClipboardMarkdownText(el.textContent || "");
  if (!text.trim()) return null;
  if (UNICODE_BULLET_PREFIX_RE.test(text)) {
    return { kind: "ul" };
  }
  const om = FAKE_ORDERED_PREFIX_RE.exec(text);
  if (om) {
    return { kind: "ol", start: Number(om[1]) || 1 };
  }
  return null;
}

/**
 * Normalizes Google Gemini / web-chat HTML where list items were emitted as
 * plain `<p>` / `<div>` elements starting with `1. ` / `· ` instead of semantic `<ol>` / `<ul>`.
 */
export function normalizeFakeListHtml(html: string): string | null {
  if (!html.trim() || typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  let changed = false;

  doc.querySelectorAll("li").forEach((li) => {
    const firstText = findFirstTextNode(li);
    if (
      firstText?.textContent &&
      UNICODE_BULLET_PREFIX_RE.test(firstText.textContent)
    ) {
      firstText.textContent = firstText.textContent.replace(
        UNICODE_BULLET_PREFIX_RE,
        "",
      );
      changed = true;
    }
  });

  const containers: Element[] = [
    doc.body,
    ...Array.from(doc.body.querySelectorAll("div, section, article, blockquote")),
  ];

  for (const container of containers) {
    const children = Array.from(container.children);
    let i = 0;
    while (i < children.length) {
      const firstInfo = detectFakeListItem(children[i]);
      if (!firstInfo) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < children.length) {
        const nextInfo = detectFakeListItem(children[j]);
        if (!nextInfo || nextInfo.kind !== firstInfo.kind) break;
        j++;
      }
      const runLen = j - i;
      const shouldConvert =
        firstInfo.kind === "ul"
          ? runLen >= 1
          : runLen >= 2 || firstInfo.start === 1;
      if (!shouldConvert) {
        i = j;
        continue;
      }

      const listEl = doc.createElement(firstInfo.kind);
      if (firstInfo.kind === "ol" && firstInfo.start && firstInfo.start > 1) {
        listEl.setAttribute("start", String(firstInfo.start));
      }
      const anchor = children[i];
      container.insertBefore(listEl, anchor);

      const markerRe =
        firstInfo.kind === "ul"
          ? UNICODE_BULLET_PREFIX_RE
          : FAKE_ORDERED_PREFIX_RE;
      for (let k = i; k < j; k++) {
        const itemEl = children[k];
        stripLeadingListMarker(itemEl, markerRe);
        const li = doc.createElement("li");
        const p = doc.createElement("p");
        while (itemEl.firstChild) {
          p.appendChild(itemEl.firstChild);
        }
        li.appendChild(p);
        listEl.appendChild(li);
        itemEl.remove();
      }
      changed = true;
      i = j;
    }
  }

  return changed ? doc.body.innerHTML : null;
}

/**
 * Handles a ProseMirror `paste` event, routing Markdown clipboards & external
 * interactive HTML widgets through structured parsers with zero text loss.
 */
export function handleSmartMarkdownPaste(
  editor: Editor | null,
  event: ClipboardEvent,
  options?: HandleMarkdownPasteOptions,
): boolean {
  if (!editor || !editor.isEditable) return false;
  if (isPlainTextPasteRequested()) return false;
  const clipboard = event.clipboardData;
  if (!clipboard) return false;

  // Never transform pastes inside a code block
  if (editor.isActive("codeBlock")) return false;

  // If clipboard contains binary image files (e.g., screenshot), let native/image handlers deal with it
  if (
    Array.from(clipboard.items || []).some((item) =>
      item.type.startsWith("image/"),
    ) &&
    !clipboard.getData("text/plain")
  ) {
    return false;
  }

  const rawPlain = clipboard.getData("text/plain") || "";
  const html = clipboard.getData("text/html") || "";
  const plain = rawPlain.trim()
    ? rawPlain
    : html.trim()
      ? extractVisibleTextFromHtml(html)
      : "";

  // Preserve TSV table paste inside tables
  if (editor.isActive("table") && plain.includes("\t")) {
    return false;
  }

  // 1. 优先识别外部交互式小组件 HTML（如多 Tab 分组待办 / 复选列表），防止被 ProseMirror 过滤丢字
  const supportsTabGroup = Boolean(editor.schema.nodes.tabGroup);
  const widgetNodes = extractInteractiveHtmlNodes(html, supportsTabGroup);
  if (widgetNodes && widgetNodes.length > 0) {
    event.preventDefault();
    const fromBefore = editor.state.selection.from;
    const ok = insertParsedMarkdownNodes(editor, widgetNodes, options);
    if (ok && plain.trim()) {
      options?.onPasteFeedback?.({
        plain,
        insertedRange: { from: fromBefore, to: editor.state.selection.to },
      });
    }
    return ok;
  }

  // 2. 独立网址粘贴：正常插入链接，同时通知底部胶囊提供「转为网址卡片」快捷转换
  const standaloneUrl = isStandaloneHttpUrl(rawPlain);
  if (standaloneUrl && editor.schema.nodes.linkBookmark) {
    event.preventDefault();
    const fromBefore = editor.state.selection.from;
    const linkNode: JSONContent = {
      type: "text",
      text: standaloneUrl,
      marks: [{ type: "link", attrs: { href: standaloneUrl } }],
    };
    editor.chain().focus().insertContent(linkNode).run();
    options?.onPasteFeedback?.({
      plain: standaloneUrl,
      standaloneUrl,
      insertedRange: { from: fromBefore, to: editor.state.selection.to },
    });
    return true;
  }

  // 3. 标准 Markdown 智能粘贴；若 HTML 含非标准交互容器可能丢字，自动回退 text/plain
  const shouldMarkdown = shouldParseClipboardAsMarkdown(rawPlain, html);
  const htmlMayDropText =
    !shouldMarkdown &&
    Boolean(html.trim()) &&
    Boolean(plain.trim()) &&
    (INTERACTIVE_WIDGET_HTML_RE.test(html) ||
      /<button\b|<input\b|<svg\b/i.test(html));

  if (!shouldMarkdown && !htmlMayDropText) {
    const normalizedHtml = normalizeFakeListHtml(html);
    if (!normalizedHtml) {
      return false;
    }
    event.preventDefault();
    const fromBefore = editor.state.selection.from;
    const ok = editor.chain().focus().insertContent(normalizedHtml).run();
    if (ok && plain.trim() && (plain.includes("\n") || plain.length > 16)) {
      options?.onPasteFeedback?.({
        plain,
        insertedRange: { from: fromBefore, to: editor.state.selection.to },
      });
    }
    return ok;
  }

  const parsePlainAsMarkdown = shouldMarkdown || looksLikeMarkdown(plain);
  const nodes =
    (parsePlainAsMarkdown
      ? parseExternalMarkdownForEditor(editor, plain, options)
      : null) ??
    plain
      .split(/\r?\n/)
      .map((line) => line.trimEnd())
      .filter((line) => line.trim().length > 0)
      .map((line) => makeParagraphNode(line));
  if (!nodes || nodes.length === 0) return false;

  event.preventDefault();
  const fromBefore = editor.state.selection.from;
  const ok = insertParsedMarkdownNodes(editor, nodes, options);
  if (ok && plain.trim() && (plain.includes("\n") || plain.length > 16)) {
    options?.onPasteFeedback?.({
      plain,
      insertedRange: { from: fromBefore, to: editor.state.selection.to },
    });
  }
  return ok;
}

/**
 * Inserts parsed Markdown nodes into the editor, preserving block-level types
 * when pasting into an empty paragraph and optionally localizing remote images.
 */
export function insertParsedMarkdownNodes(
  editor: Editor,
  nodes: JSONContent[],
  options?: HandleMarkdownPasteOptions,
): boolean {
  if (!nodes || nodes.length === 0) return false;

  // When pasting block-level Markdown (e.g. `# Heading`, lists, code blocks, tables)
  // into an empty paragraph (both top-level and inside `qaBlock` answers), replacing
  // the empty paragraph node itself preserves the first node's block type instead of
  // letting ProseMirror's default `insertContent` merge a `heading` down into `paragraph`.
  const { selection } = editor.state;
  const { $from } = selection;
  const firstNode = nodes[0];
  const firstIsBlock =
    Boolean(firstNode?.type) &&
    Boolean(editor.schema.nodes[firstNode.type!]) &&
    !editor.schema.nodes[firstNode.type!].isInline;
  const inEmptyParagraph =
    selection.empty &&
    $from.parent.type.name === "paragraph" &&
    $from.parent.content.size === 0 &&
    $from.depth >= 1;

  if (inEmptyParagraph && firstIsBlock) {
    editor
      .chain()
      .focus()
      .insertContentAt({ from: $from.before(), to: $from.after() }, nodes)
      .run();
  } else {
    editor.chain().focus().insertContent(nodes).run();
  }

  if (options?.onRemoteImages) {
    const urls = collectRemoteImageUrls(nodes);
    if (urls.length > 0) {
      options.onRemoteImages(urls);
    }
  }
  return true;
}

/**
 * Fallback for Android OEM keyboards (e.g. Gboard/MIUI/HarmonyOS clipboard strip)
 * that insert pasted Markdown via `beforeinput` (`insertFromPaste` or multi-line
 * `insertText`) without firing a standard DOM `paste` event.
 */
export function handleAndroidBeforeInputMarkdown(
  editor: Editor | null,
  event: InputEvent,
  options?: HandleMarkdownPasteOptions,
): boolean {
  if (!editor || !editor.isEditable) return false;
  if (editor.isActive("codeBlock")) return false;
  const inputType = event.inputType || "";
  if (inputType !== "insertFromPaste" && inputType !== "insertText") {
    return false;
  }
  const dt = event.dataTransfer;
  const rawPlain = dt?.getData("text/plain") || event.data || "";
  const html = dt?.getData("text/html") || "";
  // For plain `insertText` (not explicitly `insertFromPaste`), only intercept
  // multi-line clipboard-style chunks so normal typing / IME input is untouched.
  if (inputType === "insertText" && !rawPlain.includes("\n")) {
    return false;
  }
  const plain = rawPlain.trim()
    ? rawPlain
    : html.trim()
      ? extractVisibleTextFromHtml(html)
      : "";
  if (!plain.trim() || !shouldParseClipboardAsMarkdown(rawPlain, html)) {
    return false;
  }
  const nodes = parseExternalMarkdownForEditor(editor, plain, options);
  if (!nodes || nodes.length === 0) return false;
  event.preventDefault();
  return insertParsedMarkdownNodes(editor, nodes, options);
}
