import { Extension } from "@tiptap/core";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * 斜杠唤起插入菜单的统一入口。
 *
 * 光靠 `editorProps.handleKeyDown` 不够：macOS 中文输入法在组合态下，
 * "/" 会走 composition 而不是 textInput，`event.key` 也可能是 "Process"，
 * keydown / handleTextInput 两条路都抓不到，于是菜单不弹、斜杠直接落进正文。
 *
 * 这里换成"看文档变化"：只要光标所在文本块里、光标之前恰好是一个刚输入的
 * "/" 或 "／"，就把它删掉并唤起菜单。这样 IME、输入法快捷键、粘贴、自动更正
 * 都能覆盖，且规则只有一条——光标前面没有正文才唤起。
 */

/** 判断光标前的文本是否"没有任何可见内容"（空白、零宽字符、软换行都不算文字） */
export function isEmptyBeforeCaret(raw: string): boolean {
  return (
    raw
      .replace(/[\u200b\ufeff]/g, "")
      .replace(/\ufffc/g, "")
      .trim() === ""
  );
}

/** 只在普通文本块（段落 / 标题）里响应斜杠，表格单元格、代码块等不处理 */
function isTextBlock(node: PMNode): boolean {
  return node.type.name === "paragraph" || node.type.name === "heading";
}

/** 允许唤起插入菜单的位置：正文顶层段落/标题，或列表项、引用里的段落 */
export function isSlashEligibleBlock($pos: ResolvedPos): boolean {
  if (!isTextBlock($pos.parent)) return false;
  if ($pos.depth === 1) return true;
  if ($pos.depth === 2) {
    const outer = $pos.node(1);
    return outer.type.name === "listItem" || outer.type.name === "blockquote";
  }
  return false;
}

/**
 * 斜杠刚被输入时，返回应该被吃掉的斜杠位置；不符合条件返回 null。
 *
 * @param doc 当前文档
 * @param caret 斜杠输入后的光标位置
 */
export function findFreshSlashPos(doc: PMNode, caret: number): number | null {
  const safe = Math.max(0, Math.min(caret, doc.content.size));
  const $caret = doc.resolve(safe);
  if (!isSlashEligibleBlock($caret)) return null;
  if ($caret.parentOffset < 1) return null;

  const beforeSlash = $caret.parent.textBetween(
    0,
    $caret.parentOffset - 1,
    undefined,
    "\ufffc",
  );
  if (!isEmptyBeforeCaret(beforeSlash)) return null;

  const slash = $caret.parent.textBetween(
    $caret.parentOffset - 1,
    $caret.parentOffset,
    undefined,
    "\ufffc",
  );
  if (slash !== "/" && slash !== "／") return null;
  return $caret.pos - 1;
}

export type SlashTriggerOptions = {
  /** 只有可编辑时才拦截 */
  enabled: () => boolean;
  /** 唤起菜单；pos 为被吃掉的那根斜杠原来的位置 */
  onTrigger: (view: EditorView, pos: number) => void;
};

export const SlashTrigger = Extension.create<SlashTriggerOptions>({
  name: "slashTrigger",

  addOptions() {
    return { enabled: () => true, onTrigger: () => {} };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    const editor = this.editor;

    return [
      new Plugin({
        key: new PluginKey("slashTrigger"),
        appendTransaction(transactions, _oldState, newState) {
          if (!options.enabled()) return null;
          if (!transactions.some((tr) => tr.docChanged)) return null;

          const { selection } = newState;
          if (!selection.empty) return null;

          const anchor = findFreshSlashPos(newState.doc, selection.from);
          if (anchor === null) return null;

          // 提前把 pos 记下来：删掉斜杠后选区会前移
          queueMicrotask(() => {
            const view = editor.view;
            if (!view || editor.isDestroyed) return;
            options.onTrigger(view, anchor);
          });

          return newState.tr
            .delete(anchor, anchor + 1)
            .setMeta("addToHistory", false)
            .setMeta("slashTrigger", true);
        },
      }),
    ];
  },
});
