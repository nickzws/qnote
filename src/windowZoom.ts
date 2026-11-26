import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * 双击顶部可拖动区域时切换窗口最大化状态。
 * 跳过按钮、输入框等交互元素的双击，避免与正常点击冲突。
 */
export function toggleZoomOnDoubleClick(e: React.MouseEvent): void {
  const target = e.target as HTMLElement;
  // 如果双击落在交互元素上，交给它自己处理
  if (
    target.closest(
      "button, input, select, textarea, a, [role='button'], [contenteditable='true'], [data-no-dblzoom]",
    )
  ) {
    return;
  }
  const win = getCurrentWindow();
  void win.isMaximized().then((maxed) => {
    if (maxed) {
      void win.unmaximize();
    } else {
      void win.maximize();
    }
  });
}
