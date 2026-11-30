import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

type TokenKind = "keyword" | "string" | "number" | "comment" | "func";

type Token = { start: number; end: number; kind: TokenKind };

type CodeBlockInfo = { pos: number; text: string; language: string };

type HighlightState = {
  blocks: CodeBlockInfo[];
  decorations: DecorationSet;
};

const JS_KEYWORDS = [
  "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "default", "break", "continue", "new", "class",
  "extends", "super", "this", "import", "from", "export", "async", "await",
  "try", "catch", "finally", "throw", "typeof", "instanceof", "in", "of",
  "void", "delete", "yield", "static", "get", "set", "true", "false", "null",
  "undefined", "interface", "type", "enum", "implements", "public", "private",
  "protected", "readonly", "as", "satisfies", "declare", "namespace",
  "abstract", "keyof", "infer", "never", "any", "unknown", "string", "number",
  "boolean", "object", "symbol", "bigint",
];

const KEYWORDS: Record<string, string[]> = {
  javascript: JS_KEYWORDS,
  typescript: JS_KEYWORDS,
  go: [
    "package", "import", "func", "return", "if", "else", "for", "range",
    "switch", "case", "default", "break", "continue", "type", "struct",
    "interface", "map", "chan", "go", "defer", "select", "var", "const", "nil",
    "true", "false", "make", "new", "len", "cap", "append", "error", "string",
    "int", "int64", "float64", "bool", "byte", "rune",
  ],
  python: [
    "def", "class", "return", "if", "elif", "else", "for", "while", "in",
    "not", "and", "or", "is", "none", "true", "false", "import", "from", "as",
    "with", "try", "except", "finally", "raise", "lambda", "yield", "async",
    "await", "pass", "break", "continue", "global", "nonlocal", "assert",
    "del", "match", "case", "self",
  ],
  rust: [
    "fn", "let", "mut", "pub", "use", "mod", "struct", "enum", "impl", "trait",
    "for", "while", "loop", "if", "else", "match", "return", "break",
    "continue", "as", "where", "self", "super", "crate", "dyn", "ref", "move",
    "async", "await", "const", "static", "unsafe", "extern", "type", "in",
    "some", "none", "ok", "err", "true", "false", "str", "string", "i32",
    "i64", "u32", "u64", "f32", "f64", "usize", "bool",
  ],
  sql: [
    "select", "from", "where", "insert", "into", "values", "update", "set",
    "delete", "create", "table", "alter", "drop", "index", "join", "left",
    "right", "inner", "outer", "on", "group", "by", "order", "having",
    "limit", "offset", "as", "and", "or", "not", "null", "is", "in",
    "between", "like", "distinct", "union", "all", "case", "when", "then",
    "else", "end", "primary", "key", "foreign", "references", "default",
    "count", "sum", "avg", "min", "max",
  ],
  bash: [
    "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
    "until", "case", "esac", "function", "return", "exit", "export", "local",
    "readonly", "source", "alias", "echo", "cd", "ls", "pwd", "mkdir", "rm",
    "cp", "mv", "cat", "grep", "sed", "awk", "chmod", "chown", "curl", "wget",
    "git", "npm", "yarn", "pnpm", "node", "python", "pip", "cargo", "rustc",
    "make", "sudo", "brew", "docker", "kubectl", "systemctl", "touch",
  ],
  json: ["true", "false", "null"],
};

const LINE_COMMENTS: Record<string, string[]> = {
  javascript: ["//"],
  typescript: ["//"],
  go: ["//"],
  rust: ["//"],
  python: ["#"],
  bash: ["#"],
  sql: ["--"],
};

const BLOCK_COMMENTS: Record<string, [string, string]> = {
  javascript: ["/*", "*/"],
  typescript: ["/*", "*/"],
  go: ["/*", "*/"],
  rust: ["/*", "*/"],
  css: ["/*", "*/"],
  sql: ["/*", "*/"],
  html: ["<!--", "-->"],
};

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  rs: "rust",
  golang: "go",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  html: "html",
  xml: "html",
  postgres: "sql",
  postgresql: "sql",
  mysql: "sql",
  plaintext: "",
  plain: "",
  text: "",
  "": "",
};

function normalizeLanguage(value: unknown): string {
  const raw = String(value || "").toLowerCase().trim();
  if (raw in LANGUAGE_ALIASES) return LANGUAGE_ALIASES[raw];
  return raw;
}

