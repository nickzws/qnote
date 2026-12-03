import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  CornerDownLeft,
  FileDown,
  FilePlus2,
  FolderOpen,
  LayoutGrid,
  ListTree,
  Loader2,
  MessageSquare,
  Pin,
  Star,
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
  loadDirectoryEntry,
  readPinnedNotePath,
  writePinnedNotePath,
} from "./folderDirectoryCache";
import { isDirectoryNote } from "./folderDirectoryNote";
import { loadRecitationProgress } from "./recitation";
import { listDirectory } from "./storage";
import type { FavoriteEntry } from "./tags";
import type { Note } from "./types";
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

type DirectoryLayoutMode = "card" | "toc";

function loadDirectoryLayoutMode(): DirectoryLayoutMode {
  try {
    return localStorage.getItem(DIR_LAYOUT_KEY) === "toc" ? "toc" : "card";
  } catch {
    return "card";
  }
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
}: Props) {
  // Strictly load ONLY 1st-level folders and 1st-level notes of the current `folder` (#14/#15)
  const [levelFolders, setLevelFolders] = useState<string[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [summaries, setSummaries] = useState<Record<string, DirectoryEntry>>({});
  const [loadingPaths, setLoadingPaths] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [descending, setDescending] = useState(false);
  const [layoutMode, setLayoutMode] = useState<DirectoryLayoutMode>(
    loadDirectoryLayoutMode,
  );
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [pinnedPath, setPinnedPath] = useState<string | null>(null);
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
    [advanceToNext, prefetchAhead],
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

    setLoading(true);
    setExportHint("");
    setLoadError("");
    setNotes([]);
    setLevelFolders([]);
    setSummaries({});
    setLoadingPaths({});
    setExpanded({});
    setPinnedPath(null);
    setActivePath(null);

    const loadCurrentLevel = async () => {
      try {
        const listing = await listDirectory(android, root, folder);
        if (!alive || token !== folderTokenRef.current) return;

        // Only 1st-level subfolders (do NOT eagerly recurse into 2nd-level folders)
        const directFolders = listing.folders.filter(
          (f) => (f.split("/").pop() || "").toLowerCase() !== "assets",
        );
        const sorted = sortDirectoryNotes(listing.notes);
        setLevelFolders(directFolders);
        setNotes(sorted);
        setLoading(false);

        const pinned = readPinnedNotePath(root, folder);
        const pinnedNote = pinned
          ? sorted.find((note) => note.path === pinned)
          : undefined;
        if (pinned && !pinnedNote) {
          writePinnedNotePath(root, folder, null);
        }
        if (!pinnedNote) return;

        setPinnedPath(pinnedNote.path);
        setLoadingPaths({ [pinnedNote.path]: true });
        const entry = await loadDirectoryEntry(android, root, pinnedNote);
        if (!alive || token !== folderTokenRef.current) return;
        setSummaries({ [pinnedNote.path]: entry });
        setLoadingPaths({});
        setExpanded({ [pinnedNote.path]: true });
        setActivePath(pinnedNote.path);
        activePathRef.current = pinnedNote.path;
        activeSinceRef.current = performance.now();
        pendingScrollPathRef.current = pinnedNote.path;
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
  }, [root, folder, android]);

  const sortedFolders = useMemo(() => {
    const list = [...levelFolders].sort((a, b) =>
      compareNaturalNames(a.split("/").pop() || a, b.split("/").pop() || b),
    );
    return descending ? list.reverse() : list;
  }, [levelFolders, descending]);

  const visibleNotes = useMemo(() => {
    // 「目录」是自动生成的文件夹目录笔记，别让它把自己列进去
    const list = notes.filter((note) => !isDirectoryNote(note));
    return descending ? list.reverse() : list;
  }, [notes, descending]);

  notesRef.current = visibleNotes;
  summariesRef.current = summaries;
  activePathRef.current = activePath;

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

  const handleTogglePin = async (note: Note) => {
    if (pinnedPath === note.path) {
      writePinnedNotePath(root, folder, null);
      setPinnedPath(null);
      return;
    }
    writePinnedNotePath(root, folder, note.path);
    setPinnedPath(note.path);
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
          <button
            type="button"
            className={layoutMode === "toc" ? "is-active" : undefined}
            onClick={() => {
              setLayoutMode((prev) => {
                const next: DirectoryLayoutMode = prev === "toc" ? "card" : "toc";
                try {
                  localStorage.setItem(DIR_LAYOUT_KEY, next);
                } catch {
                  /* ignore */
                }
                return next;
              });
            }}
            title={
              layoutMode === "toc"
                ? "当前为目录格式（点击切换为卡片格式）"
                : "当前为卡片格式（点击切换为目录格式）"
            }
            aria-label={layoutMode === "toc" ? "切换为卡片格式" : "切换为目录格式"}
            aria-pressed={layoutMode === "toc"}
          >
            {layoutMode === "toc" ? (
              <LayoutGrid size={13} />
            ) : (
              <ListTree size={13} />
            )}
            <span className="dir-action-label">
              {layoutMode === "toc" ? "目录格式" : "卡片格式"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setDescending((v) => !v)}
            title={descending ? "自然倒序（点击切换）" : "自然排序（点击切换）"}
            aria-label={descending ? "自然倒序" : "自然排序"}
          >
            <ArrowDownUp size={13} />
            <span className="dir-action-label">
              {descending ? "自然倒序" : "自然排序"}
            </span>
          </button>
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

      <div className="dir-page">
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
          </p>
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

        {loading &&
        visibleNotes.length === 0 &&
        sortedFolders.length === 0 ? (
          <p className="hint">正在读取当前文件夹目录…</p>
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
                  return (
                    <button
                      key={fPath}
                      type="button"
                      className="dir-folder-card"
                      onClick={() => onOpenFolder(fPath)}
                    >
                      <FolderOpen size={17} className="dir-folder-icon" />
                      <span className="dir-folder-name">{name}</span>
                      <span className="dir-card-stats">点击进入下一级</span>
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
              const isPinned = pinnedPath === note.path;
              const num = String(idx + 1).padStart(2, "0");
              const entryMastered = entry
                ? entry.qaItems.filter((q) => masteredSet.has(q.id)).length
                : 0;
              const modifiedLabel = formatNoteModifiedLabel(note.modifiedMs);
              return (
                <section
                  key={note.path}
                  ref={(el) => {
                    if (el) cardRefs.current.set(note.path, el);
                    else cardRefs.current.delete(note.path);
                  }}
                  className={`dir-card ${layoutMode === "toc" ? "is-toc-row" : ""} ${isOpen ? "expanded" : ""}`}
                >
                  <div className="dir-card-head">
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
                    </button>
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
                      {!entry ||
                      entry.headings.length > 0 ||
                      entry.qaItems.length > 0 ||
                      entry.steps.length > 0 ||
                      entry.error ? (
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
    </main>
  );
}
