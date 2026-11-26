const EDITABLE_SELECTOR =
  "input, textarea, [contenteditable='true'], [contenteditable=''], .ProseMirror";

let installed = false;

/**
 * 只有输入框、可编辑区域和正文编辑器保留系统右键菜单（复制 / 粘贴 / 查词），
 * 其他按钮、卡片、列表项一律不弹系统菜单。应用自己的自定义右键菜单不受影响，
 * 它们在 onContextMenu 里独立渲染。
 */
export function installContextMenuGuard(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener(
    "contextmenu",
    (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(EDITABLE_SELECTOR)) return;
      event.preventDefault();
    },
    true,
  );
}
