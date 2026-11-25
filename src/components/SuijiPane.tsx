import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bold,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  FilePlus2,
  FileText,
  Heading2,
  Image as ImageIcon,
  List,
  ListChecks,
  Palette,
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
  SUIJI_TAG_LEVELS,
  SUIJI_TAG_PALETTE,
  buildSuijiTimeline,
  composeSuijiContentWithTags,
  computeSuijiTagSummary,
  currentTimeString,
  extractSuijiTags,
  formatSuijiDateHeading,
  getSuijiDayPath,
  getSuijiTagLevel,
  hasSuijiImage,
  hasSuijiTodo,
  loadAllSuijiDays,
  mergeSuijiTagStats,
  normalizeSuijiTag,
  removeTagFromContent,
  resolveSuijiTagColor,
  saveSuijiDay,
  stripInlineSuijiTags,
  todayDateString,
  toggleSuijiTodoInEntry,
  validateSuijiTagBudget,
  type SuijiDayGroup,
  type SuijiEntry,
  type SuijiTagLevel,
} from "../suiji";
import {
  SuijiWysiwygEditor,
  type SuijiWysiwygHandle,
} from "./SuijiWysiwygEditor";
import { SuijiMarkdownContent } from "./SuijiMarkdownContent";

export type SuijiQuickFilter = "all" | "todo" | "image";

export type SuijiFilterState = {
  quick: SuijiQuickFilter;
  tag: string | null;
  date: string | null;
};

const getLevelRank = (level: SuijiTagLevel): number => {
  if (level === "frequent") return 0;
  if (level === "rare" || level === "slate") return 2;
  return 1;
};

const cycleTagLevel = (level: SuijiTagLevel): SuijiTagLevel => {
  if (level === "frequent" || level === "blue") return "normal";
  if (level === "normal" || level === "amber") return "rare";
  return "frequent";
};

const getLevelLabel = (level: SuijiTagLevel): string => {
  if (level === "frequent") return "常用";
  if (level === "normal") return "一般";
  if (level === "rare") return "不常用";
  return SUIJI_TAG_PALETTE.find((p) => p.id === level)?.label || "自定义";
};

const DEFAULT_VISIBLE_PER_DAY = 5;

