import type { Editor, JSONContent } from "@tiptap/core";
import { TaskItem, type TaskItemOptions } from "@tiptap/extension-list";
import {
  formatTaskDates,
  isValidDateKey,
  parseTaskDates,
  taskDateChip,
  todayKey,
  type TaskDates,
} from "../taskDates";

export type TaskDateEditPayload = {
  pos: number;
  dates: TaskDates;
  rect: DOMRect;
};

export type TaskItemDatesOptions = TaskItemOptions & {
  onEditDates: ((payload: TaskDateEditPayload) => void) | null;
};

type TaskNode = {
  attrs?: Record<string, unknown> | null;
};

function readDates(node: TaskNode): TaskDates {
  const start = node.attrs?.startDate;
  const due = node.attrs?.dueDate;
  return {
    startDate:
      typeof start === "string" && isValidDateKey(start) ? start : null,
    dueDate: typeof due === "string" && isValidDateKey(due) ? due : null,
  };
}

function refreshChip(chip: HTMLButtonElement, node: TaskNode): void {
  const dates = readDates(node);
  const checked = Boolean(node.attrs?.checked);
  const hasDates = Boolean(dates.startDate || dates.dueDate);
  const info = hasDates ? taskDateChip(dates, todayKey()) : null;

  chip.className = "qj-task-date";
  chip.hidden = false;
  if (!info) {
    chip.classList.add("qj-task-date-add");
    chip.textContent = "日期";
    chip.setAttribute("aria-label", "设置任务开始与截止日期");
    chip.title = "设置开始与截止日期";
    // 已完成且没有日期的任务不显示日期入口
    chip.hidden = checked;
    return;
  }
  chip.classList.add("qj-task-date-chip");
  chip.classList.add(checked ? "is-normal" : `is-${info.tone}`);
  chip.textContent = info.text;
  chip.setAttribute(
    "aria-label",
    `任务日期：${info.text}，点击修改开始与截止日期`,
  );
  chip.title = "修改开始与截止日期";
}

/**
 * 在原生 TaskItem 基础上增加开始/截止日期：
 * 行尾渲染日期 chip，点击回调交给编辑器打开日期弹层。
 */
