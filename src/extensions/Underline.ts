import {
  Mark,
  mergeAttributes,
  type Editor,
  type MarkdownLexerConfiguration,
  type MarkdownToken,
} from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    qingjiUnderline: {
      toggleUnderline: () => ReturnType;
      setUnderlineColor: (color: string) => ReturnType;
      unsetUnderlineColor: () => ReturnType;
      setUnderlineStyle: (style: "solid" | "wavy") => ReturnType;
      setUnderlineThickness: (thickness: "normal" | "bold") => ReturnType;
      updateUnderline: (attrs: {
        color?: string | null;
        style?: "solid" | "wavy";
        thickness?: "normal" | "bold";
      }) => ReturnType;
    };
  }
}

export type UnderlineStyle = "solid" | "wavy";
export type UnderlineThickness = "normal" | "bold";

type UnderlineFlashState = {
  from: number;
  to: number;
  token: number;
};

export const underlineFlashKey = new PluginKey<UnderlineFlashState | null>(
  "underlineFlash",
);

/** 在正文中让指定划线范围闪一次背景色（约 4.5 秒后自然淡出）。 */
export function flashUnderlineRange(
  editor: Editor,
  from: number,
  to: number,
  duration = 4600,
) {
  if (editor.isDestroyed) return;
  const size = editor.state.doc.content.size;
  const safeFrom = Math.max(0, Math.min(from, size));
  const safeTo = Math.min(size, Math.max(safeFrom + 1, to));
  if (safeFrom >= size || safeTo <= safeFrom) return;
  const token = Date.now();
  editor.view.dispatch(
    editor.state.tr.setMeta(underlineFlashKey, {
      from: safeFrom,
      to: safeTo,
      token,
    }),
  );
  // 连续点击同一处时强制重播动画
  requestAnimationFrame(() => {
    if (editor.isDestroyed) return;
    editor.view.dom
      .querySelectorAll<HTMLElement>(".qj-underline-flash")
      .forEach((el) => {
        el.style.animation = "none";
        void el.offsetWidth;
        el.style.animation = "";
      });
  });
  window.setTimeout(() => {
    if (editor.isDestroyed) return;
    const current = underlineFlashKey.getState(editor.state);
    if (current?.token === token) {
      editor.view.dispatch(editor.state.tr.setMeta(underlineFlashKey, null));
    }
  }, duration);
}

export const Underline = Mark.create({
  name: "underline",
  priority: 1000,

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => {
          const c =
            element.getAttribute("data-underline-color") ||
            element.style.textDecorationColor ||
            null;
          return c;
        },
        renderHTML: (attributes) => {
          if (!attributes.color) return {};
          return { "data-underline-color": attributes.color };
        },
      },
      style: {
        default: "solid",
        parseHTML: (element) => {
          const raw =
            element.getAttribute("data-underline-style") ||
            element.style.textDecorationStyle ||
            "solid";
          return raw.includes("wavy") ? "wavy" : "solid";
        },
        renderHTML: (attributes) => {
          if (attributes.style === "wavy") {
            return { "data-underline-style": "wavy" };
          }
          return {};
        },
      },
      thickness: {
        default: "normal",
        parseHTML: (element) => {
          const raw =
            element.getAttribute("data-underline-thickness") ||
            element.style.textDecorationThickness ||
            "normal";
          return raw === "bold" || raw === "2px" || raw === "2"
            ? "bold"
            : "normal";
        },
        renderHTML: (attributes) => {
          if (attributes.thickness === "bold") {
            return { "data-underline-thickness": "bold" };
          }
          return {};
        },
      },
    };
  },

  parseHTML() {
    return [
      { tag: "u" },
      { tag: "span[data-underline]" },
      { tag: "span[style*='text-decoration']" },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    const style =
      HTMLAttributes["data-underline-style"] === "wavy" ? "wavy" : "solid";
    const thickness =
      HTMLAttributes["data-underline-thickness"] === "bold" ? "bold" : "normal";
    const color = HTMLAttributes["data-underline-color"] as string | undefined;
    const cls = [
      "qj-underline",
      style === "wavy" ? "qj-underline-wavy" : "",
      thickness === "bold" ? "qj-underline-bold" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const inline = [
      "text-decoration-line: underline",
      `text-decoration-style: ${style}`,
      `text-decoration-thickness: ${thickness === "bold" ? "2px" : "1px"}`,
      color ? `text-decoration-color: ${color}` : "",
    ]
      .filter(Boolean)
      .join("; ");
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        class: cls,
        style: inline,
      }),
      0,
    ];
  },

  renderMarkdown(node, helpers) {
    return helpers.renderChildren(node.content || []);
  },

  markdownTokenizer: {
    name: "underline",
    level: "inline" as const,
    start(src: string) {
      return src.search(/<u(?:\s|>)/i);
    },
    tokenize(
      src: string,
      _tokens: MarkdownToken[],
      lexer: MarkdownLexerConfiguration,
    ) {
      const match = /^<u(?:\s[^>]*)?>([\s\S]+?)<\/u>/i.exec(src);
      if (!match) return undefined;
      return {
        type: "underline",
        raw: match[0],
        tokens: lexer.inlineTokens(match[1]),
      };
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    return helpers.applyMark("underline", helpers.parseInline(token.tokens || []));
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<UnderlineFlashState | null>({
        key: underlineFlashKey,
        state: {
          init: () => null,
          apply(tr, value) {
            const meta = tr.getMeta(underlineFlashKey) as
              | UnderlineFlashState
              | null
              | undefined;
            if (meta === null) return null;
            if (meta) return meta;
            // 文档结构变化后位置可能失效，直接结束闪烁
            if (tr.docChanged) return null;
            return value;
          },
        },
        props: {
          decorations(state) {
            const flash = underlineFlashKey.getState(state);
            if (!flash || flash.to <= flash.from) return null;
            return DecorationSet.create(state.doc, [
              Decoration.inline(flash.from, flash.to, {
                class: "qj-underline-flash",
              }),
            ]);
          },
        },
      }),
    ];
  },

  addCommands() {
    return {
      toggleUnderline:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),      setUnderlineColor:
        (color: string) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { color }),
      unsetUnderlineColor:
        () =>
        ({ commands }) =>
          commands.resetAttributes(this.name, "color"),
      setUnderlineStyle:
        (style: "solid" | "wavy") =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { style }),
      setUnderlineThickness:
        (thickness: "normal" | "bold") =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { thickness }),
      updateUnderline:
        (attrs) =>
        ({ commands }) => {
          return commands.updateAttributes(this.name, attrs);
        },
    };
  },
});
