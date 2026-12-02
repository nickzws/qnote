import { useEffect, useMemo, useRef, useState } from "react";
import {
  Node,
  mergeAttributes,
  textblockTypeInputRule,
  type MarkdownToken,
} from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Check, ChevronDown, Code2, Copy, Eye, ListOrdered } from "lucide-react";
import { renderMermaidSvg } from "./mermaidRender";

export const CODE_LANGUAGES = [
  { value: "plaintext", label: "纯文本" },
  { value: "mermaid", label: "Mermaid 图表" },
  { value: "go", label: "Go" },
  { value: "typescript", label: "TypeScript" },
  { value: "javascript", label: "JavaScript" },
  { value: "python", label: "Python" },
  { value: "rust", label: "Rust" },
  { value: "java", label: "Java" },
  { value: "cpp", label: "C++" },
  { value: "html", label: "HTML" },
  { value: "css", label: "CSS" },
  { value: "json", label: "JSON" },
  { value: "sql", label: "SQL" },
  { value: "bash", label: "Bash" },
] as const;

const PAGE_CODE_LANG_PREFIX = "qingji.page-default-code-lang.v1:";

export function loadPageDefaultCodeLang(pageKey: string): string {
  if (!pageKey) return "plaintext";
  try {
    return localStorage.getItem(`${PAGE_CODE_LANG_PREFIX}${pageKey}`) || "plaintext";
  } catch {
    return "plaintext";
  }
}

export function savePageDefaultCodeLang(pageKey: string, lang: string): void {
  if (!pageKey) return;
  try {
    localStorage.setItem(`${PAGE_CODE_LANG_PREFIX}${pageKey}`, lang || "plaintext");
  } catch {
    /* ignore */
  }
}

function countLines(text: string) {
  let lines = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) lines += 1;
  }
  return lines;
}

