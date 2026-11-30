import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

const INTERACTIVE_SELECTOR =
  "button, input, select, textarea, a, [role='button'], [role='tab'], [contenteditable='true'], [data-no-dblzoom]";

const NON_DRAG_SELECTOR =
  `${INTERACTIVE_SELECTOR}, [draggable='true'], .sidebar-resizer, .qj-split-resizer, .qj-mindmap-canvas, .qj-mindmap-viewport, .ProseMirror, .qj-suiji-workspace`;

/**
 * 双击顶部可拖动区域时切换窗口最大化状态。
 * 跳过按钮、输入框等交互元素的双击，避免与正常点击冲突。
 */
export function toggleZoomOnDoubleClick(e: React.MouseEvent): void {
  const target = e.target as HTMLElement;
  // 如果双击落在交互元素上，交给它自己处理
  if (target.closest(INTERACTIVE_SELECTOR)) {
    return;
  }
  // ?android=1 的浏览器预览里没有 Tauri internals，直接调用会产生
  // 未捕获的 Promise rejection；这类环境不需要窗口最大化能力。
  if (!isTauri()) return;
  const win = getCurrentWindow();
  void win
    .isMaximized()
    .then((maxed) => (maxed ? win.unmaximize() : win.maximize()))
    .catch(() => {
      /* 窗口状态不可用时静默忽略，不打断编辑 */
    });
}

/**
 * 兜底处理 `data-tauri-drag-region="deep"` 内部空白区域的窗口拖动。
 * Tauri 原生仅检测直接命中的元素是否带有 `data-tauri-drag-region`，
 * 当顶栏内部存在 `flex: 1` 空白子容器时，点击空白处会无法拖动。
 */
export function installDeepDragRegionSupport(): () => void {
  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || event.detail > 1) return;
    if (!isTauri()) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    // 若直接命中原生 drag region，交给 Tauri 原生处理即可
    if (target.hasAttribute("data-tauri-drag-region")) return;
    if (target.closest(NON_DRAG_SELECTOR)) return;
    const region = target.closest("[data-tauri-drag-region]");
    if (!region || region.getAttribute("data-tauri-drag-region") !== "deep") {
      return;
    }
    void getCurrentWindow()
      .startDragging()
      .catch(() => {
        /* 忽略非桌面环境或权限不可用情况 */
      });
  };
  document.addEventListener("mousedown", onMouseDown);
  return () => document.removeEventListener("mousedown", onMouseDown);
}
