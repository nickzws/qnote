import { Node, mergeAttributes, type MarkdownToken } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";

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

export function mathFormula(
  onEdit?: (pos: number, latex: string) => void,
) {
  function FormulaView({ node, getPos, editor }: NodeViewProps) {
    const latex = String(node.attrs.latex || "");
    const rendered = renderLatexPreview(latex) || latex || "√x";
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
        {rendered}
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
        const match = /^\$([^$\n]+?)\$/.exec(src);
        if (!match) return undefined;
        return {
          type: "mathFormula",
          raw: match[0],
          latex: match[1],
        };
      },
    },

    addNodeView() {
      return ReactNodeViewRenderer(FormulaView);
    },
  });
}
