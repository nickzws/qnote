import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { SwipeDeleteRow } from "../android/SwipeDeleteRow";
import {
  Bold,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Copy,
  FilePlus2,
  Hash,
  Heading2,
  Image as ImageIcon,
  List,
  ListChecks,
  MessageCircle,
  MoreHorizontal,
  Pin,
  Send,
  Share2,
  Pencil,
  Plus,
  Quote,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  MAX_SUIJI_PINS,
  MAX_SUIJI_TAGS,
  SUIJI_TAG_LEVELS,
  buildSuijiTimeline,
  composeSuijiContentWithTags,
  computeSuijiTagSummary,
  currentTimeString,
  extractSuijiTags,
  formatReplyDisplayTime,
  formatReplyTimestamp,
  formatSuijiDateHeading,
  getSuijiDayPath,
  getSuijiTagLevel,
  hasSuijiImage,
  hasSuijiTodo,
  loadAllSuijiDays,
  loadSuijiPins,
  mergeSuijiTagStats,
  normalizeSuijiTag,
  removeTagFromContent,
  resolveSuijiTagColor,
  saveSuijiDay,
  saveSuijiPins,
  stripInlineSuijiTags,
  suijiPinKey,
  todayDateString,
  toggleSuijiTodoInEntry,
  validateSuijiTagBudget,
  type SuijiDayGroup,
  type SuijiEntry,
  type SuijiReply,
  type SuijiTagLevel,
} from "../suiji";
import {
  SuijiWysiwygEditor,
  type SuijiWysiwygHandle,
} from "./SuijiWysiwygEditor";
import { SuijiMarkdownContent } from "./SuijiMarkdownContent";
import { SidebarExpandButton } from "./SidebarExpandButton";
import {
  buildSuijiShareImages,
  SUIJI_SHARE_THEMES,
  suijiPlainText,
  type SuijiShareThemeId,
} from "../suijiShareImage";

export type SuijiQuickFilter = "all" | "todo" | "image";

/** 置顶区在时间线里使用一个虚拟日期分组，避免复制一套卡片渲染逻辑。 */
const PINNED_DAY_KEY = "__pinned__";
/** 模块级闪念缓存：切回或重新挂载闪念模块时首帧直接渲染已有数据，彻底消除白屏/闪烁 */
const suijiDaysMemoryCache = new Map<string, SuijiDayGroup[]>();
const SUIJI_DISK_CACHE_PREFIX = "qingji.suiji-days-cache.v1:";

function loadSuijiCachedDays(cacheKey: string): SuijiDayGroup[] | null {
  const mem = suijiDaysMemoryCache.get(cacheKey);
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(`${SUIJI_DISK_CACHE_PREFIX}${cacheKey}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      suijiDaysMemoryCache.set(cacheKey, parsed as SuijiDayGroup[]);
      return parsed as SuijiDayGroup[];
    }
  } catch {
    /* ignore */
  }
  return null;
}

function persistSuijiCachedDays(cacheKey: string, next: SuijiDayGroup[]): void {
  suijiDaysMemoryCache.set(cacheKey, next);
  try {
    localStorage.setItem(
      `${SUIJI_DISK_CACHE_PREFIX}${cacheKey}`,
      JSON.stringify(next),
    );
  } catch {
    /* ignore quota errors */
  }
}

export type SuijiFilterState = {
  quick: SuijiQuickFilter;
  tag: string | null;
  date: string | null;
};

const getLevelRank = (level: SuijiTagLevel): number => {
  if (level === "normal" || level === "blue") return 0;
  if (level === "frequent" || level === "mint") return 1;
  return 2;
};

const cycleTagLevel = (level: SuijiTagLevel): SuijiTagLevel => {
  if (level === "normal" || level === "blue") return "frequent";
  if (level === "frequent" || level === "mint") return "rare";
  return "normal";
};

const getLevelLabel = (level: SuijiTagLevel): string =>
  SUIJI_TAG_LEVELS.find((opt) => opt.id === level)?.label || "自定义";

const DEFAULT_VISIBLE_PER_DAY = 5;

// 收起态展示的草稿首行：去掉标题、引用、列表、任务等 Markdown 标记
const buildComposerPreview = (markdown: string): string => {
  const firstLine = markdown
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  return firstLine
    .replace(/^(?:#{1,6}\s+|>\s*|(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?)/, "")
    .replace(/[*_~`]/g, "")
    .trim();
};

// 编辑态正文：去掉纯话题行与行内话题标记
const extractEditableSuijiBody = (content: string): string =>
  content
    .split(/\r?\n/)
    .filter((l) => !/^(?:#[^\s#]+(?:\s+|$))+$/.test(l.trim()))
    .map(stripInlineSuijiTags)
    .join("\n")
    .trim();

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
    <div className="qj-suiji-sidebar" aria-label="闪念索引与时间线">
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
          <span>全部闪念</span>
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
          <span>含任务</span>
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

      {/* Topics Section with 10-topic budget & inline create */}
      <div className="qj-suiji-side-group">
        <div className="qj-suiji-side-label-row">
          <span className="qj-suiji-side-label">
            <Hash size={11} /> 话题
          </span>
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
              placeholder="输入话题名，回车创建"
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
                      aria-label={`切换话题 ${tag} 的颜色等级`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeTagLevel(tag, cycleTagLevel(level));
                      }}
                    >
                      <Hash size={11} className="qj-suiji-topic-hash" data-tag-color={color} />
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
                        <Hash size={11} className="qj-suiji-topic-hash" data-tag-color={color} />
                      )}
                      <span>{tag}</span>
                    </span>
                    <span className="qj-suiji-count">{count}</span>
                  </button>
                  {onDeleteTag && (
                    <button
                      type="button"
                      className="qj-suiji-tag-remove"
                      title={`从所有闪念与话题列表中移除「${tag}」`}
                      aria-label={`移除话题 ${tag}`}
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
          <p className="qj-suiji-side-empty">暂无话题（最多 {MAX_SUIJI_TAGS} 个）</p>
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
          <div className="qj-timeline-tree" role="tree" aria-label="闪念时间线">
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
          <p className="qj-suiji-side-empty">记录闪念后自动生成时间线</p>
        )}
      </div>
    </div>
  );
}

/**
 * 闪念正文：默认最多 6 行，超出后清晰截断（不加遮罩模糊文字），由底部「展开 / 收起」控制。
 */
