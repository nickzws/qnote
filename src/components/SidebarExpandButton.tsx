import { PanelLeft } from "lucide-react";

/** 折叠状态下放在各页面标题前的展开侧栏按钮 */
export function SidebarExpandButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="qj-sidebar-expand"
      title="展开侧栏（⌘\）"
      aria-label="展开侧栏"
      onClick={onClick}
    >
      <PanelLeft size={16} />
    </button>
  );
}
