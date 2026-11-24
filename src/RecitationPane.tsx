import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import {
  ArrowLeft,
  Check,
  Eye,
  Filter,
  Highlighter,
  ListTree,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { Callout } from "./Callout";
import { BlockStyle } from "./extensions/BlockStyle";
import { Highlight } from "./extensions/Highlight";
import { mathFormula } from "./extensions/MathFormula";
import { QingjiCodeBlock } from "./extensions/QingjiCodeBlock";
import type { QAItem } from "./folderDirectory";
import {
  extractHighlightsFromAnswer,
  matchHighlightTier,
} from "./highlights";
import {
  loadRecitationProgress,
  saveRecitationProgress,
} from "./recitation";

type Props = {
  root: string;
  folder: string;
  folderTitle: string;
  items: QAItem[];
  initialIndex?: number;
  onExit: () => void;
};

function looksLikeRawMarkdown(text: string): boolean {
  return /(^|\n)\s*(#{1,4}\s+|[-*+]\s+|\d+\.\s+|>\s+|```)/.test(text) || /\*\*[^*]+\*\*/.test(text);
}

function hasStructuredNodes(content: QAItem["answerContent"]): boolean {
  if (!Array.isArray(content)) return false;
  return content.some((n) => n.type !== "paragraph");
}

function ReciteAnswerView({
  item,
  containerRef,
}: {
  item: QAItem;
  containerRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [fallbackPlain, setFallbackPlain] = useState(false);
  const useMarkdown =
    item.answerFormat === "md" ||
    (!hasStructuredNodes(item.answerContent) && looksLikeRawMarkdown(item.answer)) ||
    !Array.isArray(item.answerContent) ||
    item.answerContent.length === 0;

  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4] },
          codeBlock: false,
        }),
        QingjiCodeBlock,
        TextStyle,
        Color,
        Highlight,
        BlockStyle,
        TaskList,
        TaskItem.configure({ nested: true }),
        Table,
        TableRow,
        TableHeader,
        TableCell,
        Callout,
        mathFormula(),
        Markdown,
      ],
      editable: false,
      content: useMarkdown
        ? item.answer
        : { type: "doc", content: item.answerContent },
      ...(useMarkdown ? { contentType: "markdown" as const } : {}),
      onContentError: ({ editor: ed }) => {
        try {
          ed.commands.setContent(item.answer, {
            contentType: "markdown",
            emitUpdate: false,
          });
        } catch {
          setFallbackPlain(true);
        }
      },
      editorProps: {
        attributes: {
          class: "prose recite-prose",
        },
      },
    },
    [item.id, item.answer, useMarkdown],
  );

  useEffect(() => {
    setFallbackPlain(false);
    if (!editor) return;
    try {
      if (useMarkdown) {
        editor.commands.setContent(item.answer, {
          contentType: "markdown",
          emitUpdate: false,
        });
      } else if (item.answerContent) {
        editor.commands.setContent(
          { type: "doc", content: item.answerContent },
          { emitUpdate: false },
        );
      }
    } catch {
      try {
        editor.commands.setContent(item.answer, {
          contentType: "markdown",
          emitUpdate: false,
        });
      } catch {
        setFallbackPlain(true);
      }
    }
  }, [editor, item, useMarkdown]);

  return (
    <div ref={containerRef} className="recite-answer">
      {fallbackPlain ? (
        <div className="recite-plain-fallback">{item.answer}</div>
      ) : (
        <EditorContent editor={editor} />
      )}
    </div>
  );
}

