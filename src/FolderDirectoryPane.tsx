import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownAZ,
  ArrowDownUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Columns2,
  CornerDownLeft,
  FileDown,
  FilePlus2,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  ListTree,
  Loader2,
  MessageSquare,
  Pencil,
  Pin,
  Search,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  buildDirectoryMarkdown,
  compareNaturalNames,
  isDialogPath,
  sortDirectoryNotes,
  type DirectoryEntry,
  type QAItem,
} from "./folderDirectory";
import {
  getCachedDirectoryEntry,
  getCachedNotePlainText,
  loadDirectoryEntry,
  readPinnedNotePaths,
  writePinnedNotePaths,
} from "./folderDirectoryCache";
import { isDirectoryNote } from "./folderDirectoryNote";
import { loadRecitationProgress } from "./recitation";
import { isClipNotePath } from "./clipLinks";
import { trashCopy } from "./platformTerms";
import { listDirectory, listNotes, readNote } from "./storage";
import { extractPlainText, matchPlainText } from "./fullTextSearch";
import type { FullTextMatch } from "./fullTextSearch";
import type { FavoriteEntry } from "./tags";
import { isAttachmentNote, type Note } from "./types";
import { AdaptiveFixedMenu } from "./components/AdaptiveFixedMenu";
import { SidebarExpandButton } from "./components/SidebarExpandButton";
import { toggleZoomOnDoubleClick } from "./windowZoom";

type Props = {
  root: string;
  folder: string;
  folders: string[];
  notes: Note[];
  android: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenFolder: (folderPath: string) => void;
  onOpenNote: (note: Note, targetHeading?: string) => void;
  onOpenInRightPane?: (note: Note) => void;
  onExportDirectory: (markdown: string) => Promise<string>;
  onStartRecitation: (items: QAItem[], startIndex?: number) => void;
  /** 在当前文件夹里新建笔记 / 对话，普通文件夹同样可用 */
  onCreateNote?: (kind: "normal" | "qa") => void;
  favorites?: FavoriteEntry[];
  onToggleFavorite?: (note: Note) => void;
  refreshTick?: number;
  /** 右键菜单回调：全部可选，缺省则不渲染对应菜单项（与现有 onCreateNote 的模式一致） */
  onRequestRenameNote?: (note: Note) => void;
  onRequestRenameFolder?: (folderPath: string) => void;
  onRequestTrashNote?: (note: Note) => void;
  onRequestTrashFolder?: (folderPath: string) => void;
  onRequestCreateFolder?: (parentFolder: string) => void;
  /** 移动单篇 / 单个文件夹到指定目标文件夹 */
  onRequestMove?: (
    target: { kind: "note"; note: Note } | { kind: "folder"; path: string },
  ) => void;
  /** 批量操作：移动 / 打标签 / 导出 / 删除。缺省则不渲染批量工具条。 */
  onBatchMove?: (notes: Note[]) => void;
  onBatchTag?: (notes: Note[], anchor: { x: number; y: number }) => void;
  onBatchExport?: (notes: Note[]) => void;
  onBatchTrash?: (notes: Note[]) => void;
  /** 全库文件夹路径（移动目标用），缺省时移动入口不渲染 */
  allFolders?: string[];
};

const MAX_BATCH_EXPAND = 8;
const SUMMARY_CONCURRENCY = 4;
const AUTO_ADVANCE_COOLDOWN_MS = 800;
const AUTO_ADVANCE_ARM_DELAY_MS = 400;
const AUTO_ADVANCE_DWELL_MS = 260;
const AUTO_ADVANCE_MAX_STEP_PX = 160;
const AUTO_ADVANCE_NEXT_VISIBLE_PX = 72;
const AUTO_ADVANCE_LOOKAHEAD = 6;
const SCROLL_TOP_OFFSET = 76;
const DIR_LAYOUT_KEY = "qingji.dir-layout-mode.v1";
const DIR_WIDTH_KEY = "qingji.dir-width-mode.v1";
const DIR_SORT_KEY = "qingji.dir-sort-mode.v1";
const DIR_AUTO_FOLLOW_KEY = "qingji.dir-auto-follow.v1";
const DIR_EXPANDED_KEY = "qingji.dir-expanded.v1";

type DirectoryLayoutMode = "card" | "toc";
type DirectoryWidthMode = "narrow" | "standard" | "wide";
type DirectorySortMode = "natural" | "recent" | "name-desc";

const SORT_OPTIONS: ReadonlyArray<{
  value: DirectorySortMode;
  label: string;
  desc: string;
  icon: typeof ArrowDownAZ;
}> = [
  {
    value: "natural",
    label: "自然",
    desc: "按名称自然排序，第 2 章排在第 10 章前",
    icon: ArrowDownAZ,
  },
  {
    value: "recent",
    label: "最近",
    desc: "最近修改的排在最前",
    icon: Clock,
  },
  {
    value: "name-desc",
    label: "倒序",
    desc: "名称倒序，最新创建的在最后",
    icon: ArrowDownUp,
  },
];

function loadDirectoryLayoutMode(): DirectoryLayoutMode {
  try {
    return localStorage.getItem(DIR_LAYOUT_KEY) === "toc" ? "toc" : "card";
  } catch {
    return "card";
  }
}

function loadDirectoryWidthMode(): DirectoryWidthMode {
  try {
    const v = localStorage.getItem(DIR_WIDTH_KEY);
    return v === "narrow" || v === "wide" ? v : "standard";
  } catch {
    return "standard";
  }
}

function loadDirectorySortMode(): DirectorySortMode {
  try {
    const v = localStorage.getItem(DIR_SORT_KEY);
    return v === "recent" || v === "name-desc" ? v : "natural";
  } catch {
    return "natural";
  }
}

/** 滚动自动跟随：默认可用，但必须在「视图」里显式可见、可随时关掉 */
function loadAutoFollow(): boolean {
  try {
    const v = localStorage.getItem(DIR_AUTO_FOLLOW_KEY);
    return v === null ? true : v === "1";
  } catch {
    return true;
  }
}

/** 记住每个文件夹展开过哪些笔记，下次进目录不用重新点开 */
function loadExpandedMap(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(DIR_EXPANDED_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!Array.isArray(value)) continue;
      out[key] = value
        .filter((item): item is string => typeof item === "string")
        .slice(0, 60);
    }
    return out;
  } catch {
    return {};
  }
}

