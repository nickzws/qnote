import type { RefObject } from "react";
import {
  CheckCheck,
  CheckSquare,
  Eye,
  EyeOff,
  Highlighter,
  RotateCcw,
  ShieldAlert,
  Strikethrough,
  Underline,
} from "lucide-react";
import {
  areAllFiltersSelected,
  countActiveFilters,
  EMPTY_VIEW_FILTER_STATE,
  saveViewFilterPrefs,
  setAllFilters,
  type ViewFilterCounts,
  type ViewFilterKey,
  type ViewFilterPrefs,
  type ViewFilterState,
} from "../viewFilterSettings";

export function ViewFilterPopover({
  popoverRef,
  state,
  prefs,
  counts,
  onChangeState,
}: {
  popoverRef: RefObject<HTMLDivElement | null>;
  state: ViewFilterState;
  prefs: ViewFilterPrefs;
  counts: ViewFilterCounts;
  onChangeState: (next: ViewFilterState) => void;
}) {
  const activeCount = countActiveFilters(state);
  const isOnlyMode = state.mode === "only";
  const allSelected = areAllFiltersSelected(state);

  const toggle = (key: ViewFilterKey) => {
    onChangeState({ ...state, [key]: !state[key] });
  };

  const rows: Array<{
    key: ViewFilterKey;
    label: string;
    count: number;
    unit: string;
    icon: React.ReactNode;
  }> = [
    {
      key: "hideHighlight",
      label: isOnlyMode ? "只显示高亮内容" : "隐藏高亮内容",
      count: counts.highlight,
      unit: "处",
      icon: <Highlighter size={14} />,
    },
    {
      key: "hideUnderline",
      label: isOnlyMode ? "只显示划线 / 下划线" : "隐藏划线 / 下划线",
      count: counts.underline,
      unit: "处",
      icon: <Underline size={14} />,
    },
    {
      key: "hideTape",
      label: isOnlyMode ? "只显示记忆胶布" : "隐藏记忆胶布",
      count: counts.tape,
      unit: "处",
      icon: <ShieldAlert size={14} />,
    },
    {
      key: "hideStrike",
      label: isOnlyMode ? "只显示中划线内容" : "隐藏中划线内容",
      count: counts.strike,
      unit: "处",
      icon: <Strikethrough size={14} />,
    },
    {
      key: "hideDoneTasks",
      label: isOnlyMode ? "只显示已完成待办" : "隐藏已完成待办",
      count: counts.doneTasks,
      unit: "项",
      icon: <CheckSquare size={14} />,
    },
  ];

  return (
    <div
      ref={popoverRef}
      className="qj-view-filter-popover"
      role="dialog"
      aria-label="内容显示过滤"
    >
      <div className="qj-vf-head">
        <div className="qj-vf-seg qj-vf-mode-seg" role="tablist" aria-label="过滤模式">
          <button
            type="button"
            role="tab"
            aria-selected={!isOnlyMode}
            className={!isOnlyMode ? "active" : ""}
            onClick={() => onChangeState({ ...state, mode: "hide" })}
          >
            <EyeOff size={12} />
            <span>隐藏</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isOnlyMode}
            className={isOnlyMode ? "active" : ""}
            onClick={() => onChangeState({ ...state, mode: "only" })}
          >
            <Eye size={12} />
            <span>只显示</span>
          </button>
        </div>
        {activeCount > 0 && (
          <button
            type="button"
            className="qj-vf-reset-btn"
            onClick={() => onChangeState({ ...EMPTY_VIEW_FILTER_STATE })}
          >
            <RotateCcw size={12} />
            <span>恢复显示</span>
          </button>
        )}
      </div>

      <div className="qj-vf-list">
        <button
          type="button"
          role="switch"
          aria-checked={allSelected}
          className={"qj-vf-row qj-vf-all-row" + (allSelected ? " is-on" : "")}
          onClick={() => onChangeState(setAllFilters(state.mode, !allSelected))}
        >
          <span className="qj-vf-row-left">
            <CheckCheck size={14} />
            <span>{isOnlyMode ? "全选（只显示全部）" : "全选（隐藏全部）"}</span>
          </span>
          <span className="qj-vf-row-right">
            <span className={"qj-vf-switch" + (allSelected ? " is-on" : "")} />
          </span>
        </button>

        {rows.map((row) => {
          const checked = state[row.key];
          return (
            <button
              key={row.key}
              type="button"
              role="switch"
              aria-checked={checked}
              className={"qj-vf-row" + (checked ? " is-on" : "")}
              onClick={() => toggle(row.key)}
            >
              <span className="qj-vf-row-left">
                {row.icon}
                <span>{row.label}</span>
              </span>
              <span className="qj-vf-row-right">
                <span className="qj-vf-count">
                  {row.count} {row.unit}
                </span>
                <span className={"qj-vf-switch" + (checked ? " is-on" : "")} />
              </span>
            </button>
          );
        })}
      </div>

      <div className="qj-vf-prefs">
        <div className="qj-vf-pref-row">
          <span>隐藏效果</span>
          <div className="qj-vf-seg">
            <button
              type="button"
              className={prefs.hideStyle === "collapse" ? "active" : ""}
              onClick={() => saveViewFilterPrefs({ hideStyle: "collapse" })}
            >
              彻底隐藏
            </button>
            <button
              type="button"
              className={prefs.hideStyle === "placeholder" ? "active" : ""}
              onClick={() => saveViewFilterPrefs({ hideStyle: "placeholder" })}
            >
              ··· 占位
            </button>
          </div>
        </div>
        <div className="qj-vf-pref-row">
          <span>记忆方式</span>
          <div className="qj-vf-seg">
            <button
              type="button"
              className={prefs.memoryScope === "per-note" ? "active" : ""}
              onClick={() => saveViewFilterPrefs({ memoryScope: "per-note" })}
            >
              按单篇
            </button>
            <button
              type="button"
              className={prefs.memoryScope === "global" ? "active" : ""}
              onClick={() => saveViewFilterPrefs({ memoryScope: "global" })}
            >
              全局
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
