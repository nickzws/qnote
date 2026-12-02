import { Extension, Mark, mergeAttributes } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import {
  collectOrderedAnnotationAnchors,
  formatCircledNumber,
  normalizeAnnotationColor,
  type AnnotationColor,
  type NoteAnnotation,
} from "../annotations";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    annotation: {
      setAnnotation: (
        annotationId: string,
        color?: AnnotationColor,
      ) => ReturnType;
      setBlockAnnotation: (
        pos: number,
        annotationId: string | null,
        color?: AnnotationColor,
      ) => ReturnType;
      updateAnnotationColor: (
        annotationId: string,
        color: AnnotationColor,
      ) => ReturnType;
      unsetAnnotationById: (annotationId: string) => ReturnType;
    };
  }
}

export const ANNOTATABLE_BLOCK_TYPES = [
  "paragraph",
  "heading",
  "blockquote",
  "codeBlock",
  "toggleBlock",
  "qaBlock",
  "table",
  "image",
  "imageGrid",
  "stepsGroup",
  "callout",
];

/**
 * 行内文字备注 Mark：
 * - 不排斥高亮、划线、加粗、胶带等其它 Mark，但互斥同类 annotation，确保独立区间、避免嵌套重框
 * - inclusive: false，末尾继续打字不会误把新文字也包进备注
 */
export const AnnotationMark = Mark.create({
  name: "annotation",
  inclusive: false,
  excludes: "annotation",
  spanning: true,

  addAttributes() {
    return {
      annotationId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-annotation-id") || null,
        renderHTML: (attrs) =>
          attrs.annotationId
            ? { "data-annotation-id": String(attrs.annotationId) }
            : {},
      },
      color: {
        default: "crimson",
        parseHTML: (el) =>
          normalizeAnnotationColor(el.getAttribute("data-annotation-color")),
        renderHTML: (attrs) => ({
          "data-annotation-color": normalizeAnnotationColor(attrs.color),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-annotation-id]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "qj-annotation-mark" }),
      0,
    ];
  },

  addCommands() {
    return {
      setAnnotation:
        (annotationId: string, color: AnnotationColor = "crimson") =>
        ({ commands }) =>
          commands.setMark(this.name, {
            annotationId,
            color: normalizeAnnotationColor(color),
          }),
      updateAnnotationColor:
        (annotationId: string, color: AnnotationColor) =>
        ({ state, dispatch }) => {
          const nextColor = normalizeAnnotationColor(color);
          const markType = state.schema.marks[this.name];
          let changed = false;
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (node.attrs?.annotationId === annotationId) {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                annotationColor: nextColor,
              });
              changed = true;
            }
            if (node.isText && markType) {
              const target = node.marks.find(
                (m) =>
                  m.type === markType &&
                  m.attrs?.annotationId === annotationId,
              );
              if (target) {
                tr.removeMark(pos, pos + node.nodeSize, target);
                tr.addMark(
                  pos,
                  pos + node.nodeSize,
                  markType.create({ annotationId, color: nextColor }),
                );
                changed = true;
              }
            }
            return true;
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
      unsetAnnotationById:
        (annotationId: string) =>
        ({ state, dispatch }) => {
          const markType = state.schema.marks[this.name];
          let changed = false;
          const tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (node.attrs?.annotationId === annotationId) {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                annotationId: null,
                annotationColor: null,
              });
              changed = true;
            }
            if (node.isText && markType) {
              const target = node.marks.find(
                (m) =>
                  m.type === markType &&
                  m.attrs?.annotationId === annotationId,
              );
              if (target) {
                tr.removeMark(pos, pos + node.nodeSize, target);
                changed = true;
              }
            }
            return true;
          });
          if (changed && dispatch) dispatch(tr);
          return changed;
        },
    };
  },
});

/**
 * 块级 / 图片备注属性 + 实时顺序编号装饰器：
 * - 为段落、标题、图片、问答、代码块、表格等注入 annotationId / annotationColor
 * - 实时按文档顺序生成 ①②③ 角标（零污染正文、增删拖拽自动重排）
 */
export const BlockAnnotation = Extension.create({
  name: "blockAnnotation",

  addStorage() {
    return {
      annotations: {} as Record<string, NoteAnnotation>,
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: ANNOTATABLE_BLOCK_TYPES,
        attributes: {
          annotationId: {
            default: null,
            parseHTML: (el) =>
              el.getAttribute("data-block-annotation-id") || null,
            renderHTML: (attrs) =>
              attrs.annotationId
                ? {
                    "data-block-annotation-id": String(attrs.annotationId),
                    "data-annotation-color": normalizeAnnotationColor(
                      attrs.annotationColor,
                    ),
                  }
                : {},
          },
          annotationColor: {
            default: null,
            parseHTML: (el) =>
              el.getAttribute("data-annotation-color") || null,
            renderHTML: () => ({}),
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setBlockAnnotation:
        (
          pos: number,
          annotationId: string | null,
          color: AnnotationColor = "crimson",
        ) =>
        ({ state, dispatch }) => {
          const node = state.doc.nodeAt(pos);
          if (!node) return false;
          if (!ANNOTATABLE_BLOCK_TYPES.includes(node.type.name)) return false;
          if (dispatch) {
            dispatch(
              state.tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                annotationId,
                annotationColor: annotationId
                  ? normalizeAnnotationColor(color)
                  : null,
              }),
            );
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const pluginKey = new PluginKey<DecorationSet>("annotationAnchorDecorations");
    const getAnnotations = (): Record<string, NoteAnnotation> =>
      (this.storage as { annotations?: Record<string, NoteAnnotation> })
        ?.annotations ?? {};
    const buildDecorations = (
      doc: Parameters<typeof collectOrderedAnnotationAnchors>[0],
    ) => {
      const anchors = collectOrderedAnnotationAnchors(doc, getAnnotations());
      if (anchors.length === 0) return DecorationSet.empty;
      const decorations: Decoration[] = [];
      for (const anchor of anchors) {
        const circled = formatCircledNumber(anchor.index);
        if (anchor.kind === "inline") {
          decorations.push(
            Decoration.widget(
              anchor.endPos,
              () => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "qj-anno-sup";
                btn.setAttribute("data-annotation-sup", anchor.id);
                btn.setAttribute("data-annotation-index", String(anchor.index));
                btn.setAttribute("data-annotation-color", anchor.color);
                btn.setAttribute("contenteditable", "false");
                btn.setAttribute("aria-label", `查看第 ${anchor.index} 条备注`);
                btn.textContent = circled;
                return btn;
              },
              {
                side: 1,
                key: `anno-sup-${anchor.id}-${anchor.index}-${anchor.color}`,
              },
            ),
          );
        } else {
          decorations.push(
            Decoration.node(anchor.pos, anchor.endPos, {
              class: "qj-block-annotated",
              "data-annotation-index": String(anchor.index),
              "data-annotation-circled": circled,
            }),
          );
        }
      }
      return DecorationSet.create(doc, decorations);
    };

    return [
      new Plugin({
        key: pluginKey,
        state: {
          init: (_config, state) => buildDecorations(state.doc),
          apply: (tr, prev, _oldState, newState) => {
            if (!tr.docChanged && !tr.getMeta("annotationMetaUpdated")) {
              return prev;
            }
            return buildDecorations(newState.doc);
          },
        },
        props: {
          decorations(state) {
            return pluginKey.getState(state) ?? DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
