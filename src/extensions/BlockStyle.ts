import { Extension } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";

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
const INDENTABLE_TYPES = ["paragraph", "heading", "toggleBlock"];

/** 缩进步长（px）：和 CSS 里的过渡一起决定「像 Craft 那样滑过去」的手感 */
export const INDENT_STEP = 24;

/** 找到光标所在的折叠块深度（-1 表示不在折叠块里） */
function toggleDepth(state: EditorState): number {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type.name === "toggleBlock") return d;
  }
  return -1;
}

/** 找到光标紧邻上方且处于收起态的折叠块信息（用于 ArrowUp/ArrowLeft 跳过隐藏正文） */
function findPrecedingCollapsedToggle(
  state: EditorState,
): { pos: number; node: PMNode } | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d >= 1; d -= 1) {
    if ($from.index(d - 1) > 0) {
      const parent = $from.node(d - 1);
      const prevIdx = $from.index(d - 1) - 1;
      const prevNode = parent.child(prevIdx);
      if (prevNode.type.name === "toggleBlock" && prevNode.attrs.collapsed) {
        const beforeCurrent = $from.before(d);
        return { pos: beforeCurrent - prevNode.nodeSize, node: prevNode };
      }
      return null;
    }
  }
  return null;
}

function inSinkableList(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    const name = $from.node(d).type.name;
    if (name === "listItem" || name === "taskItem" || name === "outlineItem") {
      return true;
    }
  }
  return false;
}

