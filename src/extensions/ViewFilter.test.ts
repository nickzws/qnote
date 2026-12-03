// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Highlight } from "./Highlight";
import { ViewFilter, VIEW_FILTER_PLUGIN_KEY } from "./ViewFilter";
import {
  areAllFiltersSelected,
  countActiveFilters,
  EMPTY_VIEW_FILTER_STATE,
  setAllFilters,
  type ViewFilterState,
} from "../viewFilterSettings";

function createTestEditor(content: Record<string, unknown>) {
  return new Editor({
    extensions: [
      StarterKit,
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      ViewFilter,
    ],
    content,
  });
}

function applyFilter(
  editor: Editor,
  filterState: ViewFilterState,
  collapseEmptyBlocks = true,
) {
  const storage = (
    editor.storage as unknown as Record<string, Record<string, unknown>>
  ).viewFilter;
  storage.filterState = filterState;
  storage.collapseEmptyBlocks = collapseEmptyBlocks;
  editor.view.dispatch(editor.state.tr.setMeta(VIEW_FILTER_PLUGIN_KEY, true));
}

describe("viewFilterSettings helpers", () => {
  it("setAllFilters 与 areAllFiltersSelected 在隐藏与只显示模式下均可全选与取消全选", () => {
    const allHide = setAllFilters("hide", true);
    expect(allHide.mode).toBe("hide");
    expect(areAllFiltersSelected(allHide)).toBe(true);
    expect(countActiveFilters(allHide)).toBe(5);

    const noneOnly = setAllFilters("only", false);
    expect(noneOnly.mode).toBe("only");
    expect(areAllFiltersSelected(noneOnly)).toBe(false);
    expect(countActiveFilters(noneOnly)).toBe(0);

    const allOnly = setAllFilters("only", true);
    expect(allOnly.mode).toBe("only");
    expect(areAllFiltersSelected(allOnly)).toBe(true);
    expect(countActiveFilters(allOnly)).toBe(5);
  });
});

describe("ViewFilter extension", () => {
  it("只显示模式未选中任何项时不隐藏任何内容", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "普通段落" }] },
      ],
    });
    applyFilter(editor, { ...EMPTY_VIEW_FILTER_STATE, mode: "only" });
    expect(editor.view.dom.querySelector(".qj-vf-collapsed-block")).toBeNull();
    expect(editor.view.dom.querySelector(".qj-vf-only-hidden-text")).toBeNull();
    editor.destroy();
  });

  it("只显示高亮时隐藏普通段落并仅保留段落中的高亮文本", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "纯普通段落" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "前缀普通字 " },
            {
              type: "text",
              text: "高亮重点",
              marks: [{ type: "highlight" }],
            },
            { type: "text", text: " 后缀普通字" },
          ],
        },
      ],
    });

    applyFilter(editor, {
      ...EMPTY_VIEW_FILTER_STATE,
      mode: "only",
      hideHighlight: true,
    });

    const collapsed = editor.view.dom.querySelectorAll(
      ".qj-vf-collapsed-block",
    );
    expect(collapsed.length).toBe(1);
    expect(collapsed[0].textContent).toBe("纯普通段落");

    const hiddenSpans = Array.from(
      editor.view.dom.querySelectorAll(".qj-vf-only-hidden-text"),
    ).map((el) => el.textContent);
    expect(hiddenSpans).toEqual(["前缀普通字 ", " 后缀普通字"]);

    const mark = editor.view.dom.querySelector("mark");
    expect(mark?.textContent).toBe("高亮重点");
    expect(mark?.closest(".qj-vf-only-hidden-text")).toBeNull();

    editor.destroy();
  });

  it("只显示已完成待办时隐藏未完成待办并完整保留已完成待办正文", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: false },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "未完成事项" }],
                },
              ],
            },
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "已完成事项" }],
                },
              ],
            },
          ],
        },
      ],
    });

    applyFilter(editor, {
      ...EMPTY_VIEW_FILTER_STATE,
      mode: "only",
      hideDoneTasks: true,
    });

    const items = editor.view.dom.querySelectorAll("li[data-checked]");
    expect(items.length).toBe(2);
    expect(items[0].classList.contains("qj-vf-collapsed-block")).toBe(true);
    expect(items[1].classList.contains("qj-vf-collapsed-block")).toBe(false);
    expect(items[1].querySelector(".qj-vf-only-hidden-text")).toBeNull();

    editor.destroy();
  });

  it("只显示模式在占位风格下为非目标块添加淡化类", () => {
    const editor = createTestEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "普通段落" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "下划线", marks: [{ type: "underline" }] },
          ],
        },
      ],
    });

    applyFilter(
      editor,
      {
        ...EMPTY_VIEW_FILTER_STATE,
        mode: "only",
        hideUnderline: true,
      },
      false,
    );

    const dimmed = editor.view.dom.querySelectorAll(".qj-vf-only-dim-block");
    expect(dimmed.length).toBe(1);
    expect(dimmed[0].textContent).toBe("普通段落");

    editor.destroy();
  });
});