function CodeBlockView({ node, updateAttributes, editor }: NodeViewProps) {
  const language = String(node.attrs.language || "plaintext");
  const isMermaid = language.toLowerCase() === "mermaid";
  const showLineNumbers = node.attrs.showLineNumbers === true;
  const [copied, setCopied] = useState(false);
  const [mermaidMode, setMermaidMode] = useState<"preview" | "code">("preview");
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const codeStorage = (
    editor.storage as {
      codeBlock?: {
        defaultLanguage?: string;
        onSetPageDefaultLanguage?: ((lang: string) => void) | null;
      };
    }
  )?.codeBlock;
  const pageDefaultLang = codeStorage?.defaultLanguage || "plaintext";

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const mermaidSvg = useMemo(
    () => (isMermaid ? renderMermaidSvg(node.textContent) : null),
    [isMermaid, node.textContent],
  );
  const showMermaidPreview = isMermaid && mermaidMode === "preview" && Boolean(mermaidSvg);

  const lineCount = useMemo(
    () => (showLineNumbers ? countLines(node.textContent) : 1),
    [showLineNumbers, node.textContent],
  );

  const handleCopy = () => {
    const code = node.textContent;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(code).catch(() => {});
    }
    setCopied(true);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <NodeViewWrapper className="qj-code-block" data-language={language}>
      <div className="qj-code-toolbar" contentEditable={false}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <label className="qj-code-lang">
            <select
              aria-label="代码语言"
              value={language}
              disabled={!editor.isEditable}
              onChange={(e) => updateAttributes({ language: e.target.value })}
            >
              {CODE_LANGUAGES.map((lang) => (
                <option key={lang.value} value={lang.value}>
                  {lang.label}
                </option>
              ))}
              {!CODE_LANGUAGES.some((lang) => lang.value === language) && (
                <option value={language}>{language}</option>
              )}
            </select>
            <ChevronDown size={12} className="qj-code-lang-arrow" />
          </label>
          {editor.isEditable &&
            codeStorage?.onSetPageDefaultLanguage &&
            (language === pageDefaultLang && language !== "plaintext" ? (
              <span className="qj-code-default-badge" title="当前页面新建代码块默认使用此语言">
                本页默认
              </span>
            ) : (
              <button
                type="button"
                className="qj-code-set-default-btn"
                title="将此语言设为当前页面新建代码块的默认语言"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => codeStorage.onSetPageDefaultLanguage?.(language)}
              >
                设为本页默认
              </button>
            ))}
        </div>
        <div className="qj-code-actions">
          {isMermaid && (
            <button
              type="button"
              className={
                "qj-code-action-btn qj-mermaid-toggle" +
                (mermaidMode === "preview" ? " is-on" : "")
              }
              title={mermaidMode === "preview" ? "查看并编辑 Mermaid 源码" : "渲染 Mermaid 预览"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                setMermaidMode((m) => (m === "preview" ? "code" : "preview"))
              }
            >
              {mermaidMode === "preview" ? (
                <>
                  <Code2 size={13} />
                  <span>源码</span>
                </>
              ) : (
                <>
                  <Eye size={13} />
                  <span>预览</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            className={
              "qj-code-action-btn" + (showLineNumbers ? " is-on" : "")
            }
            title={showLineNumbers ? "隐藏行号" : "显示行号"}
            aria-label={showLineNumbers ? "隐藏行号" : "显示行号"}
            aria-pressed={showLineNumbers}
            disabled={!editor.isEditable}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() =>
              updateAttributes({ showLineNumbers: !showLineNumbers })
            }
          >
            <ListOrdered size={14} />
          </button>
          <button
            type="button"
            className="qj-code-copy-btn"
            title={copied ? "已复制" : "复制代码"}
            aria-label={copied ? "已复制" : "复制代码"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCopy}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
        </div>
      </div>
      {showMermaidPreview && mermaidSvg && (
        <div
          className="qj-mermaid-preview"
          contentEditable={false}
          title="双击编辑 Mermaid 源码"
          onDoubleClick={() => editor.isEditable && setMermaidMode("code")}
          dangerouslySetInnerHTML={{ __html: mermaidSvg }}
        />
      )}
      <div
        className={
          "qj-code-body" + (showMermaidPreview ? " is-hidden-source" : "")
        }
      >
        {showLineNumbers && (
          <div
            className="qj-code-gutter"
            contentEditable={false}
            aria-hidden="true"
          >
            {Array.from({ length: lineCount }, (_, i) => (
              <span key={i + 1}>{i + 1}</span>
            ))}
          </div>
        )}
        <pre className="qj-code-pre">
          <NodeViewContent as={"code" as "div"} />
        </pre>
      </div>
    </NodeViewWrapper>
  );
}

export const QingjiCodeBlock = Node.create({
  name: "codeBlock",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,

  addStorage() {
    return {
      defaultLanguage: "plaintext",
      onSetPageDefaultLanguage: null as ((lang: string) => void) | null,
    };
  },

  addAttributes() {
    return {
      language: { default: "plaintext" },
      showLineNumbers: { default: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: "pre",
        preserveWhitespace: "full",
        getAttrs: (node) => {
          if (!(node instanceof HTMLElement)) return null;
          const code = node.querySelector("code");
          const cls =
            code?.getAttribute("class") || node.getAttribute("class") || "";
          const match = /\blanguage-([a-zA-Z0-9_+-]+)\b/.exec(cls);
          const dataLang =
            node.getAttribute("data-language") ||
            code?.getAttribute("data-language") ||
            "";
          const lang = (match?.[1] || dataLang || "").trim();
          return lang ? { language: lang } : {};
        },
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["pre", mergeAttributes(HTMLAttributes), ["code", {}, 0]];
  },

  markdownTokenName: "code",

  parseMarkdown(token: MarkdownToken) {
    const rawLang =
      typeof (token as { lang?: string }).lang === "string"
        ? (token as { lang?: string }).lang!.trim().split(/\s+/)[0] || ""
        : "";
    const text =
      typeof (token as { text?: string }).text === "string"
        ? (token as { text?: string }).text!
        : "";
    return {
      type: "codeBlock",
      attrs: {
        language: rawLang || "plaintext",
        showLineNumbers: false,
      },
      content: text ? [{ type: "text", text }] : [],
    };
  },

  renderMarkdown(node) {
    const lang =
      node.attrs?.language && node.attrs.language !== "plaintext"
        ? String(node.attrs.language)
        : "";
    const text = (node.content || [])
      .map((child) => (typeof child.text === "string" ? child.text : ""))
      .join("");
    return `\`\`\`${lang}\n${text}\n\`\`\``;
  },

  addCommands() {
    return {
      setCodeBlock:
        (attributes?: { language?: string }) =>
        ({ commands }) =>
          commands.setNode(this.name, {
            language: this.storage.defaultLanguage || "plaintext",
            ...attributes,
          }),
      toggleCodeBlock:
        (attributes?: { language?: string }) =>
        ({ commands }) =>
          commands.toggleNode(this.name, "paragraph", {
            language: this.storage.defaultLanguage || "plaintext",
            ...attributes,
          }),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Alt-c": () => this.editor.commands.toggleCodeBlock(),
      Backspace: () => {
        const { empty, $anchor } = this.editor.state.selection;
        if (!empty || $anchor.parent.type.name !== this.name) return false;
        if (
          $anchor.parentOffset === 0 &&
          $anchor.parent.textContent.length === 0
        ) {
          return this.editor.commands.clearNodes();
        }
        return false;
      },
      Tab: () => {
        if (!this.editor.isActive(this.name)) return false;
        return this.editor.commands.insertContent("  ");
      },
    };
  },

  addInputRules() {
    return [
      textblockTypeInputRule({
        find: /^```([a-zA-Z0-9_-]*)\s$/,
        type: this.type,
        getAttributes: (match) => ({
          language: match[1] || this.storage.defaultLanguage || "plaintext",
        }),
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
});
