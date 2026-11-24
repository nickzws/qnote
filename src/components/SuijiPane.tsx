import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Image as ImageIcon,
  ListChecks,
  PanelLeftOpen,
  Pencil,
  Plus,
  Quote,
  Sparkles,
  Square,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  MAX_SUIJI_TAGS,
  buildSuijiTimeline,
  composeSuijiContentWithTags,
  computeSuijiTagSummary,
  currentTimeString,
  extractSuijiTags,
  formatSuijiDateHeading,
  getSuijiDayPath,
  hasSuijiImage,
  hasSuijiTodo,
  loadAllSuijiDays,
  mergeSuijiTagStats,
  normalizeSuijiTag,
  removeTagFromContent,
  saveSuijiDay,
  stripInlineSuijiTags,
  todayDateString,
  toggleSuijiTodoInEntry,
  validateSuijiTagBudget,
  type SuijiDayGroup,
  type SuijiEntry,
} from "../suiji";

export type SuijiQuickFilter = "all" | "todo" | "image";

export type SuijiFilterState = {
  quick: SuijiQuickFilter;
  tag: string | null;
  date: string | null;
};

export function SuijiSidebarIndex({
  days,
  savedTags = [],
  filter,
  activeDate,
  onChangeFilter,
  onJumpToDate,
  onCreateTag,
  onDeleteTag,
}: {
  days: SuijiDayGroup[];
  savedTags?: string[];
  filter: SuijiFilterState;
  activeDate?: string | null;
  onChangeFilter: (next: SuijiFilterState) => void;
  onJumpToDate?: (date: string) => void;
  onCreateTag?: (tag: string) => void;
  onDeleteTag?: (tag: string) => void;
}) {
  const [collapsedYears, setCollapsedYears] = useState<Record<number, boolean>>(
    {},
  );
  const [collapsedMonths, setCollapsedMonths] = useState<
    Record<string, boolean>
  >({});
  const [creatingTag, setCreatingTag] = useState(false);
  const [sidebarNewTag, setSidebarNewTag] = useState("");

  const tagStats = useMemo(
    () => mergeSuijiTagStats(days, savedTags),
    [days, savedTags],
  );

  const timeline = useMemo(() => buildSuijiTimeline(days), [days]);

  const handleSubmitSidebarTag = () => {
    const clean = normalizeSuijiTag(sidebarNewTag);
    if (!clean) return;
    if (
      tagStats.length >= MAX_SUIJI_TAGS &&
      !tagStats.some((t) => t.tag === clean)
    ) {
      return;
    }
    onCreateTag?.(clean);
    onChangeFilter({ quick: "all", tag: clean, date: null });
    setSidebarNewTag("");
    setCreatingTag(false);
  };

  return (
    <div className="qj-suiji-sidebar" aria-label="随记索引与时间线">
      <div className="qj-suiji-quick-views">
        <button
          type="button"
          className={
            "qj-suiji-nav-item " +
            (filter.quick === "all" && !filter.tag && !filter.date
              ? "active"
              : "")
          }
          onClick={() => onChangeFilter({ quick: "all", tag: null, date: null })}
        >
          <span className="qj-suiji-dot" aria-hidden="true" />
          <span>全部随记</span>
        </button>
        <button
          type="button"
          className={
            "qj-suiji-nav-item " + (filter.quick === "todo" ? "active" : "")
          }
          onClick={() =>
            onChangeFilter({ quick: "todo", tag: null, date: null })
          }
        >
          <CheckSquare size={14} />
          <span>含待办</span>
        </button>
        <button
          type="button"
          className={
            "qj-suiji-nav-item " + (filter.quick === "image" ? "active" : "")
          }
          onClick={() =>
            onChangeFilter({ quick: "image", tag: null, date: null })
          }
        >
          <ImageIcon size={14} />
          <span>含图片</span>
        </button>
      </div>

      {/* Tags Section with 10-tag budget & inline create */}
      <div className="qj-suiji-side-group">
        <div className="qj-suiji-side-label-row">
          <span className="qj-suiji-side-label">标签集合</span>
          <div className="qj-suiji-side-label-actions">
            {onCreateTag && tagStats.length < MAX_SUIJI_TAGS && (
              <button
                type="button"
                className="qj-suiji-side-add-tag"
                onClick={() => setCreatingTag((v) => !v)}
              >
                <Plus size={11} />
                <span>新建</span>
              </button>
            )}
            <span
              className={
                "qj-suiji-tag-budget " +
                (tagStats.length >= MAX_SUIJI_TAGS ? "full" : "")
              }
            >
              {tagStats.length} / {MAX_SUIJI_TAGS}
            </span>
          </div>
        </div>
        {creatingTag && (
          <form
            className="qj-suiji-side-new-tag-form"
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmitSidebarTag();
            }}
          >
            <input
              type="text"
              placeholder="输入标签名，回车创建"
              value={sidebarNewTag}
              maxLength={24}
              autoFocus
              onChange={(e) => setSidebarNewTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setCreatingTag(false);
                  setSidebarNewTag("");
                }
              }}
            />
            <button type="submit" disabled={!sidebarNewTag.trim()}>
              添加
            </button>
          </form>
        )}
        {tagStats.length > 0 ? (
          <div className="qj-suiji-side-list">
            {tagStats.map(({ tag, count }) => (
              <div
                key={tag}
                className={
                  "qj-suiji-tag-row-wrap " +
                  (filter.tag === tag ? "active" : "")
                }
              >
                <button
                  type="button"
                  className="qj-suiji-tag-row"
                  onClick={() =>
                    onChangeFilter({
                      quick: "all",
                      tag: filter.tag === tag ? null : tag,
                      date: null,
                    })
                  }
                >
                  <span className="qj-suiji-tag-name">
                    <span className="qj-suiji-tag-dot" />
                    <span>{tag}</span>
                  </span>
                  <span className="qj-suiji-count">{count}</span>
                </button>
                {onDeleteTag && (
                  <button
                    type="button"
                    className="qj-suiji-tag-remove"
                    title={`从所有随记与标签集合中移除「${tag}」`}
                    aria-label={`移除标签 ${tag}`}
                    onClick={() => onDeleteTag(tag)}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="qj-suiji-side-empty">暂无标签（最多 {MAX_SUIJI_TAGS} 个）</p>
        )}
      </div>

      {/* Year -> Month -> Day Timeline (only dates with entries) */}
      <div className="qj-suiji-side-group qj-suiji-timeline-group">
        <div className="qj-suiji-side-label-row">
          <span className="qj-suiji-side-label">
            <Calendar size={11} /> 时间线
          </span>
          {filter.date && (
            <button
              type="button"
              className="qj-suiji-clear-date"
              onClick={() => onChangeFilter({ ...filter, date: null })}
            >
              看全部
            </button>
          )}
        </div>
        {timeline.length > 0 ? (
          <div className="qj-timeline-tree" role="tree" aria-label="随记时间线">
            {timeline.map((yearNode) => {
              const yearCollapsed = Boolean(collapsedYears[yearNode.year]);
              return (
                <div key={yearNode.year} className="qj-tl-year">
                  <button
                    type="button"
                    className="qj-tl-year-btn"
                    aria-expanded={!yearCollapsed}
                    onClick={() =>
                      setCollapsedYears((prev) => ({
                        ...prev,
                        [yearNode.year]: !prev[yearNode.year],
                      }))
                    }
                  >
                    <span className="qj-tl-left">
                      {yearCollapsed ? (
                        <ChevronRight size={13} />
                      ) : (
                        <ChevronDown size={13} />
                      )}
                      <strong>{yearNode.label}</strong>
                    </span>
                    <span className="qj-suiji-count">{yearNode.count}</span>
                  </button>

                  {!yearCollapsed && (
                    <div className="qj-tl-months">
                      {yearNode.months.map((monthNode) => {
                        const monthCollapsed = Boolean(
                          collapsedMonths[monthNode.key],
                        );
                        return (
                          <div key={monthNode.key} className="qj-tl-month">
                            <button
                              type="button"
                              className="qj-tl-month-btn"
                              aria-expanded={!monthCollapsed}
                              onClick={() =>
                                setCollapsedMonths((prev) => ({
                                  ...prev,
                                  [monthNode.key]: !prev[monthNode.key],
                                }))
                              }
                            >
                              <span className="qj-tl-left">
                                {monthCollapsed ? (
                                  <ChevronRight size={12} />
                                ) : (
                                  <ChevronDown size={12} />
                                )}
                                <span>{monthNode.label}</span>
                              </span>
                              <span className="qj-suiji-count">
                                {monthNode.count}
                              </span>
                            </button>

                            {!monthCollapsed && (
                              <div className="qj-tl-days">
                                {monthNode.days.map((dayNode) => {
                                  const isActive =
                                    filter.date === dayNode.date ||
                                    (!filter.date &&
                                      activeDate === dayNode.date);
                                  return (
                                    <button
                                      key={dayNode.date}
                                      type="button"
                                      className={
                                        "qj-tl-day-btn " +
                                        (isActive ? "active" : "")
                                      }
                                      onClick={() => {
                                        if (filter.date) {
                                          onChangeFilter({
                                            ...filter,
                                            date: null,
                                          });
                                        }
                                        onJumpToDate?.(dayNode.date);
                                      }}
                                    >
                                      <span className="qj-tl-day-left">
                                        <span className="qj-tl-dot" />
                                        <span className="qj-tl-day-label">
                                          {dayNode.label}
                                        </span>
                                        <span className="qj-tl-day-sub">
                                          {dayNode.sublabel}
                                        </span>
                                      </span>
                                      <span className="qj-tl-day-count">
                                        {dayNode.count}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="qj-suiji-side-empty">记录随记后自动生成时间线</p>
        )}
      </div>
    </div>
  );
}

function renderEntryLines(
  entry: SuijiEntry,
  readOnly: boolean,
  onToggleTodo: (todoIdx: number) => void,
) {
  const lines = entry.content.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let todoIdx = 0;

  lines.forEach((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    // Skip pure tag-only lines (rendered cleanly as tag pills below without `#`)
    if (/^(?:#[^\s#]+(?:\s+|$))+$/.test(trimmed)) {
      return;
    }

    // Todo line: - [ ] / - [x]
    const todoMatch = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (todoMatch) {
      const checked = todoMatch[1].toLowerCase() === "x";
      const currentTodoIdx = todoIdx++;
      const cleanTodo = stripInlineSuijiTags(todoMatch[2]);
      elements.push(
        <button
          key={`todo-${lineIdx}`}
          type="button"
          className={"qj-suiji-todo " + (checked ? "done" : "")}
          disabled={readOnly}
          onClick={(e) => {
            e.stopPropagation();
            onToggleTodo(currentTodoIdx);
          }}
        >
          {checked ? (
            <CheckSquare size={15} className="qj-suiji-todo-icon done" />
          ) : (
            <Square size={15} className="qj-suiji-todo-icon" />
          )}
          <span>{cleanTodo || todoMatch[2]}</span>
        </button>,
      );
      return;
    }

    // Quote line: > ...
    const quoteMatch = trimmed.match(/^>\s*(.+)$/);
    if (quoteMatch) {
      const cleanQuote = stripInlineSuijiTags(quoteMatch[1]);
      elements.push(
        <blockquote key={`quote-${lineIdx}`} className="qj-suiji-quote">
          {cleanQuote || quoteMatch[1]}
        </blockquote>,
      );
      return;
    }

    // Image markdown: ![alt](src)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      elements.push(
        <div key={`img-${lineIdx}`} className="qj-suiji-image-chip">
          <ImageIcon size={14} />
          <span>{imgMatch[1] || imgMatch[2]}</span>
        </div>,
      );
      return;
    }

    // Normal paragraph text with inline `#tag` stripped cleanly
    const cleanText = stripInlineSuijiTags(trimmed);
    if (!cleanText) return;
    elements.push(
      <p key={`p-${lineIdx}`} className="qj-suiji-text">
        {cleanText}
      </p>,
    );
  });

  return elements;
}

export function SuijiPane({
  root,
  android,
  query,
  sidebarCollapsed,
  filter,
  savedTags = [],
  jumpDateSignal,
  deleteTagSignal,
  onChangeFilter,
  onDaysLoaded,
  onAddSavedTag,
  onRemoveSavedTag,
  onActiveDateChange,
  onToggleSidebar,
  onConvertToNote,
}: {
  root: string;
  android: boolean;
  query: string;
  sidebarCollapsed: boolean;
  filter: SuijiFilterState;
  savedTags?: string[];
  jumpDateSignal?: { date: string; seq: number } | null;
  deleteTagSignal?: { tag: string; seq: number } | null;
  onChangeFilter: (next: SuijiFilterState) => void;
  onDaysLoaded: (days: SuijiDayGroup[]) => void;
  onAddSavedTag?: (tag: string) => void;
  onRemoveSavedTag?: (tag: string) => void;
  onActiveDateChange?: (date: string | null) => void;
  onToggleSidebar: () => void;
  onConvertToNote?: (entry: SuijiEntry) => Promise<void>;
}) {
  const [days, setDays] = useState<SuijiDayGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tagNotice, setTagNotice] = useState("");
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftTags, setDraftTags] = useState<string[]>(() =>
    filter.tag ? [filter.tag] : [],
  );
  const [tagPickerOpen, setTagPickerOpen] = useState(true);
  const [newTagInput, setNewTagInput] = useState("");
  const [headerCreatingTag, setHeaderCreatingTag] = useState(false);
  const [headerNewTag, setHeaderNewTag] = useState("");
  const [saving, setSaving] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [editingTags, setEditingTags] = useState<string[]>([]);

  // Batch selection & day deletion states
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteDay, setConfirmDeleteDay] = useState<string | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  const composerRef = useRef<HTMLTextAreaElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const today = todayDateString();
  const todayPathInfo = getSuijiDayPath(today);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await loadAllSuijiDays(android, root);
      setDays(loaded);
      onDaysLoaded(loaded);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [android, root, onDaysLoaded]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Auto-preselect the active filter tag when entering a tag aggregation view
  useEffect(() => {
    if (filter.tag) {
      setDraftTags([filter.tag]);
      setComposerExpanded(true);
    } else {
      setDraftTags((prev) => (prev.length === 1 ? [] : prev));
    }
  }, [filter.tag]);

  // All distinct tags across entries + persistent tag collection (max 10)
  const tagStats = useMemo(
    () => mergeSuijiTagStats(days, savedTags),
    [days, savedTags],
  );
  const existingTags = useMemo(() => tagStats.map((t) => t.tag), [tagStats]);
  const activeTagSummary = useMemo(
    () => (filter.tag ? computeSuijiTagSummary(days, filter.tag) : null),
    [days, filter.tag],
  );

  // Scroll to target date when timeline item is clicked
  useEffect(() => {
    if (!jumpDateSignal?.date) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    const target = container.querySelector(
      `[data-suiji-date="${CSS.escape(jumpDateSignal.date)}"]`,
    );
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      onActiveDateChange?.(jumpDateSignal.date);
    }
  }, [jumpDateSignal, onActiveDateChange]);

  // Remove a tag across all entries & persistent tag collection when user clicks remove
  const handleRemoveTagGlobally = useCallback(
    async (tagToRemove: string) => {
      onRemoveSavedTag?.(tagToRemove);
      if (android) {
        setDraftTags((prev) => prev.filter((t) => t !== tagToRemove));
        if (filter.tag === tagToRemove) {
          onChangeFilter({ ...filter, tag: null });
        }
        return;
      }
      const affectedDays = days.filter((d) =>
        d.entries.some((e) => e.tags.includes(tagToRemove)),
      );

      if (affectedDays.length > 0) {
        const updatedDays = [...days];
        for (const day of affectedDays) {
          const nextEntries = day.entries.map((entry) => {
            if (!entry.tags.includes(tagToRemove)) return entry;
            const nextContent = removeTagFromContent(
              entry.content,
              tagToRemove,
            );
            return {
              ...entry,
              content: nextContent,
              tags: extractSuijiTags(nextContent),
              hasTodo: hasSuijiTodo(nextContent),
              hasImage: hasSuijiImage(nextContent),
            };
          });
          await saveSuijiDay(android, root, day.date, nextEntries);
          const idx = updatedDays.findIndex((d) => d.date === day.date);
          if (idx >= 0) {
            updatedDays[idx] = { ...updatedDays[idx], entries: nextEntries };
          }
        }
        setDays(updatedDays);
        onDaysLoaded(updatedDays);
      }
      setDraftTags((prev) => prev.filter((t) => t !== tagToRemove));
      if (filter.tag === tagToRemove) {
        onChangeFilter({ ...filter, tag: null });
      }
    },
    [
      android,
      days,
      root,
      onDaysLoaded,
      onRemoveSavedTag,
      filter,
      onChangeFilter,
    ],
  );

  useEffect(() => {
    if (!deleteTagSignal?.tag) return;
    void handleRemoveTagGlobally(deleteTagSignal.tag);
  }, [deleteTagSignal]);

  const toggleDraftTag = (tag: string) => {
    setTagNotice("");
    setDraftTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleAddNewDraftTag = () => {
    const clean = normalizeSuijiTag(newTagInput);
    if (!clean) return;
    if (draftTags.includes(clean)) {
      onAddSavedTag?.(clean);
      setNewTagInput("");
      return;
    }
    const check = validateSuijiTagBudget(existingTags, [...draftTags, clean]);
    if (!check.ok) {
      setTagNotice(
        `最多支持 ${MAX_SUIJI_TAGS} 个标签（当前已满 ${existingTags.length}/${MAX_SUIJI_TAGS}），请复用已有标签或在左侧移除不用的标签。`,
      );
      return;
    }
    setTagNotice("");
    onAddSavedTag?.(clean);
    setDraftTags((prev) => [...prev, clean]);
    setNewTagInput("");
  };

  const handleAddHeaderTag = () => {
    const clean = normalizeSuijiTag(headerNewTag);
    if (!clean) return;
    const check = validateSuijiTagBudget(existingTags, [clean]);
    if (!check.ok) {
      setTagNotice(
        `最多支持 ${MAX_SUIJI_TAGS} 个标签（当前已满 ${existingTags.length}/${MAX_SUIJI_TAGS}）。`,
      );
      return;
    }
    setTagNotice("");
    onAddSavedTag?.(clean);
    onChangeFilter({ quick: "all", tag: clean, date: null });
    setHeaderNewTag("");
    setHeaderCreatingTag(false);
  };

  const insertSnippet = (snippet: string) => {
    setComposerExpanded(true);
    setDraft((prev) => {
      if (!prev) return snippet;
      const needsNewline = snippet.startsWith("- ") || snippet.startsWith("> ");
      if (needsNewline && !prev.endsWith("\n")) {
        return `${prev}\n${snippet}`;
      }
      return `${prev}${prev.endsWith(" ") || prev.endsWith("\n") ? "" : " "}${snippet}`;
    });
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  const handleSubmit = async () => {
    const text = draft.trim();
    if ((!text && draftTags.length === 0) || saving || android) return;

    const finalContent = composeSuijiContentWithTags(text, draftTags);
    const allEntryTags = extractSuijiTags(finalContent);
    const budget = validateSuijiTagBudget(existingTags, allEntryTags);
    if (!budget.ok) {
      setTagNotice(
        `标签数量超出上限（最多 ${MAX_SUIJI_TAGS} 个，超出：${budget.overflow.join("、")}），请复用已有标签或精简标签。`,
      );
      return;
    }

    setSaving(true);
    setError("");
    setTagNotice("");
    try {
      const date = todayDateString();
      const time = currentTimeString();
      const { fileName, filePath } = getSuijiDayPath(date);
      const newEntry: SuijiEntry = {
        id: `${date}-${time}-${Date.now()}`,
        date,
        time,
        content: finalContent,
        tags: allEntryTags,
        hasTodo: hasSuijiTodo(finalContent),
        hasImage: hasSuijiImage(finalContent),
        filePath,
      };
      const existingDay = days.find((d) => d.date === date);
      const nextEntries = [newEntry, ...(existingDay?.entries || [])];
      await saveSuijiDay(android, root, date, nextEntries);

      const nextDays = existingDay
        ? days.map((d) =>
            d.date === date ? { ...d, entries: nextEntries } : d,
          )
        : [{ date, fileName, filePath, entries: nextEntries }, ...days];
      setDays(nextDays);
      onDaysLoaded(nextDays);
      for (const t of allEntryTags) {
        onAddSavedTag?.(t);
      }
      setDraft("");
      setDraftTags(filter.tag ? [filter.tag] : []);
      setNewTagInput("");
      setComposerExpanded(Boolean(filter.tag));
      setMobileDrawerOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const updateDayEntries = async (date: string, nextEntries: SuijiEntry[]) => {
    try {
      await saveSuijiDay(android, root, date, nextEntries);
      const nextDays =
        nextEntries.length === 0
          ? days.filter((d) => d.date !== date)
          : days.map((d) =>
              d.date === date ? { ...d, entries: nextEntries } : d,
            );
      setDays(nextDays);
      onDaysLoaded(nextDays);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDeleteWholeDay = async (date: string) => {
    if (android) return;
    await updateDayEntries(date, []);
    setConfirmDeleteDay(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const targetDay = days.find((d) => d.date === date);
      targetDay?.entries.forEach((e) => next.delete(e.id));
      return next;
    });
  };

  const handleBatchDeleteSelected = async () => {
    if (android || selectedIds.size === 0) return;
    try {
      const nextDays: SuijiDayGroup[] = [];
      for (const day of days) {
        const hasSelected = day.entries.some((e) => selectedIds.has(e.id));
        if (!hasSelected) {
          nextDays.push(day);
          continue;
        }
        const remaining = day.entries.filter((e) => !selectedIds.has(e.id));
        await saveSuijiDay(android, root, day.date, remaining);
        if (remaining.length > 0) {
          nextDays.push({ ...day, entries: remaining });
        }
      }
      setDays(nextDays);
      onDaysLoaded(nextDays);
      setSelectedIds(new Set());
      setConfirmBatchDelete(false);
      setBatchMode(false);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleSelectEntry = (id: string) => {
    setConfirmBatchDelete(false);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectDay = (day: SuijiDayGroup) => {
    setConfirmBatchDelete(false);
    const allSelected = day.entries.every((e) => selectedIds.has(e.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const e of day.entries) {
        if (allSelected) next.delete(e.id);
        else next.add(e.id);
      }
      return next;
    });
  };

  const handleToggleTodo = async (entry: SuijiEntry, todoIdx: number) => {
    if (android) return;
    const day = days.find((d) => d.date === entry.date);
    if (!day) return;
    const nextContent = toggleSuijiTodoInEntry(entry.content, todoIdx);
    const nextEntries = day.entries.map((e) =>
      e.id === entry.id
        ? {
            ...e,
            content: nextContent,
            tags: extractSuijiTags(nextContent),
            hasTodo: hasSuijiTodo(nextContent),
            hasImage: hasSuijiImage(nextContent),
          }
        : e,
    );
    await updateDayEntries(entry.date, nextEntries);
  };

  const handleSaveEdit = async (entry: SuijiEntry) => {
    const trimmed = editingContent.trim();
    if (!trimmed) return;
    const finalContent = composeSuijiContentWithTags(trimmed, editingTags);
    const nextTags = extractSuijiTags(finalContent);
    const budget = validateSuijiTagBudget(existingTags, nextTags);
    if (!budget.ok) {
      setError(
        `最多支持 ${MAX_SUIJI_TAGS} 个标签（超出：${budget.overflow.join("、")}），请精简后再保存。`,
      );
      return;
    }
    const day = days.find((d) => d.date === entry.date);
    if (!day) return;
    const nextEntries = day.entries.map((e) =>
      e.id === entry.id
        ? {
            ...e,
            content: finalContent,
            tags: nextTags,
            hasTodo: hasSuijiTodo(finalContent),
            hasImage: hasSuijiImage(finalContent),
          }
        : e,
    );
    await updateDayEntries(entry.date, nextEntries);
    setEditingEntryId(null);
    setEditingContent("");
    setEditingTags([]);
  };

  const handleDeleteEntry = async (entry: SuijiEntry) => {
    const day = days.find((d) => d.date === entry.date);
    if (!day) return;
    const nextEntries = day.entries.filter((e) => e.id !== entry.id);
    await updateDayEntries(entry.date, nextEntries);
  };

  const q = query.trim().toLowerCase();
  const filteredDays = useMemo(() => {
    return days
      .filter((d) => !filter.date || d.date === filter.date)
      .map((d) => ({
        ...d,
        entries: d.entries.filter((e) => {
          if (filter.quick === "todo" && !e.hasTodo) return false;
          if (filter.quick === "image" && !e.hasImage) return false;
          if (filter.tag && !e.tags.includes(filter.tag)) return false;
          if (q && !e.content.toLowerCase().includes(q)) return false;
          return true;
        }),
      }))
      .filter((d) => d.entries.length > 0);
  }, [days, filter, q]);

  // Scroll-spy: highlight the topmost visible day in the sidebar timeline as user scrolls
  const handleStreamScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container || !onActiveDateChange) return;
    const sections = container.querySelectorAll<HTMLElement>("[data-suiji-date]");
    if (sections.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    let current = sections[0].getAttribute("data-suiji-date");
    for (const sec of Array.from(sections)) {
      const rect = sec.getBoundingClientRect();
      if (rect.top - containerTop <= 120) {
        current = sec.getAttribute("data-suiji-date");
      } else {
        break;
      }
    }
    if (current) onActiveDateChange(current);
  }, [onActiveDateChange]);

  const distinctTagCountWithDraft = useMemo(() => {
    const set = new Set([...existingTags, ...draftTags]);
    return set.size;
  }, [existingTags, draftTags]);

  const renderComposerContent = (isDrawer: boolean) => (
    <div
      className={
        "qj-suiji-composer " +
        (composerExpanded || isDrawer ? "expanded" : "collapsed")
      }
      onClick={() => {
        if (!composerExpanded && !isDrawer) {
          setComposerExpanded(true);
          requestAnimationFrame(() => composerRef.current?.focus());
        }
      }}
    >
      <textarea
        ref={isDrawer ? undefined : composerRef}
        className="qj-suiji-textarea"
        rows={composerExpanded || isDrawer ? 3 : 1}
        placeholder="记下此刻的想法、待办或摘录... 支持 - [ ] 待办、> 引用"
        value={draft}
        disabled={android || saving}
        onFocus={() => setComposerExpanded(true)}
        onChange={(e) => {
          setDraft(e.target.value);
          if (tagNotice) setTagNotice("");
        }}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSubmit();
          }
        }}
      />

      {/* Selected Tags Preview inside Composer */}
      {draftTags.length > 0 && (
        <div
          className="qj-suiji-draft-tags"
          onClick={(e) => e.stopPropagation()}
        >
          {draftTags.map((tag) => (
            <span key={tag} className="qj-suiji-tag-pill editable">
              <span className="qj-suiji-tag-dot" />
              <span>{tag}</span>
              <button
                type="button"
                aria-label={`移除已选标签 ${tag}`}
                onClick={() => toggleDraftTag(tag)}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}

      {/* Interactive Tag Collection Quick Picker (always visible when expanded or in mobile drawer) */}
      {(composerExpanded || isDrawer) && tagPickerOpen && (
        <div
          className="qj-suiji-tag-picker"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="qj-suiji-tag-picker-head">
            <span>标签集合（点选快速带入）</span>
            <span
              className={
                "qj-suiji-tag-budget " +
                (distinctTagCountWithDraft >= MAX_SUIJI_TAGS ? "full" : "")
              }
            >
              已用 {distinctTagCountWithDraft} / {MAX_SUIJI_TAGS}
            </span>
          </div>
          <div className="qj-suiji-tag-picker-chips">
            {tagStats.map(({ tag, count }) => {
              const active = draftTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  className={
                    "qj-suiji-picker-chip " + (active ? "active" : "")
                  }
                  onClick={() => toggleDraftTag(tag)}
                >
                  {active && <Check size={11} />}
                  <span>#{tag}</span>
                  <span className="qj-suiji-chip-count">{count}</span>
                </button>
              );
            })}
            <form
              className="qj-suiji-new-tag-form"
              onSubmit={(e) => {
                e.preventDefault();
                handleAddNewDraftTag();
              }}
            >
              <input
                type="text"
                placeholder={
                  distinctTagCountWithDraft >= MAX_SUIJI_TAGS
                    ? "已达 10 个上限"
                    : "+ 新标签，回车添加"
                }
                value={newTagInput}
                disabled={distinctTagCountWithDraft >= MAX_SUIJI_TAGS}
                maxLength={24}
                onChange={(e) => {
                  setNewTagInput(e.target.value);
                  if (tagNotice) setTagNotice("");
                }}
              />
              {newTagInput.trim() && (
                <button type="submit">添加</button>
              )}
            </form>
          </div>
        </div>
      )}

      {tagNotice && (
        <div className="qj-suiji-tag-warning" role="alert">
          {tagNotice}
        </div>
      )}

      {(composerExpanded || isDrawer) && (
        <>
          <div className="qj-suiji-composer-divider" />
          <div className="qj-suiji-composer-footer">
            <div className="qj-suiji-composer-tools">
              <button
                type="button"
                title="插入待办"
                aria-label="插入待办"
                onClick={(e) => {
                  e.stopPropagation();
                  insertSnippet("- [ ] ");
                }}
              >
                <CheckSquare size={15} />
              </button>
              <button
                type="button"
                className={tagPickerOpen || draftTags.length > 0 ? "active" : ""}
                title={`添加标签（最多 ${MAX_SUIJI_TAGS} 个）`}
                aria-label="添加标签"
                onClick={(e) => {
                  e.stopPropagation();
                  setTagPickerOpen((v) => !v);
                }}
              >
                <Tag size={15} />
              </button>
              <button
                type="button"
                title="插入图片引用"
                aria-label="插入图片引用"
                onClick={(e) => {
                  e.stopPropagation();
                  insertSnippet("![图片](assets/image.png)");
                }}
              >
                <ImageIcon size={15} />
              </button>
              <button
                type="button"
                title="插入引用"
                aria-label="插入引用"
                onClick={(e) => {
                  e.stopPropagation();
                  insertSnippet("> ");
                }}
              >
                <Quote size={15} />
              </button>
            </div>
            <div className="qj-suiji-composer-submit">
              <span className="qj-suiji-target-file">
                写入 {todayPathInfo.fileName}
              </span>
              <button
                type="button"
                className="qj-suiji-submit-btn"
                disabled={
                  (!draft.trim() && draftTags.length === 0) || saving || android
                }
                onClick={(e) => {
                  e.stopPropagation();
                  void handleSubmit();
                }}
              >
                <span>{saving ? "保存中…" : "记录"}</span>
                <kbd>⌘↵</kbd>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );

  return (
    <main className="document qj-suiji-workspace">
      <header className="document-bar">
        <div className="document-location">
          {sidebarCollapsed && (
            <button
              type="button"
              className="qj-icon-btn"
              title="展开侧栏"
              onClick={onToggleSidebar}
            >
              <PanelLeftOpen size={16} />
            </button>
          )}
          <span>随记</span>
        </div>
        <div className="qj-suiji-topbar-right">
          <span className="qj-suiji-storage-hint">
            {todayPathInfo.monthFolder.replace(/\//g, " / ")} · 按天 Markdown
          </span>
          {!android && days.length > 0 && (
            <button
              type="button"
              className={"qj-suiji-batch-toggle " + (batchMode ? "active" : "")}
              onClick={() => {
                setBatchMode((v) => !v);
                setSelectedIds(new Set());
                setConfirmBatchDelete(false);
                setConfirmDeleteDay(null);
              }}
            >
              <ListChecks size={13} />
              <span>{batchMode ? "完成管理" : "批量管理"}</span>
            </button>
          )}
        </div>
      </header>

      <div
        ref={scrollContainerRef}
        className="qj-suiji-scroll"
        onScroll={handleStreamScroll}
      >
        <div className="qj-suiji-container">
          <div className="qj-suiji-header">
            {activeTagSummary ? (
              <div className="qj-suiji-tag-banner">
                <div className="qj-suiji-tag-banner-left">
                  <div className="qj-suiji-tag-banner-title-row">
                    <h1># {activeTagSummary.tag}</h1>
                    <button
                      type="button"
                      className="qj-suiji-tag-back"
                      onClick={() => onChangeFilter({ ...filter, tag: null })}
                    >
                      查看全部随记
                    </button>
                  </div>
                  <p>
                    共记录 {activeTagSummary.count} 条随记 ·{" "}
                    {activeTagSummary.spanLabel} ·{" "}
                    {activeTagSummary.latestLabel}
                  </p>
                </div>
                <div className="qj-suiji-tag-banner-stat">
                  <strong>{activeTagSummary.count}</strong>
                  <span>累计记录</span>
                </div>
              </div>
            ) : (
              <div>
                <h1>随记</h1>
                <p>随手记下此刻念头，按天自然沉淀为 Markdown</p>
              </div>
            )}
            <div
              className="qj-suiji-tag-pills"
              role="group"
              aria-label="标签筛选"
            >
              <button
                type="button"
                className={!filter.tag ? "active" : ""}
                onClick={() => onChangeFilter({ ...filter, tag: null })}
              >
                全部
              </button>
              {tagStats.map(({ tag, count }) => (
                <button
                  key={tag}
                  type="button"
                  className={filter.tag === tag ? "active" : ""}
                  onClick={() =>
                    onChangeFilter({
                      ...filter,
                      tag: filter.tag === tag ? null : tag,
                    })
                  }
                >
                  <span>#{tag}</span>
                  <span className="qj-suiji-pill-count">{count}</span>
                </button>
              ))}
              {!android && tagStats.length < MAX_SUIJI_TAGS && (
                headerCreatingTag ? (
                  <form
                    className="qj-suiji-header-new-tag-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleAddHeaderTag();
                    }}
                  >
                    <input
                      type="text"
                      placeholder="新标签名，回车"
                      value={headerNewTag}
                      maxLength={24}
                      autoFocus
                      onChange={(e) => setHeaderNewTag(e.target.value)}
                      onBlur={() => {
                        if (!headerNewTag.trim()) setHeaderCreatingTag(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setHeaderCreatingTag(false);
                          setHeaderNewTag("");
                        }
                      }}
                    />
                    <button type="submit" disabled={!headerNewTag.trim()}>
                      创建
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="qj-suiji-pill-add"
                    onClick={() => setHeaderCreatingTag(true)}
                  >
                    <Plus size={12} />
                    <span>新标签</span>
                  </button>
                )
              )}
            </div>
          </div>

          {error && (
            <div className="global-error" role="alert">
              {error}
            </div>
          )}

          {/* Batch Management Floating Bar */}
          {batchMode && (
            <div className="qj-suiji-batch-bar" role="region" aria-label="批量删除操作栏">
              <span className="qj-suiji-batch-info">
                已选择 <strong>{selectedIds.size}</strong> 条随记（可勾选单条或整天）
              </span>
              <div className="qj-suiji-batch-actions">
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedIds(new Set());
                      setConfirmBatchDelete(false);
                    }}
                  >
                    清空选择
                  </button>
                )}
                {confirmBatchDelete ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmBatchDelete(false)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="danger-solid"
                      onClick={() => void handleBatchDeleteSelected()}
                    >
                      确认删除 {selectedIds.size} 条
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="danger"
                    disabled={selectedIds.size === 0}
                    onClick={() => setConfirmBatchDelete(true)}
                  >
                    <Trash2 size={13} />
                    <span>批量删除</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {!android && !batchMode && renderComposerContent(false)}

          {loading ? (
            <p className="search-message">正在读取随记…</p>
          ) : filteredDays.length === 0 ? (
            <div className="qj-suiji-empty">
              <Sparkles size={24} />
              <p>
                {days.length === 0
                  ? "还没有随记。在上方输入框随手记下今天的第一条想法吧。"
                  : "当前筛选条件下没有匹配的随记。"}
              </p>
            </div>
          ) : (
            <div className="qj-suiji-stream">
              {filteredDays.map((day) => {
                const { primary, secondary } = formatSuijiDateHeading(day.date);
                const daySelectedCount = day.entries.filter((e) =>
                  selectedIds.has(e.id),
                ).length;
                const allDaySelected =
                  day.entries.length > 0 &&
                  daySelectedCount === day.entries.length;

                return (
                  <section
                    key={day.date}
                    className="qj-suiji-day-group"
                    data-suiji-date={day.date}
                  >
                    <div className="qj-suiji-day-head">
                      <div className="qj-suiji-day-title">
                        {batchMode && (
                          <button
                            type="button"
                            className={
                              "qj-suiji-select-day-btn " +
                              (allDaySelected ? "checked" : "")
                            }
                            aria-label={`全选 ${day.date} 当天随记`}
                            onClick={() => toggleSelectDay(day)}
                          >
                            {allDaySelected ? (
                              <CheckSquare size={15} />
                            ) : (
                              <Square size={15} />
                            )}
                          </button>
                        )}
                        <strong>{primary}</strong>
                        <span>{secondary}</span>
                        {batchMode && daySelectedCount > 0 && (
                          <span className="qj-suiji-day-sel-count">
                            已选 {daySelectedCount}/{day.entries.length}
                          </span>
                        )}
                      </div>
                      <div className="qj-suiji-day-right">
                        {!android && !batchMode && (
                          confirmDeleteDay === day.date ? (
                            <div className="qj-suiji-day-confirm">
                              <span>
                                删除当天全部 {day.entries.length} 条？
                              </span>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDay(null)}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="danger-solid"
                                onClick={() =>
                                  void handleDeleteWholeDay(day.date)
                                }
                              >
                                确认删除
                              </button>
                            </div>
                          ) : (
                            <div className="qj-suiji-day-ops">
                              <button
                                type="button"
                                onClick={() => {
                                  setBatchMode(true);
                                  setSelectedIds(new Set());
                                  setConfirmDeleteDay(null);
                                }}
                              >
                                多选
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={() => setConfirmDeleteDay(day.date)}
                              >
                                删除当天
                              </button>
                            </div>
                          )
                        )}
                        <div className="qj-suiji-day-badge">
                          <FileText size={12} />
                          <span>{day.fileName}</span>
                        </div>
                      </div>
                    </div>
                    <div className="qj-suiji-day-paper">
                      {day.entries.map((entry, idx) => {
                        const isSelected = selectedIds.has(entry.id);
                        return (
                          <div key={entry.id}>
                            {idx > 0 && (
                              <div className="qj-suiji-entry-divider" />
                            )}
                            <article
                              className={
                                "qj-suiji-entry " +
                                (batchMode ? "is-selectable " : "") +
                                (isSelected ? "is-selected" : "")
                              }
                              onClick={
                                batchMode
                                  ? () => toggleSelectEntry(entry.id)
                                  : undefined
                              }
                            >
                              {batchMode && (
                                <button
                                  type="button"
                                  className={
                                    "qj-suiji-entry-checkbox " +
                                    (isSelected ? "checked" : "")
                                  }
                                  aria-label={`选择 ${entry.time} 的随记`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSelectEntry(entry.id);
                                  }}
                                >
                                  {isSelected ? (
                                    <CheckSquare size={15} />
                                  ) : (
                                    <Square size={15} />
                                  )}
                                </button>
                              )}
                              <div className="qj-suiji-time">{entry.time}</div>
                              <div className="qj-suiji-entry-body">
                                {!android &&
                                  !batchMode &&
                                  editingEntryId !== entry.id && (
                                    <div className="qj-suiji-entry-actions">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingEntryId(entry.id);
                                          setEditingContent(
                                            entry.content
                                              .split(/\r?\n/)
                                              .filter(
                                                (l) =>
                                                  !/^(?:#[^\s#]+(?:\s+|$))+$/.test(
                                                    l.trim(),
                                                  ),
                                              )
                                              .map(stripInlineSuijiTags)
                                              .join("\n")
                                              .trim(),
                                          );
                                          setEditingTags(entry.tags);
                                        }}
                                      >
                                        <Pencil size={12} />
                                        <span>编辑</span>
                                      </button>
                                      {onConvertToNote && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void onConvertToNote(entry)
                                          }
                                        >
                                          <FilePlus2 size={12} />
                                          <span>转为笔记</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="danger"
                                        aria-label="删除随记"
                                        onClick={() =>
                                          void handleDeleteEntry(entry)
                                        }
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                  )}
                                {editingEntryId === entry.id ? (
                                  <div className="qj-suiji-inline-edit">
                                    <textarea
                                      rows={3}
                                      value={editingContent}
                                      onChange={(e) =>
                                        setEditingContent(e.target.value)
                                      }
                                      autoFocus
                                    />
                                    <div className="qj-suiji-tag-picker-chips">
                                      {existingTags.map((tag) => {
                                        const active = editingTags.includes(tag);
                                        return (
                                          <button
                                            key={tag}
                                            type="button"
                                            className={
                                              "qj-suiji-picker-chip " +
                                              (active ? "active" : "")
                                            }
                                            onClick={() =>
                                              setEditingTags((prev) =>
                                                prev.includes(tag)
                                                  ? prev.filter((t) => t !== tag)
                                                  : [...prev, tag],
                                              )
                                            }
                                          >
                                            {active && <Check size={11} />}
                                            <span>{tag}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                    <div className="qj-suiji-inline-edit-actions">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingEntryId(null);
                                          setEditingTags([]);
                                        }}
                                      >
                                        取消
                                      </button>
                                      <button
                                        type="button"
                                        className="primary"
                                        onClick={() =>
                                          void handleSaveEdit(entry)
                                        }
                                      >
                                        保存
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    {renderEntryLines(
                                      entry,
                                      android || batchMode,
                                      (todoIdx) =>
                                        void handleToggleTodo(entry, todoIdx),
                                    )}
                                    {entry.tags.length > 0 && (
                                      <div className="qj-suiji-entry-tags">
                                        {entry.tags.map((tag) => (
                                          <button
                                            key={tag}
                                            type="button"
                                            className="qj-suiji-tag-pill"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              if (batchMode) return;
                                              onChangeFilter({
                                                ...filter,
                                                tag:
                                                  filter.tag === tag
                                                    ? null
                                                    : tag,
                                              });
                                            }}
                                          >
                                            <span className="qj-suiji-tag-dot" />
                                            <span>{tag}</span>
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            </article>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Floating Action Button / Tag-Bound Quick CTA + Bottom Drawer */}
      {!android && !batchMode && (
        <>
          {filter.tag ? (
            <button
              type="button"
              className="qj-suiji-fab qj-suiji-fab-tag"
              aria-label={`记一条 ${filter.tag}`}
              onClick={() => {
                setDraftTags((prev) =>
                  prev.includes(filter.tag!) ? prev : [filter.tag!, ...prev],
                );
                setTagPickerOpen(true);
                setMobileDrawerOpen(true);
              }}
            >
              <Plus size={16} />
              <span>记一条「#{filter.tag}」</span>
            </button>
          ) : (
            <button
              type="button"
              className="qj-suiji-fab"
              aria-label="快速记一条随记"
              onClick={() => {
                setTagPickerOpen(true);
                setMobileDrawerOpen(true);
              }}
            >
              <Plus size={22} />
            </button>
          )}
          {mobileDrawerOpen && (
            <div
              className="qj-suiji-drawer-backdrop"
              onClick={() => setMobileDrawerOpen(false)}
            >
              <div
                className="qj-suiji-drawer"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="qj-suiji-drawer-head">
                  <span>
                    {filter.tag ? `记一条 · #${filter.tag}` : "记一条随记"}
                  </span>
                  <button
                    type="button"
                    aria-label="关闭输入区"
                    onClick={() => setMobileDrawerOpen(false)}
                  >
                    <X size={16} />
                  </button>
                </div>
                {renderComposerContent(true)}
              </div>
            </div>
          )}
        </>
      )}
    </main>
  );
}