/** Minimal, allocation-friendly tokenizer: keywords / strings / comments / numbers / calls. */
function tokenizeCode(text: string, language: string): Token[] {
  const lang = normalizeLanguage(language);
  if (!lang) return [];
  const keywords = new Set(KEYWORDS[lang] || []);
  const lineComments = LINE_COMMENTS[lang] || [];
  const block = BLOCK_COMMENTS[lang];
  const tokens: Token[] = [];
  let i = 0;

  const push = (start: number, end: number, kind: TokenKind) => {
    if (end > start) tokens.push({ start, end, kind });
    i = end;
  };

  while (i < text.length) {
    const ch = text[i];

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }

    if (block && text.startsWith(block[0], i)) {
      const close = text.indexOf(block[1], i + block[0].length);
      push(i, close === -1 ? text.length : close + block[1].length, "comment");
      continue;
    }

    const linePrefix = lineComments.find((prefix) => text.startsWith(prefix, i));
    if (linePrefix) {
      const newline = text.indexOf("\n", i);
      push(i, newline === -1 ? text.length : newline, "comment");
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === ch) {
          j += 1;
          break;
        }
        if (ch !== "`" && text[j] === "\n") break;
        j += 1;
      }
      push(i, j, "string");
      continue;
    }

    if (ch >= "0" && ch <= "9") {
      let j = i + 1;
      while (j < text.length && /[\w.]/.test(text[j])) j += 1;
      push(i, j, "number");
      continue;
    }

    if (/[A-Za-z_$]/.test(ch)) {
      let j = i + 1;
      while (j < text.length && /[\w$]/.test(text[j])) j += 1;
      const word = text.slice(i, j).toLowerCase();
      if (keywords.has(word)) {
        push(i, j, "keyword");
        continue;
      }
      let k = j;
      while (k < text.length && (text[k] === " " || text[k] === "\t")) k += 1;
      if (text[k] === "(") push(i, j, "func");
      else i = j;
      continue;
    }

    i += 1;
  }

  return tokens;
}

function collectCodeBlocks(doc: ProseMirrorNode): CodeBlockInfo[] {
  const blocks: CodeBlockInfo[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") {
      blocks.push({
        pos: pos + 1,
        text: node.textContent,
        language: String(node.attrs?.language || ""),
      });
      return false;
    }
    return true;
  });
  return blocks;
}

function buildDecorations(
  doc: ProseMirrorNode,
  blocks: CodeBlockInfo[],
): DecorationSet {
  const decorations: Decoration[] = [];
  for (const block of blocks) {
    if (!block.text) continue;
    for (const token of tokenizeCode(block.text, block.language)) {
      decorations.push(
        Decoration.inline(block.pos + token.start, block.pos + token.end, {
          class: `qj-tok-${token.kind}`,
        }),
      );
    }
  }
  return DecorationSet.create(doc, decorations);
}

export const CodeHighlight = Extension.create({
  name: "codeHighlight",

  addProseMirrorPlugins() {
    const key = new PluginKey<HighlightState>("qingjiCodeHighlight");
    return [
      new Plugin<HighlightState>({
        key,
        state: {
          init: (_config, state) => {
            const blocks = collectCodeBlocks(state.doc);
            return {
              blocks,
              decorations: buildDecorations(state.doc, blocks),
            };
          },
          apply: (tr, previous) => {
            if (!tr.docChanged) return previous;
            // 没有代码块的笔记是绝大多数。此时只要事务没有插入代码块，
            // 就完全不必遍历整篇文档，也不必重新分词。
            const insertedCodeBlock = tr.steps.some((step) => {
              try {
                return JSON.stringify(step.toJSON()).includes('"codeBlock"');
              } catch {
                return true;
              }
            });
            const mappedDecorations = previous.decorations.map(
              tr.mapping,
              tr.doc,
            );
            if (!insertedCodeBlock) {
              if (previous.blocks.length === 0) {
                return { blocks: [], decorations: mappedDecorations };
              }
              // 单步事务（正常打字）只在改动范围没碰到任何代码块时复用旧的高亮
              if (tr.steps.length === 1) {
                const ranges: { from: number; to: number }[] = [];
                tr.steps[0]
                  .getMap()
                  .forEach((oldStart, oldEnd) =>
                    ranges.push({ from: oldStart, to: oldEnd }),
                  );
                const touched = previous.blocks.some((block) =>
                  ranges.some(
                    (range) =>
                      range.from <= block.pos + block.text.length + 1 &&
                      range.to >= block.pos - 1,
                  ),
                );
                if (ranges.length > 0 && !touched) {
                  return {
                    blocks: previous.blocks.map((block) => ({
                      ...block,
                      pos: tr.mapping.map(block.pos, 1),
                    })),
                    decorations: mappedDecorations,
                  };
                }
              }
            }
            const blocks = collectCodeBlocks(tr.doc);
            const unchanged =
              blocks.length === previous.blocks.length &&
              blocks.every(
                (block, index) =>
                  block.text === previous.blocks[index].text &&
                  block.language === previous.blocks[index].language,
              );
            if (unchanged) {
              return {
                blocks,
                decorations: previous.decorations.map(tr.mapping, tr.doc),
              };
            }
            return {
              blocks,
              decorations: buildDecorations(tr.doc, blocks),
            };
          },
        },
        props: {
          decorations(state) {
            return key.getState(state)?.decorations ?? null;
          },
        },
      }),
    ];
  },
});
