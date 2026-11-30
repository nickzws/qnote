import { Node, mergeAttributes, type MarkdownToken } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import katex from "katex";
import "katex/dist/katex.min.css";

const SUPERSCRIPTS: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
  x: "ˣ",
};

const SUBSCRIPTS: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  a: "ₐ",
  e: "ₑ",
  i: "ᵢ",
  n: "ₙ",
  x: "ₓ",
};

const SYMBOLS: [RegExp, string][] = [
  [/\\alpha(?![A-Za-z])/g, "α"],
  [/\\beta(?![A-Za-z])/g, "β"],
  [/\\gamma(?![A-Za-z])/g, "γ"],
  [/\\delta(?![A-Za-z])/g, "δ"],
  [/\\epsilon(?![A-Za-z])/g, "ε"],
  [/\\theta(?![A-Za-z])/g, "θ"],
  [/\\lambda(?![A-Za-z])/g, "λ"],
  [/\\mu(?![A-Za-z])/g, "μ"],
  [/\\pi(?![A-Za-z])/g, "π"],
  [/\\sigma(?![A-Za-z])/g, "σ"],
  [/\\omega(?![A-Za-z])/g, "ω"],
  [/\\Delta(?![A-Za-z])/g, "Δ"],
  [/\\Sigma(?![A-Za-z])/g, "Σ"],
  [/\\Omega(?![A-Za-z])/g, "Ω"],
  [/\\sum(?![A-Za-z])/g, "∑"],
  [/\\prod(?![A-Za-z])/g, "∏"],
  [/\\int(?![A-Za-z])/g, "∫"],
  [/\\infty(?![A-Za-z])/g, "∞"],
  [/\\pm(?![A-Za-z])/g, "±"],
  [/\\times(?![A-Za-z])/g, "×"],
  [/\\cdot(?![A-Za-z])/g, "·"],
  [/\\div(?![A-Za-z])/g, "÷"],
  [/\\le(?![A-Za-z])/g, "≤"],
  [/\\ge(?![A-Za-z])/g, "≥"],
  [/\\ne(?![A-Za-z])/g, "≠"],
  [/\\approx(?![A-Za-z])/g, "≈"],
  [/\\to(?![A-Za-z])|\\rightarrow(?![A-Za-z])/g, "→"],
  [/\\leftarrow(?![A-Za-z])/g, "←"],
  [/\\Rightarrow(?![A-Za-z])/g, "⇒"],
  [/\\in(?![A-Za-z])/g, "∈"],
  [/\\subset(?![A-Za-z])/g, "⊂"],
  [/\\cup(?![A-Za-z])/g, "∪"],
  [/\\cap(?![A-Za-z])/g, "∩"],
  [/\\forall(?![A-Za-z])/g, "∀"],
  [/\\exists(?![A-Za-z])/g, "∃"],
  [/\\partial(?![A-Za-z])/g, "∂"],
];

function mapChars(text: string, table: Record<string, string>): string {
  return Array.from(text)
    .map((ch) => table[ch] ?? ch)
    .join("");
}

/** Converts common LaTeX expressions into clean readable mathematical notation. */
export function renderLatexPreview(latex: string): string {
  let out = latex.trim();
  if (!out) return "";
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1) / ($2)");
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
  out = out.replace(/\\sqrt\s+([^\s{}]+)/g, "√$1");
  for (const [pattern, replacement] of SYMBOLS) {
    out = out.replace(pattern, replacement);
  }
  out = out.replace(/\^\{([^{}]+)\}/g, (_, g: string) =>
    mapChars(g, SUPERSCRIPTS),
  );
  out = out.replace(/\^([A-Za-z0-9+\-])/g, (_, g: string) =>
    mapChars(g, SUPERSCRIPTS),
  );
  out = out.replace(/_\{([^{}]+)\}/g, (_, g: string) =>
    mapChars(g, SUBSCRIPTS),
  );
  out = out.replace(/_([A-Za-z0-9+\-])/g, (_, g: string) =>
    mapChars(g, SUBSCRIPTS),
  );
  return out;
}

/** Renders LaTeX to KaTeX HTML; returns null on empty input or unexpected failure. */
export function renderKatexHtml(
  latex: string,
  displayMode: boolean,
): string | null {
  const trimmed = latex.trim();
  if (!trimmed) return null;
  try {
    return katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: "ignore",
      output: "htmlAndMathml",
    });
  } catch {
    return null;
  }
}

/** Checks if a `$...$` capture looks like plain currency prose (e.g. `$100 到 $200`). */
function looksLikeCurrencySpan(inner: string): boolean {
  // Starts with a number followed by whitespace and non-math text, e.g. "100 到 " or "50 or "
  if (/^\d+(?:[.,]\d+)?\s+[^+\-*/=<>^_\\]/.test(inner)) return true;
  // Pure digits with comma/space prose like "100, "
  if (/^\d[\d,.]*\s*[,，;；]/.test(inner)) return true;
  return false;
}