export const BlockStyle = Extension.create({
  name: "blockStyle",
  // 排在列表、代码块之前，但用 guard 把它们的按键原样让出去
  priority: 1000,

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
        },
      },
      {
        types: INDENTABLE_TYPES,
        attributes: {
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
                style: `margin-left: ${level * INDENT_STEP}px`,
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
          const { from, to, empty, $from } = state.selection;
          // 光标落在折叠块标题段时：
          // 1. 若紧邻上一个同级节点也是折叠块，则 1:1 Craft 习惯：嵌套进上一个折叠块作为子折叠
          // 2. 否则整体缩进折叠块自身，避免标题与左侧箭头错位
          if (empty) {
            const depth = toggleDepth(state);
            if (
              depth > 0 &&
              $from.depth === depth + 1 &&
              $from.index(depth) === 0
            ) {
              const parentDepth = depth - 1;
              const parentNode = $from.node(parentDepth);
              const myIndex = $from.index(parentDepth);
              if (myIndex > 0) {
                const prevSibling = parentNode.child(myIndex - 1);
                if (prevSibling.type.name === "toggleBlock") {
                  const togglePos = $from.before(depth);
                  const toggleNode = $from.node(depth);
                  const prevPos = togglePos - prevSibling.nodeSize;
                  const cursorOffsetInToggle = from - togglePos;
                  if (dispatch) {
                    const cleanNode =
                      Number(toggleNode.attrs.indent) > 0
                        ? toggleNode.type.create(
                            { ...toggleNode.attrs, indent: 0 },
                            toggleNode.content,
                            toggleNode.marks,
                          )
                        : toggleNode;
                    let tr = state.tr;
                    // 先把当前折叠块从原位置删除，再插入到上一个折叠块末尾
                    tr = tr.delete(togglePos, togglePos + toggleNode.nodeSize);
                    const insertPos = prevPos + prevSibling.nodeSize - 1;
                    tr = tr.insert(insertPos, cleanNode);
                    if (prevSibling.attrs.collapsed) {
                      tr = tr.setNodeMarkup(prevPos, undefined, {
                        ...prevSibling.attrs,
                        collapsed: false,
                      });
                    }
                    const nextCursor = Math.min(
                      tr.doc.content.size,
                      insertPos + cursorOffsetInToggle,
                    );
                    tr = tr.setSelection(
                      TextSelection.near(tr.doc.resolve(nextCursor)),
                    );
                    dispatch(tr.scrollIntoView());
                  }
                  return true;
                }
              }

              const togglePos = $from.before(depth);
              const toggleNode = $from.node(depth);
              const cur = Number(toggleNode.attrs.indent) || 0;
              const next = Math.min(4, cur + 1);
              if (next !== cur) {
                if (dispatch) {
                  dispatch(
                    state.tr.setNodeMarkup(togglePos, undefined, {
                      ...toggleNode.attrs,
                      indent: next,
                    }),
                  );
                }
                return true;
              }
              return false;
            }
          }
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
          const { from, to, empty, $from } = state.selection;
          if (empty) {
            const depth = toggleDepth(state);
            if (
              depth > 0 &&
              $from.depth === depth + 1 &&
              $from.index(depth) === 0
            ) {
              // 若嵌套在父折叠块内部，Shift+Tab 将当前子折叠提升为父折叠块的下一个同级节点
              if (
                depth >= 2 &&
                $from.node(depth - 1).type.name === "toggleBlock"
              ) {
                const togglePos = $from.before(depth);
                const toggleNode = $from.node(depth);
                const parentAfter = $from.after(depth - 1);
                const cursorOffsetInToggle = from - togglePos;
                if (dispatch) {
                  let tr = state.tr;
                  tr = tr.delete(togglePos, togglePos + toggleNode.nodeSize);
                  const insertPos = parentAfter - toggleNode.nodeSize;
                  tr = tr.insert(insertPos, toggleNode);
                  const nextCursor = Math.min(
                    tr.doc.content.size,
                    insertPos + cursorOffsetInToggle,
                  );
                  tr = tr.setSelection(
                    TextSelection.near(tr.doc.resolve(nextCursor)),
                  );
                  dispatch(tr.scrollIntoView());
                }
                return true;
              }
              const togglePos = $from.before(depth);
              const toggleNode = $from.node(depth);
              const cur = Number(toggleNode.attrs.indent) || 0;
              const next = Math.max(0, cur - 1);
              if (next !== cur) {
                if (dispatch) {
                  dispatch(
                    state.tr.setNodeMarkup(togglePos, undefined, {
                      ...toggleNode.attrs,
                      indent: next,
                    }),
                  );
                }
                return true;
              }
              return false;
            }
          }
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

  addKeyboardShortcuts() {
    const { editor } = this;

    const indentable = () => {
      if (!editor.isEditable) return false;
      if (inSinkableList(editor.state)) return false;
      if (editor.isActive("codeBlock")) return false;
      if (editor.isActive("table")) return false;
      return editor.isActive("paragraph") || editor.isActive("heading");
    };

    return {
      Tab: () => {
        if (!indentable()) return false;
        editor.commands.indentBlock();
        return true;
      },
      "Shift-Tab": () => {
        if (!indentable()) return false;
        editor.commands.outdentBlock();
        return true;
      },
      "Mod-Enter": () => {
        if (!editor.isEditable) return false;
        const depth = toggleDepth(editor.state);
        if (depth < 0) return false;
        const pos = editor.state.selection.$from.before(depth);
        const node = editor.state.doc.nodeAt(pos);
        if (!node || node.type.name !== "toggleBlock") return false;
        const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          collapsed: !node.attrs.collapsed,
        });
        tr.setMeta("addToHistory", false);
        editor.view.dispatch(tr);
        return true;
      },
      ArrowDown: () => {
        const { state, view } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const depth = toggleDepth(state);
        if (depth < 0) return false;
        const toggle = selection.$from.node(depth);
        if (!toggle.attrs.collapsed) return false;
        // 收起态按 ↓：直接跳过隐藏正文，落到折叠块之后的第一个块
        const after = selection.$from.after(depth);
        if (after < state.doc.content.size) {
          const tr = state.tr.setSelection(
            TextSelection.near(state.doc.resolve(after), 1),
          );
          view.dispatch(tr.scrollIntoView());
          return true;
        }
        return true;
      },
      ArrowRight: () => {
        const { state, view } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const depth = toggleDepth(state);
        if (depth < 0) return false;
        const { $from } = selection;
        const toggle = $from.node(depth);
        if (
          !toggle.attrs.collapsed ||
          $from.index(depth) !== 0 ||
          $from.parentOffset !== $from.parent.content.size
        ) {
          return false;
        }
        const after = $from.after(depth);
        if (after < state.doc.content.size) {
          const tr = state.tr.setSelection(
            TextSelection.near(state.doc.resolve(after), 1),
          );
          view.dispatch(tr.scrollIntoView());
        }
        return true;
      },
      ArrowUp: () => {
        const { state, view } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        const prev = findPrecedingCollapsedToggle(state);
        if (!prev) return false;
        // 仅当光标位于当前块首行时才拦截（若不在块首且视觉换行不在此处则放行）
        if ($from.parentOffset > 0 && !view.endOfTextblock("up")) return false;
        const firstChild = prev.node.firstChild;
        if (!firstChild) return false;
        const titleEnd = prev.pos + 1 + firstChild.nodeSize - 1;
        const tr = state.tr.setSelection(
          TextSelection.near(state.doc.resolve(titleEnd), -1),
        );
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      ArrowLeft: () => {
        const { state, view } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.parentOffset !== 0) return false;
        const prev = findPrecedingCollapsedToggle(state);
        if (!prev) return false;
        const firstChild = prev.node.firstChild;
        if (!firstChild) return false;
        const titleEnd = prev.pos + 1 + firstChild.nodeSize - 1;
        const tr = state.tr.setSelection(
          TextSelection.near(state.doc.resolve(titleEnd), -1),
        );
        view.dispatch(tr.scrollIntoView());
        return true;
      },
      Enter: () => {
        if (!editor.isEditable) return false;
        const { state } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const depth = toggleDepth(state);
        if (depth < 0) return false;
        const { $from } = selection;
        if ($from.parent.type.name !== "paragraph") return false;
        const toggle = $from.node(depth);

        // 光标在标题上：
        // - 收起态且位于标题末尾（Craft 1:1 习惯）：在折叠块下方新建普通段落，不意外展开
        // - 暂无子内容（单行叶子折叠项）且位于标题末尾：
        //   - 空标题：退出当前折叠层（嵌套时提一级，顶层时降为普通段落）
        //   - 非空标题：在下方顺手新建一个同级折叠项（配合 Tab/Shift+Tab 丝滑建多级树）
        // - 已展开且首个子块就是嵌套折叠块、光标在标题末尾：在内部开头新建子折叠项
        // - 其他情况：先展开，再由默认行为将标题拆入正文首段
        if ($from.index(depth) === 0) {
          const atTitleEnd = $from.parentOffset === $from.parent.content.size;
          if (toggle.attrs.collapsed && atTitleEnd) {
            const after = $from.after(depth);
            const following = state.doc.nodeAt(after);
            if (
              following &&
              following.type.name === "paragraph" &&
              following.content.size === 0
            ) {
              const tr = state.tr.setSelection(
                TextSelection.near(state.doc.resolve(after + 1)),
              );
              editor.view.dispatch(tr.scrollIntoView());
            } else {
              const tr = state.tr.insert(
                after,
                state.schema.nodes.paragraph.create(),
              );
              tr.setSelection(TextSelection.near(tr.doc.resolve(after + 1)));
              editor.view.dispatch(tr.scrollIntoView());
            }
            return true;
          }
          if (toggle.childCount === 1 && atTitleEnd) {
            const togglePos = $from.before(depth);
            const after = $from.after(depth);
            if ($from.parent.content.size === 0) {
              if (
                depth >= 2 &&
                $from.node(depth - 1).type.name === "toggleBlock"
              ) {
                // 嵌套空折叠项敲回车：提升到父级后面作为同级折叠项
                const parentAfter = $from.after(depth - 1);
                let tr = state.tr.delete(
                  togglePos,
                  togglePos + toggle.nodeSize,
                );
                const insertPos = parentAfter - toggle.nodeSize;
                const newToggle = state.schema.nodes.toggleBlock.create(
                  { collapsed: false },
                  [state.schema.nodes.paragraph.create()],
                );
                tr = tr.insert(insertPos, newToggle);
                tr = tr.setSelection(
                  TextSelection.near(tr.doc.resolve(insertPos + 2)),
                );
                editor.view.dispatch(tr.scrollIntoView());
              } else {
                // 顶层空折叠项敲回车：降级为普通段落
                const para = state.schema.nodes.paragraph.create();
                const tr = state.tr.replaceWith(
                  togglePos,
                  togglePos + toggle.nodeSize,
                  para,
                );
                tr.setSelection(
                  TextSelection.near(tr.doc.resolve(togglePos + 1)),
                );
                editor.view.dispatch(tr.scrollIntoView());
              }
              return true;
            }
            // 非空单行折叠项末尾回车：新建同级折叠项
            const sibling = state.schema.nodes.toggleBlock.create(
              { collapsed: false, indent: toggle.attrs.indent || 0 },
              [state.schema.nodes.paragraph.create()],
            );
            const tr = state.tr.insert(after, sibling);
            tr.setSelection(TextSelection.near(tr.doc.resolve(after + 2)));
            editor.view.dispatch(tr.scrollIntoView());
            return true;
          }
          if (
            !toggle.attrs.collapsed &&
            atTitleEnd &&
            toggle.childCount > 1 &&
            toggle.child(1).type.name === "toggleBlock"
          ) {
            const insertPos =
              $from.before(depth) + 1 + (toggle.firstChild?.nodeSize ?? 2);
            const childToggle = state.schema.nodes.toggleBlock.create(
              { collapsed: false },
              [state.schema.nodes.paragraph.create()],
            );
            const tr = state.tr.insert(insertPos, childToggle);
            tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 2)));
            editor.view.dispatch(tr.scrollIntoView());
            return true;
          }
          if (toggle.attrs.collapsed) {
            const pos = $from.before(depth);
            const tr = state.tr.setNodeMarkup(pos, undefined, {
              ...toggle.attrs,
              collapsed: false,
            });
            tr.setMeta("addToHistory", false);
            editor.view.dispatch(tr);
          }
          return false;
        }

        if ($from.depth !== depth + 1) return false;
        if ($from.index(depth) !== toggle.childCount - 1) return false;
        if ($from.parent.content.size > 0) return false;

        // 正文末尾的空段落上再敲 Enter：跳出折叠块，顺手清掉这个空段落
        const after = $from.after(depth);
        const emptyStart = $from.before($from.depth);
        const following = state.doc.nodeAt(after);
        let tr = state.tr;
        if (
          following &&
          following.type.name === "paragraph" &&
          following.content.size === 0
        ) {
          // 后面已经有一个空段落了，直接走过去，不要再多造一行空行
          tr = tr.delete(emptyStart, emptyStart + 2);
          tr.setSelection(TextSelection.near(tr.doc.resolve(after - 1)));
        } else {
          tr = tr.insert(after, state.schema.nodes.paragraph.create());
          tr = tr.delete(emptyStart, emptyStart + 2);
          tr.setSelection(TextSelection.near(tr.doc.resolve(after - 1)));
        }
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
      Backspace: () => {
        if (!editor.isEditable) return false;
        const { state } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const depth = toggleDepth(state);
        if (depth < 0) return false;
        const { $from } = selection;
        if ($from.depth !== depth + 1) return false;
        if ($from.index(depth) !== 0) return false;
        if ($from.parentOffset !== 0) return false;

        // 标题行首退格：折叠块降级为普通段落，正文顺势留在下面
        const pos = $from.before(depth);
        const node = $from.node(depth);
        const blocks: PMNode[] = [];
        node.forEach((child, _offset, index) => {
          if (index === 0) {
            blocks.push(
              state.schema.nodes.paragraph.create(child.attrs, child.content),
            );
          } else {
            blocks.push(child);
          }
        });
        if (!blocks.length) return false;
        const tr = state.tr.replaceWith(
          pos,
          pos + node.nodeSize,
          Fragment.fromArray(blocks),
        );
        tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },
});
