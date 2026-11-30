import { Check, Sparkles, X } from "lucide-react";
import { POLISH_RULES, type PolishCounts, type PolishRuleId } from "../documentPolish";
import type { FitWidth } from "../tableOperations";
import { useDialogFocus } from "./useDialogFocus";

const FIT_LABEL: Record<FitWidth, string> = {
  narrow: "紧凑",
  standard: "标准",
  wide: "宽松",
};

/** 一键整理的预览面板：勾选规则、查看修改数量，再决定应用。 */
export function DocumentPolishDialog({
  counts,
  enabled,
  tableFit,
  onToggle,
  onToggleAll,
  onApply,
  onClose,
}: {
  counts: PolishCounts;
  enabled: PolishRuleId[];
  tableFit: FitWidth;
  onToggle: (rule: PolishRuleId) => void;
  onToggleAll?: () => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const total = enabled.reduce((sum, rule) => sum + (counts[rule] || 0), 0);
  const allSelected = enabled.length === POLISH_RULES.length;
  const panelRef = useDialogFocus<HTMLElement>(onClose);
  return (
    <div
      className="overlay qj-polish-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        className="qj-polish-panel"
        role="dialog"
        aria-modal="true"
        aria-label="整理文档格式"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="qj-polish-head">
          <div className="qj-polish-heading">
            <span className="qj-polish-icon">
              <Sparkles size={16} />
            </span>
            <div>
              <h2>整理文档格式</h2>
              <p>
                只做本地规则整理，不调用 AI；应用后可用 ⌘Z 撤销。
              </p>
            </div>
          </div>
          <button
            type="button"
            className="qj-polish-close"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </header>

        <div className="qj-polish-body">
          <div className="qj-polish-toolbar-row">
            <div className="qj-polish-note">
              表格宽度将按设置里的「{FIT_LABEL[tableFit]}」档自适应。
            </div>
            {onToggleAll && (
              <button
                type="button"
                className="qj-polish-select-all"
                onClick={onToggleAll}
              >
                {allSelected ? "取消全选" : "全选"}
              </button>
            )}
          </div>
          <div className="qj-polish-rules" role="group" aria-label="整理规则">
            {POLISH_RULES.map((rule) => {
              const active = enabled.includes(rule.id);
              const count = counts[rule.id] || 0;
              return (
                <button
                  key={rule.id}
                  type="button"
                  role="checkbox"
                  aria-checked={active}
                  className={"qj-polish-rule" + (active ? " active" : "")}
                  onClick={() => onToggle(rule.id)}
                >
                  <span className="qj-polish-check">
                    {active && <Check size={11} strokeWidth={3} />}
                  </span>
                  <span className="qj-polish-rule-text">
                    <strong>{rule.label}</strong>
                    <span>{rule.desc}</span>
                  </span>
                  <span className={"qj-polish-count" + (count === 0 ? " zero" : "")}>
                    {count === 0 ? "无" : `${count} 处`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <footer className="qj-polish-foot">
          <span className="qj-polish-total">
            {total === 0 ? "当前选择没有需要修改的内容" : `将修改 ${total} 处`}
          </span>
          <div className="qj-polish-actions">
            <button type="button" className="qj-polish-cancel" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="qj-polish-apply"
              disabled={total === 0}
              onClick={onApply}
            >
              应用整理
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