function SuijiClampableContent({
  entry,
  readOnly,
  expanded,
  onOverflowChange,
  onToggleTodo,
}: {
  entry: SuijiEntry;
  readOnly: boolean;
  expanded: boolean;
  onOverflowChange: (entryId: string, overflows: boolean) => void;
  onToggleTodo: (entryId: string, todoIdx: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => {
      if (expanded) return;
      setOverflows((prev) => {
        const next = box.scrollHeight > box.clientHeight + 2;
        return prev === next ? prev : next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [entry.content, expanded]);

  useEffect(() => {
    onOverflowChange(entry.id, overflows);
  }, [entry.id, overflows, onOverflowChange]);

  return (
    <div className="qj-suiji-clamp-box">
      <div
        ref={boxRef}
        className={
          "qj-suiji-clamp" + (expanded ? " is-expanded" : " is-collapsed")
        }
      >
        <SuijiMarkdownContent
          entryId={entry.id}
          content={entry.content}
          readOnly={readOnly}
          onToggleTodo={onToggleTodo}
        />
      </div>
    </div>
  );
}

type SuijiShareTarget =
  | { kind: "entry"; entry: SuijiEntry }
  | { kind: "reply"; entry: SuijiEntry; reply: SuijiReply };

export function SuijiPane({
  root,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  query,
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
  onConvertToNote,
  backLabel,
  onBackToOrigin,
}: {
  root: string;
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  query: string;
  filter: SuijiFilterState;
  savedTags?: string[];
  tagLevels?: Record<string, SuijiTagLevel>;
  jumpDateSignal?: { date: string; seq: number } | null;
  deleteTagSignal?: { tag: string; seq: number } | null;
  quickComposerSignal?: {
    seq: number;
    initialText?: string;
    /** 是否顺带打开标签选择（⌘N 只聚焦输入框，不弹标签） */
    openTags?: boolean;
  } | null;
  onChangeFilter: (next: SuijiFilterState) => void;
  onChangeTagLevel?: (tag: string, level: SuijiTagLevel) => void;
  onDaysLoaded: (days: SuijiDayGroup[]) => void;
  onAddSavedTag?: (tag: string) => void;
  onRemoveSavedTag?: (tag: string) => void;
  onActiveDateChange?: (date: string | null) => void;
  onConvertToNote?: (entry: SuijiEntry) => Promise<void>;
  backLabel?: string;
  onBackToOrigin?: () => void;
}) {
  const cacheKey = `${android ? "and" : "mac"}:${root}`;
  const [days, setDays] = useState<SuijiDayGroup[]>(
    () => loadSuijiCachedDays(cacheKey) ?? [],
  );
  const daysRef = useRef(days);
  daysRef.current = days;
  useEffect(() => {
    if (days.length > 0) {
      persistSuijiCachedDays(cacheKey, days);
    }
  }, [cacheKey, days]);
  const [loading, setLoading] = useState(
    () => loadSuijiCachedDays(cacheKey) === null,
  );
  const [error, setError] = useState("");
  const [tagNotice, setTagNotice] = useState("");
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [showComposerFab, setShowComposerFab] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [newTagInput, setNewTagInput] = useState("");
  const [headerCreatingTag, setHeaderCreatingTag] = useState(false);
  const [headerNewTag, setHeaderNewTag] = useState("");
  const [colorPopoverTag, setColorPopoverTag] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [drawerVvStyle, setDrawerVvStyle] = useState<{
    height?: string;
    top?: string;
  }>({});
  useEffect(() => {
    if (!android || !mobileDrawerOpen) {
      setDrawerVvStyle({});
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      setDrawerVvStyle({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`,
      });
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [android, mobileDrawerOpen]);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const editingEntryIdRef = useRef<string | null>(null);
  editingEntryIdRef.current = editingEntryId;
  const [editingContent, setEditingContent] = useState("");
  const [editingTags, setEditingTags] = useState<string[]>([]);

  // 手机端：三点菜单 / 详情页 / 分享图 / 置顶 / 轻提示
  // 哪些闪念正文超过 6 行（由正文组件量出来，决定右下角是否显示详情箭头）
  const [overflowEntryIds, setOverflowEntryIds] = useState<
    Record<string, boolean>
  >({});
  const markEntryOverflow = useCallback((id: string, value: boolean) => {
    setOverflowEntryIds((prev) => {
      if (Boolean(prev[id]) === value) return prev;
      const next = { ...prev };
      if (value) next[id] = true;
      else delete next[id];
      return next;
    });
  }, []);
  const [detailEntryId, setDetailEntryId] = useState<string | null>(null);
  const [detailEditing, setDetailEditing] = useState(false);
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const [detailWidth, setDetailWidth] = useState<"narrow" | "standard" | "wide">(() => {
    try {
      const saved = localStorage.getItem("qingji.suiji.detail-width");
      if (saved === "narrow" || saved === "standard" || saved === "wide") {
        return saved;
      }
    } catch {
      // ignore
    }
    return "standard";
  });
  const handleDetailWidthChange = (next: "narrow" | "standard" | "wide") => {
    setDetailWidth(next);
    try {
      localStorage.setItem("qingji.suiji.detail-width", next);
    } catch {
      // ignore
    }
  };
  const [shareTheme, setShareTheme] = useState<SuijiShareThemeId>("paper");
  const [shareIncludeReplies, setShareIncludeReplies] = useState(true);
  const [shareTarget, setShareTarget] = useState<SuijiShareTarget | null>(null);
  const shareReplyCount =
    shareTarget?.kind === "entry"
      ? (shareTarget.entry.replies?.length ?? 0)
      : 0;
  const [pinnedCollapsed, setPinnedCollapsed] = useState(false);
  const [pinnedColOpen, setPinnedColOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("qingji.suiji.pinned-col.open");
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const [isNarrowWorkspace, setIsNarrowWorkspace] = useState(false);
  const [narrowPinnedOverlay, setNarrowPinnedOverlay] = useState(false);
  const workspaceRef = useRef<HTMLElement>(null);
  const [expandedEntryIds, setExpandedEntryIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [replyingEntryId, setReplyingEntryId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [detailReplyDraft, setDetailReplyDraft] = useState("");
  const [replySaving, setReplySaving] = useState(false);
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null);
  const [editingReplyDraft, setEditingReplyDraft] = useState("");

  useEffect(() => {
    setEditingReplyId(null);
    setEditingReplyDraft("");
  }, [detailEntryId]);

  const toggleEntryExpanded = useCallback((id: string) => {
    setExpandedEntryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleAddReply = useCallback(
    async (entry: SuijiEntry, rawText: string): Promise<boolean> => {
      const clean = rawText.trim();
      if (!clean || replySaving) return false;
      const targetDay = days.find((d) => d.date === entry.date);
      if (!targetDay) return false;
      setReplySaving(true);
      try {
        const newReply: SuijiReply = {
          id: `${entry.id}-r${Date.now()}`,
          timestamp: formatReplyTimestamp(),
          content: clean,
        };
        const updatedEntries = targetDay.entries.map((e) =>
          e.id === entry.id
            ? { ...e, replies: [...(e.replies || []), newReply] }
            : e,
        );
        await saveSuijiDay(android, root, targetDay.date, updatedEntries);
        const nextDays = days.map((d) =>
          d.date === targetDay.date ? { ...d, entries: updatedEntries } : d,
        );
        setDays(nextDays);
        onDaysLoaded(nextDays);
        setError("");
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setReplySaving(false);
      }
    },
    [android, days, onDaysLoaded, replySaving, root],
  );

  const handleDeleteReply = useCallback(
    async (entry: SuijiEntry, replyId: string) => {
      const targetDay = days.find((d) => d.date === entry.date);
      if (!targetDay) return;
      try {
        const updatedEntries = targetDay.entries.map((e) => {
          if (e.id !== entry.id) return e;
          const remaining = (e.replies || []).filter((r) => r.id !== replyId);
          return {
            ...e,
            replies: remaining.length > 0 ? remaining : undefined,
          };
        });
        await saveSuijiDay(android, root, targetDay.date, updatedEntries);
        const nextDays = days.map((d) =>
          d.date === targetDay.date ? { ...d, entries: updatedEntries } : d,
        );
        setDays(nextDays);
        onDaysLoaded(nextDays);
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [android, days, onDaysLoaded, root],
  );

  const handleUpdateReply = useCallback(
    async (
      entry: SuijiEntry,
      replyId: string,
      rawText: string,
    ): Promise<boolean> => {
      const clean = rawText.trim();
      if (!clean || replySaving) return false;
      const targetDay = days.find((d) => d.date === entry.date);
      if (!targetDay) return false;
      setReplySaving(true);
      try {
        const updatedEntries = targetDay.entries.map((e) =>
          e.id === entry.id
            ? {
                ...e,
                replies: (e.replies || []).map((r) =>
                  r.id === replyId ? { ...r, content: clean } : r,
                ),
              }
            : e,
        );
        await saveSuijiDay(android, root, targetDay.date, updatedEntries);
        const nextDays = days.map((d) =>
          d.date === targetDay.date ? { ...d, entries: updatedEntries } : d,
        );
        setDays(nextDays);
        onDaysLoaded(nextDays);
        setError("");
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setReplySaving(false);
      }
    },
    [android, days, onDaysLoaded, replySaving, root],
  );

  const handleToggleReplyPin = useCallback(
    async (entry: SuijiEntry, replyId: string) => {
      const targetDay = days.find((d) => d.date === entry.date);
      if (!targetDay) return;
      try {
        const updatedEntries = targetDay.entries.map((e) => {
          if (e.id !== entry.id) return e;
          return {
            ...e,
            replies: (e.replies || []).map((r) => {
              if (r.id !== replyId) return r;
              return { ...r, pinned: !r.pinned };
            }),
          };
        });
        await saveSuijiDay(android, root, targetDay.date, updatedEntries);
        const nextDays = days.map((d) =>
          d.date === targetDay.date ? { ...d, entries: updatedEntries } : d,
        );
        setDays(nextDays);
        onDaysLoaded(nextDays);
        setError("");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [android, days, onDaysLoaded, root],
  );
  const [shareImage, setShareImage] = useState<{
    /** 长内容可能拆成多张，按顺序展示与保存 */
    urls: string[];
    name: string;
  } | null>(null);
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() =>
    loadSuijiPins(root),
  );
  const [mobileToast, setMobileToast] = useState("");
  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    setMobileToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setMobileToast("");
      toastTimerRef.current = null;
    }, 1900);
  }, []);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    },
    [],
  );

  // 切换笔记库时，置顶记录跟着换
  useEffect(() => {
    setPinnedKeys(loadSuijiPins(root));
  }, [root]);

  // 闪念被删除后清掉失效的置顶记录，避免占满置顶名额
  const loadedRootRef = useRef<string | null>(null);
  useEffect(() => {
    if (loading || loadedRootRef.current !== root) return;
    const valid = new Set<string>();
    for (const day of days) {
      for (const entry of day.entries) valid.add(suijiPinKey(entry));
    }
    setPinnedKeys((prev) => {
      const next = prev.filter((key) => valid.has(key));
      if (next.length === prev.length) return prev;
      saveSuijiPins(root, next);
      return next;
    });
  }, [days, loading, root]);

  // In-canvas timeline state
  const [localActiveDate, setLocalActiveDate] = useState<string | null>(null);
  const localActiveDateRef = useRef<string | null>(null);
  localActiveDateRef.current = localActiveDate;
  const scrollRafRef = useRef<number | null>(null);
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});

  // Batch selection & deletion confirmation states
  const [batchMode, setBatchMode] = useState(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const suppressTapRef = useRef(false);
  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);
  useEffect(() => clearLongPress, [clearLongPress]);
  // 安卓端点击手势：单击进编辑，连续两次点击进详情
  const entryTapTimerRef = useRef<number | null>(null);
  const pendingTapEntryRef = useRef<SuijiEntry | null>(null);
  const clearPendingEntryTap = useCallback(() => {
    if (entryTapTimerRef.current !== null) {
      window.clearTimeout(entryTapTimerRef.current);
      entryTapTimerRef.current = null;
    }
    pendingTapEntryRef.current = null;
  }, []);
  useEffect(() => clearPendingEntryTap, [clearPendingEntryTap]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteDay, setConfirmDeleteDay] = useState<string | null>(null);
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(
    null,
  );
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);

  const composerBoxRef = useRef<HTMLDivElement>(null);
  const composerEditorRef = useRef<SuijiWysiwygHandle>(null);
  const drawerEditorRef = useRef<SuijiWysiwygHandle>(null);
  const quickReplyEditorRef = useRef<SuijiWysiwygHandle>(null);
  const detailReplyEditorRef = useRef<SuijiWysiwygHandle>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // 滚动静默收起输入框所需的运行时状态（全部走 ref，避免滚动期间额外渲染）
  const composerExpandedRef = useRef(composerExpanded);
  composerExpandedRef.current = composerExpanded;
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const composingRef = useRef(false);
  const pendingRevealRef = useRef(false);
  const revealTimerRef = useRef<number | null>(null);
  const scrollCollapseHeightRef = useRef<number | null>(null);

  // Auto-reset single-entry delete confirmation after 3.2s
  useEffect(() => {
    if (!confirmDeleteEntryId) return;
    const timer = window.setTimeout(() => setConfirmDeleteEntryId(null), 3200);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteEntryId]);

  // Escape key: cancel inline edit -> close mobile drawer -> exit batch mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (shareImage) {
        setShareImage(null);
        return;
      }
      if (editingEntryId) {
        setEditingEntryId(null);
        setEditingTags([]);
        return;
      }
      if (mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        return;
      }
      if (batchMode) {
        setBatchMode(false);
        setSelectedIds(new Set());
        setConfirmBatchDelete(false);
        return;
      }
      if (
        composerExpanded &&
        !draft.trim() &&
        draftTags.length === 0 &&
        !newTagInput.trim()
      ) {
        setComposerExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    shareImage,
    editingEntryId,
    mobileDrawerOpen,
    batchMode,
    composerExpanded,
    draft,
    draftTags.length,
    newTagInput,
  ]);

  // 点击输入框外部即收回（捕获阶段监听，避免被卡片/筛选条的 stopPropagation 吞掉）
  useEffect(() => {
    if (android || !composerExpanded) return;
    const onPointerDown = (e: MouseEvent) => {
      const box = composerBoxRef.current;
      const targetEl = e.target as HTMLElement | null;
      if (!box || box.contains(e.target as Node)) return;
      if (
        targetEl?.closest?.(
          ".qj-suiji-capture-fab, .qj-suiji-composer, .qj-suiji-submit-btn, .qj-suiji-drawer",
        )
      ) {
        return;
      }
      if (saving) return;
      const active = document.activeElement as HTMLElement | null;
      if (active && box.contains(active)) active.blur();
      setComposerExpanded(false);
    };
    document.addEventListener("mousedown", onPointerDown, true);
    return () => document.removeEventListener("mousedown", onPointerDown, true);
  }, [android, composerExpanded, saving]);

  useEffect(
    () => () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
      }
    },
    [],
  );

  // 滚动静默收起后补偿 scrollTop，避免上方高度变化导致正在阅读的内容跳动
  useLayoutEffect(() => {
    const prevHeight = scrollCollapseHeightRef.current;
    if (prevHeight == null) return;
    scrollCollapseHeightRef.current = null;
    const box = composerBoxRef.current;
    const container = scrollContainerRef.current;
    if (!box) return;
    if (container) {
      const delta = prevHeight - box.offsetHeight;
      if (delta > 0) container.scrollTop += delta;
    }
    // offsetHeight 已强制按无过渡样式完成布局，可立即恢复过渡
    box.removeAttribute("data-instant");
  }, [composerExpanded]);

  const today = todayDateString();

  const reload = useCallback(async () => {
    // 已有缓存数据时静默后台刷新，不切换 loading 态，避免闪屏跳动
    if (daysRef.current.length === 0) {
      setLoading(true);
    }
    try {
      const loaded = await loadAllSuijiDays(android, root);
      loadedRootRef.current = root;
      persistSuijiCachedDays(`${android ? "and" : "mac"}:${root}`, loaded);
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

  // 云端同步（启动、切回前台、手动同步或防抖后台同步）有新下载/冲突合并时，自动静默刷新闪念列表
  useEffect(() => {
    const onSyncCompleted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ root?: string }>).detail;
      if (detail?.root && detail.root !== root) return;
      void reload();
    };
    window.addEventListener("qingji-sync-completed", onSyncCompleted);
    return () => {
      window.removeEventListener("qingji-sync-completed", onSyncCompleted);
    };
  }, [root, reload]);

  // Close tag color popover on outside click
  useEffect(() => {
    if (!colorPopoverTag) return;
    const onDocClick = () => {
      setColorPopoverTag(null);
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [colorPopoverTag]);

  // 监听闪念工作区宽度：空间不足时自动隐藏左侧钉住栏，释放正文阅读宽度
  useEffect(() => {
    if (android) return;
    const el = workspaceRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const check = () => {
      const narrow = el.clientWidth > 0 && el.clientWidth < 760;
      setIsNarrowWorkspace((prev) => (prev === narrow ? prev : narrow));
      if (!narrow) setNarrowPinnedOverlay(false);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [android]);

  const togglePinnedColumn = useCallback(() => {
    if (isNarrowWorkspace) {
      setNarrowPinnedOverlay((prev) => !prev);
      return;
    }
    setPinnedColOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("qingji.suiji.pinned-col.open", next ? "1" : "0");
      } catch {
        // ignore
      }
      return next;
    });
  }, [isNarrowWorkspace]);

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

  // Scroll to target date when sidebar timeline item is clicked (and exit detail overlay if open)
  useEffect(() => {
    if (!jumpDateSignal?.date) return;
    setDetailEditing(false);
    setDetailMenuOpen(false);
    setDetailEntryId(null);
    const timer = window.setTimeout(() => {
      scrollToDate(jumpDateSignal.date);
    }, 30);
    return () => window.clearTimeout(timer);
  }, [jumpDateSignal, scrollToDate]);

  // 左侧切换话题或筛选条件时，若正在查看闪念/话题详情页，自动退出详情页并回到对应列表顶部
  const prevFilterKeyRef = useRef(
    `${filter.tag ?? ""}|${filter.quick}|${filter.date ?? ""}`,
  );
  useEffect(() => {
    const nextKey = `${filter.tag ?? ""}|${filter.quick}|${filter.date ?? ""}`;
    if (nextKey === prevFilterKeyRef.current) return;
    prevFilterKeyRef.current = nextKey;
    setDetailEditing(false);
    setDetailMenuOpen(false);
    setDetailEntryId(null);
    requestAnimationFrame(() => {
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    });
  }, [filter.tag, filter.quick, filter.date]);

  // Open composer directly when triggered from Calendar quick-entry (记闪念 / 建任务) or ⌘N
  const lastQuickComposerSeq = useRef(quickComposerSignal?.seq ?? 0);
  useEffect(() => {
    if (!quickComposerSignal) return;
    if (quickComposerSignal.seq === lastQuickComposerSeq.current) return;
    lastQuickComposerSeq.current = quickComposerSignal.seq;
    if (quickComposerSignal.initialText) {
      setDraft(quickComposerSignal.initialText);
    }
    if (android) {
      // 手机端点进闪念不自动弹出输入抽屉（右下角已有「+」入口），仅在带初始文本的快捷建任务时弹出
      if (quickComposerSignal.initialText) {
        setTagPickerOpen(true);
        setMobileDrawerOpen(true);
      }
      return;
    }
    setComposerExpanded(true);
    if (quickComposerSignal.openTags !== false) setTagPickerOpen(true);
    requestAnimationFrame(() => composerEditorRef.current?.focus());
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
        const updatedMap = new Map<string, SuijiEntry[]>();
        await Promise.all(
          affectedDays.map(async (day) => {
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
            updatedMap.set(day.date, nextEntries);
          }),
        );
        const updatedDays = days.map((d) => {
          const nextEntries = updatedMap.get(d.date);
          return nextEntries ? { ...d, entries: nextEntries } : d;
        });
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
        `最多支持 ${MAX_SUIJI_TAGS} 个话题（当前已满 ${existingTags.length}/${MAX_SUIJI_TAGS}），请复用已有话题或在左侧移除不用的话题。`,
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
        `最多支持 ${MAX_SUIJI_TAGS} 个话题（当前已满 ${existingTags.length}/${MAX_SUIJI_TAGS}）。`,
      );
      return;
    }
    setTagNotice("");
    onAddSavedTag?.(clean);
    onChangeFilter({ quick: "all", tag: clean, date: null });
    setHeaderNewTag("");
    setHeaderCreatingTag(false);
  };

  const submittingRef = useRef(false);
  const handleSubmit = async () => {
    const liveEditorText =
      (composerEditorRef.current?.getMarkdown() || "").trim() ||
      (drawerEditorRef.current?.getMarkdown() || "").trim();
    const text = (liveEditorText || draft).trim();
    if ((!text && draftTags.length === 0) || saving || submittingRef.current) return;

    const finalContent = composeSuijiContentWithTags(text, draftTags);
    const allEntryTags = extractSuijiTags(finalContent);
    const budget = validateSuijiTagBudget(existingTags, allEntryTags);
    if (!budget.ok) {
      setTagNotice(
        `话题数量超出上限（最多 ${MAX_SUIJI_TAGS} 个，超出：${budget.overflow.join("、")}），请复用已有话题或精简话题。`,
      );
      return;
    }

    submittingRef.current = true;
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
      setDraftTags([]);
      setTagPickerOpen(false);
      setNewTagInput("");
      setComposerExpanded(false);
      setMobileDrawerOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      submittingRef.current = false;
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
      const saveTasks: Promise<void>[] = [];
      const nextDays: SuijiDayGroup[] = [];
      for (const day of days) {
        const hasSelected = day.entries.some((e) => selectedIds.has(e.id));
        if (!hasSelected) {
          nextDays.push(day);
          continue;
        }
        const remaining = day.entries.filter((e) => !selectedIds.has(e.id));
        saveTasks.push(saveSuijiDay(android, root, day.date, remaining));
        if (remaining.length > 0) {
          nextDays.push({ ...day, entries: remaining });
        }
      }
      await Promise.all(saveTasks);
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

  const handleToggleTodoRef = useRef(
    async (_entryId: string, _todoIdx: number) => {},
  );
  handleToggleTodoRef.current = async (entryId: string, todoIdx: number) => {
    const day = days.find((d) => d.entries.some((e) => e.id === entryId));
    const entry = day?.entries.find((e) => e.id === entryId);
    if (!day || !entry) return;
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
  const handleToggleTodo = useCallback((entryId: string, todoIdx: number) => {
    void handleToggleTodoRef.current(entryId, todoIdx);
  }, []);

  const startEditingEntry = (entry: SuijiEntry) => {
    setConfirmDeleteEntryId(null);
    setEditingEntryId(entry.id);
    setEditingContent(extractEditableSuijiBody(entry.content));
    setEditingTags(entry.tags);
  };

  const handleAndroidEntryTap = (entry: SuijiEntry) => {
    const pending = pendingTapEntryRef.current;
    if (pending?.id === entry.id) {
      clearPendingEntryTap();
      openDetail(entry);
      return;
    }
    clearPendingEntryTap();
    pendingTapEntryRef.current = entry;
    entryTapTimerRef.current = window.setTimeout(() => {
      entryTapTimerRef.current = null;
      pendingTapEntryRef.current = null;
    }, 360);
  };

  const handleSaveEdit = async (entry: SuijiEntry): Promise<boolean> => {
    const trimmed = editingContent.trim();
    if (!trimmed) return false;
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
        `最多支持 ${MAX_SUIJI_TAGS} 个话题（超出：${budget.overflow.join("、")}），请精简后再保存。`,
      );
      return false;
    }
    const day = days.find((d) => d.date === entry.date);
    if (!day) return false;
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
    // 保存期间可能已切换到另一条闪念，避免误关新编辑态
    if (editingEntryIdRef.current === entry.id) {
      setEditingEntryId(null);
      setEditingContent("");
      setEditingTags([]);
    }
    return true;
  };

  const handleDeleteEntry = async (entry: SuijiEntry) => {
    const day = days.find((d) => d.date === entry.date);
    if (!day) return;
    const nextEntries = day.entries.filter((e) => e.id !== entry.id);
    await updateDayEntries(entry.date, nextEntries);
  };

  /* ---------------- 手机端：复制 / 分享 / 置顶 / 详情 ---------------- */

  const copyEntry = async (entry: SuijiEntry) => {
    const text = [
      suijiPlainText(entry.content),
      entry.tags.map((tag) => `#${tag}`).join(" "),
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制");
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
        showToast("已复制");
      } catch {
        showToast("复制失败，请长按选择文本");
      }
      area.remove();
    }
  };

  const regenerateShareImage = useCallback(
    (
      target: SuijiShareTarget,
      theme: SuijiShareThemeId,
      includeReplies: boolean,
    ) => {
      try {
        if (target.kind === "reply") {
          const [datePart, timePart] = target.reply.timestamp.trim().split(/\s+/);
          const date = datePart || target.entry.date;
          const time = timePart || target.entry.time;
          const urls = buildSuijiShareImages({
            date,
            time,
            content: target.reply.content,
            quote: target.entry.content,
            tags: [],
            theme,
            includeReplies: false,
          });
          setShareImage({
            urls,
            name: `QNote 碎碎念-${date}-${time.replace(":", "")}.png`,
          });
          return;
        }
        const entry = target.entry;
        const hasReplies = Boolean(entry.replies && entry.replies.length > 0);
        const urls = buildSuijiShareImages({
          date: entry.date,
          time: entry.time,
          content: entry.content,
          tags: entry.tags,
          theme,
          replies: entry.replies,
          includeReplies: hasReplies && includeReplies,
        });
        setShareImage({
          urls,
          name: `QNote 闪念-${entry.date}-${entry.time.replace(":", "")}.png`,
        });
      } catch {
        showToast("分享图生成失败");
      }
    },
    [showToast],
  );

  const openShareImage = (
    entry: SuijiEntry,
    options?: { reply?: SuijiReply; includeReplies?: boolean },
  ) => {
    const target: SuijiShareTarget = options?.reply
      ? { kind: "reply", entry, reply: options.reply }
      : { kind: "entry", entry };
    const include = options?.reply
      ? false
      : (options?.includeReplies ??
        Boolean(entry.replies && entry.replies.length > 0));
    setShareTarget(target);
    setShareIncludeReplies(include);
    regenerateShareImage(target, shareTheme, include);
  };

  const copyShareImage = async () => {
    if (!shareImage || shareImage.urls.length === 0) return;
    try {
      const blob = await (await fetch(shareImage.urls[0])).blob();
      if (
        navigator.clipboard &&
        typeof ClipboardItem !== "undefined" &&
        navigator.clipboard.write
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
        showToast(
          shareImage.urls.length > 1
            ? `已复制第 1 张（共 ${shareImage.urls.length} 张）`
            : "图片已复制到剪贴板",
        );
        return;
      }
    } catch {
      // ignore and fall back
    }
    showToast("当前环境不支持直接复制图片，请点击保存");
  };

  const saveShareImage = async () => {
    if (!shareImage || shareImage.urls.length === 0) return;
    const total = shareImage.urls.length;
    // 长内容拆成多张时按顺序编号，避免保存后互相覆盖
    const nameFor = (idx: number) =>
      total <= 1
        ? shareImage.name
        : shareImage.name.replace(/\.png$/i, `-${idx + 1}.png`);
    const dataUrlToBase64 = (url: string) =>
      url.startsWith("data:") ? url.slice(url.indexOf(",") + 1) : "";
    // 客户端：直接落到系统相册 / 图片文件夹，不再依赖长按或浏览器下载
    if (isTauri()) {
      try {
        for (let idx = 0; idx < total; idx++) {
          const base64 = dataUrlToBase64(shareImage.urls[idx]);
          if (!base64) continue;
          if (android) {
            await invoke("plugin:notes-saf|save_image_to_gallery", {
              data: base64,
              name: nameFor(idx),
            });
          } else {
            await invoke("save_share_image", {
              data: base64,
              name: nameFor(idx),
            });
          }
        }
        const where = android ? "相册" : "「图片/QNote」文件夹";
        showToast(total > 1 ? `已保存 ${total} 张到${where}` : `已保存到${where}`);
      } catch (err) {
        showToast(
          typeof err === "string" && err.trim() ? err : "保存图片失败，请重试",
        );
      }
      return;
    }
    // 浏览器预览环境保持普通下载
    for (let idx = 0; idx < total; idx++) {
      const link = document.createElement("a");
      link.href = shareImage.urls[idx];
      link.download = nameFor(idx);
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
    showToast(total > 1 ? `已开始下载 ${total} 张` : "图片已开始下载");
  };

  const togglePinEntry = (entry: SuijiEntry) => {
    const key = suijiPinKey(entry);
    const pinned = pinnedKeySet.has(key);
    if (!pinned && pinnedKeys.length >= MAX_SUIJI_PINS) {
      showToast(`最多只能置顶 ${MAX_SUIJI_PINS} 条闪念，请先取消一条`);
      return;
    }
    const next = pinned
      ? pinnedKeys.filter((item) => item !== key)
      : [key, ...pinnedKeys];
    setPinnedKeys(next);
    saveSuijiPins(root, next);
    showToast(pinned ? "已取消钉住" : "已钉住，已放到左侧钉住栏");
  };

  const openDetail = (entry: SuijiEntry) => {
    setDetailMenuOpen(false);
    setDetailEditing(false);
    setDetailEntryId(entry.id);
  };

  const closeDetail = () => {
    if (detailEditing) {
      setEditingEntryId(null);
      setEditingContent("");
      setEditingTags([]);
      setDetailEditing(false);
      return;
    }
    setDetailMenuOpen(false);
    setDetailEntryId(null);
  };

  const startDetailEditing = (entry: SuijiEntry) => {
    setDetailMenuOpen(false);
    startEditingEntry(entry);
    setDetailEditing(true);
  };

  const cancelDetailEditing = () => {
    setEditingEntryId(null);
    setEditingContent("");
    setEditingTags([]);
    setDetailEditing(false);
  };

  const saveDetailEditing = async (entry: SuijiEntry) => {
    const ok = await handleSaveEdit(entry);
    if (ok) setDetailEditing(false);
  };

  // 全局 ⌘S / Ctrl+S 监听：macOS 原生菜单栏的「保存 (⌘S)」会向 window 派发 keydown，
  // 不会进入 ProseMirror 的 handleKeyDown，因此必须在这里统一接住并触发保存。
  const saveShortcutRef = useRef<() => void>(() => {});
  saveShortcutRef.current = () => {
    if (detailEditing && detailEntry) {
      void saveDetailEditing(detailEntry);
      return;
    }
    if (editingEntryId) {
      const target = entryLookup.get(editingEntryId);
      if (target) {
        void handleSaveEdit(target);
        return;
      }
    }
    void handleSubmit();
  };

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        !e.shiftKey &&
        (e.key.toLowerCase() === "s" || e.code === "KeyS")
      ) {
        e.preventDefault();
        saveShortcutRef.current();
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, []);

  // 安卓系统返回键 / 侧滑返回：优先关闭详情、分享图、菜单
  useEffect(() => {
    if (!android) return;
    const win = window as unknown as {
      __qnoteSuijiCloseOverlay?: () => boolean;
    };
    win.__qnoteSuijiCloseOverlay = () => {
      if (shareImage) {
        setShareImage(null);
        return true;
      }
      if (detailMenuOpen) {
        setDetailMenuOpen(false);
        return true;
      }
      if (detailEntryId) {
        if (detailEditing) cancelDetailEditing();
        else setDetailEntryId(null);
        return true;
      }
      return false;
    };
    return () => {
      delete win.__qnoteSuijiCloseOverlay;
    };
  }, [android, shareImage, detailMenuOpen, detailEntryId, detailEditing]);

  // 手机端自动完成编辑：轻点编辑区以外即退出并保存
  const finishEditingRef = useRef<() => Promise<void>>(async () => {});
  finishEditingRef.current = async () => {
    const id = editingEntryId;
    if (!id) return;
    if (!editingContent.trim()) {
      setEditingEntryId(null);
      setEditingContent("");
      setEditingTags([]);
      return;
    }
    const day = days.find((d) => d.entries.some((e) => e.id === id));
    const entry = day?.entries.find((e) => e.id === id);
    if (!entry) {
      setEditingEntryId(null);
      setEditingTags([]);
      return;
    }
    const unchanged =
      editingContent.trim() === extractEditableSuijiBody(entry.content) &&
      editingTags.length === entry.tags.length &&
      editingTags.every((t) => entry.tags.includes(t));
    if (unchanged) {
      setEditingEntryId(null);
      setEditingContent("");
      setEditingTags([]);
      return;
    }
    await handleSaveEdit(entry);
  };
  useEffect(() => {
    if (!android || !editingEntryId) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-suiji-editor-id]")) return;
      void finishEditingRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [android, editingEntryId]);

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

  const pinnedKeySet = useMemo(() => new Set(pinnedKeys), [pinnedKeys]);

  const entryLookup = useMemo(() => {
    const map = new Map<string, SuijiEntry>();
    for (const day of days) {
      for (const entry of day.entries) map.set(entry.id, entry);
    }
    return map;
  }, [days]);

  const detailEntry = detailEntryId
    ? entryLookup.get(detailEntryId) || null
    : null;
  const detailPinned = detailEntry
    ? pinnedKeySet.has(suijiPinKey(detailEntry))
    : false;

  const submitDetailReply = useCallback(() => {
    // 与主输入框一致：优先读编辑器实时 Markdown，避免中文输入法/快速回车时状态滞后
    const markdown =
      detailReplyEditorRef.current?.getMarkdown() || detailReplyDraft;
    if (!detailEntry || !markdown.trim()) return;
    void handleAddReply(detailEntry, markdown).then((ok) => {
      if (ok) {
        // 与主输入框一致：显式清空编辑器，避免受控值同步时序影响
        detailReplyEditorRef.current?.clear();
        setDetailReplyDraft("");
      }
    });
  }, [detailEntry, detailReplyDraft, handleAddReply]);

  const submitQuickReply = useCallback(
    async (entry: SuijiEntry) => {
      const markdown = quickReplyEditorRef.current?.getMarkdown() || replyDraft;
      if (!markdown.trim()) return;
      const ok = await handleAddReply(entry, markdown);
      if (ok) {
        quickReplyEditorRef.current?.clear();
        setReplyDraft("");
        setReplyingEntryId(null);
      }
    },
    [handleAddReply, replyDraft],
  );

  // 置顶区：按置顶顺序展示，仍然遵守当前的搜索 / 话题筛选
  const pinnedEntries = useMemo(() => {
    if (filteredDays.length === 0 || pinnedKeys.length === 0) return [];
    const byKey = new Map<string, SuijiEntry>();
    for (const day of filteredDays) {
      for (const entry of day.entries) byKey.set(suijiPinKey(entry), entry);
    }
    return pinnedKeys
      .map((key) => byKey.get(key))
      .filter((entry): entry is SuijiEntry => Boolean(entry));
  }, [filteredDays, pinnedKeys]);

  // 被置顶的闪念保留在原日期位置显示，便于按时间脉络回看
  const displayDays = useMemo(() => filteredDays, [filteredDays]);

  const timelineGroups = useMemo<SuijiDayGroup[]>(() => {
    // 桌面端已钉住条目独立展示在左侧专属列；移动端保留顶部置顶区
    if (batchMode || pinnedEntries.length === 0 || !android) return displayDays;
    return [
      {
        date: PINNED_DAY_KEY,
        fileName: "",
        filePath: "",
        entries: pinnedEntries,
      },
      ...displayDays,
    ];
  }, [batchMode, displayDays, pinnedEntries, android]);

  // Scroll-spy: rAF-throttled, only updates state when active date actually changes
  const handleStreamScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = scrollContainerRef.current;
      if (!container) return;
      const containerTop = container.getBoundingClientRect().top;

      // 右下角「闪念」悬浮入口：滚过首屏才出现
      const nextShowFab = container.scrollTop > 200;
      setShowComposerFab((prev) => (prev === nextShowFab ? prev : nextShowFab));

      // 向下滑动时自动将展开的顶部输入框收起至最小形态，不占阅读空间
      if (
        !android &&
        composerExpandedRef.current &&
        !composingRef.current &&
        !savingRef.current &&
        container.scrollTop > 40
      ) {
        const box = composerBoxRef.current;
        if (box) {
          const active = document.activeElement as HTMLElement | null;
          if (active && box.contains(active)) active.blur();
          scrollCollapseHeightRef.current = box.offsetHeight;
          box.setAttribute("data-instant", "");
          setComposerExpanded(false);
        }
      }

      // 点击悬浮入口后，等平滑滚动到顶再展开输入框，避免中途改变高度打断滚动
      if (pendingRevealRef.current && container.scrollTop <= 4) {
        pendingRevealRef.current = false;
        if (revealTimerRef.current !== null) {
          window.clearTimeout(revealTimerRef.current);
          revealTimerRef.current = null;
        }
        setComposerExpanded(true);
        requestAnimationFrame(() =>
          composerEditorRef.current?.focus({ scrollIntoView: false }),
        );
      }

      const sections =
        container.querySelectorAll<HTMLElement>("[data-suiji-date]");
      if (sections.length === 0) return;
      let current = sections[0].getAttribute("data-suiji-date");
      for (let i = 0; i < sections.length; i++) {
        const sec = sections[i];
        const rect = sec.getBoundingClientRect();
        if (rect.top - containerTop <= 140) {
          current = sec.getAttribute("data-suiji-date");
        } else {
          break;
        }
      }
      if (current && current !== localActiveDateRef.current) {
        localActiveDateRef.current = current;
        setLocalActiveDate(current);
        onActiveDateChange?.(current);
      }
    });
  }, [android, onActiveDateChange]);

  useEffect(
    () => () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
    },
    [],
  );

  const composerTags = useMemo(() => {
    const inline = extractSuijiTags(draft);
    if (draftTags.length === 0 && inline.length === 0) return [];
    return Array.from(new Set([...draftTags, ...inline]));
  }, [draft, draftTags]);

  const distinctTagCountWithDraft = useMemo(() => {
    const set = new Set([...existingTags, ...draftTags]);
    return set.size;
  }, [existingTags, draftTags]);

  // 右下角入口：回顶后展开输入框并聚焦；等滚动到顶再展开，避免改变高度打断滚动
  const handleComposerFabClick = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const reveal = () => {
      setComposerExpanded(true);
      requestAnimationFrame(() =>
        composerEditorRef.current?.focus({ scrollIntoView: false }),
      );
    };
    if (container.scrollTop <= 4) {
      reveal();
      return;
    }
    pendingRevealRef.current = true;
    container.scrollTo({ top: 0, behavior: "smooth" });
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
    }
    revealTimerRef.current = window.setTimeout(() => {
      pendingRevealRef.current = false;
      revealTimerRef.current = null;
    }, 1600);
  };

  const renderComposerContent = (isDrawer: boolean) => {
    const editorHandleRef = isDrawer ? drawerEditorRef : composerEditorRef;
    const expanded = composerExpanded || isDrawer;
    const previewText =
      !isDrawer && !expanded ? buildComposerPreview(draft) : "";

    return (
      <div
        ref={isDrawer ? undefined : composerBoxRef}
        className={
          "qj-suiji-composer " + (expanded ? "expanded" : "collapsed")
        }
        onClick={() => {
          if (!expanded) {
            setComposerExpanded(true);
            requestAnimationFrame(() => editorHandleRef.current?.focus());
          }
        }}
        onBlur={(e) => {
          if (isDrawer || android || saving || submittingRef.current) return;
          const next = e.relatedTarget as HTMLElement | null;
          if (
            next &&
            (composerBoxRef.current?.contains(next) ||
              next.closest?.(".qj-suiji-submit-btn"))
          ) {
            return;
          }
          setComposerExpanded(false);
        }}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
      >
        <div className="qj-suiji-composer-input">
          <SuijiWysiwygEditor
            ref={editorHandleRef}
            value={draft}
            disabled={saving}
            autoFocus={isDrawer}
            minHeight={expanded ? 86 : 42}
            placeholder="记下此刻的想法… 输入 # 标题、> 或 》 引用、- [ ] 任务，所见即所得"
            onFocus={() => setComposerExpanded(true)}
            onChange={(md) => {
              setDraft(md);
              if (tagNotice) setTagNotice("");
            }}
            onSubmit={() => void handleSubmit()}
          />
          {previewText && (
            <div className="qj-suiji-composer-preview" aria-hidden="true">
              <span>{previewText}</span>
            </div>
          )}
        </div>

        {/* Selected + Inline Tags inside Composer (clean badge style, no `#`) */}
        {composerTags.length > 0 && (
          <div
            className="qj-suiji-draft-tags"
            onClick={(e) => e.stopPropagation()}
          >
            {composerTags.map((tag) => {
              const isManual = draftTags.includes(tag);
              const color = resolveSuijiTagColor(getSuijiTagLevel(tagLevels, tag));
              return (
                <span
                  key={tag}
                  className="qj-suiji-tag-pill editable"
                  data-tag-color={color}
                >
                  <Hash size={11} className="qj-suiji-topic-hash" data-tag-color={color} />
                  <span>{tag}</span>
                  {isManual && (
                    <button
                      type="button"
                      aria-label={`移除已选话题 ${tag}`}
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

        {/* Interactive Topic Collection Quick Picker + Footer */}
        <div
          className={"qj-suiji-composer-extra " + (expanded ? "is-open" : "")}
          aria-hidden={!expanded}
        >
          <div className="qj-suiji-composer-extra-inner">
            {tagPickerOpen && (
              <div
                className="qj-suiji-tag-picker"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="qj-suiji-tag-picker-head">
                  <span className="qj-suiji-topic-head-label">
                    <Hash size={11} /> 话题
                  </span>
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
                    const color = resolveSuijiTagColor(
                      getSuijiTagLevel(tagLevels, tag),
                    );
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
                          <Hash
                            size={11}
                            className="qj-suiji-topic-hash"
                            data-tag-color={color}
                          />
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
                          : "+ 新话题，回车添加"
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
                  title="任务清单（或输入 - [ ] / 【】 + 空格）"
                  aria-label="插入任务"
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
                  title={`话题（最多 ${MAX_SUIJI_TAGS} 个）`}
                  aria-label="添加话题"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTagPickerOpen((v) => !v);
                  }}
                >
                  <Hash size={15} />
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
                <span className="qj-suiji-target-file">今日闪念</span>
                <button
                  type="button"
                  className="qj-suiji-submit-btn"
                  disabled={saving}
                  onPointerDown={(e) => {
                    // 阻止 pointerdown/mousedown 触发输入框失焦或折叠，确保点击「记录」一定立即保存
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleSubmit();
                  }}
                >
                  <span>{saving ? "保存中…" : "记录"}</span>
                  <kbd>⌘S</kbd>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const batchToggleButton =
    days.length > 0 ? (
      <button
        type="button"
        className={
          "qj-suiji-batch-toggle qj-hover-reveal-btn " +
          (batchMode ? "active" : "")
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
    ) : null;

  const hasPinnedEntries = !android && !batchMode && pinnedEntries.length > 0;
  const showPinnedColumn =
    hasPinnedEntries &&
    (isNarrowWorkspace ? narrowPinnedOverlay : pinnedColOpen);

  return (
    <main
      ref={workspaceRef}
      className={
        "document qj-suiji-workspace" +
        (showPinnedColumn && !isNarrowWorkspace ? " has-pinned-col" : "")
      }
      data-tauri-drag-region="false"
      data-no-dblzoom
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {showPinnedColumn && (
        <aside
          className={
            "qj-suiji-pinned-col" + (isNarrowWorkspace ? " is-overlay" : "")
          }
          aria-label="已钉住的闪念"
        >
          <div className="qj-suiji-pinned-col-head">
            <span className="qj-suiji-pinned-col-title">
              <Pin size={13} />
              <span>已钉住</span>
            </span>
            <div className="qj-suiji-pinned-col-head-right">
              <span className="qj-suiji-pinned-col-count">
                {pinnedEntries.length}
              </span>
              <button
                type="button"
                className="qj-suiji-pinned-col-close"
                title="隐藏已钉住栏"
                aria-label="隐藏已钉住栏"
                onClick={togglePinnedColumn}
              >
                <ChevronLeft size={14} />
              </button>
            </div>
          </div>
          <div className="qj-suiji-pinned-col-list">
            {pinnedEntries.map((entry) => {
              const snippet = stripInlineSuijiTags(entry.content)
                .replace(/^#{1,6}\s+/gm, "")
                .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, "• ")
                .trim();
              return (
                <div
                  key={suijiPinKey(entry)}
                  className={
                    "qj-suiji-pin-block" +
                    (detailEntryId === entry.id ? " is-active" : "")
                  }
                  role="button"
                  tabIndex={0}
                  onClick={() => setDetailEntryId(entry.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setDetailEntryId(entry.id);
                    }
                  }}
                >
                  <div className="qj-suiji-pin-block-meta">
                    <span>
                      {entry.date.slice(5)} {entry.time}
                    </span>
                    <button
                      type="button"
                      className="qj-suiji-pin-block-unpin"
                      title="取消钉住"
                      aria-label="取消钉住"
                      onClick={(e) => {
                        e.stopPropagation();
                        togglePinEntry(entry);
                      }}
                    >
                      <Pin size={12} />
                    </button>
                  </div>
                  <div className="qj-suiji-pin-block-text">
                    {snippet || "（无正文内容）"}
                  </div>
                  {entry.tags.length > 0 && (
                    <div className="qj-suiji-pin-block-tags">
                      {entry.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="qj-suiji-pin-block-tag">
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      )}
      {/* 闪念正文区不是窗口拖动区：避免双击条目被系统当成双击标题栏而最大化窗口 */}
      <div
        ref={scrollContainerRef}
        className="qj-suiji-scroll"
        onScroll={handleStreamScroll}
        data-no-dblzoom
      >
        <div className="qj-suiji-page-wrap">
          <div className="qj-suiji-header qj-hover-reveal-zone">
            {activeTagSummary ? (
              <div className="qj-suiji-tag-banner">
                <div className="qj-suiji-tag-banner-left">
                  <div className="qj-suiji-tag-banner-title-row">
                    {sidebarCollapsed && onToggleSidebar && (
                      <SidebarExpandButton onClick={onToggleSidebar} />
                    )}
                    <span
                      className="qj-suiji-tag-banner-badge"
                      data-tag-color={resolveSuijiTagColor(
                        getSuijiTagLevel(tagLevels, activeTagSummary.tag),
                      )}
                    >
                      <Hash
                        size={13}
                        className="qj-suiji-topic-hash"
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
                      查看全部闪念
                    </button>
                    {!android && batchToggleButton}
                  </div>
                  <p>
                    共记录 {activeTagSummary.count} 条闪念 ·{" "}
                    {activeTagSummary.spanLabel} ·{" "}
                    {activeTagSummary.latestLabel}
                  </p>
                </div>
                <div className="qj-suiji-tag-banner-stat">
                  <strong>{activeTagSummary.count}</strong>
                  <span>累计记录</span>
                </div>
              </div>
            ) : onBackToOrigin ? (
              <div className="qj-title-row">
                <button
                  type="button"
                  className="qj-origin-back"
                  aria-label={`返回${backLabel || "上一页"}`}
                  title={`返回${backLabel || "上一页"}`}
                  onClick={onBackToOrigin}
                >
                  <ChevronLeft size={14} />
                  <span>{backLabel || "返回"}</span>
                </button>
              </div>
            ) : null}

            {/* Top-right Topic Badge Filter Bar */}
            <div
              className="qj-suiji-tag-pills"
              role="group"
              aria-label="话题筛选"
            >
              {hasPinnedEntries && (
                <button
                  type="button"
                  className={
                    "qj-suiji-filter-pill qj-suiji-pinned-toggle-pill " +
                    (showPinnedColumn ? "active" : "")
                  }
                  title={showPinnedColumn ? "隐藏已钉住栏" : "展开已钉住栏"}
                  aria-label={showPinnedColumn ? "隐藏已钉住栏" : "展开已钉住栏"}
                  aria-pressed={showPinnedColumn}
                  onClick={togglePinnedColumn}
                >
                  <Pin size={11.5} />
                  <span>已钉住</span>
                  <span className="qj-suiji-pill-count">
                    {pinnedEntries.length}
                  </span>
                </button>
              )}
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
                          title={`当前：${getLevelLabel(level)}（点击或右键切换颜色）`}
                          aria-label={`修改话题 ${tag} 的颜色`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setColorPopoverTag((prev) =>
                              prev === tag ? null : tag,
                            );
                          }}
                        >
                          <Hash
                            size={11}
                            className="qj-suiji-topic-hash"
                            data-tag-color={color}
                          />
                        </button>
                      ) : (
                        <Hash
                          size={11}
                          className="qj-suiji-topic-hash"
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
                        aria-label={`选择 ${tag} 的话题颜色`}
                      >
                        <div className="qj-suiji-tag-level-pop-title">
                          话题颜色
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
                              title={opt.desc}
                              onClick={() => {
                                onChangeTagLevel(tag, opt.id);
                                setColorPopoverTag(null);
                              }}
                            >
                              <span
                                className="qj-suiji-tag-dot"
                                data-tag-color={opt.color}
                              />
                              <span>{opt.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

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
                      placeholder="新话题名，回车"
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
                    <span>新话题</span>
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
                {android ? (
                  <>
                    已选 <strong>{selectedIds.size}</strong> 条
                  </>
                ) : (
                  <>
                    已选择 <strong>{selectedIds.size}</strong> 条闪念（可勾选单条或整天）
                  </>
                )}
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
                    清空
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
                    <span>删除</span>
                  </button>
                )}
                {android && (
                  <button
                    type="button"
                    className="qj-suiji-batch-done"
                    onClick={() => {
                      setBatchMode(false);
                      setSelectedIds(new Set());
                      setConfirmBatchDelete(false);
                    }}
                  >
                    完成
                  </button>
                )}
              </div>
            </div>
          )}

          {!android && !batchMode && renderComposerContent(false)}

          {loading ? (
            <p className="search-message">正在读取闪念…</p>
          ) : timelineGroups.length === 0 ? (
            <div className="qj-suiji-empty">
              <Sparkles size={24} />
              <p>
                {days.length === 0
                  ? "还没有闪念。在上方输入框随手记下今天的第一条想法吧。"
                  : "当前筛选条件下没有匹配的闪念。"}
              </p>
            </div>
          ) : (
            <div className="qj-suiji-timeline-layout">
              {/* Right Aggregated Timeline Stream */}
              <div className="qj-suiji-stream qj-suiji-stream-timeline">
                {timelineGroups.map((day, dayIdx) => {
                  const isPinnedGroup = day.date === PINNED_DAY_KEY;
                  const { primary, secondary } = isPinnedGroup
                    ? { primary: "置顶", secondary: "" }
                    : formatSuijiDateHeading(day.date);
                  const [yStr, mStr] = isPinnedGroup
                    ? ["", ""]
                    : day.date.split("-");
                  const ymKey = `${yStr}-${mStr}`;
                  const prevYmKey =
                    dayIdx > 0
                      ? timelineGroups[dayIdx - 1].date.slice(0, 7)
                      : null;
                  const showMonthHeader = !isPinnedGroup && ymKey !== prevYmKey;

                  const daySelectedCount = day.entries.filter((e) =>
                    selectedIds.has(e.id),
                  ).length;
                  const allDaySelected =
                    day.entries.length > 0 &&
                    daySelectedCount === day.entries.length;
                  const isDayExpanded =
                    isPinnedGroup || Boolean(expandedDays[day.date]);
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
                        className={
                          "qj-suiji-day-group qj-suiji-tl-day-card" +
                          (isPinnedGroup ? " is-pinned-group" : "")
                        }
                        data-suiji-date={isPinnedGroup ? undefined : day.date}
                      >
                        <div className="qj-suiji-tl-axis-col" aria-hidden="true">
                          <span
                            className={
                              "qj-suiji-tl-axis-dot " +
                              (!isPinnedGroup && localActiveDate === day.date
                                ? "active"
                                : "")
                            }
                          />
                          <span className="qj-suiji-tl-axis-line" />
                        </div>

                        <div className="qj-suiji-tl-day-main">
                          <div className="qj-suiji-day-head">
                            <div className="qj-suiji-day-title">
                              {batchMode && !isPinnedGroup && (
                                <button
                                  type="button"
                                  className={
                                    "qj-suiji-select-day-btn " +
                                    (allDaySelected ? "checked" : "")
                                  }
                                  aria-label={`全选 ${day.date} 当天闪念`}
                                  onClick={() => toggleSelectDay(day)}
                                >
                                  {allDaySelected ? (
                                    <CheckSquare size={15} />
                                  ) : (
                                    <Square size={15} />
                                  )}
                                </button>
                              )}
                              {isPinnedGroup ? (
                                <button
                                  type="button"
                                  className="qj-suiji-pin-toggle"
                                  aria-expanded={!pinnedCollapsed}
                                  onClick={() =>
                                    setPinnedCollapsed((v) => !v)
                                  }
                                >
                                  <Pin size={13} />
                                  <span>置顶</span>
                                  <span className="qj-suiji-day-entry-count">
                                    {day.entries.length} 条
                                  </span>
                                  {pinnedCollapsed ? (
                                    <ChevronRight size={13} />
                                  ) : (
                                    <ChevronDown size={13} />
                                  )}
                                </button>
                              ) : (
                                <>
                                  <strong>{primary}</strong>
                                  {!android && <span>{secondary}</span>}
                                  <span className="qj-suiji-day-entry-count">
                                    {day.entries.length} 条
                                  </span>
                                </>
                              )}
                              {batchMode && daySelectedCount > 0 && (
                                <span className="qj-suiji-day-sel-count">
                                  已选 {daySelectedCount}/{day.entries.length}
                                </span>
                              )}
                            </div>
                            <div className="qj-suiji-day-right">
                              {!batchMode &&
                                !isPinnedGroup &&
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

                          {(!isPinnedGroup || !pinnedCollapsed) && (
                          <div className="qj-suiji-card-list">
                            {visibleEntries.map((entry) => {
                              const isSelected = selectedIds.has(entry.id);
                              const isPinned = pinnedKeySet.has(
                                suijiPinKey(entry),
                              );
                              const allReplies = entry.replies || [];
                              const isReplyingHere =
                                replyingEntryId === entry.id;
                              const entryTimeLabel = isPinnedGroup
                                ? `${formatSuijiDateHeading(entry.date).primary} ${entry.time}`
                                : android
                                  ? `${entry.date.slice(5)} ${entry.time}`
                                  : entry.time;
                              return (
                                <div
                                  key={entry.id}
                                  className="qj-suiji-axis-entry-row"
                                >
                                  <div
                                    className="qj-suiji-axis-time"
                                    aria-label={`时间 ${entryTimeLabel}`}
                                  >
                                    {android ? (
                                      <>
                                        <span className="qj-suiji-axis-time-dot" />
                                        <span className="qj-suiji-axis-time-label">
                                          {entryTimeLabel}
                                        </span>
                                      </>
                                    ) : (
                                      <>
                                        <span className="qj-suiji-axis-time-label">
                                          {entryTimeLabel}
                                        </span>
                                        <span className="qj-suiji-axis-time-dot" />
                                      </>
                                    )}
                                  </div>
                                  <SwipeDeleteRow
                                    enabled={android && !batchMode}
                                    itemLabel={
                                      entry.content
                                        .replace(/[#*`>\-\n]+/g, " ")
                                        .trim()
                                        .slice(0, 18) || `${entryTimeLabel} 闪念`
                                    }
                                    onConfirmDelete={() =>
                                      handleDeleteEntry(entry)
                                    }
                                    className="qj-suiji-swipe-wrap"
                                  >
                                  <article
                                    className={
                                      "qj-suiji-entry qj-suiji-standalone-card " +
                                      (isPinnedGroup ? "is-pinned-card " : "") +
                                      (batchMode ? "is-selectable " : "") +
                                      (isSelected ? "is-selected" : "")
                                    }
                                    onClick={
                                      batchMode
                                        ? () => {
                                            // 长按刚进入批量模式时，松手产生的 click 不应立刻取消选中
                                            if (suppressTapRef.current) {
                                              suppressTapRef.current = false;
                                              return;
                                            }
                                            toggleSelectEntry(entry.id);
                                          }
                                        : android
                                          ? (e) => {
                                              if (suppressTapRef.current) {
                                                suppressTapRef.current = false;
                                                return;
                                              }
                                              const target =
                                                e.target as HTMLElement | null;
                                              if (
                                                target?.closest(
                                                  "button, a, input, textarea, [contenteditable]",
                                                )
                                              ) {
                                                clearPendingEntryTap();
                                                return;
                                              }
                                              if (editingEntryId === entry.id) {
                                                return;
                                              }
                                              handleAndroidEntryTap(entry);
                                            }
                                          : undefined
                                    }
                                    onTouchStart={
                                      android &&
                                      !batchMode &&
                                      editingEntryId !== entry.id
                                        ? (e) => {
                                            if (e.touches.length !== 1) return;
                                            suppressTapRef.current = false;
                                            const target = e.target as HTMLElement | null;
                                            if (
                                              target?.closest(
                                                "button, a, input, textarea, [contenteditable]",
                                              )
                                            ) {
                                              return;
                                            }
                                            const t = e.touches[0];
                                            longPressOriginRef.current = {
                                              x: t.clientX,
                                              y: t.clientY,
                                            };
                                            if (longPressTimerRef.current) {
                                              clearTimeout(longPressTimerRef.current);
                                            }
                                            longPressTimerRef.current = setTimeout(() => {
                                              longPressTimerRef.current = null;
                                              longPressOriginRef.current = null;
                                              suppressTapRef.current = true;
                                              clearPendingEntryTap();
                                              try {
                                                navigator.vibrate?.(15);
                                              } catch {
                                                /* ignore */
                                              }
                                              setBatchMode(true);
                                              setSelectedIds(new Set([entry.id]));
                                              setConfirmBatchDelete(false);
                                            }, 420);
                                          }
                                        : undefined
                                    }
                                    onTouchMove={
                                      android && !batchMode
                                        ? (e) => {
                                            const origin = longPressOriginRef.current;
                                            if (!origin || e.touches.length !== 1) return;
                                            const t = e.touches[0];
                                            if (
                                              Math.abs(t.clientX - origin.x) > 10 ||
                                              Math.abs(t.clientY - origin.y) > 10
                                            ) {
                                              clearLongPress();
                                            }
                                          }
                                        : undefined
                                    }
                                    onTouchEnd={android ? clearLongPress : undefined}
                                    onTouchCancel={android ? clearLongPress : undefined}
                                    onDoubleClick={
                                      !android
                                        ? (e) => {
                                            // 双击闪念本身只打开详情，不冒泡到外层触发窗口全屏
                                            e.preventDefault();
                                            e.stopPropagation();
                                            if (
                                              batchMode ||
                                              editingEntryId === entry.id
                                            ) {
                                              return;
                                            }
                                            const target = e.target as HTMLElement | null;
                                            if (
                                              target?.closest(
                                                "button, a, input, textarea, [contenteditable]",
                                              )
                                            ) {
                                              return;
                                            }
                                            setDetailEditing(false);
                                            setDetailMenuOpen(false);
                                            setDetailEntryId(entry.id);
                                          }
                                        : undefined
                                    }
                                  >
                                    <div className="qj-suiji-card-main">
                                    {batchMode && (
                                      <button
                                        type="button"
                                        className={
                                          "qj-suiji-entry-checkbox " +
                                          (isSelected ? "checked" : "")
                                        }
                                        aria-label={`选择 ${entry.time} 的闪念`}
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
                                    <div
                                      className={
                                        "qj-suiji-time" +
                                        (!android ? " is-mobile-only" : "")
                                      }
                                    >
                                      <span className="qj-suiji-time-dot" />
                                      <span>{entryTimeLabel}</span>
                                    </div>
                                    <div className="qj-suiji-entry-body">
                                      {editingEntryId === entry.id ? (
                                        <div
                                          className="qj-suiji-inline-edit"
                                          data-suiji-editor-id={entry.id}
                                        >
                                          <SuijiWysiwygEditor
                                            value={editingContent}
                                            autoFocus
                                            minHeight={72}
                                            placeholder="编辑闪念内容（所见即所得）"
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
                                                    <Hash
                                                      size={11}
                                                      className="qj-suiji-topic-hash"
                                                      data-tag-color={color}
                                                    />
                                                  )}
                                                  <span>{tag}</span>
                                                </button>
                                              );
                                            })}
                                          </div>
                                          <div className="qj-suiji-inline-edit-actions">
                                            {android ? (
                                              <>
                                                <span className="qj-suiji-inline-edit-hint">
                                                  轻点空白处完成
                                                </span>
                                                <button
                                                  type="button"
                                                  className={
                                                    confirmDeleteEntryId ===
                                                    entry.id
                                                      ? "danger-confirm"
                                                      : "danger"
                                                  }
                                                  aria-label={
                                                    confirmDeleteEntryId ===
                                                    entry.id
                                                      ? "确认删除闪念"
                                                      : "删除闪念"
                                                  }
                                                  onClick={() => {
                                                    if (
                                                      confirmDeleteEntryId !==
                                                      entry.id
                                                    ) {
                                                      setConfirmDeleteEntryId(
                                                        entry.id,
                                                      );
                                                      return;
                                                    }
                                                    setConfirmDeleteEntryId(null);
                                                    setEditingEntryId(null);
                                                    setEditingTags([]);
                                                    void handleDeleteEntry(entry);
                                                  }}
                                                >
                                                  <Trash2 size={12} />
                                                  <span>
                                                    {confirmDeleteEntryId ===
                                                    entry.id
                                                      ? "确认删除"
                                                      : "删除"}
                                                  </span>
                                                </button>
                                              </>
                                            ) : (
                                              <>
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
                                              </>
                                            )}
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="qj-suiji-entry-main">
                                          <div className="qj-suiji-entry-content-col">
                                            {!batchMode ? (
                                              <SuijiClampableContent
                                                entry={entry}
                                                readOnly={batchMode}
                                                expanded={expandedEntryIds.has(
                                                  entry.id,
                                                )}
                                                onOverflowChange={
                                                  markEntryOverflow
                                                }
                                                onToggleTodo={handleToggleTodo}
                                              />
                                            ) : (
                                              <SuijiMarkdownContent
                                                entryId={entry.id}
                                                content={entry.content}
                                                readOnly={batchMode}
                                                onToggleTodo={handleToggleTodo}
                                              />
                                            )}
                                            {(entry.tags.length > 0 ||
                                              (!batchMode &&
                                                allReplies.length > 0) ||
                                              (!android &&
                                                !batchMode &&
                                                (overflowEntryIds[entry.id] ||
                                                  expandedEntryIds.has(
                                                    entry.id,
                                                  )))) && (
                                              <div
                                                className={
                                                  "qj-suiji-entry-foot" +
                                                  (!android &&
                                                  !(
                                                    overflowEntryIds[entry.id] ||
                                                    expandedEntryIds.has(
                                                      entry.id,
                                                    )
                                                  )
                                                    ? " is-tags-only"
                                                    : "")
                                                }
                                              >
                                                {entry.tags.length > 0 && (
                                                  <div
                                                    className={
                                                      "qj-suiji-entry-tags" +
                                                      (!android
                                                        ? " is-dot-hover"
                                                        : "")
                                                    }
                                                  >
                                                    <div className="qj-suiji-entry-tag-pills">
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
                                                            data-tag-color={
                                                              color
                                                            }
                                                            onClick={(e) => {
                                                              e.stopPropagation();
                                                              if (batchMode)
                                                                return;
                                                              onChangeFilter({
                                                                ...filter,
                                                                tag:
                                                                  filter.tag ===
                                                                  tag
                                                                    ? null
                                                                    : tag,
                                                              });
                                                            }}
                                                          >
                                                            <Hash
                                                              size={10.5}
                                                              className="qj-suiji-topic-hash"
                                                              data-tag-color={
                                                                color
                                                              }
                                                            />
                                                            <span>{tag}</span>
                                                          </button>
                                                        );
                                                      })}
                                                    </div>
                                                  </div>
                                                )}
                                                <div className="qj-suiji-entry-foot-actions">
                                                  {!batchMode &&
                                                    allReplies.length > 0 && (
                                                      <button
                                                        type="button"
                                                        className="qj-suiji-reply-badge"
                                                        title={`查看 ${allReplies.length} 条碎碎念`}
                                                        aria-label={`查看 ${allReplies.length} 条碎碎念`}
                                                        onClick={(e) => {
                                                          e.stopPropagation();
                                                          setDetailEditing(false);
                                                          setDetailMenuOpen(false);
                                                          setDetailEntryId(
                                                            entry.id,
                                                          );
                                                        }}
                                                      >
                                                        <MessageCircle size={12} />
                                                        <span>
                                                          {allReplies.length}
                                                        </span>
                                                      </button>
                                                    )}
                                                  {!android &&
                                                    (overflowEntryIds[
                                                      entry.id
                                                    ] ||
                                                      expandedEntryIds.has(
                                                        entry.id,
                                                      )) && (
                                                      <button
                                                        type="button"
                                                        className="qj-suiji-expand-btn"
                                                        title={
                                                          expandedEntryIds.has(
                                                            entry.id,
                                                          )
                                                            ? "收起"
                                                            : "展开"
                                                        }
                                                        aria-label={
                                                          expandedEntryIds.has(
                                                            entry.id,
                                                          )
                                                            ? "收起闪念"
                                                            : "展开闪念"
                                                        }
                                                        aria-expanded={expandedEntryIds.has(
                                                          entry.id,
                                                        )}
                                                        onClick={(e) => {
                                                          e.stopPropagation();
                                                          toggleEntryExpanded(
                                                            entry.id,
                                                          );
                                                        }}
                                                      >
                                                        {expandedEntryIds.has(
                                                          entry.id,
                                                        ) ? (
                                                          <ChevronUp
                                                            size={14}
                                                          />
                                                        ) : (
                                                          <ChevronDown
                                                            size={14}
                                                          />
                                                        )}
                                                      </button>
                                                    )}
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                          {!batchMode && !android && (
                                            <div className="qj-suiji-entry-actions">
                                              <button
                                                type="button"
                                                title="补一句碎碎念"
                                                onClick={() => {
                                                  setReplyingEntryId((prev) =>
                                                    prev === entry.id
                                                      ? null
                                                      : entry.id,
                                                  );
                                                  setReplyDraft("");
                                                }}
                                              >
                                                <MessageCircle size={12} />
                                                <span>碎碎念</span>
                                              </button>
                                              <button
                                                type="button"
                                                className={
                                                  isPinned ? "is-pinned" : ""
                                                }
                                                title={
                                                  isPinned
                                                    ? "取消置顶"
                                                    : `置顶（最多 ${MAX_SUIJI_PINS} 条）`
                                                }
                                                onClick={() =>
                                                  togglePinEntry(entry)
                                                }
                                              >
                                                <Pin
                                                  size={12}
                                                  fill={
                                                    isPinned
                                                      ? "currentColor"
                                                      : "none"
                                                  }
                                                />
                                                <span>
                                                  {isPinned
                                                    ? "取消置顶"
                                                    : "置顶"}
                                                </span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  startEditingEntry(entry)
                                                }
                                              >
                                                <Pencil size={12} />
                                                <span>编辑</span>
                                              </button>
                                              <button
                                                type="button"
                                                title="分享这条闪念"
                                                aria-label="分享这条闪念"
                                                onClick={() =>
                                                  openShareImage(entry, {
                                                    includeReplies: false,
                                                  })
                                                }
                                              >
                                                <Share2 size={12} />
                                                <span>分享</span>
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
                                                className={
                                                  confirmDeleteEntryId ===
                                                  entry.id
                                                    ? "danger-confirm"
                                                    : "danger"
                                                }
                                                aria-label={
                                                  confirmDeleteEntryId ===
                                                  entry.id
                                                    ? "确认删除闪念"
                                                    : "删除闪念"
                                                }
                                                onClick={() => {
                                                  if (
                                                    confirmDeleteEntryId !==
                                                    entry.id
                                                  ) {
                                                    setConfirmDeleteEntryId(
                                                      entry.id,
                                                    );
                                                    return;
                                                  }
                                                  setConfirmDeleteEntryId(null);
                                                  void handleDeleteEntry(entry);
                                                }}
                                              >
                                                <Trash2 size={12} />
                                                {confirmDeleteEntryId ===
                                                  entry.id && (
                                                  <span>确认删除</span>
                                                )}
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                    </div>

                                    {/* 列表页不平铺碎碎念正文（由角标进详情查看），仅在点击「碎碎念」按钮时展开快速录入框 */}
                                    {!android && !batchMode && isReplyingHere && (
                                      <div
                                        className="qj-suiji-replies-zone"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        <form
                                          className="qj-suiji-reply-form"
                                          onSubmit={(e) => {
                                            e.preventDefault();
                                            void submitQuickReply(entry);
                                          }}
                                        >
                                          <div className="qj-suiji-reply-editor">
                                            <SuijiWysiwygEditor
                                              ref={quickReplyEditorRef}
                                              value={replyDraft}
                                              autoFocus
                                              minHeight={72}
                                              placeholder="补一句碎碎念… 回车发送，Shift+回车换行"
                                              disabled={replySaving}
                                              submitOnEnter
                                              onEscape={() => {
                                                setReplyingEntryId(null);
                                                setReplyDraft("");
                                              }}
                                              onChange={setReplyDraft}
                                              onSubmit={() => {
                                                void submitQuickReply(entry);
                                              }}
                                            />
                                          </div>
                                          <button
                                            type="submit"
                                            disabled={
                                              !replyDraft.trim() || replySaving
                                            }
                                            aria-label="发送碎碎念"
                                          >
                                            <Send size={13} />
                                          </button>
                                        </form>
                                      </div>
                                    )}
                                  </article>
                                  </SwipeDeleteRow>
                                </div>
                              );
                            })}
                          </div>
                          )}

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
                                展开当天其余 {hiddenCount} 条闪念
                              </button>
                            )}
                            {isDayExpanded &&
                              !isPinnedGroup &&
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
                                  收起当天闪念
                                </button>
                              )}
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

      {/* Desktop 右下角入口：回到顶部并展开闪念输入框 */}
      {!android && !batchMode && (
        <div className="qj-scroll-nav qj-suiji-capture-nav">
          <button
            type="button"
            className={
              "qj-back-to-top qj-suiji-capture-fab" +
              (showComposerFab ? " is-visible" : "")
            }
            title="回到顶部记一条"
            aria-label="回到顶部并展开闪念输入框"
            aria-hidden={!showComposerFab}
            tabIndex={showComposerFab ? 0 : -1}
            onClick={handleComposerFabClick}
          >
            <Sparkles size={17} />
          </button>
        </div>
      )}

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
              aria-label="快速记一条闪念"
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
              style={android ? drawerVvStyle : undefined}
              onClick={() => setMobileDrawerOpen(false)}
            >
              <div
                className="qj-suiji-drawer"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="qj-suiji-drawer-head">
                  <span>
                    {filter.tag ? `记一条 · ${filter.tag}` : "记一条闪念"}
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

      {/* 手机端：闪念详情（整页） */}
      {detailEntry && (
        <section
          className={
            "qj-suiji-detail" + (detailEditing ? " is-editing" : "")
          }
          role="dialog"
          aria-modal="true"
          aria-label="闪念详情"
          data-suiji-editor-id={detailEditing ? detailEntry.id : undefined}
        >
          <header className="qj-suiji-detail-bar">
            <button
              type="button"
              className="qj-suiji-detail-back"
              aria-label={detailEditing ? "取消编辑" : "返回闪念列表"}
              onClick={closeDetail}
            >
              <ChevronLeft size={18} />
              {!android && <span>{detailEditing ? "取消" : "返回闪念"}</span>}
            </button>
            <span className="qj-suiji-detail-title">
              {detailEditing ? "编辑闪念" : "闪念详情"}
            </span>
            <div className="qj-suiji-detail-actions">
              {detailEditing ? (
                <>
                  <button
                    type="button"
                    className="qj-suiji-detail-text-btn"
                    onClick={cancelDetailEditing}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="qj-suiji-detail-text-btn primary"
                    onClick={() => void saveDetailEditing(detailEntry)}
                  >
                    保存
                  </button>
                </>
              ) : (
                <>
                  {!android && (
                    <div
                      className="qj-suiji-detail-width-switch"
                      role="group"
                      aria-label="页面宽度"
                    >
                      {(
                        [
                          ["narrow", "窄"],
                          ["standard", "标准"],
                          ["wide", "宽"],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className={detailWidth === mode ? "active" : ""}
                          onClick={() => handleDetailWidthChange(mode)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="qj-suiji-detail-icon-btn"
                    title="生成分享图"
                    aria-label="生成分享图"
                    onClick={() =>
                      openShareImage(detailEntry, { includeReplies: true })
                    }
                  >
                    <Share2 size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-suiji-detail-icon-btn" +
                      (detailPinned ? " is-active" : "")
                    }
                    title={detailPinned ? "取消置顶" : "置顶这条闪念"}
                    aria-label={detailPinned ? "取消置顶" : "置顶这条闪念"}
                    onClick={() => togglePinEntry(detailEntry)}
                  >
                    <Pin
                      size={17}
                      fill={detailPinned ? "currentColor" : "none"}
                    />
                  </button>
                  <button
                    type="button"
                    className="qj-suiji-detail-icon-btn"
                    title="更多操作"
                    aria-label="更多操作"
                    onClick={() => setDetailMenuOpen((open) => !open)}
                  >
                    <MoreHorizontal size={19} />
                  </button>
                </>
              )}
            </div>
          </header>

          <div className="qj-suiji-detail-scroll">
            <div
              className={`qj-suiji-detail-stage is-width-${detailWidth}`}
            >
              {detailEditing ? (
                <div className="qj-suiji-detail-edit">
                  <div className="qj-suiji-detail-edit-label">闪念内容</div>
                  <SuijiWysiwygEditor
                    value={editingContent}
                    autoFocus
                    minHeight={220}
                    toolbar
                    placeholder="编辑闪念内容（所见即所得，支持标题、列表、提示块、折叠块、表格、公式等全部格式）"
                    onChange={setEditingContent}
                    onSubmit={() => void saveDetailEditing(detailEntry)}
                  />
                  <div className="qj-suiji-tag-picker-chips">
                    {existingTags.map((tag) => {
                      const active = editingTags.includes(tag);
                      const color = resolveSuijiTagColor(
                        getSuijiTagLevel(tagLevels, tag),
                      );
                      return (
                        <button
                          key={tag}
                          type="button"
                          data-tag-color={color}
                          className={
                            "qj-suiji-picker-chip " + (active ? "active" : "")
                          }
                          onClick={() =>
                            setEditingTags((prev) =>
                              prev.includes(tag)
                                ? prev.filter((item) => item !== tag)
                                : [...prev, tag],
                            )
                          }
                        >
                          {active ? (
                            <Check size={11} />
                          ) : (
                            <Hash
                              size={11}
                              className="qj-suiji-topic-hash"
                              data-tag-color={color}
                            />
                          )}
                          <span>{tag}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="qj-suiji-detail-timeline">
                  {/* 主闪念节点（左侧挂时间轴，含日期+时间） */}
                  <div className="qj-suiji-detail-tl-row is-root">
                    <div className="qj-suiji-detail-tl-axis">
                      <div className="qj-suiji-detail-tl-stamp">
                        <span className="qj-suiji-detail-tl-date">
                          {detailEntry.date}
                        </span>
                        <span className="qj-suiji-detail-tl-time">
                          {detailEntry.time}
                        </span>
                      </div>
                      <span className="qj-suiji-detail-tl-dot is-root" />
                      <span className="qj-suiji-detail-tl-line" />
                    </div>
                    <article
                      className="qj-suiji-detail-card"
                      title="双击编辑闪念"
                      onDoubleClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const target = e.target as HTMLElement | null;
                        if (
                          target?.closest(
                            "button, a, input, textarea, [contenteditable]",
                          )
                        ) {
                          return;
                        }
                        startDetailEditing(detailEntry);
                      }}
                    >
                      {android && (
                        <div className="qj-suiji-detail-mobile-meta">
                          <span className="qj-suiji-detail-mobile-date">
                            {formatSuijiDateHeading(detailEntry.date).primary} ·{" "}
                            {detailEntry.time}
                          </span>
                          {detailPinned && (
                            <span className="qj-suiji-detail-mobile-pin">
                              <Pin size={10} fill="currentColor" />
                              置顶
                            </span>
                          )}
                        </div>
                      )}
                      <div className="qj-suiji-detail-body">
                        <SuijiMarkdownContent
                          entryId={detailEntry.id}
                          content={detailEntry.content}
                          readOnly={false}
                          onToggleTodo={handleToggleTodo}
                        />
                      </div>
                      {detailEntry.tags.length > 0 && (
                        <div className="qj-suiji-detail-tags">
                          {detailEntry.tags.map((tag) => {
                            const color = resolveSuijiTagColor(
                              getSuijiTagLevel(tagLevels, tag),
                            );
                            return (
                              <span
                                key={tag}
                                className="qj-suiji-tag-pill"
                                data-tag-color={color}
                              >
                                <Hash
                                  size={10.5}
                                  className="qj-suiji-topic-hash"
                                  data-tag-color={color}
                                />
                                <span>{tag}</span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  </div>

                  {/* 碎碎念节点（与闪念正文同一套 Markdown 编辑器/渲染，不挂标签，沿同一条左侧时间轴向下延伸） */}
                  <section
                    className="qj-suiji-detail-replies"
                    aria-label="碎碎念列表"
                  >
                    {android &&
                      detailEntry.replies &&
                      detailEntry.replies.length > 0 && (
                        <div className="qj-suiji-detail-replies-head">
                          <span className="qj-suiji-detail-replies-title">
                            碎碎念
                          </span>
                          <span className="qj-suiji-detail-replies-count">
                            {detailEntry.replies.length}
                          </span>
                        </div>
                      )}
                    {detailEntry.replies && detailEntry.replies.length > 0 ? (
                      [...detailEntry.replies]
                        .sort(
                          (a, b) =>
                            Number(Boolean(b.pinned)) -
                            Number(Boolean(a.pinned)),
                        )
                        .map((reply, rIdx, orderedReplies) => {
                        const isLast = rIdx === orderedReplies.length - 1;
                        const [rDate, rTime] = reply.timestamp.trim().split(/\s+/);
                        // 与上一条（首条则与主闪念）同一天时只留时间，避免日期整列重复
                        const prevStamp =
                          rIdx > 0 ? orderedReplies[rIdx - 1]?.timestamp : undefined;
                        const prevDate = (
                          prevStamp ?? `${detailEntry.date} ${detailEntry.time}`
                        )
                          .trim()
                          .split(/\s+/)[0];
                        const showReplyDate = !!rDate && rDate !== prevDate;
                        const replyText = reply.content.replace(/^补记[:：]\s*/, "");
                        const isEditingThis = editingReplyId === reply.id;
                        return (
                          <div
                            key={reply.id}
                            className="qj-suiji-detail-tl-row is-reply"
                          >
                            <div
                              className={
                                "qj-suiji-detail-tl-axis" +
                                (showReplyDate ? " is-dated" : "")
                              }
                            >
                              <div
                                className={
                                  "qj-suiji-detail-tl-stamp" +
                                  (showReplyDate ? "" : " is-time-only")
                                }
                              >
                                {showReplyDate && (
                                  <span className="qj-suiji-detail-tl-date">
                                    {android && rDate
                                      ? formatSuijiDateHeading(rDate).primary
                                      : rDate}
                                  </span>
                                )}
                                <span className="qj-suiji-detail-tl-time">
                                  {rTime || formatReplyDisplayTime(reply.timestamp, today)}
                                </span>
                              </div>
                              <span className="qj-suiji-detail-tl-dot" />
                              {!isLast && (
                                <span className="qj-suiji-detail-tl-line" />
                              )}
                            </div>
                            <div
                              className={
                                "qj-suiji-detail-reply-item" +
                                (reply.pinned ? " is-pinned" : "") +
                                (isEditingThis ? " is-editing" : "")
                              }
                            >
                              {isEditingThis ? (
                                <div
                                  className="qj-suiji-reply-edit"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <SuijiWysiwygEditor
                                    value={editingReplyDraft}
                                    autoFocus
                                    minHeight={android ? 56 : 72}
                                    placeholder="编辑这条碎碎念…"
                                    disabled={replySaving}
                                    onChange={setEditingReplyDraft}
                                  />
                                  <div className="qj-suiji-reply-edit-actions">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingReplyId(null);
                                        setEditingReplyDraft("");
                                      }}
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      className="primary"
                                      disabled={
                                        !editingReplyDraft.trim() || replySaving
                                      }
                                      onClick={() => {
                                        void handleUpdateReply(
                                          detailEntry,
                                          reply.id,
                                          editingReplyDraft,
                                        ).then((ok) => {
                                          if (ok) {
                                            setEditingReplyId(null);
                                            setEditingReplyDraft("");
                                          }
                                        });
                                      }}
                                    >
                                      保存
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="qj-suiji-reply-text">
                                    <SuijiMarkdownContent
                                      entryId={`${detailEntry.id}-r-${reply.id}`}
                                      content={replyText}
                                      readOnly
                                      variant="reply"
                                      stripTags={false}
                                    />
                                  </div>
                                  <div className="qj-suiji-reply-actions">
                                    <button
                                      type="button"
                                      className={reply.pinned ? "is-pinned" : ""}
                                      aria-label={
                                        reply.pinned ? "取消置顶" : "置顶这条碎碎念"
                                      }
                                      title={
                                        reply.pinned ? "取消置顶" : "置顶这条碎碎念"
                                      }
                                      onClick={() =>
                                        void handleToggleReplyPin(
                                          detailEntry,
                                          reply.id,
                                        )
                                      }
                                    >
                                      <Pin
                                        size={13}
                                        fill={
                                          reply.pinned ? "currentColor" : "none"
                                        }
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="编辑这条碎碎念"
                                      title="编辑"
                                      onClick={() => {
                                        setEditingReplyId(reply.id);
                                        setEditingReplyDraft(replyText);
                                      }}
                                    >
                                      <Pencil size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="分享这条碎碎念"
                                      title="分享"
                                      onClick={() =>
                                        openShareImage(detailEntry, { reply })
                                      }
                                    >
                                      <Share2 size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      className="danger"
                                      aria-label="删除这条碎碎念"
                                      title="删除"
                                      onClick={() =>
                                        void handleDeleteReply(
                                          detailEntry,
                                          reply.id,
                                        )
                                      }
                                    >
                                      <X size={13} />
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="qj-suiji-detail-tl-row is-empty">
                        <div className="qj-suiji-detail-tl-axis">
                          <span className="qj-suiji-detail-tl-time" />
                          <span className="qj-suiji-detail-tl-dot is-muted" />
                        </div>
                        <p className="qj-suiji-detail-replies-empty">
                          还没有后续碎碎念，随时在下方补一句想法。
                        </p>
                      </div>
                    )}
                  </section>
                </div>
              )}
            </div>
          </div>

          {!detailEditing && (
            <form
              className="qj-suiji-detail-composer"
              onSubmit={(e) => {
                e.preventDefault();
                submitDetailReply();
              }}
            >
              <div className="qj-suiji-reply-editor">
                <SuijiWysiwygEditor
                  ref={detailReplyEditorRef}
                  value={detailReplyDraft}
                  minHeight={android ? 44 : 72}
                  placeholder={
                    android
                      ? "补一句碎碎念…"
                      : "补一句碎碎念… 回车发送，Shift+回车换行"
                  }
                  disabled={replySaving}
                  submitOnEnter={!android}
                  onChange={setDetailReplyDraft}
                  onSubmit={submitDetailReply}
                />
              </div>
              <button
                type="submit"
                disabled={!detailReplyDraft.trim() || replySaving}
              >
                <Send size={14} />
                <span>发送</span>
              </button>
            </form>
          )}

          {detailMenuOpen && !detailEditing && (
            <div
              className="qj-suiji-detail-menu-backdrop"
              onClick={() => setDetailMenuOpen(false)}
            >
              <div
                className="qj-suiji-detail-menu"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => startDetailEditing(detailEntry)}
                >
                  <Pencil size={16} />
                  <span>编辑详情</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDetailMenuOpen(false);
                    void copyEntry(detailEntry);
                  }}
                >
                  <Copy size={16} />
                  <span>复制</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDetailMenuOpen(false);
                    openShareImage(detailEntry, { includeReplies: true });
                  }}
                >
                  <Share2 size={16} />
                  <span>分享</span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 分享图预览：桌面端右侧滑出 现代风格 Inspector 抽屉（无全屏遮罩），移动端保持居中弹窗 */}
      {shareImage &&
        (android ? (
          <div
            className="qj-suiji-share-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="分享图"
            onClick={() => setShareImage(null)}
          >
            <div
              className="qj-suiji-share"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="qj-suiji-share-head">
                <strong>
                  {shareTarget?.kind === "reply"
                    ? "分享碎碎念卡片"
                    : "分享闪念卡片"}
                </strong>
                <button
                  type="button"
                  aria-label="关闭分享图"
                  onClick={() => setShareImage(null)}
                >
                  <X size={17} />
                </button>
              </div>
              <div className="qj-suiji-share-controls">
                <div
                  className="qj-suiji-share-themes"
                  role="group"
                  aria-label="卡片风格"
                >
                  {SUIJI_SHARE_THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={
                        "qj-suiji-share-theme-btn" +
                        (shareTheme === t.id ? " active" : "")
                      }
                      onClick={() => {
                        setShareTheme(t.id);
                        if (shareTarget) {
                          regenerateShareImage(
                            shareTarget,
                            t.id,
                            shareIncludeReplies,
                          );
                        }
                      }}
                    >
                      <span
                        className="qj-suiji-share-theme-dot"
                        style={{ background: t.swatch }}
                      />
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>
                {shareReplyCount > 0 && (
                  <label className="qj-suiji-share-replies-toggle">
                    <input
                      type="checkbox"
                      checked={shareIncludeReplies}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setShareIncludeReplies(checked);
                        if (shareTarget) {
                          regenerateShareImage(
                            shareTarget,
                            shareTheme,
                            checked,
                          );
                        }
                      }}
                    />
                    <span>带上碎碎念（{shareReplyCount}）</span>
                  </label>
                )}
              </div>
              <div className="qj-suiji-share-canvas">
                {shareImage.urls.map((url, idx) => (
                  <img
                    key={idx}
                    src={url}
                    alt={
                      shareImage.urls.length > 1
                        ? `闪念分享图 ${idx + 1}`
                        : "闪念分享图"
                    }
                  />
                ))}
              </div>
              <p className="qj-suiji-share-hint">
                {shareImage.urls.length > 1
                  ? `内容较长，已生成 ${shareImage.urls.length} 张长图，按顺序保存`
                  : "点「保存图片」直接存入相册"}
              </p>
              <div className="qj-suiji-share-actions">
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setShareImage(null)}
                >
                  关闭
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void saveShareImage()}
                >
                  保存图片
                </button>
              </div>
            </div>
          </div>
        ) : (
          <aside
            className="qj-suiji-share-drawer"
            role="complementary"
            aria-label="分享闪念卡片预览"
          >
            <div className="qj-suiji-share-head">
              <strong>
                {shareTarget?.kind === "reply"
                  ? "分享碎碎念卡片"
                  : "分享闪念卡片"}
              </strong>
              <button
                type="button"
                aria-label="关闭分享面板"
                title="关闭（Esc）"
                onClick={() => setShareImage(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="qj-suiji-share-controls">
              <div
                className="qj-suiji-share-themes"
                role="group"
                aria-label="卡片风格"
              >
                {SUIJI_SHARE_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={
                      "qj-suiji-share-theme-btn" +
                      (shareTheme === t.id ? " active" : "")
                    }
                    onClick={() => {
                      setShareTheme(t.id);
                      if (shareTarget) {
                        regenerateShareImage(
                          shareTarget,
                          t.id,
                          shareIncludeReplies,
                        );
                      }
                    }}
                  >
                    <span
                      className="qj-suiji-share-theme-dot"
                      style={{ background: t.swatch }}
                    />
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>
              {shareReplyCount > 0 && (
                <label className="qj-suiji-share-replies-toggle">
                  <input
                    type="checkbox"
                    checked={shareIncludeReplies}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setShareIncludeReplies(checked);
                      if (shareTarget) {
                        regenerateShareImage(shareTarget, shareTheme, checked);
                      }
                    }}
                  />
                  <span>带上碎碎念（{shareReplyCount}）</span>
                </label>
              )}
            </div>
            <div className="qj-suiji-share-canvas">
              {shareImage.urls.map((url, idx) => (
                <img
                  key={idx}
                  src={url}
                  alt={
                    shareImage.urls.length > 1
                      ? `闪念分享图 ${idx + 1}`
                      : "闪念分享图"
                  }
                />
              ))}
            </div>
            <div className="qj-suiji-share-actions">
              <button
                type="button"
                className="ghost"
                onClick={() => void copyShareImage()}
              >
                复制图片
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => void saveShareImage()}
              >
                保存图片
              </button>
            </div>
          </aside>
        ))}

      {mobileToast && (
        <div className="qj-suiji-toast" role="status">
          {mobileToast}
        </div>
      )}
    </main>
  );
}
