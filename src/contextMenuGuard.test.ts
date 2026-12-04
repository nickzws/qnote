// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { installContextMenuGuard } from "./contextMenuGuard";

function dispatch(target: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: 100,
    clientY: 100,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function closeMenu() {
  document.querySelector(".qj-app-context-menu")?.remove();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

function setSelection(start: Node, end: Node, startOffset = 0, endOffset = 0) {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.setStart(start, startOffset);
  range.setEnd(end, endOffset);
  selection.removeAllRanges();
  selection.addRange(range);
}

describe("全局右键保护与中文编辑菜单", () => {
  beforeAll(() => {
    installContextMenuGuard();
  });

  afterEach(() => {
    closeMenu();
    window.getSelection()?.removeAllRanges();
    document.body.innerHTML = "";
  });

  it("所有区域都不弹出系统英文右键菜单", () => {
    const button = document.createElement("button");
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    editor.textContent = "正文内容";
    const card = document.createElement("div");
    card.innerHTML = "<span>设置项</span>";
    document.body.append(button, editor, card);

    expect(dispatch(button).defaultPrevented).toBe(true);
    expect(dispatch(editor).defaultPrevented).toBe(true);
    expect(dispatch(card.querySelector("span")!).defaultPrevented).toBe(true);
  });

  it("正文里右键展示应用自己的中文菜单与快捷键", () => {
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    const text = document.createTextNode("这是一段可以选中的正文");
    editor.appendChild(text);
    document.body.append(editor);
    setSelection(text, text, 2, 8);

    dispatch(editor, { clientX: 120, clientY: 90 });
    const menu = document.querySelector(".qj-app-context-menu");
    expect(menu).not.toBeNull();
    const labels = Array.from(
      menu!.querySelectorAll(".qj-app-menu-label"),
      (el) => el.textContent,
    );
    expect(labels).toEqual(["复制", "剪切", "粘贴", "全选"]);
    expect(menu!.querySelectorAll("[role='menuitem']")).toHaveLength(4);
    expect(menu!.querySelector(".qj-app-menu-shortcut")?.textContent).toMatch(/C$/);
    expect(
      (menu!.querySelector<HTMLButtonElement>("[data-action='copy']"))!.disabled,
    ).toBe(false);
    expect(
      (menu!.querySelector<HTMLButtonElement>("[data-action='paste']"))!.disabled,
    ).toBe(false);
  });

  it("没有选中文字时复制与剪切不可用", () => {
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    editor.textContent = "正文";
    document.body.append(editor);
    window.getSelection()?.removeAllRanges();

    dispatch(editor);
    const menu = document.querySelector(".qj-app-context-menu")!;
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='copy']"))!.disabled,
    ).toBe(true);
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='cut']"))!.disabled,
    ).toBe(true);
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='selectAll']"))!.disabled,
    ).toBe(false);
  });

  it("右键按钮时清理误产生的文字选区且不显示文本菜单", () => {
    const button = document.createElement("button");
    const label = document.createTextNode("整理");
    button.appendChild(label);
    document.body.append(button);
    setSelection(label, label, 0, 2);
    expect(window.getSelection()!.isCollapsed).toBe(false);

    dispatch(button);
    expect(window.getSelection()!.isCollapsed).toBe(true);
    expect(document.querySelector(".qj-app-context-menu")).toBeNull();
  });

  it("编辑器内的按钮不弹系统菜单，也不叠加文本菜单", () => {
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    const toolbar = document.createElement("button");
    toolbar.textContent = "复制代码";
    editor.appendChild(toolbar);
    document.body.append(editor);
    setSelection(toolbar.firstChild!, toolbar.firstChild!, 0, 4);

    expect(dispatch(toolbar).defaultPrevented).toBe(true);
    expect(document.querySelector(".qj-app-context-menu")).toBeNull();
    expect(window.getSelection()!.isCollapsed).toBe(true);
  });

  it("业务右键菜单宿主优先，留给应用自己的文件夹 / 表格菜单", () => {
    const treeButton = document.createElement("button");
    treeButton.className = "tree-note-btn";
    treeButton.textContent = "我的笔记";
    document.body.append(treeButton);
    expect(dispatch(treeButton).defaultPrevented).toBe(true);
    expect(document.querySelector(".qj-app-context-menu")).toBeNull();

    const table = document.createElement("table");
    const row = table.insertRow();
    const cell = row.insertCell();
    cell.textContent = "单元格";
    document.body.append(table);
    expect(dispatch(cell).defaultPrevented).toBe(true);
    expect(document.querySelector(".qj-app-context-menu")).toBeNull();
  });

  it("只读正文仍可复制与全选，但不能剪切或粘贴", () => {
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "false");
    const text = document.createTextNode("只读内容");
    editor.appendChild(text);
    document.body.append(editor);
    setSelection(text, text, 0, 4);

    dispatch(editor);
    const menu = document.querySelector(".qj-app-context-menu")!;
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='copy']"))!.disabled,
    ).toBe(false);
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='selectAll']"))!.disabled,
    ).toBe(false);
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='cut']"))!.disabled,
    ).toBe(true);
    expect(
      (menu.querySelector<HTMLButtonElement>("[data-action='paste']"))!.disabled,
    ).toBe(true);
  });

  it("右键正文里的链接额外提供中文「复制链接地址」", () => {
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    const link = document.createElement("a");
    link.setAttribute("href", "https://example.com/note");
    link.textContent = "一篇笔记";
    editor.appendChild(link);
    document.body.append(editor);

    dispatch(link);
    const menu = document.querySelector(".qj-app-context-menu")!;
    expect(menu.textContent).toContain("复制链接地址");
    expect(menu.querySelectorAll("[role='menuitem']")).toHaveLength(5);
  });

  it("Escape 或再次右键会关闭中文菜单", () => {
    const input = document.createElement("textarea");
    input.value = "输入内容";
    document.body.append(input);
    input.setSelectionRange(0, 4);
    dispatch(input);
    expect(document.querySelector(".qj-app-context-menu")).not.toBeNull();

    closeMenu();
    expect(document.querySelector(".qj-app-context-menu")).toBeNull();

    dispatch(input);
    expect(document.querySelector(".qj-app-context-menu")).not.toBeNull();
    const button = document.createElement("button");
    document.body.append(button);
    dispatch(button);
    expect(document.querySelector(".qj-app-context-menu")).toBeNull();
  });

  it("编辑器内已有选区时右键按下会阻止默认选区塌缩", () => {
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    editor.setAttribute("contenteditable", "true");
    const text = document.createTextNode("多块选区内容");
    editor.appendChild(text);
    document.body.append(editor);
    setSelection(text, text, 0, 6);

    const mousedown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    editor.dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);
  });
});
