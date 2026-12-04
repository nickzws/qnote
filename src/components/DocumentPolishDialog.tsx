import { useState } from "react";
import { AlertTriangle, Check, Search, Sparkles, X } from "lucide-react";
import { POLISH_RULES, type PolishCounts, type PolishRuleId } from "../documentPolish";
import type { FitWidth } from "../tableOperations";
import { useDialogFocus } from "./useDialogFocus";

const FIT_LABEL: Record<FitWidth, string> = {
  narrow: "紧凑",
  standard: "标准",
  wide: "宽松",
};

/** 一键整理的预览面板：支持关键词搜索、单选/全选，并一页展示全部规则。 */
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
  onToggleAll?: (targetIds?: PolishRuleId[]) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const trimmedQuery = query.trim().toLowerCase();
  const visibleRules = trimmedQuery
    ? POLISH_RULES.filter(
        (rule) =>
          rule.label.toLowerCase().includes(trimmedQuery) ||
          rule.desc.toLowerCase().includes(trimmedQuery),
      )
    : POLISH_RULES;
  const visibleIds = visibleRules.map((rule) => rule.id);
  const total = enabled.reduce((sum, rule) => sum + (counts[rule] || 0), 0);
  const cautionActiveRules = POLISH_RULES.filter(
    (rule) => rule.caution && enabled.includes(rule.id),
  );
  const hasCautionActive = cautionActiveRules.length > 0;
  const allSelected =
    visibleIds.length > 0 && visibleIds.every((id) => enabled.includes(id));
  const panelRef = useDialogFocus<HTMLElement>(onClose);

  const footerText =
    enabled.length === 0
      ? "请至少勾选一项整理规则"
      : total > 0
        ? `将修改 ${total} 处`
        : `已选 ${enabled.length} 项规则（当前文档暂无可修改项）`;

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
        aria-labelledby="qj-polish-title"
      >
        <header className="qj-polish-head">
          <div className="qj-polish-heading">
            <span className="qj-polish-icon" aria-hidden="true">
              <Sparkles size={15} />
            </span>
            <div>
              <h2 id="qj-polish-title">整理文档格式</h2>
              <p>只做本地规则整理，不调用 AI；应用后可用 ⌘Z 撤销。</p>
            </div>
          </div>
          <button
            type="button"
            className="qj-polish-close"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </header>

        <div className="qj-polish-body">
          <div className="qj-polish-toolbar-row">
            <div className="qj-polish-search">
              <Search size={13} className="qj-polish-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="qj-polish-search-input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索规则关键词，如：空行、空格、表格…"
                aria-label="搜索整理规则"
              />
              {query && (
                <button
                  type="button"
                  className="qj-polish-search-clear"
                  onClick={() => setQuery("")}
                  aria-label="清空搜索"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <div
              className="qj-polish-note"
              title={`表格宽度将按设置里的「${FIT_LABEL[tableFit]}」档自适应。`}
            >
              表格：{FIT_LABEL[tableFit]}档
            </div>
            {onToggleAll && (
              <button
                type="button"
                className="qj-polish-select-all"
                disabled={visibleIds.length === 0}
                onClick={() => onToggleAll(trimmedQuery ? visibleIds : undefined)}
              >
                {allSelected ? "取消全选" : "全选"}
              </button>
            )}
          </div>

          {visibleRules.length === 0 ? (
            <div className="qj-polish-empty">
              没有匹配「{query.trim()}」的整理规则
            </div>
          ) : (
            <div className="qj-polish-rules" role="group" aria-label="整理规则">
              {visibleRules.map((rule) => {
                const active = enabled.includes(rule.id);
                const count = counts[rule.id] || 0;
                const isCaution = Boolean(rule.caution);
                return (
                  <button
                    key={rule.id}
                    type="button"
                    role="checkbox"
                    aria-checked={active}
                    className={
                      "qj-polish-rule" +
                      (active ? " active" : "") +
                      (isCaution ? " is-caution" : "")
                    }
                    title={rule.desc}
                    onClick={() => onToggle(rule.id)}
                  >
                    <span className="qj-polish-check" aria-hidden="true">
                      {active && <Check size={11} strokeWidth={2.6} />}
                    </span>
                    <span className="qj-polish-rule-text">
                      <strong className="qj-polish-rule-title-row">
                        <span>{rule.label}</span>
                        {isCaution && (
                          <span className="qj-polish-caution-tag">
                            <AlertTriangle size={10} />
                            <span>谨慎操作</span>
                          </span>
                        )}
                      </strong>
                      <span>{rule.desc}</span>
                    </span>
                    <span className={count > 0 ? "qj-polish-count" : "qj-polish-count zero"}>
                      {count > 0 ? `${count} 处` : "无"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {hasCautionActive && (
            <div className="qj-polish-caution-banner" role="alert">
              <AlertTriangle size={14} className="qj-polish-caution-banner-icon" />
              <span>
                已勾选谨慎操作项（{cautionActiveRules.map((r) => r.label).join("、")}
                ）：将直接移除块与块之间的所有空行，请确认预览数量后再执行（应用后可用 ⌘Z 撤销）。
              </span>
            </div>
          )}
        </div>

        <footer className="qj-polish-foot">
          <span className="qj-polish-total">{footerText}</span>
          <div className="qj-polish-actions">
            <button type="button" className="qj-polish-cancel" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className={
                "qj-polish-apply" + (hasCautionActive ? " is-caution" : "")
              }
              disabled={enabled.length === 0}
              onClick={onApply}
            >
              {hasCautionActive ? "谨慎应用整理" : "应用整理"}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