export function SuijiSidebarIndex({
  days,
  savedTags = [],
  tagLevels = {},
  filter,
  activeDate,
  onChangeFilter,
  onChangeTagLevel,
  onJumpToDate,
  onCreateTag,
  onDeleteTag,
}: {
  days: SuijiDayGroup[];
  savedTags?: string[];
  tagLevels?: Record<string, SuijiTagLevel>;
  filter: SuijiFilterState;
  activeDate?: string | null;
  onChangeFilter: (next: SuijiFilterState) => void;
  onChangeTagLevel?: (tag: string, level: SuijiTagLevel) => void;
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

  const tagStats = useMemo(() => {
    const raw = mergeSuijiTagStats(days, savedTags);
    return [...raw].sort((a, b) => {
      const rankDiff =
        getLevelRank(getSuijiTagLevel(tagLevels, a.tag)) -
        getLevelRank(getSuijiTagLevel(tagLevels, b.tag));
      if (rankDiff !== 0) return rankDiff;
      return b.count - a.count;
    });
  }, [days, savedTags, tagLevels]);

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
            {tagStats.map(({ tag, count }) => {
              const level = getSuijiTagLevel(tagLevels, tag);
              const color = resolveSuijiTagColor(level);
              return (
                <div
                  key={tag}
                  className={
                    "qj-suiji-tag-row-wrap " +
                    (filter.tag === tag ? "active" : "")
                  }
                  data-tag-color={color}
                >
                  {onChangeTagLevel && (
                    <button
                      type="button"
                      className="qj-suiji-tag-level-dot-btn"
                      data-tag-color={color}
                      title={`当前：${getLevelLabel(level)}（点击切换常用/一般/不常用）`}
                      aria-label={`切换标签 ${tag} 的颜色等级`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeTagLevel(tag, cycleTagLevel(level));
                      }}
                    >
                      <span className="qj-suiji-tag-dot" data-tag-color={color} />
                    </button>
                  )}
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
                      {!onChangeTagLevel && (
                        <span className="qj-suiji-tag-dot" data-tag-color={color} />
                      )}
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
              );
            })}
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

export function SuijiPane({
  root,
  android,
  query,
  sidebarCollapsed,
  filter,
  savedTags = [],
  tagLevels = {},
  jumpDateSignal,
  deleteTagSignal,
  quickComposerSignal,
  onChangeFilter,
  onChangeTagLevel,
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
  tagLevels?: Record<string, SuijiTagLevel>;
  jumpDateSignal?: { date: string; seq: number } | null;
  deleteTagSignal?: { tag: string; seq: number } | null;
  quickComposerSignal?: { seq: number; initialText?: string } | null;
  onChangeFilter: (next: SuijiFilterState) => void;
  onChangeTagLevel?: (tag: string, level: SuijiTagLevel) => void;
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
  const [colorPopoverTag, setColorPopoverTag] = useState<string | null>(null);
  const [paletteManagerOpen, setPaletteManagerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [editingTags, setEditingTags] = useState<string[]>([]);

  // In-canvas timeline state
  const [localActiveDate, setLocalActiveDate] = useState<string | null>(null);
  const [railCollapsedYears, setRailCollapsedYears] = useState<
    Record<number, boolean>
  >({});
  const [railCollapsedMonths, setRailCollapsedMonths] = useState<
    Record<string, boolean>
  >({});
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  // Batch selection & day deletion states
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteDay, setConfirmDeleteDay] = useState<string | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  const composerEditorRef = useRef<SuijiWysiwygHandle>(null);
  const drawerEditorRef = useRef<SuijiWysiwygHandle>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const today = todayDateString();
  const todayPathInfo = getSuijiDayPath(today);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await loadAllSuijiDays(android, root);
      setDays(loaded);
      onDaysLoaded(loaded);
      if (loaded.length > 0) {
        setLocalActiveDate((prev) => prev || loaded[0].date);
      }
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

  // Close tag color popover on outside click
  useEffect(() => {
    if (!colorPopoverTag && !paletteManagerOpen) return;
    const onDocClick = () => {
      setColorPopoverTag(null);
      setPaletteManagerOpen(false);
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [colorPopoverTag, paletteManagerOpen]);

  // Auto-preselect the active filter tag when entering a tag aggregation view
  useEffect(() => {
    if (filter.tag) {
      setDraftTags([filter.tag]);
      setComposerExpanded(true);
    } else {
      setDraftTags((prev) => (prev.length === 1 ? [] : prev));
    }
  }, [filter.tag]);

  // All distinct tags across entries + persistent tag collection (max 10), sorted by level then count
  const tagStats = useMemo(() => {
    const raw = mergeSuijiTagStats(days, savedTags);
    return [...raw].sort((a, b) => {
      const rankDiff =
        getLevelRank(getSuijiTagLevel(tagLevels, a.tag)) -
        getLevelRank(getSuijiTagLevel(tagLevels, b.tag));
      if (rankDiff !== 0) return rankDiff;
      return b.count - a.count;
    });
  }, [days, savedTags, tagLevels]);

  const existingTags = useMemo(() => tagStats.map((t) => t.tag), [tagStats]);
  const activeTagSummary = useMemo(
    () => (filter.tag ? computeSuijiTagSummary(days, filter.tag) : null),
    [days, filter.tag],
  );

  const scrollToDate = useCallback(
    (date: string) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const target = container.querySelector(
        `[data-suiji-date="${CSS.escape(date)}"]`,
      );
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
        setLocalActiveDate(date);
        onActiveDateChange?.(date);
      }
    },
    [onActiveDateChange],
  );

  // Scroll to target date when sidebar timeline item is clicked
  useEffect(() => {
    if (!jumpDateSignal?.date) return;
    scrollToDate(jumpDateSignal.date);
  }, [jumpDateSignal, scrollToDate]);

  // Open composer directly when triggered from Calendar quick-entry (记随记 / 建任务)
  useEffect(() => {
    if (!quickComposerSignal) return;
    if (quickComposerSignal.initialText) {
      setDraft(quickComposerSignal.initialText);
    }
    setComposerExpanded(true);
    setTagPickerOpen(true);
    if (android) {
      setMobileDrawerOpen(true);
    } else {
      requestAnimationFrame(() => composerEditorRef.current?.focus());
    }
  }, [quickComposerSignal, android]);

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

  const handleSubmit = async () => {
    const text = draft.trim();
    if ((!text && draftTags.length === 0) || saving) return;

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
      setLocalActiveDate(date);
      for (const t of allEntryTags) {
        onAddSavedTag?.(t);
      }
      setDraft("");
      composerEditorRef.current?.clear();
      drawerEditorRef.current?.clear();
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
    if (selectedIds.size === 0) return;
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
    const keptSet = new Set(editingTags);
    const cleanedBody = trimmed
      .split(/\r?\n/)
      .map((line) => {
        if (/^\s*[#＃]{1,6}\s/.test(line)) return line;
        return line
          .replace(
            /(^|[^A-Za-z0-9_#])#([^\s#`[\]()<>，。；、！？：:"']+)/g,
            (full, prefix: string, tag: string) =>
              keptSet.has(tag.trim()) ? full : prefix,
          )
          .replace(/\s{2,}/g, " ")
          .trimEnd();
      })
      .filter(
        (line, idx, arr) =>
          line.trim() !== "" || (idx > 0 && idx < arr.length - 1),
      )
      .join("\n")
      .trim();
    const finalContent = composeSuijiContentWithTags(
      cleanedBody || trimmed,
      editingTags,
    );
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

  // Build hierarchical timeline from filteredDays for the in-canvas left timeline rail
  const canvasTimeline = useMemo(
    () => buildSuijiTimeline(filteredDays),
    [filteredDays],
  );

  // Scroll-spy: highlight the topmost visible day in both left rail & sidebar timeline
  const handleStreamScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const sections = container.querySelectorAll<HTMLElement>("[data-suiji-date]");
    if (sections.length === 0) return;
    const containerTop = container.getBoundingClientRect().top;
    let current = sections[0].getAttribute("data-suiji-date");
    for (const sec of Array.from(sections)) {
      const rect = sec.getBoundingClientRect();
      if (rect.top - containerTop <= 140) {
        current = sec.getAttribute("data-suiji-date");
      } else {
        break;
      }
    }
    if (current) {
      setLocalActiveDate(current);
      onActiveDateChange?.(current);
    }
  }, [onActiveDateChange]);

  const distinctTagCountWithDraft = useMemo(() => {
    const set = new Set([...existingTags, ...draftTags]);
    return set.size;
  }, [existingTags, draftTags]);

  const renderComposerContent = (isDrawer: boolean) => {
    const editorHandleRef = isDrawer ? drawerEditorRef : composerEditorRef;
    const expanded = composerExpanded || isDrawer;

    return (
      <div
        className={
          "qj-suiji-composer " + (expanded ? "expanded" : "collapsed")
        }
        onClick={() => {
          if (!expanded) {
            setComposerExpanded(true);
            requestAnimationFrame(() => editorHandleRef.current?.focus());
          }
        }}
      >
        <SuijiWysiwygEditor
          ref={editorHandleRef}
          value={draft}
          disabled={saving}
          minHeight={expanded ? 86 : 42}
          placeholder="记下此刻的想法… 输入 # 标题、> 或 》 引用、- [ ] 待办，所见即所得"
          onFocus={() => setComposerExpanded(true)}
          onChange={(md) => {
            setDraft(md);
            if (tagNotice) setTagNotice("");
          }}
          onSubmit={() => void handleSubmit()}
        />

        {/* Selected + Inline Tags inside Composer (clean badge style, no `#`) */}
        {(draftTags.length > 0 || extractSuijiTags(draft).length > 0) && (
          <div
            className="qj-suiji-draft-tags"
            onClick={(e) => e.stopPropagation()}
          >
            {Array.from(
              new Set([...draftTags, ...extractSuijiTags(draft)]),
            ).map((tag) => {
              const isManual = draftTags.includes(tag);
              const color = resolveSuijiTagColor(getSuijiTagLevel(tagLevels, tag));
              return (
                <span
                  key={tag}
                  className="qj-suiji-tag-pill editable"
                  data-tag-color={color}
                >
                  <span className="qj-suiji-tag-dot" data-tag-color={color} />
                  <span>{tag}</span>
                  {isManual && (
                    <button
                      type="button"
                      aria-label={`移除已选标签 ${tag}`}
                      onClick={() => toggleDraftTag(tag)}
                    >
                      <X size={11} />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}

        {/* Interactive Tag Collection Quick Picker */}
        {expanded && tagPickerOpen && (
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
                const color = resolveSuijiTagColor(getSuijiTagLevel(tagLevels, tag));
                return (
                  <button
                    key={tag}
                    type="button"
                    data-tag-color={color}
                    className={
                      "qj-suiji-picker-chip " + (active ? "active" : "")
                    }
                    onClick={() => toggleDraftTag(tag)}
                  >
                    {active ? (
                      <Check size={11} />
                    ) : (
                      <span className="qj-suiji-tag-dot" data-tag-color={color} />
                    )}
                    <span>{tag}</span>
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
                {newTagInput.trim() && <button type="submit">添加</button>}
              </form>
            </div>
          </div>
        )}

        {tagNotice && (
          <div className="qj-suiji-tag-warning" role="alert">
            {tagNotice}
          </div>
        )}

        {expanded && (
          <>
            <div className="qj-suiji-composer-divider" />
            <div className="qj-suiji-composer-footer">
              <div className="qj-suiji-composer-tools">
                <button
                  type="button"
                  title="标题（或输入 # + 空格）"
                  aria-label="标题"
                  onClick={(e) => {
                    e.stopPropagation();
                    editorHandleRef.current?.toggleHeading(2);
                  }}
                >
                  <Heading2 size={15} />
                </button>
                <button
                  type="button"
                  title="加粗（⌘B）"
                  aria-label="加粗"
                  onClick={(e) => {
                    e.stopPropagation();
                    editorHandleRef.current?.toggleBold();
                  }}
                >
                  <Bold size={14} />
                </button>
                <button
                  type="button"
                  title="待办清单（或输入 - [ ] / 【】 + 空格）"
                  aria-label="插入待办"
                  onClick={(e) => {
                    e.stopPropagation();
                    editorHandleRef.current?.toggleTaskList();
                  }}
                >
                  <CheckSquare size={15} />
                </button>
                <button
                  type="button"
                  title="无序列表（或输入 - + 空格）"
                  aria-label="无序列表"
                  onClick={(e) => {
                    e.stopPropagation();
                    editorHandleRef.current?.toggleBulletList();
                  }}
                >
                  <List size={15} />
                </button>
                <button
                  type="button"
                  title="引用块（输入 > 或 》 + 空格）"
                  aria-label="插入引用"
                  onClick={(e) => {
                    e.stopPropagation();
                    editorHandleRef.current?.toggleBlockquote();
                  }}
                >
                  <Quote size={15} />
                </button>
                <button
                  type="button"
                  title="代码块（或输入 ``` + 空格）"
                  aria-label="代码块"
                  onClick={(e) => {
                    e.stopPropagation();
                    editorHandleRef.current?.toggleCodeBlock();
                  }}
                >
                  <Code2 size={15} />
                </button>
                <button
                  type="button"
                  className={
                    tagPickerOpen || draftTags.length > 0 ? "active" : ""
                  }
                  title={`标签（最多 ${MAX_SUIJI_TAGS} 个）`}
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
                    editorHandleRef.current?.insertImagePlaceholder();
                  }}
                >
                  <ImageIcon size={15} />
                </button>
              </div>
              <div className="qj-suiji-composer-submit">
                <span className="qj-suiji-target-file">今日随记</span>
                <button
                  type="button"
                  className="qj-suiji-submit-btn"
                  disabled={(!draft.trim() && draftTags.length === 0) || saving}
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
  };

  return (
    <main className="document qj-suiji-workspace">
      <header className="document-bar">
        {android ? (
          <div className="and-suiji-path-strip" aria-label="随记路径">
            <span>
              {todayPathInfo.rootFolder} / {today.slice(0, 7)}
            </span>
          </div>
        ) : (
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
        )}
        <div className="qj-suiji-topbar-right">
          {!android && (
            <span className="qj-suiji-storage-hint">
              {todayPathInfo.monthFolder.replace(/\//g, " / ")} · 按天 Markdown
            </span>
          )}
          {days.length > 0 && (
            <button
              type="button"
              className={
                "qj-suiji-batch-toggle " + (batchMode ? "active" : "")
              }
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
        <div className="qj-suiji-page-wrap">
          <div className="qj-suiji-header">
            {activeTagSummary ? (
              <div className="qj-suiji-tag-banner">
                <div className="qj-suiji-tag-banner-left">
                  <div className="qj-suiji-tag-banner-title-row">
                    <span
                      className="qj-suiji-tag-banner-badge"
                      data-tag-color={resolveSuijiTagColor(
                        getSuijiTagLevel(tagLevels, activeTagSummary.tag),
                      )}
                    >
                      <span
                        className="qj-suiji-tag-dot"
                        data-tag-color={resolveSuijiTagColor(
                          getSuijiTagLevel(tagLevels, activeTagSummary.tag),
                        )}
                      />
                      <span>{activeTagSummary.tag}</span>
                    </span>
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
            ) : !android ? (
              <div>
                <h1>随记</h1>
                <p>随手记下此刻的念头，按天自动沉淀成 Markdown。</p>
              </div>
            ) : null}

            {/* Top-right Tag Badge Filter Bar (no `#`, with 常用/一般/不常用 color switcher) */}
            <div
              className="qj-suiji-tag-pills"
              role="group"
              aria-label="标签筛选"
            >
              <button
                type="button"
                className={
                  "qj-suiji-filter-pill all " + (!filter.tag ? "active" : "")
                }
                onClick={() => onChangeFilter({ ...filter, tag: null })}
              >
                全部
              </button>
              {tagStats.map(({ tag, count }) => {
                const level = getSuijiTagLevel(tagLevels, tag);
                const color = resolveSuijiTagColor(level);
                const isActive = filter.tag === tag;
                const isPopoverOpen = colorPopoverTag === tag;
                return (
                  <div
                    key={tag}
                    className="qj-suiji-filter-pill-wrap"
                    onClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => {
                      if (!onChangeTagLevel) return;
                      e.preventDefault();
                      setPaletteManagerOpen(false);
                      setColorPopoverTag((prev) => (prev === tag ? null : tag));
                    }}
                  >
                    <div
                      className={
                        "qj-suiji-filter-pill " + (isActive ? "active" : "")
                      }
                      data-tag-color={color}
                    >
                      {onChangeTagLevel ? (
                        <button
                          type="button"
                          className="qj-suiji-pill-dot-trigger"
                          title={`当前：${getLevelLabel(level)}（点击或右键修改背景色）`}
                          aria-label={`修改标签 ${tag} 的背景色`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setPaletteManagerOpen(false);
                            setColorPopoverTag((prev) =>
                              prev === tag ? null : tag,
                            );
                          }}
                        >
                          <span
                            className="qj-suiji-tag-dot"
                            data-tag-color={color}
                          />
                        </button>
                      ) : (
                        <span
                          className="qj-suiji-tag-dot"
                          data-tag-color={color}
                        />
                      )}
                      <button
                        type="button"
                        className="qj-suiji-pill-main-btn"
                        onClick={() =>
                          onChangeFilter({
                            ...filter,
                            tag: isActive ? null : tag,
                          })
                        }
                      >
                        <span>{tag}</span>
                        <span className="qj-suiji-pill-count">{count}</span>
                      </button>
                    </div>

                    {isPopoverOpen && onChangeTagLevel && (
                      <div
                        className="qj-suiji-tag-level-popover"
                        role="menu"
                        aria-label={`选择 ${tag} 的标签背景色`}
                      >
                        <div className="qj-suiji-tag-level-pop-title">
                          快捷分组
                        </div>
                        <div className="qj-suiji-tag-level-quick-row">
                          {SUIJI_TAG_LEVELS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              role="menuitem"
                              className={
                                "qj-suiji-tag-quick-btn " +
                                (level === opt.id ? "selected" : "")
                              }
                              data-tag-color={opt.color}
                              onClick={() => {
                                onChangeTagLevel(tag, opt.id);
                                setColorPopoverTag(null);
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <div className="qj-suiji-tag-level-pop-title">
                          自定义背景色
                        </div>
                        <div className="qj-suiji-color-swatches">
                          {SUIJI_TAG_PALETTE.map((sw) => (
                            <button
                              key={sw.id}
                              type="button"
                              className={
                                "qj-suiji-color-swatch " +
                                (color === sw.id ? "selected" : "")
                              }
                              style={{ background: sw.swatch }}
                              title={sw.label}
                              aria-label={`${tag} 设为 ${sw.label}`}
                              onClick={() => {
                                onChangeTagLevel(tag, sw.id);
                                setColorPopoverTag(null);
                              }}
                            >
                              {color === sw.id && <Check size={11} />}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Prominent Tag Color Palette Manager Button */}
              {onChangeTagLevel && tagStats.length > 0 && (
                <div
                  className="qj-suiji-palette-mgr-wrap"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    className={
                      "qj-suiji-pill-palette " +
                      (paletteManagerOpen ? "active" : "")
                    }
                    title="自定义所有标签的背景颜色与常用等级"
                    onClick={() => {
                      setColorPopoverTag(null);
                      setPaletteManagerOpen((v) => !v);
                    }}
                  >
                    <Palette size={12} />
                    <span>标签配色</span>
                  </button>
                  {paletteManagerOpen && (
                    <div
                      className="qj-suiji-palette-panel"
                      role="dialog"
                      aria-label="标签背景色管理"
                    >
                      <div className="qj-suiji-palette-panel-head">
                        <strong>标签配色</strong>
                        <span>点击色块即时生效</span>
                      </div>
                      <div className="qj-suiji-palette-rows">
                        {tagStats.map(({ tag }) => {
                          const level = getSuijiTagLevel(tagLevels, tag);
                          const color = resolveSuijiTagColor(level);
                          return (
                            <div key={tag} className="qj-suiji-palette-row">
                              <span
                                className="qj-suiji-tag-pill"
                                data-tag-color={color}
                              >
                                <span
                                  className="qj-suiji-tag-dot"
                                  data-tag-color={color}
                                />
                                <span>{tag}</span>
                              </span>
                              <div className="qj-suiji-palette-row-controls">
                                <div className="qj-suiji-palette-quick-mini">
                                  {SUIJI_TAG_LEVELS.map((opt) => (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      className={
                                        level === opt.id ? "selected" : ""
                                      }
                                      onClick={() =>
                                        onChangeTagLevel(tag, opt.id)
                                      }
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                                <div className="qj-suiji-color-swatches compact">
                                  {SUIJI_TAG_PALETTE.map((sw) => (
                                    <button
                                      key={sw.id}
                                      type="button"
                                      className={
                                        "qj-suiji-color-swatch " +
                                        (color === sw.id ? "selected" : "")
                                      }
                                      style={{ background: sw.swatch }}
                                      title={sw.label}
                                      aria-label={`${tag} 设为 ${sw.label}`}
                                      onClick={() =>
                                        onChangeTagLevel(tag, sw.id)
                                      }
                                    >
                                      {color === sw.id && <Check size={10} />}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tagStats.length < MAX_SUIJI_TAGS &&
                (headerCreatingTag ? (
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
                ))}
            </div>
          </div>

          {error && (
            <div className="global-error" role="alert">
              {error}
            </div>
          )}

          {/* Batch Management Floating Bar */}
          {batchMode && (
            <div
              className="qj-suiji-batch-bar"
              role="region"
              aria-label="批量删除操作栏"
            >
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
            <div className="qj-suiji-timeline-layout">
              {/* Left Sticky Timeline Axis (Year -> Month -> Day) */}
              <aside
                className="qj-suiji-canvas-rail"
                aria-label="随记时间轴导航"
              >
                <div className="qj-suiji-rail-head">
                  <Calendar size={12} />
                  <span>时间轴</span>
                </div>
                <div className="qj-suiji-rail-tree">
                  {canvasTimeline.map((yearNode) => {
                    const yCollapsed = Boolean(railCollapsedYears[yearNode.year]);
                    return (
                      <div key={yearNode.year} className="qj-suiji-rail-year">
                        <button
                          type="button"
                          className="qj-suiji-rail-year-btn"
                          onClick={() =>
                            setRailCollapsedYears((prev) => ({
                              ...prev,
                              [yearNode.year]: !prev[yearNode.year],
                            }))
                          }
                        >
                          <span className="qj-suiji-rail-year-label">
                            {yCollapsed ? (
                              <ChevronRight size={12} />
                            ) : (
                              <ChevronDown size={12} />
                            )}
                            <strong>{yearNode.label}</strong>
                          </span>
                          <span className="qj-suiji-rail-count">
                            {yearNode.count}
                          </span>
                        </button>

                        {!yCollapsed && (
                          <div className="qj-suiji-rail-months">
                            {yearNode.months.map((monthNode) => {
                              const mCollapsed = Boolean(
                                railCollapsedMonths[monthNode.key],
                              );
                              return (
                                <div
                                  key={monthNode.key}
                                  className="qj-suiji-rail-month"
                                >
                                  <button
                                    type="button"
                                    className="qj-suiji-rail-month-btn"
                                    onClick={() =>
                                      setRailCollapsedMonths((prev) => ({
                                        ...prev,
                                        [monthNode.key]: !prev[monthNode.key],
                                      }))
                                    }
                                  >
                                    <span>{monthNode.label}</span>
                                    <span className="qj-suiji-rail-count">
                                      {monthNode.count}
                                    </span>
                                  </button>

                                  {!mCollapsed && (
                                    <div className="qj-suiji-rail-days">
                                      {monthNode.days.map((dayNode) => {
                                        const isActive =
                                          localActiveDate === dayNode.date;
                                        return (
                                          <button
                                            key={dayNode.date}
                                            type="button"
                                            className={
                                              "qj-suiji-rail-day " +
                                              (isActive ? "active" : "")
                                            }
                                            onClick={() =>
                                              scrollToDate(dayNode.date)
                                            }
                                          >
                                            <span className="qj-suiji-rail-node" />
                                            <span className="qj-suiji-rail-day-text">
                                              <span>{dayNode.label}</span>
                                              <small>{dayNode.sublabel}</small>
                                            </span>
                                            <span className="qj-suiji-rail-day-num">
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
              </aside>

              {/* Right Aggregated Timeline Stream */}
              <div className="qj-suiji-stream qj-suiji-stream-timeline">
                {filteredDays.map((day, dayIdx) => {
                  const { primary, secondary } = formatSuijiDateHeading(
                    day.date,
                  );
                  const [yStr, mStr] = day.date.split("-");
                  const ymKey = `${yStr}-${mStr}`;
                  const prevYmKey =
                    dayIdx > 0
                      ? filteredDays[dayIdx - 1].date.slice(0, 7)
                      : null;
                  const showMonthHeader = ymKey !== prevYmKey;

                  const daySelectedCount = day.entries.filter((e) =>
                    selectedIds.has(e.id),
                  ).length;
                  const allDaySelected =
                    day.entries.length > 0 &&
                    daySelectedCount === day.entries.length;
                  const isDayExpanded = Boolean(expandedDays[day.date]);
                  const hasOverflow =
                    day.entries.length > DEFAULT_VISIBLE_PER_DAY &&
                    !isDayExpanded &&
                    !batchMode;
                  const visibleEntries = hasOverflow
                    ? day.entries.slice(0, DEFAULT_VISIBLE_PER_DAY)
                    : day.entries;
                  const hiddenCount = day.entries.length - visibleEntries.length;

                  return (
                    <div key={day.date} className="qj-suiji-timeline-block">
                      {showMonthHeader && (
                        <div className="qj-suiji-month-divider">
                          <span className="qj-suiji-month-pill">
                            {Number(yStr)}年 {Number(mStr)}月
                          </span>
                          <span className="qj-suiji-month-line" />
                        </div>
                      )}

                      <section
                        className="qj-suiji-day-group qj-suiji-tl-day-card"
                        data-suiji-date={day.date}
                      >
                        <div className="qj-suiji-tl-axis-col" aria-hidden="true">
                          <span
                            className={
                              "qj-suiji-tl-axis-dot " +
                              (localActiveDate === day.date ? "active" : "")
                            }
                          />
                          <span className="qj-suiji-tl-axis-line" />
                        </div>

                        <div className="qj-suiji-tl-day-main">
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
                              <span className="qj-suiji-day-entry-count">
                                {day.entries.length} 条
                              </span>
                              {batchMode && daySelectedCount > 0 && (
                                <span className="qj-suiji-day-sel-count">
                                  已选 {daySelectedCount}/{day.entries.length}
                                </span>
                              )}
                            </div>
                            <div className="qj-suiji-day-right">
                              {!batchMode &&
                                (confirmDeleteDay === day.date ? (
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
                                      onClick={() =>
                                        setConfirmDeleteDay(day.date)
                                      }
                                    >
                                      删除当天
                                    </button>
                                  </div>
                                ))}
                            </div>
                          </div>

                          <div className="qj-suiji-day-paper">
                            {visibleEntries.map((entry, idx) => {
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
                                    <div className="qj-suiji-time">
                                      <span className="qj-suiji-time-dot" />
                                      <span>{entry.time}</span>
                                    </div>
                                    <div className="qj-suiji-entry-body">
                                      {!batchMode &&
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
                                          <SuijiWysiwygEditor
                                            value={editingContent}
                                            autoFocus
                                            minHeight={72}
                                            placeholder="编辑随记内容（所见即所得）"
                                            onChange={setEditingContent}
                                            onSubmit={() =>
                                              void handleSaveEdit(entry)
                                            }
                                          />
                                          <div className="qj-suiji-tag-picker-chips">
                                            {existingTags.map((tag) => {
                                              const active =
                                                editingTags.includes(tag);
                                              const color = resolveSuijiTagColor(
                                                getSuijiTagLevel(tagLevels, tag),
                                              );
                                              return (
                                                <button
                                                  key={tag}
                                                  type="button"
                                                  data-tag-color={color}
                                                  className={
                                                    "qj-suiji-picker-chip " +
                                                    (active ? "active" : "")
                                                  }
                                                  onClick={() =>
                                                    setEditingTags((prev) =>
                                                      prev.includes(tag)
                                                        ? prev.filter(
                                                            (t) => t !== tag,
                                                          )
                                                        : [...prev, tag],
                                                    )
                                                  }
                                                >
                                                  {active ? (
                                                    <Check size={11} />
                                                  ) : (
                                                    <span
                                                      className="qj-suiji-tag-dot"
                                                      data-tag-color={color}
                                                    />
                                                  )}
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
                                          <SuijiMarkdownContent
                                            content={entry.content}
                                            readOnly={batchMode}
                                            onToggleTodo={(todoIdx) =>
                                              void handleToggleTodo(
                                                entry,
                                                todoIdx,
                                              )
                                            }
                                          />
                                          {entry.tags.length > 0 && (
                                            <div className="qj-suiji-entry-tags">
                                              {entry.tags.map((tag) => {
                                                const color =
                                                  resolveSuijiTagColor(
                                                    getSuijiTagLevel(
                                                      tagLevels,
                                                      tag,
                                                    ),
                                                  );
                                                return (
                                                  <button
                                                    key={tag}
                                                    type="button"
                                                    className="qj-suiji-tag-pill"
                                                    data-tag-color={color}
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
                                                    <span
                                                      className="qj-suiji-tag-dot"
                                                      data-tag-color={color}
                                                    />
                                                    <span>{tag}</span>
                                                  </button>
                                                );
                                              })}
                                            </div>
                                          )}
                                        </>
                                      )}
                                    </div>
                                  </article>
                                </div>
                              );
                            })}

                            {hiddenCount > 0 && (
                              <button
                                type="button"
                                className="qj-suiji-day-expand-btn"
                                onClick={() =>
                                  setExpandedDays((prev) => ({
                                    ...prev,
                                    [day.date]: true,
                                  }))
                                }
                              >
                                展开当天其余 {hiddenCount} 条随记
                              </button>
                            )}
                            {isDayExpanded &&
                              day.entries.length > DEFAULT_VISIBLE_PER_DAY && (
                                <button
                                  type="button"
                                  className="qj-suiji-day-expand-btn"
                                  onClick={() =>
                                    setExpandedDays((prev) => ({
                                      ...prev,
                                      [day.date]: false,
                                    }))
                                  }
                                >
                                  收起当天随记
                                </button>
                              )}
                          </div>
                        </div>
                      </section>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Floating Action Button / Tag-Bound Quick CTA + Bottom Drawer */}
      {!batchMode && (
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
              <span>记一条「{filter.tag}」</span>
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
                    {filter.tag ? `记一条 · ${filter.tag}` : "记一条随记"}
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
