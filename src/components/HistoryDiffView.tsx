import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown, Eye } from "lucide-react";
import {
  buildDiffDisplayItems,
  computeInlineDiff,
  summarizeDiff,
  type DiffBlock,
} from "../historyDiff";

type Props = {
  blocks: DiffBlock[];
  compareLabel: string;
  isInitialVersion?: boolean;
};

/**
 * 历史版本可视化差异视图：
 * - 顶部摘要条展示对比范围与增/改/删数量，并提供「上一处 / 下一处」改动跳转；
 * - 默认只展示改动及前后各 1 段上下文，折叠未改动段落（可一键展开或切换显示全文）；
 * - 修改段落使用词/字级行内红绿高亮，一眼看清改了哪几个字。
 */
export function HistoryDiffView({
  blocks,
  compareLabel,
  isInitialVersion = false,
}: Props) {
  const [changesOnly, setChangesOnly] = useState(true);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(
    {},
  );
  const [activeChangeIdx, setActiveChangeIdx] = useState(0);
  const changeRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    setActiveChangeIdx(0);
    setExpandedGroups({});
  }, [blocks, compareLabel]);

  const summary = useMemo(() => summarizeDiff(blocks), [blocks]);

  const displayItems = useMemo(
    () =>
      buildDiffDisplayItems(blocks, {
        changesOnly,
        contextLines: 1,
      }),
    [blocks, changesOnly],
  );

  const jumpToChange = (nextIdx: number) => {
    if (summary.totalChanges <= 0) return;
    const targetIdx =
      ((nextIdx % summary.totalChanges) + summary.totalChanges) %
      summary.totalChanges;
    setActiveChangeIdx(targetIdx);
    requestAnimationFrame(() => {
      const el = changeRefs.current.get(targetIdx);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const renderBlock = (
    blk: DiffBlock,
    index: number,
    changeIndex: number,
  ) => {
    const isFocused = changeIndex >= 0 && changeIndex === activeChangeIdx;
    const setRef = (el: HTMLDivElement | null) => {
      if (changeIndex < 0) return;
      if (el) changeRefs.current.set(changeIndex, el);
      else changeRefs.current.delete(changeIndex);
    };

    if (blk.type === "same") {
      return (
        <div key={`b-${index}`} className="qj-diff-block is-same">
          {blk.text}
        </div>
      );
    }

    if (blk.type === "added") {
      return (
        <div
          key={`b-${index}`}
          ref={setRef}
          className={`qj-diff-block is-added${isFocused ? " is-focused" : ""}`}
        >
          <span className="qj-diff-tag is-added">+ 新增</span>
          <div className="qj-diff-text">{blk.text}</div>
        </div>
      );
    }

    if (blk.type === "removed") {
      return (
        <div
          key={`b-${index}`}
          ref={setRef}
          className={`qj-diff-block is-removed${isFocused ? " is-focused" : ""}`}
        >
          <span className="qj-diff-tag is-removed">− 删除</span>
          <div className="qj-diff-text">{blk.text}</div>
        </div>
      );
    }

    const segments = computeInlineDiff(blk.oldText, blk.newText);
    return (
      <div
        key={`b-${index}`}
        ref={setRef}
        className={`qj-diff-block is-modified${isFocused ? " is-focused" : ""}`}
      >
        <span className="qj-diff-tag is-modified">~ 修改</span>
        <div className="qj-diff-inline-line">
          {segments.map((seg, sIdx) => {
            if (seg.type === "removed") {
              return (
                <del key={sIdx} className="qj-diff-inline-del">
                  {seg.text}
                </del>
              );
            }
            if (seg.type === "added") {
              return (
                <ins key={sIdx} className="qj-diff-inline-ins">
                  {seg.text}
                </ins>
              );
            }
            return <span key={sIdx}>{seg.text}</span>;
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="qj-diff-container">
      <div className="qj-diff-toolbar">
        <div className="qj-diff-summary">
          <span className="qj-diff-compare-label" title={compareLabel}>
            {compareLabel}
          </span>
          {summary.totalChanges === 0 ? (
            <span className="qj-diff-pill is-neutral">无正文差异</span>
          ) : (
            <div className="qj-diff-pills">
              {summary.added > 0 && (
                <span className="qj-diff-pill is-added">
                  +{summary.added} 新增
                </span>
              )}
              {summary.modified > 0 && (
                <span className="qj-diff-pill is-modified">
                  ~{summary.modified} 修改
                </span>
              )}
              {summary.removed > 0 && (
                <span className="qj-diff-pill is-removed">
                  −{summary.removed} 删除
                </span>
              )}
              {(summary.addedChars > 0 || summary.removedChars > 0) && (
                <span className="qj-diff-char-stats">
                  {summary.addedChars > 0 ? `+${summary.addedChars}` : ""}
                  {summary.addedChars > 0 && summary.removedChars > 0
                    ? " / "
                    : ""}
                  {summary.removedChars > 0 ? `−${summary.removedChars}` : ""}{" "}
                  字
                </span>
              )}
            </div>
          )}
        </div>

        <div className="qj-diff-controls">
          {summary.totalChanges > 0 && (
            <div className="qj-diff-nav" role="group" aria-label="跳转改动">
              <button
                type="button"
                title="上一处改动"
                aria-label="上一处改动"
                onClick={() => jumpToChange(activeChangeIdx - 1)}
              >
                <ChevronUp size={13} />
              </button>
              <span className="qj-diff-nav-count">
                {Math.min(activeChangeIdx + 1, summary.totalChanges)}/
                {summary.totalChanges}
              </span>
              <button
                type="button"
                title="下一处改动"
                aria-label="下一处改动"
                onClick={() => jumpToChange(activeChangeIdx + 1)}
              >
                <ChevronDown size={13} />
              </button>
            </div>
          )}
          {blocks.length > 0 && (
            <button
              type="button"
              className={`qj-diff-mode-btn${!changesOnly ? " active" : ""}`}
              onClick={() => setChangesOnly((v) => !v)}
              title={
                changesOnly
                  ? "当前仅显示改动与相邻上下文，点击查看全文对比"
                  : "当前显示全文对比，点击只看改动"
              }
            >
              <Eye size={12} />
              <span>{changesOnly ? "仅看改动" : "显示全文"}</span>
            </button>
          )}
        </div>
      </div>

      <div className="qj-history-diff-view">
        {blocks.length === 0 ? (
          <p className="qj-history-empty">
            {isInitialVersion ? "该初始版本暂无正文内容" : "该版本内容为空"}
          </p>
        ) : summary.totalChanges === 0 && changesOnly ? (
          <div className="qj-diff-no-change-card">
            <p>正文内容完全一致（共 {blocks.length} 段未改动）</p>
            <button
              type="button"
              className="qj-diff-collapse-btn"
              onClick={() => setChangesOnly(false)}
            >
              <ChevronsUpDown size={13} />
              <span>展开查看全文内容</span>
            </button>
          </div>
        ) : (
          displayItems.map((item) => {
            if (item.kind === "block") {
              return renderBlock(item.block, item.index, item.changeIndex);
            }
            const isExpanded = Boolean(expandedGroups[item.id]);
            if (isExpanded) {
              return item.blocks.map((entry) =>
                renderBlock(entry.block, entry.index, -1),
              );
            }
            return (
              <button
                key={item.id}
                type="button"
                className="qj-diff-collapse-btn"
                onClick={() =>
                  setExpandedGroups((prev) => ({ ...prev, [item.id]: true }))
                }
              >
                <ChevronsUpDown size={13} />
                <span>展开 {item.blocks.length} 段未改动内容</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
