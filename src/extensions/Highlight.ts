import {
  Mark,
  mergeAttributes,
  type MarkdownLexerConfiguration,
  type MarkdownToken,
} from "@tiptap/core";

const DEFAULT_MD_HIGHLIGHT_COLOR = "#FEF0C7";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    qingjiHighlight: {
      setHighlightColor: (color: string) => ReturnType;
      unsetHighlightColor: () => ReturnType;
    };
  }
}

export const Highlight = Mark.create({
  name: "highlight",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) =>
          element.getAttribute("data-highlight") ||
          element.style.backgroundColor ||
          null,
        renderHTML: (attributes) => {
          if (!attributes.color) return {};
          return {
            "data-highlight": attributes.color,
            style: `background-color: ${attributes.color}; border-radius: 3px; padding: 0 2px;`,
          };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: "mark[data-highlight]" }, { tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes), 0];
  },

  renderMarkdown(node, helpers) {
    return helpers.renderChildren(node.content || []);
  },

  markdownTokenizer: {
    name: "highlight",
    level: "inline" as const,
    start(src: string) {
      const eq = src.indexOf("==");
      const tag = src.search(/<mark\b/i);
      if (eq === -1) return tag;
      if (tag === -1) return eq;
      return Math.min(eq, tag);
    },
    tokenize(
      src: string,
      _tokens: MarkdownToken[],
      lexer: MarkdownLexerConfiguration,
    ) {
      const eqMatch = /^==(?!=|\s)((?:\\.|[^=\n])+?)(?<!\s)==/.exec(src);
      if (eqMatch) {
        return {
          type: "highlight",
          raw: eqMatch[0],
          tokens: lexer.inlineTokens(eqMatch[1]),
        };
      }
      const tagMatch = /^<mark(?:\s[^>]*)?>([\s\S]+?)<\/mark>/i.exec(src);
      if (tagMatch) {
        return {
          type: "highlight",
          raw: tagMatch[0],
          tokens: lexer.inlineTokens(tagMatch[1]),
        };
      }
      return undefined;
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    return helpers.applyMark("highlight", helpers.parseInline(token.tokens || []), {
      color: DEFAULT_MD_HIGHLIGHT_COLOR,
    });
  },

  addCommands() {
    return {
      setHighlightColor:
        (color: string) =>
        ({ commands }) =>
          commands.setMark(this.name, { color }),
      unsetHighlightColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});