export const TaskItemDates = TaskItem.extend<TaskItemDatesOptions>({
  addOptions() {
    return {
      ...(this.parent?.() as TaskItemOptions),
      onEditDates: null,
    };
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      startDate: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute("data-start-date"),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.startDate
            ? { "data-start-date": attributes.startDate }
            : {},
      },
      dueDate: {
        default: null,
        parseHTML: (element: HTMLElement) =>
          element.getAttribute("data-due-date"),
        renderHTML: (attributes: Record<string, unknown>) =>
          attributes.dueDate ? { "data-due-date": attributes.dueDate } : {},
      },
    };
  },

  addNodeView() {
    const parent = this.parent?.();
    if (!parent) return null;
    const options = this.options;

    return (props) => {
      const inner = parent(props);
      let currentNode: TaskNode = props.node;
      const chip = document.createElement("button");
      chip.type = "button";
      chip.contentEditable = "false";
      chip.dataset.taskDate = "true";
      chip.addEventListener("mousedown", (event) => event.preventDefault());
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!props.editor.isEditable) return;
        const pos =
          typeof props.getPos === "function" ? props.getPos() : undefined;
        if (typeof pos !== "number") return;
        options.onEditDates?.({
          pos,
          dates: readDates(currentNode),
          rect: chip.getBoundingClientRect(),
        });
      });
      inner.dom.appendChild(chip);
      refreshChip(chip, currentNode);

      // 用全新克隆替换 TipTap 内置 checkbox，彻底移除 TipTap 重复的 change 监听，
      // 统一在单处按 ProseMirror 节点状态取反切换 checked，避免 WKWebView/嵌套节点下无法勾选
      const checkboxWrapper = inner.dom.querySelector(
        "label",
      ) as HTMLLabelElement | null;
      const rawCheckbox = inner.dom.querySelector(
        'input[type="checkbox"]',
      ) as HTMLInputElement | null;
      let checkbox: HTMLInputElement | null = rawCheckbox;
      if (rawCheckbox) {
        const cloned = rawCheckbox.cloneNode(false) as HTMLInputElement;
        cloned.checked = Boolean(currentNode.attrs?.checked);
        rawCheckbox.replaceWith(cloned);
        checkbox = cloned;
      }
      const clickTarget = checkboxWrapper ?? checkbox;
      const onCheckboxMouseDown = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
      };
      const onCheckboxClick = (event: Event) => {
        event.stopPropagation();
        const clickedInputDirectly = event.target === checkbox;
        if (!clickedInputDirectly) {
          // 点击 <label> 非 input 区域时阻止浏览器再次向 input 派发合成 click
          event.preventDefault();
        }
        if (!props.editor.isEditable) {
          if (checkbox) {
            checkbox.checked = Boolean(currentNode.attrs?.checked);
          }
          return;
        }
        const pos =
          typeof props.getPos === "function" ? props.getPos() : undefined;
        if (typeof pos !== "number") return;
        const freshNode = props.editor.state.doc.nodeAt(pos) ?? currentNode;
        const nextChecked = !Boolean(freshNode.attrs?.checked);
        if (checkbox) {
          checkbox.checked = nextChecked;
        }
        if (inner.dom instanceof HTMLElement) {
          inner.dom.dataset.checked = String(nextChecked);
        }
        props.editor.view.dispatch(
          props.editor.state.tr.setNodeMarkup(pos, undefined, {
            ...(freshNode.attrs ?? {}),
            checked: nextChecked,
          }),
        );
      };
      if (clickTarget) {
        clickTarget.addEventListener("mousedown", onCheckboxMouseDown);
        clickTarget.addEventListener("click", onCheckboxClick);
      }

      return {
        ...inner,
        stopEvent: (event: Event) => {
          const target = event.target as Node | null;
          if (!target) return false;
          if (checkboxWrapper && checkboxWrapper.contains(target)) return true;
          if (checkbox && checkbox.contains(target)) return true;
          if (chip.contains(target)) return true;
          return false;
        },
        update: (updatedNode: TaskNode, ...rest: unknown[]) => {
          const handled = inner.update?.(
            updatedNode as Parameters<NonNullable<typeof inner.update>>[0],
            ...(rest as Parameters<NonNullable<typeof inner.update>> extends [
              unknown,
              ...infer Tail,
            ]
              ? Tail
              : never),
          );
          if (handled === false) return false;
          currentNode = updatedNode;
          if (checkbox) {
            checkbox.checked = Boolean(currentNode.attrs?.checked);
          }
          refreshChip(chip, currentNode);
          return true;
        },
        destroy: () => {
          if (clickTarget) {
            clickTarget.removeEventListener("mousedown", onCheckboxMouseDown);
            clickTarget.removeEventListener("click", onCheckboxClick);
          }
          chip.remove();
          inner.destroy?.();
        },
      };
    };
  },

  parseMarkdown(token, helpers) {
    const parsed = parseTaskDates(
      typeof token.text === "string" ? token.text : "",
    );
    if (!parsed.startDate && !parsed.dueDate) {
      return this.parent!(token, helpers);
    }
    const inlineTokens = helpers.tokenizeInline?.(parsed.text) ?? [];
    const paragraph = helpers.createNode(
      "paragraph",
      {},
      inlineTokens.length > 0
        ? helpers.parseInline(inlineTokens)
        : parsed.text
          ? [helpers.createNode("text", { text: parsed.text })]
          : [],
    );
    const content: JSONContent[] = [paragraph];
    if (token.nestedTokens && token.nestedTokens.length > 0) {
      content.push(...helpers.parseChildren(token.nestedTokens));
    }
    return helpers.createNode(
      "taskItem",
      {
        checked: Boolean(token.checked),
        startDate: parsed.startDate,
        dueDate: parsed.dueDate,
      },
      content,
    );
  },

  renderMarkdown(node, helpers, context) {
    const base = this.parent?.(node, helpers, context) ?? "";
    const suffix = formatTaskDates(readDates(node));
    if (!suffix) return base;
    const firstBreak = base.indexOf("\n");
    return firstBreak < 0
      ? `${base}${suffix}`
      : `${base.slice(0, firstBreak)}${suffix}${base.slice(firstBreak)}`;
  },
});

/** 更新指定位置 taskItem 的开始/截止日期。 */
export function applyTaskDates(
  editor: Editor,
  pos: number,
  dates: TaskDates,
): boolean {
  const node = editor.state.doc.nodeAt(pos);
  if (!node || node.type.name !== "taskItem") return false;
  const attrs = { ...node.attrs };
  if (dates.startDate) attrs.startDate = dates.startDate;
  else delete attrs.startDate;
  if (dates.dueDate) attrs.dueDate = dates.dueDate;
  else delete attrs.dueDate;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, attrs));
  return true;
}