export function mathFormula(
  onEdit?: (pos: number, latex: string) => void,
) {
  function FormulaView({ node, getPos, editor }: NodeViewProps) {
    const latex = String(node.attrs.latex || "");
    const katexHtml = renderKatexHtml(latex, false);
    const fallback = renderLatexPreview(latex) || latex || "√x";
    return (
      <NodeViewWrapper
        as="span"
        className="math-formula-inline"
        data-latex={latex}
        contentEditable={false}
        title={latex ? `公式：${latex}（点击编辑）` : "点击编辑公式"}
        onClick={() => {
          if (!editor.isEditable || !onEdit) return;
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos === "number") onEdit(pos, latex);
        }}
      >
        {katexHtml ? (
          <span
            className="math-formula-katex"
            dangerouslySetInnerHTML={{ __html: katexHtml }}
          />
        ) : (
          fallback
        )}
      </NodeViewWrapper>
    );
  }

  return Node.create({
    name: "mathFormula",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,

    addAttributes() {
      return {
        latex: { default: "" },
      };
    },

    parseHTML() {
      return [
        {
          tag: "span[data-math-formula]",
          getAttrs: (el) => ({
            latex:
              el instanceof HTMLElement
                ? el.getAttribute("data-latex") || ""
                : "",
          }),
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const latex = String(HTMLAttributes.latex || "");
      return [
        "span",
        mergeAttributes(HTMLAttributes, {
          "data-math-formula": "",
          "data-latex": latex,
        }),
        renderLatexPreview(latex) || latex,
      ];
    },

    renderMarkdown(node) {
      const latex = String(node.attrs?.latex || "");
      return `$${latex}$`;
    },

    parseMarkdown(token: MarkdownToken) {
      const latex = String((token as { latex?: string }).latex ?? "");
      return { type: "mathFormula", attrs: { latex } };
    },

    markdownTokenizer: {
      name: "mathFormula",
      level: "inline" as const,
      start(src: string) {
        return src.indexOf("$");
      },
      tokenize(src: string) {
        // Avoid matching $$ (block math) or currency like "$100 到 $200"
        const match = /^\$(?!\$)(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/.exec(
          src,
        );
        if (!match) return undefined;
        const inner = match[1];
        if (looksLikeCurrencySpan(inner)) return undefined;
        return {
          type: "mathFormula",
          raw: match[0],
          latex: inner,
        };
      },
    },

    addNodeView() {
      return ReactNodeViewRenderer(FormulaView);
    },
  });
}

export function mathBlock(
  onEdit?: (pos: number, latex: string) => void,
) {
  function MathBlockView({ node, getPos, editor }: NodeViewProps) {
    const latex = String(node.attrs.latex || "");
    const katexHtml = renderKatexHtml(latex, true);
    const fallback = renderLatexPreview(latex) || latex || "E = mc²";
    return (
      <NodeViewWrapper
        as="div"
        className="math-formula-block"
        data-math-block=""
        data-latex={latex}
        contentEditable={false}
        title={latex ? `公式块：${latex}（点击编辑）` : "点击编辑公式"}
        onClick={() => {
          if (!editor.isEditable || !onEdit) return;
          const pos = typeof getPos === "function" ? getPos() : undefined;
          if (typeof pos === "number") onEdit(pos, latex);
        }}
      >
        {katexHtml ? (
          <div
            className="math-formula-katex-block"
            dangerouslySetInnerHTML={{ __html: katexHtml }}
          />
        ) : (
          <div className="math-formula-fallback">{fallback}</div>
        )}
      </NodeViewWrapper>
    );
  }

  return Node.create({
    name: "mathBlock",
    group: "block",
    atom: true,
    selectable: true,

    addAttributes() {
      return {
        latex: { default: "" },
      };
    },

    parseHTML() {
      return [
        {
          tag: "div[data-math-block]",
          getAttrs: (el) => ({
            latex:
              el instanceof HTMLElement
                ? el.getAttribute("data-latex") || el.textContent || ""
                : "",
          }),
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const latex = String(HTMLAttributes.latex || "");
      return [
        "div",
        mergeAttributes(HTMLAttributes, {
          "data-math-block": "",
          "data-latex": latex,
        }),
        renderLatexPreview(latex) || latex,
      ];
    },

    renderMarkdown(node) {
      const latex = String(node.attrs?.latex || "").trim();
      return `$$\n${latex}\n$$`;
    },

    parseMarkdown(token: MarkdownToken) {
      const latex = String((token as { latex?: string }).latex ?? "").trim();
      return { type: "mathBlock", attrs: { latex } };
    },

    markdownTokenizer: {
      name: "mathBlock",
      level: "block" as const,
      start(src: string) {
        return src.indexOf("$$");
      },
      tokenize(src: string) {
        // Multi-line block math: $$\n...\n$$
        const multi = /^\$\$[ \t]*\n([\s\S]+?)\n\$\$[ \t]*(?:\n|$)/.exec(src);
        if (multi) {
          return {
            type: "mathBlock",
            raw: multi[0],
            latex: multi[1].trim(),
          };
        }
        // Single-line block math: $$E = mc^2$$
        const single = /^\$\$([^\n$]+?)\$\$[ \t]*(?:\n|$)/.exec(src);
        if (single && single[1].trim()) {
          return {
            type: "mathBlock",
            raw: single[0],
            latex: single[1].trim(),
          };
        }
        return undefined;
      },
    },

    addNodeView() {
      return ReactNodeViewRenderer(MathBlockView);
    },
  });
}
