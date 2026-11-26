// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { installContextMenuGuard } from "./contextMenuGuard";

function dispatch(target: Element): boolean {
  const event = new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("全局右键保护", () => {
  beforeAll(() => {
    installContextMenuGuard();
  });

  it("按钮与普通容器不弹出系统右键菜单", () => {
    const button = document.createElement("button");
    const card = document.createElement("div");
    card.innerHTML = "<span>设置项</span>";
    document.body.append(button, card);
    expect(dispatch(button)).toBe(true);
    expect(dispatch(card.querySelector("span")!)).toBe(true);
    button.remove();
    card.remove();
  });

  it("输入框与正文编辑器保留系统右键菜单", () => {
    const input = document.createElement("input");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const editor = document.createElement("div");
    editor.className = "ProseMirror";
    document.body.append(input, editable, editor);
    expect(dispatch(input)).toBe(false);
    expect(dispatch(editable)).toBe(false);
    expect(dispatch(editor)).toBe(false);
    input.remove();
    editable.remove();
    editor.remove();
  });
});