export function RecitationPane({
  root,
  folder,
  folderTitle,
  items,
  initialIndex = 0,
  onExit,
}: Props) {
  const [onlyUnmastered, setOnlyUnmastered] = useState(false);
  const [highlightOnly, setHighlightOnly] = useState(false);
  const [mastered, setMastered] = useState<Set<string>>(() => {
    const saved = loadRecitationProgress(root, folder);
    return new Set(saved.masteredIds);
  });
  const [activeHeading, setActiveHeading] = useState<string | null>(null);
  const answerContainerRef = useRef<HTMLDivElement>(null);
  const highlightListRef = useRef<HTMLDivElement>(null);

  const activeItems = useMemo(
    () => (onlyUnmastered ? items.filter((i) => !mastered.has(i.id)) : items),
    [items, onlyUnmastered, mastered],
  );

  const [index, setIndex] = useState(() =>
    Math.min(Math.max(0, initialIndex), Math.max(0, items.length - 1)),
  );
  const [revealed, setRevealed] = useState(false);

  const safeIndex =
    activeItems.length > 0 ? Math.min(index, activeItems.length - 1) : 0;
  const current = activeItems[safeIndex];

  const highlightSummary = useMemo(
    () =>
      current
        ? extractHighlightsFromAnswer(current)
        : {
            totalCount: 0,
            hiddenParagraphCount: 0,
            groups: [],
            headingCounts: {},
            headingPosCounts: {},
          },
    [current],
  );

  const persist = useCallback(
    (nextMastered: Set<string>, nextIndex: number) => {
      saveRecitationProgress(root, folder, {
        masteredIds: Array.from(nextMastered),
        lastIndex: nextIndex,
        lastNoteName: items[nextIndex]?.noteName,
        updatedAt: Date.now(),
      });
    },
    [root, folder, items],
  );

  const goNext = useCallback(
    (nextMastered: Set<string>, removedCurrent: boolean) => {
      const nextLen = onlyUnmastered
        ? items.filter((i) => !nextMastered.has(i.id)).length
        : items.length;
      if (nextLen === 0) {
        setIndex(0);
        setRevealed(false);
        setActiveHeading(null);
        persist(nextMastered, 0);
        return;
      }
      const nextIndex = removedCurrent
        ? Math.min(safeIndex, nextLen - 1)
        : safeIndex + 1 < nextLen
          ? safeIndex + 1
          : 0;
      setIndex(nextIndex);
      setRevealed(false);
      setActiveHeading(null);
      persist(nextMastered, nextIndex);
    },
    [onlyUnmastered, items, safeIndex, persist],
  );

  const markMastered = useCallback(() => {
    if (!current) return;
    const next = new Set(mastered);
    next.add(current.id);
    setMastered(next);
    goNext(next, onlyUnmastered);
  }, [current, mastered, goNext, onlyUnmastered]);

  const markReview = useCallback(() => {
    if (!current) return;
    const next = new Set(mastered);
    next.delete(current.id);
    setMastered(next);
    goNext(next, false);
  }, [current, mastered, goNext]);

  const resetProgress = () => {
    const empty = new Set<string>();
    setMastered(empty);
    setOnlyUnmastered(false);
    setIndex(0);
    setRevealed(false);
    setActiveHeading(null);
    persist(empty, 0);
  };

  const scrollToAnswerHeading = (headingText: string) => {
    setActiveHeading(headingText);
    if (highlightOnly) {
      const container = highlightListRef.current;
      if (container) {
        const groups = container.querySelectorAll("[data-section-title]");
        for (const el of Array.from(groups)) {
          if (
            (el.getAttribute("data-section-title") || "").trim() ===
            headingText.trim()
          ) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            break;
          }
        }
      }
      return;
    }
    const rootEl = answerContainerRef.current;
    if (!rootEl) return;
    const els = rootEl.querySelectorAll("h1, h2, h3, h4");
    for (const el of Array.from(els)) {
      if ((el.textContent || "").trim() === headingText.trim()) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        break;
      }
    }
  };

  const locateInFullAnswer = (sectionTitle: string) => {
    setHighlightOnly(false);
    setActiveHeading(sectionTitle);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const rootEl = answerContainerRef.current;
        if (!rootEl) return;
        const els = rootEl.querySelectorAll("h1, h2, h3, h4");
        for (const el of Array.from(els)) {
          if ((el.textContent || "").trim() === sectionTitle.trim()) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            break;
          }
        }
      });
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onExit();
      } else if (e.key === " " && !revealed && current) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && e.key === "1") {
        e.preventDefault();
        markReview();
      } else if (revealed && e.key === "2") {
        e.preventDefault();
        markMastered();
      } else if (e.key === "ArrowLeft" && safeIndex > 0) {
        setIndex(safeIndex - 1);
        setRevealed(false);
        setActiveHeading(null);
      } else if (e.key === "ArrowRight" && safeIndex + 1 < activeItems.length) {
        setIndex(safeIndex + 1);
        setRevealed(false);
        setActiveHeading(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    revealed,
    current,
    safeIndex,
    activeItems.length,
    markMastered,
    markReview,
    onExit,
  ]);

  const validIds = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const masteredCount = Array.from(mastered).filter((id) =>
    validIds.has(id),
  ).length;
  const pct =
    items.length > 0 ? Math.round((masteredCount / items.length) * 100) : 0;

  return (
    <main className="workspace-card">
      <div className="document-bar">
        <div className="document-location">
          <span>{folderTitle} · 背诵模式</span>
        </div>
        <div className="actions">
          {current && (
            <div
              className="qj-highlight-toggle"
              role="group"
              aria-label="答案显示模式"
            >
              <button
                type="button"
                className={!highlightOnly ? "active" : ""}
                onClick={() => setHighlightOnly(false)}
              >
                全文
              </button>
              <button
                type="button"
                className={highlightOnly ? "active highlight-active" : ""}
                onClick={() => {
                  setHighlightOnly(true);
                  if (!revealed) setRevealed(true);
                }}
              >
                <Highlighter size={12} />
                <span>
                  仅看高亮
                  {highlightSummary.totalCount > 0
                    ? ` ${highlightSummary.totalCount}`
                    : ""}
                </span>
              </button>
            </div>
          )}
          <button
            type="button"
            className={onlyUnmastered ? "accent-btn" : ""}
            onClick={() => {
              setOnlyUnmastered((v) => !v);
              setIndex(0);
              setRevealed(false);
              setActiveHeading(null);
            }}
          >
            <Filter size={13} />
            {onlyUnmastered ? "仅未掌握（已开）" : "只看未掌握"}
          </button>
          {masteredCount > 0 && (
            <button type="button" onClick={resetProgress}>
              <RotateCcw size={13} />
              重置进度
            </button>
          )}
          <button type="button" onClick={onExit}>
            <ArrowLeft size={13} />
            退出背诵
          </button>
        </div>
      </div>

      <div className="recite-layout">
        <aside className="recite-outline" aria-label="背诵目录">
          <div className="recite-outline-section">
            <div className="recite-outline-head">
              <ListTree size={14} />
              <span>答案目录</span>
            </div>
            {!current ? (
              <p className="recite-outline-empty">暂无题目</p>
            ) : !revealed ? (
              <p className="recite-outline-empty">展开答案后显示目录层级</p>
            ) : highlightOnly ? (
              <>
                <div className="qj-highlight-filter-pill">
                  <Highlighter size={12} />
                  <span>
                    仅显示含高亮章节（{highlightSummary.groups.length}）
                  </span>
                </div>
                {highlightSummary.groups.length > 0 ? (
                  <div className="recite-outline-list">
                    {highlightSummary.groups.map((g, i) => (
                      <button
                        key={`${g.sectionKey}-${i}`}
                        type="button"
                        className={
                          "recite-outline-item qj-outline-hl-row level-" +
                          Math.max(1, g.headingLevel || 1) +
                          (activeHeading === g.sectionTitle ? " active" : "")
                        }
                        onClick={() => scrollToAnswerHeading(g.sectionTitle)}
                      >
                        <span className="qj-outline-hl-title">
                          {g.sectionTitle}
                        </span>
                        <span className="qj-outline-hl-badge">
                          {g.items.length}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="recite-outline-empty">当前答案暂无高亮章节</p>
                )}
              </>
            ) : current.answerHeadings.length > 0 ? (
              <div className="recite-outline-list">
                {current.answerHeadings.map((h, i) => (
                  <button
                    key={`${h.text}-${i}`}
                    type="button"
                    className={
                      "recite-outline-item level-" +
                      h.level +
                      (activeHeading === h.text ? " active" : "")
                    }
                    onClick={() => scrollToAnswerHeading(h.text)}
                  >
                    {h.text}
                  </button>
                ))}
              </div>
            ) : (
              <p className="recite-outline-empty">当前答案未包含标题层级</p>
            )}
          </div>

          {activeItems.length > 1 && (
            <div className="recite-outline-section recite-q-nav">
              <div className="recite-outline-head">
                <span>本组题目（{activeItems.length}）</span>
              </div>
              <div className="recite-outline-list">
                {activeItems.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    className={
                      "recite-outline-item " +
                      (idx === safeIndex ? "active" : "")
                    }
                    onClick={() => {
                      setIndex(idx);
                      setRevealed(false);
                      setActiveHeading(null);
                    }}
                  >
                    <span className="recite-q-idx">
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span className="recite-q-title">{item.question}</span>
                    {mastered.has(item.id) && (
                      <Check size={12} className="recite-q-check" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        <div className="recite-main">
          <div className="recite-progress-row">
            <span>
              第 {activeItems.length > 0 ? safeIndex + 1 : 0} /{" "}
              {activeItems.length} 题
            </span>
            <div className="recite-progress-bar">
              <div
                className="recite-progress-fill"
                style={{ width: `${pct}%` }}
              />
            </div>
            <span>
              已掌握 {masteredCount} / {items.length}（{pct}%）
            </span>
          </div>

          {current ? (
            <>
              <section className="recite-card">
                <div>
                  <div className="recite-source">
                    {current.noteName}
                    {mastered.has(current.id) ? " · 已掌握" : ""}
                  </div>
                  <h2 className="recite-question">{current.question}</h2>
                </div>

                {revealed ? (
                  highlightOnly ? (
                    <div
                      ref={highlightListRef}
                      className="qj-highlight-summary"
                    >
                      <div className="qj-highlight-banner">
                        <div className="qj-highlight-banner-left">
                          <Highlighter size={14} />
                          <span>
                            {highlightSummary.totalCount > 0
                              ? `已汇总 ${highlightSummary.totalCount} 处高亮重点，自动隐藏 ${highlightSummary.hiddenParagraphCount} 段非高亮正文`
                              : "当前答案暂无高亮重点"}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="qj-highlight-banner-action"
                          onClick={() => setHighlightOnly(false)}
                        >
                          展开全文
                        </button>
                      </div>
                      {highlightSummary.groups.length > 0 ? (
                        <div className="qj-highlight-groups">
                          {highlightSummary.groups.map((group) => (
                            <section
                              key={group.sectionKey}
                              className="qj-highlight-group"
                              data-section-title={group.sectionTitle}
                            >
                              <div className="qj-highlight-group-head">
                                <span className="qj-highlight-group-title">
                                  {group.sectionPath}
                                </span>
                                <button
                                  type="button"
                                  className="qj-highlight-locate-btn"
                                  onClick={() =>
                                    locateInFullAnswer(group.sectionTitle)
                                  }
                                >
                                  定位原文
                                </button>
                              </div>
                              <div className="qj-highlight-cards">
                                {group.items.map((hl) => {
                                  const tier = matchHighlightTier(hl.color);
                                  return (
                                    <div
                                      key={hl.id}
                                      className="qj-highlight-card"
                                      style={{
                                        backgroundColor: hl.color,
                                        borderLeft: tier
                                          ? `3px solid ${tier.accent}`
                                          : undefined,
                                      }}
                                    >
                                      {tier && (
                                        <span
                                          className="qj-hl-tier-tag"
                                          style={{ color: tier.accent }}
                                        >
                                          {tier.label}
                                        </span>
                                      )}
                                      <span>{hl.text}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            </section>
                          ))}
                        </div>
                      ) : (
                        <p className="qj-highlight-empty">
                          在笔记中为重点句子添加荧光笔高亮后，背诵时即可一键聚焦复盘。
                        </p>
                      )}
                    </div>
                  ) : (
                    <ReciteAnswerView
                      key={current.id}
                      item={current}
                      containerRef={answerContainerRef}
                    />
                  )
                ) : (
                  <p className="hint">想一想答案，按空格键或点击下方按钮翻面查看</p>
                )}
              </section>

              <div className="recite-actions">
                {!revealed ? (
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => setRevealed(true)}
                  >
                    <Eye size={15} />
                    显示答案（空格）
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="recite-btn review"
                      onClick={markReview}
                    >
                      <RotateCcw size={14} /> 再巩固（1）
                    </button>
                    <button
                      type="button"
                      className="recite-btn mastered"
                      onClick={markMastered}
                    >
                      <Check size={14} /> 已掌握（2）
                    </button>
                  </>
                )}
              </div>
            </>
          ) : onlyUnmastered && items.length > 0 ? (
            <section className="recite-card recite-done">
              <Sparkles size={28} />
              <h2>太棒了，本组知识点已全部掌握！</h2>
              <p className="hint">
                共掌握 {masteredCount} / {items.length} 题，可以重置进度开启新一轮复习。
              </p>
              <div className="recite-actions">
                <button
                  type="button"
                  className="recite-btn"
                  onClick={() => setOnlyUnmastered(false)}
                >
                  查看全部题目
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={resetProgress}
                >
                  重置进度
                </button>
              </div>
            </section>
          ) : (
            <p className="hint">当前没有可背诵的知识点。</p>
          )}
        </div>
      </div>
    </main>
  );
}