function saveExpandedMap(map: Record<string, string[]>): void {
  try {
    localStorage.setItem(DIR_EXPANDED_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

/** 搜索按标题与路径匹配，中文直接包含即可 */
function noteMatchesQuery(note: Note, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    note.name.toLowerCase().includes(q) ||
    note.path.toLowerCase().includes(q)
  );
}

const BODY_SEARCH_CONCURRENCY = 4;

/** 子文件夹统计：笔记篇数与最近修改时间 */
type FolderStat = { count: number; latestMs: number };

function formatRelativeShort(modifiedMs: number): string {
  const diff = Date.now() - modifiedMs;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 30 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(modifiedMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatNoteModifiedLabel(modifiedMs?: number): {
  short: string;
  full: string;
} | null {
  if (typeof modifiedMs !== "number" || !Number.isFinite(modifiedMs) || modifiedMs <= 0) {
    return null;
  }
  const d = new Date(modifiedMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const full = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  const sameDay =
    sameYear && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const short = sameDay
    ? `今天 ${pad(d.getHours())}:${pad(d.getMinutes())}`
    : sameYear
      ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return { short, full };
}

function emptyEntry(note: Note): DirectoryEntry {
  return { note, headings: [], qaItems: [], steps: [] };
}

function findScrollContainer(node: HTMLElement | null): HTMLElement | null {
  let current = node;
  while (current) {
    const style = window.getComputedStyle(current);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      current.scrollHeight > current.clientHeight + 2
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

function renderInlineHeadingMarkdown(text: string): React.ReactNode {
  const cleaned = text.replace(/^#{1,6}\s+/, "").trim();
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*|~~([^~]+)~~)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(cleaned)) !== null) {
    if (match.index > lastIdx) {
      parts.push(cleaned.slice(lastIdx, match.index));
    }
    if (match[2] !== undefined) {
      parts.push(<strong key={key++}>{match[2]}</strong>);
    } else if (match[3] !== undefined) {
      parts.push(
        <code key={key++} className="dir-inline-code">
          {match[3]}
        </code>,
      );
    } else if (match[4] !== undefined) {
      parts.push(<em key={key++}>{match[4]}</em>);
    } else if (match[5] !== undefined) {
      parts.push(<del key={key++}>{match[5]}</del>);
    }
    lastIdx = regex.lastIndex;
  }
  if (lastIdx < cleaned.length) {
    parts.push(cleaned.slice(lastIdx));
  }
  return parts.length > 0 ? parts : cleaned;
}

export function FolderDirectoryPane({
  root,
  folder,
  android,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenFolder,
  onOpenNote,
  onOpenInRightPane,
  onExportDirectory,
  onStartRecitation,
  onCreateNote,
  favorites = [],
  onToggleFavorite,
  refreshTick = 0,
  onRequestRenameNote,
  onRequestRenameFolder,
  onRequestTrashNote,
  onRequestTrashFolder,
  onRequestCreateFolder,
  onRequestMove,
  onBatchMove,
  onBatchTag,
  onBatchExport,
  onBatchTrash,
}: Props) {
  // Strictly load ONLY 1st-level folders and 1st-level notes of the current `folder` (#14/#15)
  const [levelFolders, setLevelFolders] = useState<string[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DirectoryEntry>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [sortMode, setSortMode] = useState<DirectorySortMode>(
    loadDirectorySortMode,
  );
  const [query, setQuery] = useState("");
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  // 卡片右键菜单：只负责「弹菜单 + 回调上抛」，对话框与执行都在上层
  const [cardMenu, setCardMenu] = useState<
    | { kind: "note"; note: Note; x: number; y: number }
    | { kind: "folder"; folder: string; x: number; y: number }
    | null
  >(null);
  const [autoFollow, setAutoFollow] = useState<boolean>(loadAutoFollow);
  const [layoutMode, setLayoutMode] = useState<DirectoryLayoutMode>(
    loadDirectoryLayoutMode,
  );
  const [widthMode, setWidthMode] = useState<DirectoryWidthMode>(
    loadDirectoryWidthMode,
  );
  const handleWidthModeChange = useCallback((mode: DirectoryWidthMode) => {
    setWidthMode(mode);
    try {
      localStorage.setItem(DIR_WIDTH_KEY, mode);
    } catch {
      /* ignore */
    }
  }, []);
  const handleLayoutModeChange = useCallback((mode: DirectoryLayoutMode) => {
    setLayoutMode(mode);
    try {
      localStorage.setItem(DIR_LAYOUT_KEY, mode);
    } catch {
      /* ignore */
    }
  }, []);
  const handleSortModeChange = useCallback((mode: DirectorySortMode) => {
    setSortMode(mode);
    try {
      localStorage.setItem(DIR_SORT_KEY, mode);
    } catch {
      /* ignore */
    }
  }, []);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pinnedPaths, setPinnedPaths] = useState<string[]>([]);
  // 子文件夹统计：一次 listNotes 递归全库，按路径前缀分组
  const [folderStats, setFolderStats] = useState<Record<string, FolderStat>>({});
  // 正文搜索命中：标题/路径没匹配上、但正文里有关键词的笔记
  const [bodyMatches, setBodyMatches] = useState<Record<string, FullTextMatch>>(
    {},
  );
  const [bodySearching, setBodySearching] = useState(false);
  // 批量选择：只在勾选模式下启用，平时不占卡片空间
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const selectMode = selectedPaths.size > 0;
  const [activePath, setActivePath] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [batchExpanding, setBatchExpanding] = useState(false);
  const [reciting, setReciting] = useState(false);
  const [exportHint, setExportHint] = useState("");
  const [loadError, setLoadError] = useState("");

  const mainRef = useRef<HTMLElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const folderTokenRef = useRef(0);
  const summariesRef = useRef<Record<string, DirectoryEntry>>({});
  const notesRef = useRef<Note[]>([]);
  const activePathRef = useRef<string | null>(null);
  const activeSinceRef = useRef(0);
  const bottomVisibleSinceRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const lastScrollAtRef = useRef(0);
  const lastAdvanceAtRef = useRef(0);
  const advancingRef = useRef(false);
  const pendingScrollPathRef = useRef<string | null>(null);
  const prefetchForRef = useRef<string | null>(null);
  const scrollLockUntilRef = useRef(0);
  const hintTimerRef = useRef<number | null>(null);
  const viewMenuRef = useRef<HTMLDivElement | null>(null);
  const expandedReadyRef = useRef<string | null>(null);

  const rootName = useMemo(
    () => root.split("/").filter(Boolean).pop() || "我的笔记",
    [root],
  );

  const favoritePathSet = useMemo(
    () => new Set(favorites.map((item) => item.path)),
    [favorites],
  );

  const folderTitle = useMemo(() => {
    if (folder) return folder.split("/").filter(Boolean).pop() || folder;
    return rootName;
  }, [folder, rootName]);

  /** 展开状态按文件夹分别记忆 */
  const folderKey = folder || "__root__";

  const breadcrumbs = useMemo(() => {
    const parts = folder ? folder.split("/").filter(Boolean) : [];
    const list: { label: string; path: string }[] = [
      { label: rootName, path: "" },
    ];
    let acc = "";
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      list.push({ label: part, path: acc });
    }
    return list;
  }, [folder, rootName]);

  const showHint = useCallback((message: string, duration = 2200) => {
    setExportHint(message);
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
    }
    hintTimerRef.current = window.setTimeout(() => {
      setExportHint("");
      hintTimerRef.current = null;
    }, duration);
  }, []);

  const handleAutoFollowChange = useCallback(
    (next: boolean) => {
      setAutoFollow(next);
      try {
        localStorage.setItem(DIR_AUTO_FOLLOW_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      // 刚切换时重置计时，避免立刻触发一次自动展开
      lastAdvanceAtRef.current = performance.now();
      activeSinceRef.current = performance.now();
      bottomVisibleSinceRef.current = 0;
      showHint(
        next
          ? "已开启滚动跟随：读到底部会自动展开下一篇"
          : "已关闭滚动跟随：只保留手动展开",
      );
    },
    [showHint],
  );

  const ensureSummary = useCallback(
    async (note: Note, withSpinner: boolean): Promise<DirectoryEntry> => {
      const current = summariesRef.current[note.path];
      if (current) return current;
      const token = folderTokenRef.current;
      if (withSpinner) {
        setLoadingPaths((prev) => ({ ...prev, [note.path]: true }));
      }
      try {
        const entry = await loadDirectoryEntry(android, root, note);
        if (token === folderTokenRef.current) {
          setSummaries((prev) =>
            prev[note.path] ? prev : { ...prev, [note.path]: entry },
          );
        }
        return entry;
      } finally {
        if (token === folderTokenRef.current) {
          setLoadingPaths((prev) => {
            if (!prev[note.path]) return prev;
            const next = { ...prev };
            delete next[note.path];
            return next;
          });
        }
      }
    },
    [android, root],
  );

  const prefetchAhead = useCallback(
    async (fromPath: string) => {
      const token = folderTokenRef.current;
      const list = notesRef.current;
      const start = list.findIndex((item) => item.path === fromPath);
      if (start < 0) return;
      for (let i = start + 1; i < list.length && i <= start + 2; i++) {
        const note = list[i];
        if (summariesRef.current[note.path]) continue;
        await ensureSummary(note, false);
        if (token !== folderTokenRef.current) return;
      }
    },
    [ensureSummary],
  );

  const advanceToNext = useCallback(
    async (fromPath: string) => {
      if (advancingRef.current) return;
      advancingRef.current = true;
      const token = folderTokenRef.current;
      const list = notesRef.current;
      const start = list.findIndex((item) => item.path === fromPath);
      try {
        if (start < 0) return;
        const known = new Map<string, DirectoryEntry>();
        let found: Note | null = null;
        const limit = Math.min(list.length - 1, start + AUTO_ADVANCE_LOOKAHEAD);
        for (let i = start + 1; i <= limit; i++) {
          const candidate = list[i];
          let entry =
            summariesRef.current[candidate.path] ?? known.get(candidate.path);
          if (!entry) {
            entry = await ensureSummary(candidate, true);
          }
          if (token !== folderTokenRef.current) return;
          known.set(candidate.path, entry);
          if (entry.headings.length > 0) {
            found = candidate;
            break;
          }
        }
        if (token !== folderTokenRef.current) return;
        const target = found;
        if (!target) {
          showHint("后面暂时没有找到带目录的笔记");
          return;
        }
        lastAdvanceAtRef.current = performance.now();
        bottomVisibleSinceRef.current = 0;
        activePathRef.current = target.path;
        setExpanded((prev) => ({
          ...prev,
          [fromPath]: false,
          [target.path]: true,
        }));
        setActivePath(target.path);
        activeSinceRef.current = performance.now();
        pendingScrollPathRef.current = target.path;
        prefetchForRef.current = null;
      } finally {
        advancingRef.current = false;
      }
    },
    [ensureSummary, showHint],
  );

  const handleScrollEvent = useCallback(
    (event: Event) => {
      const target = event.target;
      let scroller: HTMLElement | null = null;
      if (target === document) {
        scroller = document.scrollingElement as HTMLElement | null;
      } else if (target instanceof HTMLElement) {
        scroller = target;
      }
      if (!scroller) return;
      const rootEl = mainRef.current;
      if (!rootEl) return;
      if (
        scroller !== document.scrollingElement &&
        !rootEl.contains(scroller) &&
        !scroller.contains(rootEl)
      ) {
        return;
      }
      if (
        scroller !== document.scrollingElement &&
        scroller.scrollHeight <= scroller.clientHeight + 2
      ) {
        return;
      }

      if (!autoFollow) return;

      const active = activePathRef.current;
      if (!active) return;
      const activeEl = cardRefs.current.get(active);
      if (!activeEl) return;

      const top =
        scroller === document.scrollingElement ? window.scrollY : scroller.scrollTop;
      const now = performance.now();
      const previousTop = lastScrollTopRef.current;
      const previousAt = lastScrollAtRef.current;
      lastScrollTopRef.current = top;
      lastScrollAtRef.current = now;
      if (!previousAt) return;
      if (now < scrollLockUntilRef.current) {
        bottomVisibleSinceRef.current = 0;
        return;
      }

      const delta = top - previousTop;
      if (delta <= 0 || delta > AUTO_ADVANCE_MAX_STEP_PX) {
        bottomVisibleSinceRef.current = 0;
        return;
      }
      if (now - lastAdvanceAtRef.current < AUTO_ADVANCE_COOLDOWN_MS) return;
      if (now - activeSinceRef.current < AUTO_ADVANCE_ARM_DELAY_MS) return;

      const scrollerRect =
        scroller === document.scrollingElement
          ? { top: 0, bottom: window.innerHeight }
          : scroller.getBoundingClientRect();
      const viewportHeight = scrollerRect.bottom - scrollerRect.top;
      if (viewportHeight <= 0) return;
      const activeRect = activeEl.getBoundingClientRect();

      if (
        prefetchForRef.current !== active &&
        activeRect.bottom < scrollerRect.bottom + viewportHeight * 0.9
      ) {
        prefetchForRef.current = active;
        void prefetchAhead(active);
      }

      const nearEnd =
        activeRect.bottom <= scrollerRect.bottom + 2 &&
        activeRect.bottom >= scrollerRect.top;
      if (!nearEnd) {
        bottomVisibleSinceRef.current = 0;
        return;
      }
      if (bottomVisibleSinceRef.current === 0) {
        bottomVisibleSinceRef.current = now;
        return;
      }
      if (now - bottomVisibleSinceRef.current < AUTO_ADVANCE_DWELL_MS) return;

      const list = notesRef.current;
      const index = list.findIndex((item) => item.path === active);
      if (index < 0 || index >= list.length - 1) return;
      const nextEl = cardRefs.current.get(list[index + 1].path);
      if (!nextEl) return;
      const nextRect = nextEl.getBoundingClientRect();
      if (
        nextRect.top > scrollerRect.bottom - AUTO_ADVANCE_NEXT_VISIBLE_PX ||
        nextRect.top < scrollerRect.top
      ) {
        return;
      }

      void advanceToNext(active);
    },
    [advanceToNext, prefetchAhead, autoFollow],
  );

  useEffect(() => {
    document.addEventListener("scroll", handleScrollEvent, true);
    return () => document.removeEventListener("scroll", handleScrollEvent, true);
  }, [handleScrollEvent]);

  useEffect(() => {
    return () => {
      if (hintTimerRef.current !== null) {
        window.clearTimeout(hintTimerRef.current);
        hintTimerRef.current = null;
      }
    };
  }, []);

  // 展开状态按文件夹记忆，下次进来直接还原
  useEffect(() => {
    if (expandedReadyRef.current !== folderKey) return;
    const map = loadExpandedMap();
    const open = Object.keys(expanded).filter((key) => expanded[key]);
    if (open.length === 0) delete map[folderKey];
    else map[folderKey] = open;
    saveExpandedMap(map);
  }, [expanded, folderKey]);

  // 视图菜单：点外面收起，Esc 收起
  useEffect(() => {
    if (!viewMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (viewMenuRef.current?.contains(target)) return;
      setViewMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [viewMenuOpen]);

  // 卡片右键菜单：点外面收起，Esc 收起（与文件树同一个类名约定）
  useEffect(() => {
    if (!cardMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".qj-folder-context-menu")) return;
      setCardMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCardMenu(null);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cardMenu]);

  useEffect(() => {
    let alive = true;
    const token = ++folderTokenRef.current;
    cardRefs.current.clear();
    prefetchForRef.current = null;
    pendingScrollPathRef.current = null;
    activePathRef.current = null;
    bottomVisibleSinceRef.current = 0;
    activeSinceRef.current = 0;
    lastScrollTopRef.current = 0;
    lastScrollAtRef.current = 0;
    lastAdvanceAtRef.current = 0;
    scrollLockUntilRef.current = 0;
    advancingRef.current = false;
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }

    expandedReadyRef.current = null;
    setLoading(true);
    setExportHint("");
    setLoadError("");
    setNotes([]);
    setLevelFolders([]);
    setSummaries({});
    setLoadingPaths({});
    setExpanded({});
    setPinnedPaths([]);
    setActivePath(null);

    const loadCurrentLevel = async () => {
      try {
        const listing = await listDirectory(
          android,
          root,
          folder,
          refreshTick > 0 ? { force: true } : undefined,
        );
        if (!alive || token !== folderTokenRef.current) return;

        // Only 1st-level subfolders (do NOT eagerly recurse into 2nd-level folders)
        const directFolders = listing.folders.filter(
          (f) => (f.split("/").pop() || "").toLowerCase() !== "assets",
        );
        const sorted = sortDirectoryNotes(listing.notes);
        setLevelFolders(directFolders);
        setNotes(sorted);
        setLoading(false);

        // 恢复上次在这个文件夹展开过的笔记，进目录不用重新点开
        const remembered = loadExpandedMap()[folderKey] ?? [];
        const validPaths = new Set(sorted.map((note) => note.path));
        const restored: Record<string, boolean> = {};
        for (const path of remembered) {
          if (validPaths.has(path)) restored[path] = true;
        }
        expandedReadyRef.current = folderKey;
        setExpanded(restored);
        // 恢复出来的展开状态要重新读一次摘要，否则卡片会一直停在「正在读取本章目录…」
        for (const path of Object.keys(restored)) {
          const note = sorted.find((item) => item.path === path);
          if (note) void ensureSummary(note, false);
        }

        // 钉住支持多篇：恢复时逐篇加载摘要并展开，第一篇作为滚动定位目标
        const pinned = readPinnedNotePaths(root, folder);
        const pinnedNotes = pinned
          .map((path) => sorted.find((note) => note.path === path))
          .filter((note): note is Note => Boolean(note));
        const alive2 = pinnedNotes.map((n) => n.path);
        if (alive2.length !== pinned.length) {
          // 有笔记已被删掉/移走：把钉住列表收敛回真实存在的
          writePinnedNotePaths(root, folder, alive2);
        }
        if (pinnedNotes.length === 0) {
          setPinnedPaths([]);
          return;
        }

        setPinnedPaths(alive2);
        setLoadingPaths(
          Object.fromEntries(alive2.map((path) => [path, true])),
        );
        const entries = await Promise.all(
          pinnedNotes.map((note) => loadDirectoryEntry(android, root, note)),
        );
        if (!alive || token !== folderTokenRef.current) return;
        setSummaries(
          Object.fromEntries(
            pinnedNotes.map((note, i) => [note.path, entries[i]]),
          ),
        );
        setLoadingPaths({});
        setExpanded((prev) => ({
          ...prev,
          ...Object.fromEntries(alive2.map((path) => [path, true])),
        }));
        const first = pinnedNotes[0].path;
        setActivePath(first);
        activePathRef.current = first;
        activeSinceRef.current = performance.now();
        pendingScrollPathRef.current = first;
      } catch (e) {
        if (!alive || token !== folderTokenRef.current) return;
        setLoadError(e instanceof Error ? e.message : String(e));
        setLevelFolders([]);
        setNotes([]);
        setLoading(false);
      }
    };

    void loadCurrentLevel();
    return () => {
      alive = false;
    };
  }, [root, folder, android, refreshTick]);

  // 子文件夹统计：一次 listNotes 递归全库（带 folder + modifiedMs），
  // 比给每个子文件夹各发一次 listDirectory 省得多，且口径包含孙文件夹。
  useEffect(() => {
    if (levelFolders.length === 0) {
      setFolderStats({});
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const all = await listNotes(android, root);
        if (!alive) return;
        const stats: Record<string, FolderStat> = {};
        // 先给每个子文件夹建 0 值条目：完全没有笔记的子文件夹也要显示「空文件夹」，
        // 否则 stat 是 undefined，会被当成「统计还没加载出来」。
        for (const fPath of levelFolders) {
          stats[fPath] = { count: 0, latestMs: 0 };
        }
        for (const note of all) {
          if (isDirectoryNote(note)) continue;
          const folder = note.folder || "";
          // 只统计直接子文件夹（含其下所有层级）
          for (const fPath of levelFolders) {
            if (folder !== fPath && !folder.startsWith(`${fPath}/`)) continue;
            const current = stats[fPath];
            current.count += 1;
            if (typeof note.modifiedMs === "number" && note.modifiedMs > current.latestMs) {
              current.latestMs = note.modifiedMs;
            }
          }
        }
        setFolderStats(stats);
      } catch {
        if (alive) setFolderStats({});
      }
    })();
    return () => {
      alive = false;
    };
  }, [android, root, levelFolders, refreshTick]);

  // 正文搜索：标题/路径没命中的笔记，读正文再匹配一次。
  // 摘要缓存里已经存了纯文本的，直接复用，不重复读盘。
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setBodyMatches({});
      setBodySearching(false);
      return;
    }
    const candidates = notes.filter(
      (note) => !isDirectoryNote(note) && !noteMatchesQuery(note, q),
    );
    if (candidates.length === 0) {
      setBodyMatches({});
      setBodySearching(false);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      const results: Record<string, FullTextMatch> = {};
      let cursor = 0;
      const worker = async () => {
        while (active) {
          const index = cursor++;
          if (index >= candidates.length) return;
          const note = candidates[index];
          try {
            let plain = getCachedNotePlainText(root, note);
            if (plain === null) {
              const data = await readNote(android, root, note.path);
              if (!active) return;
              plain = extractPlainText(note, data.content);
            }
            if (!active) return;
            const match = matchPlainText(note, plain ?? "", q);
            if (match) results[note.path] = match;
          } catch {
            /* 读不到就当没命中 */
          }
        }
      };
      const count = Math.min(BODY_SEARCH_CONCURRENCY, candidates.length);
      setBodySearching(true);
      void Promise.all(
        Array.from({ length: count }, () => worker()),
      ).then(() => {
        if (!active) return;
        setBodyMatches({ ...results });
        setBodySearching(false);
      });
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
      setBodySearching(false);
    };
  }, [query, notes, android, root]);

  const sortedFolders = useMemo(() => {
    const list = [...levelFolders].sort((a, b) =>
      compareNaturalNames(a.split("/").pop() || a, b.split("/").pop() || b),
    );
    const q = query.trim().toLowerCase();
    const filtered = q
      ? list.filter((f) => (f.split("/").pop() || f).toLowerCase().includes(q))
      : list;
    return sortMode === "name-desc" ? filtered.reverse() : filtered;
  }, [levelFolders, sortMode, query]);

  const totalNoteCount = useMemo(
    () => notes.filter((note) => !isDirectoryNote(note)).length,
    [notes],
  );

  const visibleNotes = useMemo(() => {
    // 「目录」是自动生成的文件夹目录笔记，别让它把自己列进去
    const list = notes.filter((note) => !isDirectoryNote(note));
    // 标题/路径命中优先，正文命中排后面
    const filtered = list.filter(
      (note) => noteMatchesQuery(note, query) || Boolean(bodyMatches[note.path]),
    );
    if (sortMode === "recent") {
      return [...filtered].sort(
        (a, b) => (b.modifiedMs ?? 0) - (a.modifiedMs ?? 0),
      );
    }
    if (sortMode === "name-desc") return [...filtered].reverse();
    return filtered;
  }, [notes, query, sortMode, bodyMatches]);

  notesRef.current = visibleNotes;
  summariesRef.current = summaries;
  activePathRef.current = activePath;

  // 切文件夹时清空批量选择，避免把上一层的选择带到新目录
  useEffect(() => {
    setSelectedPaths(new Set());
  }, [root, folder]);

  const selectedNotes = useMemo(
    () => visibleNotes.filter((note) => selectedPaths.has(note.path)),
    [visibleNotes, selectedPaths],
  );
  const toggleSelect = useCallback((path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);
  const clearSelection = useCallback(() => setSelectedPaths(new Set()), []);
  const toggleSelectAll = useCallback(() => {
    setSelectedPaths((prev) => {
      const allSelected =
        visibleNotes.length > 0 &&
        visibleNotes.every((note) => prev.has(note.path));
      return allSelected
        ? new Set()
        : new Set(visibleNotes.map((note) => note.path));
    });
  }, [visibleNotes]);

  // 卡片进入视口时才去读摘要：既能让标题下方显示首个小节预览，
  // 又不会一进目录就把整个文件夹的笔记全读一遍
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target as HTMLElement;
          const path = el.dataset.notePath;
          if (!path || summariesRef.current[path]) continue;
          const note = notesRef.current.find((item) => item.path === path);
          if (!note) continue;
          void ensureSummary(note, false);
        }
      },
      { rootMargin: "240px 0px" },
    );
    for (const [path, el] of cardRefs.current) {
      el.dataset.notePath = path;
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [visibleNotes, layoutMode, ensureSummary]);

  // 目录格式下后台渐进加载各篇摘要（小节/步骤/知识点），让右侧信息完整呈现
  useEffect(() => {
    if (layoutMode !== "toc" || visibleNotes.length === 0) return;
    const token = folderTokenRef.current;
    let cancelled = false;
    const queue = visibleNotes.filter((n) => !summariesRef.current[n.path]);
    if (queue.length === 0) return;
    let cursor = 0;
    const worker = async () => {
      while (!cancelled && token === folderTokenRef.current) {
        const idx = cursor++;
        if (idx >= queue.length) return;
        await ensureSummary(queue[idx], false).catch(() => null);
      }
    };
    const count = Math.min(SUMMARY_CONCURRENCY, queue.length);
    for (let i = 0; i < count; i++) {
      void worker();
    }
    return () => {
      cancelled = true;
    };
  }, [layoutMode, visibleNotes, ensureSummary]);

  useEffect(() => {
    const target = pendingScrollPathRef.current;
    if (!target) return;
    const el = cardRefs.current.get(target);
    if (!el) return;
    pendingScrollPathRef.current = null;
    const scroller = findScrollContainer(el);
    const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const baseTop = scroller ? scroller.scrollTop : window.scrollY;
    const top = Math.max(
      0,
      baseTop + el.getBoundingClientRect().top - scrollerTop - SCROLL_TOP_OFFSET,
    );
    lastScrollTopRef.current = top;
    lastScrollAtRef.current = performance.now();
    scrollLockUntilRef.current = performance.now() + 900;
    if (scroller) {
      scroller.scrollTo({ top, behavior: "smooth" });
    } else {
      window.scrollTo({ top, behavior: "smooth" });
    }
  }, [activePath, expanded]);

  const allLoadedSummaries = useMemo(
    () =>
      visibleNotes
        .map((note) => summaries[note.path])
        .filter((entry): entry is DirectoryEntry => Boolean(entry)),
    [visibleNotes, summaries],
  );

  const allLoaded =
    visibleNotes.length > 0 && allLoadedSummaries.length === visibleNotes.length;

  const allQAItems = useMemo(
    () => allLoadedSummaries.flatMap((entry) => entry.qaItems),
    [allLoadedSummaries],
  );

  const mdCount = useMemo(
    () => visibleNotes.filter((note) => note.format === "md").length,
    [visibleNotes],
  );

  const progress = useMemo(
    () => loadRecitationProgress(root, folder),
    [root, folder, notes.length],
  );

  const masteredSet = useMemo(
    () => new Set(progress.masteredIds),
    [progress.masteredIds],
  );

  const masteredCount = useMemo(
    () => allQAItems.filter((item) => masteredSet.has(item.id)).length,
    [allQAItems, masteredSet],
  );

  const loadAllEntries = useCallback(
    async (list: Note[]): Promise<DirectoryEntry[]> => {
      const token = folderTokenRef.current;
      const loaded = new Map<string, DirectoryEntry>();
      const missing = list.filter((note) => !summariesRef.current[note.path]);
      let cursor = 0;
      const workerCount = Math.min(SUMMARY_CONCURRENCY, missing.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < missing.length) {
          const note = missing[cursor++];
          const entry = await ensureSummary(note, false);
          if (token !== folderTokenRef.current) return;
          loaded.set(note.path, entry);
        }
      });
      await Promise.all(workers);
      return list.map(
        (note) =>
          summariesRef.current[note.path] ??
          loaded.get(note.path) ??
          getCachedDirectoryEntry(root, note) ??
          emptyEntry(note),
      );
    },
    [ensureSummary],
  );

  const handleExport = async () => {
    if (exporting) return;
    const token = folderTokenRef.current;
    setExporting(true);
    setExportHint("");
    try {
      setExportHint("正在整理全部目录…");
      const entries = await loadAllEntries(visibleNotes);
      if (token !== folderTokenRef.current) return;
      const md = buildDirectoryMarkdown(folderTitle, entries);
      const target = await onExportDirectory(md);
      if (token !== folderTokenRef.current) return;
      showHint(`已导出 ${target}`, 4000);
    } catch (e) {
      showHint(e instanceof Error ? e.message : String(e), 4000);
    } finally {
      setExporting(false);
    }
  };

  const handleStartRecitation = async () => {
    if (reciting) return;
    const token = folderTokenRef.current;
    setReciting(true);
    showHint("正在整理全部目录…");
    try {
      const entries = await loadAllEntries(visibleNotes);
      if (token !== folderTokenRef.current) return;
      const items = entries.flatMap((entry) => entry.qaItems);
      if (items.length === 0) {
        showHint("本文件夹暂无知识点");
        return;
      }
      onStartRecitation(items, 0);
    } finally {
      setReciting(false);
    }
  };

  const anyExpanded = useMemo(
    () => visibleNotes.some((note) => Boolean(expanded[note.path])),
    [visibleNotes, expanded],
  );

  const handleToggleExpandAll = async () => {
    if (anyExpanded) {
      setExpanded({});
      setActivePath(null);
      activePathRef.current = null;
      setExportHint("");
      return;
    }
    if (batchExpanding) return;
    const token = folderTokenRef.current;
    const targets = visibleNotes.slice(0, MAX_BATCH_EXPAND);
    setBatchExpanding(true);
    try {
      await Promise.all(targets.map((note) => ensureSummary(note, true)));
      if (token !== folderTokenRef.current) return;
      const next: Record<string, boolean> = {};
      for (const note of targets) next[note.path] = true;
      setExpanded(next);
      setActivePath(null);
      activePathRef.current = null;
      if (visibleNotes.length > MAX_BATCH_EXPAND) {
        showHint(
          `为保证流畅，已展开前 ${MAX_BATCH_EXPAND} 篇（共 ${visibleNotes.length} 篇）`,
        );
      } else {
        setExportHint("");
      }
    } finally {
      setBatchExpanding(false);
    }
  };

  const handleToggleExpanded = async (note: Note) => {
    if (expanded[note.path]) {
      setExpanded((prev) => ({ ...prev, [note.path]: false }));
      if (activePath === note.path) {
        setActivePath(null);
        activePathRef.current = null;
      }
      return;
    }
    const token = folderTokenRef.current;
    await ensureSummary(note, true);
    if (token !== folderTokenRef.current) return;
    setExpanded((prev) => ({ ...prev, [note.path]: true }));
    setActivePath(note.path);
    activePathRef.current = note.path;
    activeSinceRef.current = performance.now();
    bottomVisibleSinceRef.current = 0;
    prefetchForRef.current = null;
  };

  /** 卡片级键盘导航：上下切换笔记，左右展开收起 */
  const handleCardKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>, note: Note, index: number) => {
      const target = event.target as HTMLElement | null;
      // 展开区里的小节按钮有自己的键盘行为，不参与卡片导航
      if (target?.closest(".dir-headings, .dir-steps")) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const nextIndex = event.key === "ArrowDown" ? index + 1 : index - 1;
        if (nextIndex < 0 || nextIndex >= visibleNotes.length) return;
        event.preventDefault();
        const nextNote = visibleNotes[nextIndex];
        const card = cardRefs.current.get(nextNote.path);
        const button = card?.querySelector<HTMLElement>(
          ".dir-card-title-btn",
        );
        button?.focus();
        card?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.key === "ArrowRight" && !expanded[note.path]) {
        event.preventDefault();
        void handleToggleExpanded(note);
        return;
      }
      if (event.key === "ArrowLeft" && expanded[note.path]) {
        event.preventDefault();
        void handleToggleExpanded(note);
      }
    },
    [expanded, visibleNotes, handleToggleExpanded],
  );

  const handleTogglePin = async (note: Note) => {
    // 从存储读而不是用闭包里的 state：加载是异步的，
    // 用户可能在钉住列表还没回来时就点了另一篇，用 state 会把前面几篇冲掉。
    const current = readPinnedNotePaths(root, folder);
    const already = current.includes(note.path);
    const next = already
      ? current.filter((p) => p !== note.path)
      : [note.path, ...current];
    writePinnedNotePaths(root, folder, next);
    setPinnedPaths(next);
    if (already) return;
    if (isAttachmentNote(note)) {
      setActivePath(note.path);
      activePathRef.current = note.path;
      return;
    }
    if (!expanded[note.path]) {
      const token = folderTokenRef.current;
      await ensureSummary(note, true);
      if (token !== folderTokenRef.current) return;
      setExpanded((prev) => ({ ...prev, [note.path]: true }));
    }
    setActivePath(note.path);
    activePathRef.current = note.path;
    activeSinceRef.current = performance.now();
    bottomVisibleSinceRef.current = 0;
    prefetchForRef.current = null;
  };

  const parentFolder = folder ? folder.split("/").slice(0, -1).join("/") : null;

  return (
    <main ref={mainRef} className="workspace-card dir-workspace-card">
      <div
        className="pen-top-nav"
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="pen-nav-left">
          {sidebarCollapsed && onToggleSidebar && (
            <SidebarExpandButton onClick={onToggleSidebar} />
          )}
          {parentFolder !== null && (
            <button
              type="button"
              className="pen-sidebar-toggle"
              title="返回上一级文件夹"
              aria-label="返回上一级文件夹"
              onClick={() => onOpenFolder(parentFolder)}
            >
              <ChevronLeft size={15} />
            </button>
          )}
          <nav className="dir-breadcrumbs" aria-label="文件夹路径">
            {breadcrumbs.map((bc, idx) => (
              <span key={bc.path || "root"} className="dir-crumb-item">
                {idx > 0 && <span className="dir-crumb-sep">/</span>}
                <button
                  type="button"
                  className={
                    "dir-crumb-btn " +
                    (idx === breadcrumbs.length - 1 ? "current" : "")
                  }
                  onClick={() => onOpenFolder(bc.path)}
                >
                  {bc.label}
                </button>
              </span>
            ))}
          </nav>
        </div>
        <div className="actions">
          {exportHint && <span className="dir-toast">{exportHint}</span>}
          {visibleNotes.length > 0 && (
            <button
              type="button"
              disabled={batchExpanding}
              onClick={() => void handleToggleExpandAll()}
              title={
                anyExpanded
                  ? "收起全部小节目录"
                  : visibleNotes.length > MAX_BATCH_EXPAND
                    ? `一键展开前 ${MAX_BATCH_EXPAND} 篇目录`
                    : "一键展开全部目录"
              }
            >
              {anyExpanded ? (
                <>
                  <ChevronsDownUp size={13} />
                  <span className="dir-action-label">全部收起</span>
                </>
              ) : (
                <>
                  <ChevronsUpDown size={13} />
                  <span className="dir-action-label">
                    {batchExpanding ? "正在读取…" : "一键展开"}
                  </span>
                </>
              )}
            </button>
          )}
          <div className="dir-view-wrap" ref={viewMenuRef}>
            <button
              type="button"
              className={viewMenuOpen ? "is-active" : undefined}
              onClick={() => setViewMenuOpen((v) => !v)}
              title="目录页显示方式：布局、页宽、排序与滚动跟随"
              aria-haspopup="true"
              aria-expanded={viewMenuOpen}
            >
              <SlidersHorizontal size={13} />
              <span className="dir-action-label">视图</span>
            </button>
            {viewMenuOpen && (
              <div className="dir-view-menu" role="group" aria-label="目录页视图设置">
                <div className="dir-view-row">
                  <span className="dir-view-label">布局</span>
                  <div
                    className="dir-view-seg"
                    role="radiogroup"
                    aria-label="目录布局"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={layoutMode === "card"}
                      className={layoutMode === "card" ? "active" : ""}
                      onClick={() => handleLayoutModeChange("card")}
                    >
                      <LayoutGrid size={12} />
                      卡片
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={layoutMode === "toc"}
                      className={layoutMode === "toc" ? "active" : ""}
                      onClick={() => handleLayoutModeChange("toc")}
                    >
                      <ListTree size={12} />
                      目录
                    </button>
                  </div>
                </div>
                {!android && (
                  <div className="dir-view-row">
                    <span className="dir-view-label">页宽</span>
                    <div
                      className="dir-view-seg"
                      role="radiogroup"
                      aria-label="目录页宽度"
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
                          role="radio"
                          aria-checked={widthMode === mode}
                          className={widthMode === mode ? "active" : ""}
                          onClick={() => handleWidthModeChange(mode)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="dir-view-row">
                  <span className="dir-view-label">排序</span>
                  <div
                    className="dir-view-seg is-triple"
                    role="radiogroup"
                    aria-label="目录排序"
                  >
                    {SORT_OPTIONS.map((option) => {
                      const Icon = option.icon;
                      const active = sortMode === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={active ? "active" : ""}
                          title={option.desc}
                          onClick={() => handleSortModeChange(option.value)}
                        >
                          <Icon size={12} />
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <label className="dir-view-switch">
                  <input
                    type="checkbox"
                    checked={autoFollow}
                    onChange={(e) =>
                      handleAutoFollowChange(e.target.checked)
                    }
                  />
                  <span className="dir-view-switch-copy">
                    <strong>滚动时自动展开下一篇</strong>
                    <span>读到底部自动接上下一章；关掉则只保留手动展开</span>
                  </span>
                </label>
              </div>
            )}
          </div>
          {!android && (
            <button
              type="button"
              disabled={exporting || visibleNotes.length === 0}
              onClick={() => void handleExport()}
              title="导出当前目录笔记"
              aria-label="导出目录笔记"
            >
              <FileDown size={13} />
              <span className="dir-action-label">
                {exporting ? "正在导出…" : "导出目录笔记"}
              </span>
            </button>
          )}
          {visibleNotes.length > 0 && (!allLoaded || allQAItems.length > 0) && (
            <button
              type="button"
              className="accent-btn"
              disabled={reciting}
              onClick={() => void handleStartRecitation()}
              title={
                allLoaded
                  ? `背诵模式（共 ${allQAItems.length} 个知识点）`
                  : "背诵模式（点击统计全部知识点）"
              }
              aria-label="背诵模式"
            >
              <BookOpen size={13} />
              <span className="dir-action-label">
                {reciting
                  ? "正在统计…"
                  : allLoaded
                    ? `背诵模式 (${allQAItems.length})`
                    : "背诵模式"}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className={`dir-page is-width-${widthMode}`}>
        <header className="dir-header">
          <div className="dir-eyebrow">当前层级目录</div>
          <h1>{folderTitle}</h1>
          <p className="dir-meta">
            仅展示当前层
            {sortedFolders.length > 0
              ? ` · ${sortedFolders.length} 个子文件夹`
              : ""}
            {` · ${visibleNotes.length} 篇笔记`}
            {mdCount > 0 ? `（含 ${mdCount} 篇 .md）` : ""}
            {allLoaded && allQAItems.length > 0
              ? ` · ${allQAItems.length} 个知识点 · 已掌握 ${masteredCount}`
              : ""}
            {query.trim() ? ` · 搜索「${query.trim()}」` : ""}
          </p>
          <div className="dir-search-row">
            <div className="dir-search-field">
              <Search size={14} className="dir-search-icon" />
              <input
                type="text"
                className="dir-search-input"
                value={query}
                placeholder="搜索本层笔记标题与正文…"
                aria-label="搜索本层笔记"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    setQuery("");
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className="dir-search-clear"
                  title="清除搜索"
                  aria-label="清除搜索"
                  onClick={() => setQuery("")}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            {query.trim() && (
              <span className="dir-search-count">
                匹配 {visibleNotes.length} / {totalNoteCount} 篇
                {bodySearching ? " · 正在搜正文…" : ""}
              </span>
            )}
          </div>
          {onCreateNote && (
            <div className="dir-create-row">
              {!isDialogPath(folder) && (
                <button
                  type="button"
                  className="dir-create-btn"
                  title="新建笔记"
                  aria-label="新建笔记"
                  onClick={() => onCreateNote("normal")}
                >
                  <FilePlus2 size={14} />
                  <span className="dir-action-label">新建笔记</span>
                </button>
              )}
              <button
                type="button"
                className="dir-create-btn is-accent"
                title="新建问答"
                aria-label="新建问答"
                onClick={() => onCreateNote("qa")}
              >
                <MessageSquare size={14} />
                <span className="dir-action-label">新建问答</span>
              </button>
            </div>
          )}
        </header>

        {loadError && <p className="error">{loadError}</p>}

        {selectMode && (
          <div className="dir-batch-bar" role="toolbar" aria-label="批量操作">
            <span className="dir-batch-count">
              已选 {selectedNotes.length} 篇
            </span>
            <button
              type="button"
              className="dir-batch-btn"
              onClick={toggleSelectAll}
            >
              {visibleNotes.length > 0 &&
              visibleNotes.every((n) => selectedPaths.has(n.path))
                ? "取消全选"
                : "全选本层"}
            </button>
            {onBatchMove && (
              <button
                type="button"
                className="dir-batch-btn"
                disabled={selectedNotes.length === 0}
                onClick={() => onBatchMove(selectedNotes)}
              >
                <FolderInput size={13} />
                移动
              </button>
            )}
            {onBatchTag && (
              <button
                type="button"
                className="dir-batch-btn"
                disabled={selectedNotes.length === 0}
                onClick={(e) =>
                  onBatchTag(selectedNotes, {
                    x: e.clientX,
                    y: e.clientY,
                  })
                }
              >
                <Tag size={13} />
                打标签
              </button>
            )}
            {onBatchExport && (
              <button
                type="button"
                className="dir-batch-btn"
                disabled={selectedNotes.length === 0}
                onClick={() => onBatchExport(selectedNotes)}
              >
                <FileDown size={13} />
                导出
              </button>
            )}
            {onBatchTrash && (
              <button
                type="button"
                className="dir-batch-btn is-danger"
                disabled={selectedNotes.length === 0}
                onClick={() => onBatchTrash(selectedNotes)}
              >
                <Trash2 size={13} />
                {trashCopy().menu}
              </button>
            )}
            <button
              type="button"
              className="dir-batch-btn is-ghost"
              onClick={clearSelection}
            >
              取消选择
            </button>
          </div>
        )}

        {loading &&
        visibleNotes.length === 0 &&
        sortedFolders.length === 0 ? (
          <p className="hint">正在读取当前文件夹目录…</p>
        ) : query.trim() &&
          visibleNotes.length === 0 &&
          sortedFolders.length === 0 ? (
          <div className="dir-empty-search">
            <p className="hint">
              没有匹配「{query.trim()}」的笔记，换个关键词或清除搜索试试。
            </p>
            <button
              type="button"
              className="dir-empty-search-btn"
              onClick={() => setQuery("")}
            >
              清除搜索
            </button>
          </div>
        ) : visibleNotes.length === 0 && sortedFolders.length === 0 ? (
          <p className="hint">
            {onCreateNote
              ? isDialogPath(folder)
                ? "当前问答文件夹还没有内容，点上方「新建问答」开始。"
                : "当前文件夹还没有内容，点上方「新建笔记」或「新建问答」开始。"
              : "当前文件夹还没有笔记或子文件夹，点击左侧「+」新建第一篇笔记。"}
          </p>
        ) : (
          <div className={`dir-list${layoutMode === "toc" ? " is-toc" : ""}`}>
            {sortedFolders.length > 0 && (
              <div className="dir-subfolders">
                {sortedFolders.map((fPath) => {
                  const name = fPath.split("/").pop() || fPath;
                  const stat = folderStats[fPath];
                  const statsLabel = stat
                    ? stat.count > 0
                      ? `${stat.count} 篇${stat.latestMs > 0 ? ` · ${formatRelativeShort(stat.latestMs)}` : ""}`
                      : "空文件夹"
                    : "点击进入下一级";
                  return (
                    <button
                      key={fPath}
                      type="button"
                      className="dir-folder-card"
                      data-qj-context-menu="custom"
                      title={
                        stat && stat.latestMs > 0
                          ? `${stat.count} 篇笔记 · 最后修改 ${new Date(stat.latestMs).toLocaleString("zh-CN")}`
                          : undefined
                      }
                      onClick={() => onOpenFolder(fPath)}
                      onContextMenu={(e) => {
                        if (android) return;
                        e.preventDefault();
                        setCardMenu({
                          kind: "folder",
                          folder: fPath,
                          x: e.clientX,
                          y: e.clientY,
                        });
                      }}
                    >
                      <FolderOpen size={17} className="dir-folder-icon" />
                      <span className="dir-folder-name">{name}</span>
                      <span
                        className={
                          "dir-card-stats" +
                          (stat && stat.count === 0 ? " is-empty" : "")
                        }
                      >
                        {statsLabel}
                      </span>
                      <ChevronRight size={15} className="dir-folder-arrow" />
                    </button>
                  );
                })}
              </div>
            )}

            {visibleNotes.map((note, idx) => {
              const entry = summaries[note.path];
              const isOpen = Boolean(expanded[note.path]);
              const isLoading = Boolean(loadingPaths[note.path]);
              const isPinned = pinnedPaths.includes(note.path);
              const num = String(idx + 1).padStart(2, "0");
              const entryMastered = entry
                ? entry.qaItems.filter((q) => masteredSet.has(q.id)).length
                : 0;
              const modifiedLabel = formatNoteModifiedLabel(note.modifiedMs);
              // 预览取第一个「和标题不一样」的小节，避免和笔记名重复
              const subtitle = entry
                ? (entry.headings.find(
                    (h) => h.text.trim() && h.text.trim() !== note.name.trim(),
                  )?.text ||
                  entry.steps[0]?.title ||
                  entry.qaItems[0]?.question ||
                  "")
                : "";
              const isSelected = selectedPaths.has(note.path);
              return (
                <section
                  key={note.path}
                  ref={(el) => {
                    if (el) cardRefs.current.set(note.path, el);
                    else cardRefs.current.delete(note.path);
                  }}
                  className={`dir-card ${layoutMode === "toc" ? "is-toc-row" : ""} ${isOpen ? "expanded" : ""}${isSelected ? " is-selected" : ""}`}
                  data-qj-context-menu="custom"
                  onKeyDown={(event) => handleCardKeyDown(event, note, idx)}
                  onContextMenu={(e) => {
                    if (android) return;
                    e.preventDefault();
                    setCardMenu({
                      kind: "note",
                      note,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                >
                  <div className="dir-card-head">
                    <div className="dir-card-main">
                      <div className="dir-card-title-row">
                        <button
                          type="button"
                          className={
                            "dir-card-select" + (isSelected ? " active" : "")
                          }
                          role="checkbox"
                          aria-checked={isSelected}
                          aria-label={`选择 ${note.name}`}
                          title={isSelected ? "取消选择" : "选择这篇（可多选）"}
                          onClick={() => toggleSelect(note.path)}
                        >
                          <span className="dir-card-select-box" aria-hidden="true">
                            {isSelected ? <Check size={12} strokeWidth={3} /> : null}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="dir-card-title-btn"
                          onClick={() => onOpenNote(note)}
                        >
                          <span className="dir-card-index">{num}</span>
                          <span className="dir-card-title">{note.name}</span>
                          {note.format === "md" && (
                            <span className="format-pill">.md</span>
                          )}
                          {isAttachmentNote(note) && (
                            <span className={`tree-format-badge is-${note.format}`}>
                              {note.format.toUpperCase()}
                            </span>
                          )}
                        </button>
                      </div>
                      {/* 正文命中时优先显示命中片段，让用户知道为什么这篇被搜出来 */}
                      {bodyMatches[note.path]?.snippet ? (
                        <span className="dir-card-snippet">
                          <span className="dir-card-snippet-tag">正文</span>
                          {bodyMatches[note.path]!.snippet}
                        </span>
                      ) : (
                        subtitle &&
                        layoutMode === "card" && (
                          <span className="dir-card-subtitle">{subtitle}</span>
                        )
                      )}
                    </div>
                    {layoutMode === "toc" && (
                      <span className="dir-toc-leader" aria-hidden="true" />
                    )}
                    <div className="dir-card-right">
                      {entry && (
                        <span className="dir-card-stats">
                          {entry.headings.length} 个小节
                          {entry.steps.length > 0
                            ? ` · ${entry.steps.length} 个步骤`
                            : ""}
                          {entry.qaItems.length > 0
                            ? ` · ${entry.qaItems.length} 个知识点`
                            : ""}
                        </span>
                      )}
                      {entry && entry.qaItems.length > 0 && (
                        <span className="dir-mastered-pill">
                          已掌握 {entryMastered}/{entry.qaItems.length}
                        </span>
                      )}
                      {layoutMode === "toc" && modifiedLabel && (
                        <span
                          className="dir-toc-date"
                          title={`最后修改：${modifiedLabel.full}`}
                        >
                          {modifiedLabel.short}
                        </span>
                      )}
                      <button
                        type="button"
                        className={
                          "dir-card-toggle dir-pin-toggle" +
                          (isPinned ? " active" : "")
                        }
                        title={
                          isPinned
                            ? "取消钉住"
                            : "钉住此篇，打开文件夹时默认展开"
                        }
                        aria-label={isPinned ? "取消钉住" : "钉住此篇"}
                        aria-pressed={isPinned}
                        onClick={() => void handleTogglePin(note)}
                      >
                        <Pin
                          size={14}
                          fill={isPinned ? "currentColor" : "none"}
                        />
                      </button>
                      {onToggleFavorite && (
                        <button
                          type="button"
                          className={
                            "dir-card-toggle dir-fav-toggle" +
                            (favoritePathSet.has(note.path) ? " active" : "")
                          }
                          title={
                            favoritePathSet.has(note.path)
                              ? "取消收藏"
                              : "收藏"
                          }
                          aria-label={
                            favoritePathSet.has(note.path)
                              ? "取消收藏"
                              : "收藏"
                          }
                          onClick={() => onToggleFavorite(note)}
                        >
                          <Star
                            size={14}
                            fill={
                              favoritePathSet.has(note.path)
                                ? "currentColor"
                                : "none"
                            }
                          />
                        </button>
                      )}
                      {onOpenInRightPane && (
                        <button
                          type="button"
                          className="dir-card-toggle"
                          title="在右侧边栏打开"
                          aria-label={`在右侧边栏打开 ${note.name}`}
                          onClick={() => onOpenInRightPane(note)}
                        >
                          <Columns2 size={14} />
                        </button>
                      )}
                      {!isAttachmentNote(note) &&
                      (!entry ||
                        entry.headings.length > 0 ||
                        entry.qaItems.length > 0 ||
                        entry.steps.length > 0 ||
                        entry.error) ? (
                        <button
                          type="button"
                          className="dir-card-toggle"
                          aria-label={isOpen ? "收起小节" : "展开小节"}
                          disabled={isLoading}
                          onClick={() => void handleToggleExpanded(note)}
                        >
                          {isLoading ? (
                            <Loader2 size={15} className="qj-spin" />
                          ) : isOpen ? (
                            <ChevronUp size={16} />
                          ) : (
                            <ChevronDown size={16} />
                          )}
                        </button>
                      ) : (
                        <span
                          className="dir-card-toggle-spacer"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="dir-headings">
                      <div className="dir-sub-label">本章目录</div>
                      {!entry ? (
                        <div className="dir-empty-headings">
                          正在读取本章目录…
                        </div>
                      ) : entry.headings.length === 0 &&
                        entry.qaItems.length === 0 ? (
                        <div className="dir-empty-headings">
                          {entry.error
                            ? `目录读取失败：${entry.error}`
                            : entry.steps.length > 0
                              ? "暂无文内标题"
                              : "暂无文内标题，点击上方标题打开正文"}
                        </div>
                      ) : (
                        <>
                          {entry.headings.map((h, hIdx) => (
                            <button
                              key={`${note.path}-h-${hIdx}`}
                              type="button"
                              className={`dir-heading-item level-${h.level}`}
                              onClick={() => onOpenNote(note, h.text)}
                            >
                              <span
                                className={`dir-heading-bullet level-${h.level}`}
                                aria-hidden="true"
                              />
                              <span>{renderInlineHeadingMarkdown(h.text)}</span>
                            </button>
                          ))}
                          {entry.qaItems.map((qa, qaIdx) => (
                            <div
                              key={qa.id || `${note.path}-qa-${qaIdx}`}
                              className="dir-qa-group"
                            >
                              <button
                                type="button"
                                className="dir-heading-item level-1 is-qa"
                                title={qa.question}
                                onClick={() => onOpenNote(note, qa.question)}
                              >
                                <span
                                  className="dir-heading-bullet level-1"
                                  aria-hidden="true"
                                />
                                <span>
                                  {qaIdx + 1}-
                                  {renderInlineHeadingMarkdown(qa.question)}
                                </span>
                              </button>
                              {qa.answerHeadings.map((ah, ahIdx) => {
                                const subLevel = Math.min(3, ah.level + 1);
                                return (
                                  <button
                                    key={`${qa.id}-ah-${ahIdx}`}
                                    type="button"
                                    className={`dir-heading-item level-${subLevel}`}
                                    onClick={() => onOpenNote(note, ah.text)}
                                  >
                                    <span
                                      className={`dir-heading-bullet level-${subLevel}`}
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {renderInlineHeadingMarkdown(ah.text)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                  {isOpen && entry && entry.steps.length > 0 && (
                    <div className="dir-headings dir-steps">
                      <div className="dir-sub-label">本章步骤</div>
                      {entry.steps.map((step, stepIdx) => (
                        <button
                          key={`${note.path}-s-${stepIdx}`}
                          type="button"
                          className="dir-step-item"
                          title={step.body || "打开笔记查看步骤"}
                          onClick={() => onOpenNote(note)}
                        >
                          <span className="dir-step-num">{stepIdx + 1}</span>
                          <span className="dir-step-copy">
                            <span className="dir-step-title">{step.title}</span>
                            {step.body && (
                              <span className="dir-step-body">
                                {step.body.split("\n")[0]}
                              </span>
                            )}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        <footer className="dir-footer">
          <div>
            {allLoaded &&
              allQAItems.length > 0 &&
              progress.lastIndex > 0 &&
              progress.lastIndex < allQAItems.length && (
                <button
                  type="button"
                  className="dir-resume-btn"
                  onClick={() =>
                    onStartRecitation(allQAItems, progress.lastIndex)
                  }
                >
                  <CornerDownLeft size={14} />
                  从上次位置继续 · {progress.lastNoteName || "第"} 第{" "}
                  {progress.lastIndex + 1} 题
                </button>
              )}
          </div>
          <span>按当前层实时读取 · 点击子文件夹进入下一级</span>
        </footer>
      </div>

      {cardMenu?.kind === "note" &&
        (() => {
          const note = cardMenu.note;
          // 附件与剪摘成文不给重命名（对齐文件树 main.tsx 的条件）
          const renameNote =
            android === false &&
            !isAttachmentNote(note) &&
            !isClipNotePath(root, note.path)
              ? onRequestRenameNote
              : undefined;
          if (!renameNote && !onRequestTrashNote) return null;
          return (
            <AdaptiveFixedMenu
              className="qj-folder-context-menu"
              ariaLabel="文件操作菜单"
              anchorX={cardMenu.x}
              anchorY={cardMenu.y}
            >
              {renameNote && (
                <button
                  type="button"
                  role="menuitem"
                  title="修改这篇笔记的名称"
                  aria-label={`重命名文件 ${note.name}`}
                  onClick={() => {
                    setCardMenu(null);
                    renameNote(note);
                  }}
                >
                  <Pencil size={14} />
                  <span>重命名</span>
                </button>
              )}
              {renameNote && onRequestMove && (
                <button
                  type="button"
                  role="menuitem"
                  title="把这篇笔记移到别的文件夹"
                  aria-label={`移动文件 ${note.name}`}
                  onClick={() => {
                    setCardMenu(null);
                    onRequestMove({ kind: "note", note });
                  }}
                >
                  <FolderInput size={14} />
                  <span>移动到…</span>
                </button>
              )}
              {(renameNote || onRequestMove) && onRequestTrashNote && (
                <div className="qj-menu-sep" role="separator" />
              )}
              {onRequestTrashNote && (
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  aria-label={`将文件 ${note.name} ${trashCopy().menu}`}
                  onClick={() => {
                    setCardMenu(null);
                    onRequestTrashNote(note);
                  }}
                >
                  <Trash2 size={14} />
                  <span>{trashCopy().menu}</span>
                </button>
              )}
            </AdaptiveFixedMenu>
          );
        })()}

      {cardMenu?.kind === "folder" &&
        (() => {
          const folderPath = cardMenu.folder;
          const folderName = folderPath.split("/").pop() || folderPath;
          if (
            !onRequestCreateFolder &&
            !onRequestRenameFolder &&
            !onRequestTrashFolder
          )
            return null;
          return (
            <AdaptiveFixedMenu
              className="qj-folder-context-menu"
              ariaLabel="文件夹操作菜单"
              anchorX={cardMenu.x}
              anchorY={cardMenu.y}
            >
              {onRequestCreateFolder && (
                <button
                  type="button"
                  role="menuitem"
                  title="在这个文件夹中新建子文件夹"
                  aria-label={`在文件夹 ${folderName} 中新建子文件夹`}
                  onClick={() => {
                    setCardMenu(null);
                    onRequestCreateFolder(folderPath);
                  }}
                >
                  <FolderPlus size={14} />
                  <span>新建子文件夹</span>
                </button>
              )}
              {onRequestRenameFolder && (
                <button
                  type="button"
                  role="menuitem"
                  title="修改这个文件夹的名称"
                  aria-label={`重命名文件夹 ${folderName}`}
                  onClick={() => {
                    setCardMenu(null);
                    onRequestRenameFolder(folderPath);
                  }}
                >
                  <Pencil size={14} />
                  <span>重命名文件夹</span>
                </button>
              )}
              {onRequestMove && (
                <button
                  type="button"
                  role="menuitem"
                  title="把这个文件夹移到别处"
                  aria-label={`移动文件夹 ${folderName}`}
                  onClick={() => {
                    setCardMenu(null);
                    onRequestMove({ kind: "folder", path: folderPath });
                  }}
                >
                  <FolderInput size={14} />
                  <span>移动到…</span>
                </button>
              )}
              {(onRequestCreateFolder || onRequestRenameFolder) &&
                onRequestTrashFolder && (
                  <div className="qj-menu-sep" role="separator" />
                )}
              {onRequestTrashFolder && (
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  aria-label={`将文件夹 ${folderName} ${trashCopy().menu}`}
                  onClick={() => {
                    setCardMenu(null);
                    onRequestTrashFolder(folderPath);
                  }}
                >
                  <Trash2 size={14} />
                  <span>{trashCopy().menu}</span>
                </button>
              )}
            </AdaptiveFixedMenu>
          );
        })()}
    </main>
  );
}
