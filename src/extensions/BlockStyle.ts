import { Extension } from "@tiptap/core";

export type TextAlignValue = "left" | "center" | "right" | "justify";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    blockStyle: {
      setTextAlign: (align: TextAlignValue) => ReturnType;
      indentBlock: () => ReturnType;
      outdentBlock: () => ReturnType;
      setCaptionStyle: (caption: boolean) => ReturnType;
    };
  }
}

const ALIGNABLE_TYPES = ["paragraph", "heading"];

export const BlockStyle = Extension.create({
  name: "blockStyle",

  addGlobalAttributes() {
    return [
      {
        types: ALIGNABLE_TYPES,
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (element) => element.style.textAlign || null,
            renderHTML: (attributes) => {
              if (!attributes.textAlign || attributes.textAlign === "left")
                return {};
              return { style: `text-align: ${attributes.textAlign}` };
            },
          },
          indent: {
            default: 0,
            parseHTML: (element) => {
              const raw = element.getAttribute("data-indent");
              const parsed = raw ? Number(raw) : 0;
              return Number.isFinite(parsed)
                ? Math.max(0, Math.min(4, parsed))
                : 0;
            },
            renderHTML: (attributes) => {
              const level = Number(attributes.indent) || 0;
              if (level <= 0) return {};
              return {
                "data-indent": String(level),
                style: `margin-left: ${level * 28}px`,
              };
            },
          },
        },
      },
      {
        types: ["paragraph"],
        attributes: {
          caption: {
            default: false,
            parseHTML: (element) => element.getAttribute("data-caption") === "true",
            renderHTML: (attributes) => {
              if (!attributes.caption) return {};
              return {
                "data-caption": "true",
                class: "prose-caption",
              };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setTextAlign:
        (align: TextAlignValue) =>
        ({ state, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          const tr = state.tr;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (ALIGNABLE_TYPES.includes(node.type.name)) {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                textAlign: align === "left" ? null : align,
              });
              changed = true;
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
      indentBlock:
        () =>
        ({ state, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          const tr = state.tr;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (ALIGNABLE_TYPES.includes(node.type.name)) {
              const next = Math.min(4, (Number(node.attrs.indent) || 0) + 1);
              if (next !== (Number(node.attrs.indent) || 0)) {
                tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  indent: next,
                });
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
      outdentBlock:
        () =>
        ({ state, dispatch }) => {
          const { from, to } = state.selection;
          let changed = false;
          const tr = state.tr;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (ALIGNABLE_TYPES.includes(node.type.name)) {
              const next = Math.max(0, (Number(node.attrs.indent) || 0) - 1);
              if (next !== (Number(node.attrs.indent) || 0)) {
                tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  indent: next,
                });
                changed = true;
              }
            }
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
      setCaptionStyle:
        (caption: boolean) =>
        ({ chain }) =>
          chain()
            .setParagraph()
            .updateAttributes("paragraph", { caption })
            .run(),
    };
  },
});
