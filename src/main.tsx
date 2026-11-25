import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  BookOpen,
  CalendarDays,
  CircleCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Files,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  ListTree,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  decodeDocument,
  encodeDocument,
  readDefaultFormat,
  readEditorStyle,
  type EditorStyle,
  type NoteFormat,
} from "./model";
import type { Data, Note, SaveState } from "./types";
import { chooseLibrary, listDirectory, listNotes, readNote } from "./storage";
import { resolveNoteLink } from "./links";
import { readLastOpened } from "./lastOpened";
import { guardedSelection } from "./guardedSelection";
import { DocumentPanel } from "./components/DocumentPanel";
import type { EditorDocBridge } from "./EditorPane";
import { FolderDirectoryPane } from "./FolderDirectoryPane";
import { RecitationPane } from "./RecitationPane";
import { HomePane } from "./components/HomePane";
import { TasksAggregatePane } from "./components/TasksAggregatePane";
import { CalendarPane } from "./components/CalendarPane";
import { RightNotePane } from "./components/RightNotePane";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { SidebarTaskOverview } from "./components/SidebarTaskOverview";
import {
  SuijiPane,
  SuijiSidebarIndex,
  type SuijiFilterState,
} from "./components/SuijiPane";
import {
  APP_THEMES,
  applyAppTheme,
  loadAppTheme,
  saveAppTheme,
  type AppThemeId,
} from "./theme";
import {
  isSuijiPath,
  loadSuijiTagCollection,
  loadSuijiTagLevels,
  normalizeSuijiTag,
  saveSuijiTagCollection,
  saveSuijiTagLevels,
  type SuijiDayGroup,
  type SuijiEntry,
  type SuijiTagLevel,
} from "./suiji";
import { formatDailyNoteTarget } from "./libraryViews";
import { matchNoteQuery, type FullTextMatch } from "./fullTextSearch";
import {
  DIALOG_FOLDER_NAME,
  isDialogPath,
  type QAItem,
} from "./folderDirectory";
const EditorPane = lazy(() => import("./EditorPane"));
const AndroidApp = lazy(() =>
  import("./android/AndroidApp").then((m) => ({ default: m.AndroidApp })),
);
import { isAndroidWebPreview } from "./android/mockStorage";
import "./style.css";

const key = "qingji.default-format";
const editorStyleKey = "qingji.editor-style";
const showSuijiInFilesKey = "qingji.show-suiji-in-files";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [root, setRoot] = useState(localStorage.getItem("qingji.root") || "");
  const [android, setAndroid] = useState<boolean | null>(
    isAndroidWebPreview() ? true : isTauri() ? null : false,
  );
  const [notes, setNotes] = useState<Note[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [folder, setFolder] = useState("");
  const [searchNotes, setSearchNotes] = useState<Note[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searchVersion, setSearchVersion] = useState(0);
  const searchInput = useRef<HTMLInputElement>(null);
  const listingRequest = useRef(0);
  const searchGeneration = useRef(0);
  const searchCache = useRef<{
    root: string;
    notes: Note[];
    time: number;
  } | null>(null);
  const [selected, setSelected] = useState<Note | null>(null);
  const [pageReturnStack, setPageReturnStack] = useState<
    { note: Note; scrollTop: number }[]
  >([]);
  const documentScrollRef = useRef<HTMLElement | null>(null);
  const [initialScrollTop, setInitialScrollTop] = useState(0);
  const [data, setData] = useState<Data | null>(null);
  const selectionRequest = useRef(0);
  const [reloadGeneration, setReloadGeneration] = useState(0);
  const [status, setStatus] = useState<SaveState>("已保存");
  const statusRef = useRef<SaveState>("已保存");
  const [format, setFormat] = useState<NoteFormat>(
    readDefaultFormat(localStorage.getItem(key)),
  );
  const [editorStyle, setEditorStyle] = useState<EditorStyle>(
    readEditorStyle(localStorage.getItem(editorStyleKey)),
  );
  const [appTheme, setAppTheme] = useState<AppThemeId>(() => loadAppTheme());
  useEffect(() => {
    applyAppTheme(appTheme);
  }, [appTheme]);
  const handleAppThemeChange = useCallback((next: AppThemeId) => {
    setAppTheme(next);
    saveAppTheme(next);
    applyAppTheme(next);
  }, []);
  const handleEditorStyleChange = (next: EditorStyle) => {
    setEditorStyle(next);
    try {
      localStorage.setItem(editorStyleKey, next);
    } catch {
      // Ignore storage errors in restricted environments.
    }
  };
  const [settings, setSettings] = useState(false);
  const [showSuijiInFiles, setShowSuijiInFiles] = useState<boolean>(() => {
    try {
      return localStorage.getItem(showSuijiInFilesKey) === "true";
    } catch {
      return false;
    }
  });
  const handleShowSuijiInFilesChange = (next: boolean) => {
    setShowSuijiInFiles(next);
    try {
      localStorage.setItem(showSuijiInFilesKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
  };
  const [creating, setCreating] = useState(false);
  const [createTargetFolder, setCreateTargetFolder] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [creationError, setCreationError] = useState("");
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renamingNote, setRenamingNote] = useState<Note | null>(null);
  const [trashingFolder, setTrashingFolder] = useState<string | null>(null);
  const [trashingNote, setTrashingNote] = useState<Note | null>(null);
  const [folderContextMenu, setFolderContextMenu] = useState<{
    folder: string;
    x: number;
    y: number;
  } | null>(null);
  const [noteContextMenu, setNoteContextMenu] = useState<{
    note: Note;
    x: number;
    y: number;
  } | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    tab: Note;
    index: number;
    x: number;
    y: number;
  } | null>(null);
  const [folderError, setFolderError] = useState("");
  const [newName, setNewName] = useState("");
  const [newNoteKind, setNewNoteKind] = useState<"normal" | "qa">("normal");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sidebarMode, setSidebarMode] = useState<"files" | "doc">("files");
  const [sidebarTab, setSidebarTab] = useState<
    "files" | "suiji" | "tasks" | "calendar"
  >("files");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [writingMode, setWritingMode] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const applyFullscreen = useCallback((next: boolean) => {
    if (isTauri()) {
      void getCurrentWindow()
        .setFullscreen(next)
        .catch(() => {});
    } else if (typeof document !== "undefined") {
      if (next && document.documentElement.requestFullscreen) {
        void document.documentElement.requestFullscreen().catch(() => {});
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }
    }
  }, []);
  const toggleWritingMode = useCallback(
    (next: boolean) => {
      setWritingMode(next);
      if (next) setPresentationMode(false);
      applyFullscreen(next);
    },
    [applyFullscreen],
  );
  const togglePresentationMode = useCallback(
    (next: boolean) => {
      setPresentationMode(next);
      if (next) setWritingMode(false);
      applyFullscreen(next);
    },
    [applyFullscreen],
  );
  useEffect(() => {
    if (!writingMode && !presentationMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (presentationMode) togglePresentationMode(false);
        if (writingMode) toggleWritingMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [writingMode, presentationMode, toggleWritingMode, togglePresentationMode]);
  const autoCollapsedBySplitRef = useRef(false);
  const handleHighlightSplitChange = useCallback((splitOpen: boolean) => {
    if (splitOpen) {
      setSidebarCollapsed((prev) => {
        if (!prev) {
          autoCollapsedBySplitRef.current = true;
          return true;
        }
        return prev;
      });
    } else if (autoCollapsedBySplitRef.current) {
      autoCollapsedBySplitRef.current = false;
      setSidebarCollapsed(false);
    }
  }, []);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const expandedFoldersRef = useRef<Record<string, boolean>>({});
  const [folderChildren, setFolderChildren] = useState<
    Record<string, { folders: string[]; notes: Note[] }>
  >({});
  const [docBridge, setDocBridge] = useState<EditorDocBridge | null>(null);
  const [viewMode, setViewMode] = useState<
    "note" | "home" | "directory" | "tasks" | "calendar" | "recite" | "suiji"
  >("note");
  const [suijiDays, setSuijiDays] = useState<SuijiDayGroup[]>([]);
  const [suijiSavedTags, setSuijiSavedTags] = useState<string[]>(() =>
    loadSuijiTagCollection(localStorage.getItem("qingji.root") || ""),
  );
  const [suijiTagLevels, setSuijiTagLevels] = useState<
    Record<string, SuijiTagLevel>
  >(() => loadSuijiTagLevels(localStorage.getItem("qingji.root") || ""));
  const [suijiFilter, setSuijiFilter] = useState<SuijiFilterState>({
    quick: "all",
    tag: null,
    date: null,
  });

  useEffect(() => {
    setSuijiSavedTags(loadSuijiTagCollection(root));
    setSuijiTagLevels(loadSuijiTagLevels(root));
  }, [root]);

  const handleChangeSuijiTagLevel = useCallback(
    (tag: string, level: SuijiTagLevel) => {
      setSuijiTagLevels((prev) => {
        const next = { ...prev, [tag]: level };
        saveSuijiTagLevels(root, next);
        return next;
      });
    },
    [root],
  );

  const handleAddSuijiTag = useCallback(
    (rawTag: string) => {
      const clean = normalizeSuijiTag(rawTag);
      if (!clean) return;
      setSuijiSavedTags((prev) => {
        if (prev.includes(clean)) return prev;
        const next = [...prev, clean];
        saveSuijiTagCollection(root, next);
        return next;
      });
    },
    [root],
  );

  const handleRemoveSuijiTag = useCallback(
    (tagToRemove: string) => {
      setSuijiSavedTags((prev) => {
        if (!prev.includes(tagToRemove)) return prev;
        const next = prev.filter((t) => t !== tagToRemove);
        saveSuijiTagCollection(root, next);
        return next;
      });
    },
    [root],
  );
  const [suijiActiveDate, setSuijiActiveDate] = useState<string | null>(null);
  const [suijiJumpDate, setSuijiJumpDate] = useState<{
    date: string;
    seq: number;
  } | null>(null);
  const [suijiDeleteTag, setSuijiDeleteTag] = useState<{
    tag: string;
    seq: number;
  } | null>(null);
  const [reciteSession, setReciteSession] = useState<{
    items: QAItem[];
    startIndex: number;
    returnTo?: "directory" | "note";
  } | null>(null);
  const [pendingHeading, setPendingHeading] = useState<string | undefined>(
    undefined,
  );
  const [openTabs, setOpenTabs] = useState<Note[]>([]);
  const openTabsRef = useRef<Note[]>([]);
  openTabsRef.current = openTabs;
  const [rightPaneNote, setRightPaneNote] = useState<{
    note: Note;
    data: Data;
  } | null>(null);
  const openInRightPane = useCallback(
    async (note: Note) => {
      if (!root) return;
      try {
        const d = await readNote(android === true, root, note.path);
        setRightPaneNote({ note, data: d });
      } catch (e) {
        setError(errorText(e));
      }
    },
    [root, android],
  );
  useEffect(() => {
    if (!selected) return;
    setOpenTabs((prev) => {
      const exists = prev.some((t) => t.path === selected.path);
      if (exists) {
        return prev.map((t) => (t.path === selected.path ? selected : t));
      }
      return [...prev.slice(-11), selected];
    });
  }, [selected]);
  const [bodyMatches, setBodyMatches] = useState<Record<string, FullTextMatch>>(
    {},
  );
  const writePending = useRef(false);

  useEffect(() => {
    const q = query.trim();
    if (!q || !root || searchLoading || searchNotes.length === 0) {
      setBodyMatches({});
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void Promise.all(
        searchNotes.slice(0, 80).map(async (n) => {
          try {
            const d = await readNote(android === true, root, n.path);
            return matchNoteQuery(n, d.content, q);
          } catch {
            return null;
          }
        }),
      ).then((results) => {
        if (!active) return;
        const map: Record<string, FullTextMatch> = {};
        for (const r of results) {
          if (r) map[r.note.path] = r;
        }
        setBodyMatches(map);
      });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, root, android, searchLoading, searchNotes]);

  const exportFolderDirectory = async (markdown: string): Promise<string> => {
    if (!root) throw new Error("请先选择笔记文件夹");
    let candidate = "目录";
    let createdPath = "";
    for (let attempt = 1; attempt <= 20; attempt++) {
      candidate = attempt === 1 ? "目录" : `目录 ${attempt}`;
      try {
        createdPath = await invoke<string>("create_note", {
          root,
          folder,
          name: candidate,
          format: "markdown",
        });
        break;
      } catch (e) {
        if (attempt === 20) throw e;
      }
    }
    const saved = await invoke<Data>("read_note", { root, path: createdPath });
    await invoke<string>("save_note", {
      root,
      path: createdPath,
      content: markdown,
      expectedRevision: saved.revision,
    });
    await refresh(root, folder);
    return createdPath;
  };

  const openOrCreateDailyNote = async (date: Date) => {
    if (!root || statusRef.current !== "已保存" || writePending.current) return;
    const target = formatDailyNoteTarget(date);
    const yearName = String(date.getFullYear());
    // Ensure Diary / YYYY / YYYYMM directories exist
    const dirs: [string, string][] = [
      ["", "Diary"],
      ["Diary", yearName],
      [`Diary/${yearName}`, target.monthDir],
    ];
    for (const [parent, name] of dirs) {
      try {
        await invoke("create_directory", { root, folder: parent, name });
      } catch {
        // Directory may already exist
      }
    }
    const createdPath = await invoke<string>("create_note", {
      root,
      folder: target.folder,
      name: target.name,
      format,
    });
    const note: Note = {
      path: createdPath,
      name: target.name,
      folder: target.folder,
      format: format === "markdown" ? "md" : "qingji",
    };
    setFolder(target.folder);
    await refresh(root, target.folder);
    await select(note);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.metaKey || event.altKey || event.shiftKey) return;
      const k = event.key.toLowerCase();
      if (k === "k") {
        event.preventDefault();
        setSidebarCollapsed(false);
        setSidebarMode("files");
        setTimeout(() => {
          searchInput.current?.focus();
          searchInput.current?.select();
        }, 0);
      } else if (k === "\\") {
        event.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (k === ",") {
        event.preventDefault();
        setSettings((v) => !v);
      } else if (k === "w" && selected && statusRef.current === "已保存" && !busy) {
        event.preventDefault();
        closeTab(selected.path);
      } else if (k === "n" && root && android === false && statusRef.current === "已保存" && !busy) {
        event.preventDefault();
        selectionRequest.current++;
        setCreateTargetFolder(folder);
        setCreationError("");
        setNewName("");
        setCreating(true);
      } else if (root && statusRef.current === "已保存" && !busy && ["1", "2", "3", "4"].includes(k)) {
        event.preventDefault();
        selectionRequest.current++;
        setSelected(null);
        setData(null);
        setViewMode(
          k === "1"
            ? "home"
            : k === "2"
              ? "directory"
              : k === "3"
                ? "tasks"
                : "calendar",
        );
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [root, android, busy, selected]);
  useEffect(() => {
    if (isTauri())
      void invoke<string>("platform")
        .then((p) => setAndroid(p === "android"))
        .catch((e) => {
          setError(errorText(e));
          setAndroid(false);
        });
  }, []);
  const handleStatus = useCallback((s: SaveState) => {
    statusRef.current = s;
    setStatus(s);
  }, []);
  useEffect(() => {
    if (!root || !isTauri() || android !== false) return;
    const previous = readLastOpened(
      localStorage.getItem("qingji.last-open"),
      root,
    );
    if (!previous) return;
    const request = ++selectionRequest.current;
    let active = true;
    void readNote(android, root, previous.path)
      .then((saved) => {
        if (
          !active ||
          request !== selectionRequest.current ||
          statusRef.current !== "已保存"
        )
          return;
        if (previous.format === "qingji") decodeDocument(saved.content);
        setFolder(previous.folder);
        setSelected(previous);
        setData(saved);
      })
      .catch(() => {
        /* The library remains usable if the note is missing or temporarily unavailable. */
      });
    return () => {
      active = false;
    };
  }, [root, android]);
  useEffect(() => {
    if (android === false && root && selected && data)
      localStorage.setItem(
        "qingji.last-open",
        JSON.stringify({ root, path: selected.path }),
      );
  }, [root, selected, data, android]);
  useEffect(() => {
    if (!isTauri() || android !== false) return;
    let dispose: undefined | (() => void);
    let active = true;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (statusRef.current !== "已保存" || writePending.current) {
          event.preventDefault();
          setError(
            writePending.current || statusRef.current === "正在导出"
              ? "文件操作尚未完成，请稍后再关闭。"
              : "当前笔记尚未保存，请等待保存或处理错误后再关闭。",
          );
        }
      })
      .then((unlisten) => {
        if (active) dispose = unlisten;
        else unlisten();
      })
      .catch((e) => setError(errorText(e)));
    return () => {
      active = false;
      dispose?.();
    };
  }, [android]);
  const loadFolderChildren = useCallback(
    async (path: string, dir: string) => {
      if (!path || !dir || !isTauri() || android === null) return;
      try {
        const listing = await listDirectory(android === true, path, dir);
        setFolderChildren((prev) => ({
          ...prev,
          [dir]: { folders: listing.folders, notes: listing.notes },
        }));
      } catch {
        // Ignore individual subfolder load failures so the rest of the tree stays usable.
      }
    },
    [android],
  );
  const toggleFolderExpand = useCallback(
    (dir: string) => {
      selectionRequest.current++;
      setFolder(dir);
      setSelected(null);
      setData(null);
      setViewMode("directory");
      const nextOpen = !expandedFoldersRef.current[dir];
      const nextMap = { ...expandedFoldersRef.current, [dir]: nextOpen };
      expandedFoldersRef.current = nextMap;
      setExpandedFolders(nextMap);
      if (nextOpen && root) {
        void loadFolderChildren(root, dir);
      }
    },
    [root, loadFolderChildren],
  );
  useEffect(() => {
    if (!folderContextMenu && !noteContextMenu && !tabContextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".qj-folder-context-menu")) return;
      setFolderContextMenu(null);
      setNoteContextMenu(null);
      setTabContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFolderContextMenu(null);
        setNoteContextMenu(null);
        setTabContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [folderContextMenu, noteContextMenu, tabContextMenu]);
  useEffect(() => {
    expandedFoldersRef.current = {};
    setExpandedFolders({});
    setFolderChildren({});
  }, [root]);
  useEffect(() => {
    if (!root || !selected?.folder || !isTauri() || android === null) return;
    const parts = selected.folder.split("/").filter(Boolean);
    const ancestors: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      ancestors.push(parts.slice(0, i + 1).join("/"));
    }
    if (!ancestors.length) return;
    const nextMap = { ...expandedFoldersRef.current };
    let changed = false;
    for (const anc of ancestors) {
      if (!nextMap[anc]) {
        nextMap[anc] = true;
        changed = true;
      }
    }
    if (changed) {
      expandedFoldersRef.current = nextMap;
      setExpandedFolders(nextMap);
    }
    for (const anc of ancestors) {
      void loadFolderChildren(root, anc);
    }
  }, [root, selected?.folder, android, loadFolderChildren]);
  const refresh = useCallback(
    async (path: string, dir: string) => {
      const request = ++listingRequest.current;
      searchGeneration.current++;
      searchCache.current = null;
      setSearchVersion((version) => version + 1);
      try {
        const listing = await listDirectory(android === true, path, "");
        if (request !== listingRequest.current) return;
        setNotes(listing.notes);
        setFolders(listing.folders);
        setError("");
        const dirsToRefresh = new Set<string>(
          Object.entries(expandedFoldersRef.current)
            .filter(([, open]) => open)
            .map(([k]) => k),
        );
        if (dir) {
          dirsToRefresh.add(dir);
        }
        if (dirsToRefresh.size > 0) {
          const entries = await Promise.all(
            Array.from(dirsToRefresh).map(async (d) => {
              try {
                const sub = await listDirectory(android === true, path, d);
                return [d, { folders: sub.folders, notes: sub.notes }] as const;
              } catch {
                return null;
              }
            }),
          );
          if (request !== listingRequest.current) return;
          setFolderChildren((prev) => {
            const next = { ...prev };
            for (const entry of entries) {
              if (entry) next[entry[0]] = entry[1];
            }
            return next;
          });
        }
      } catch (e) {
        if (request === listingRequest.current) setError(errorText(e));
      }
    },
    [android],
  );
  useEffect(() => {
    if (root && isTauri() && android !== null) void refresh(root, "");
  }, [root, refresh, android]);
  useEffect(() => {
    if (!root || !isTauri() || android !== false) return;
    const onFocus = () => {
      if (!writePending.current) void refresh(root, folder);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [root, folder, refresh, android]);
  useEffect(() => {
    if (!query.trim() || !root || !isTauri() || android === null) {
      setSearchNotes([]);
      setSearchLoading(false);
      setSearchFailed(false);
      return;
    }
    let alive = true;
    const generation = searchGeneration.current;
    setSearchLoading(true);
    setSearchFailed(false);
    const timer = setTimeout(() => {
      const cache = searchCache.current;
      if (cache && cache.root === root && Date.now() - cache.time < 10000) {
        setSearchNotes(cache.notes);
        setSearchLoading(false);
        return;
      }
      void listNotes(android, root)
        .then((items) => {
          if (alive && generation === searchGeneration.current) {
            searchCache.current = { root, notes: items, time: Date.now() };
            setSearchNotes(items);
            setSearchLoading(false);
          }
        })
        .catch((e) => {
          if (alive && generation === searchGeneration.current) {
            setSearchLoading(false);
            setSearchFailed(true);
            setSearchNotes([]);
            setError(errorText(e));
          }
        });
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [root, query, android, searchVersion]);
  const pickRoot = async () => {
    if (
      android === null ||
      busy ||
      statusRef.current !== "已保存" ||
      writePending.current
    )
      return;
    const request = ++selectionRequest.current;
    setBusy(true);
    try {
      const result = await guardedSelection(
        () => chooseLibrary(android === true),
        () => request === selectionRequest.current,
        () => statusRef.current === "已保存" && !writePending.current,
      );
      if (result.kind === "cancelled") return;
      if (result.kind === "dirty") {
        setError("当前笔记有未保存的修改，请等待保存后再切换笔记库。");
        return;
      }
      const chosen = result.value;
      if (typeof chosen === "string") {
        setRoot(chosen);
        setFolder("");
        localStorage.setItem("qingji.root", chosen);
        setSelected(null);
        setData(null);
        setPageReturnStack([]);
        setInitialScrollTop(0);
      }
    } catch (e) {
      if (request === selectionRequest.current) setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const select = async (note: Note, scrollTop = 0) => {
    if (status !== "已保存" || busy) return false;
    const request = ++selectionRequest.current;
    setBusy(true);
    try {
      const result = await guardedSelection(
        () => readNote(android === true, root, note.path),
        () => request === selectionRequest.current,
        () => statusRef.current === "已保存",
      );
      if (result.kind === "cancelled") return false;
      if (result.kind === "dirty") {
        setError("当前笔记有未保存的修改，请等待保存后再切换。");
        return false;
      }
      const d = result.value;
      if (note.format === "qingji") decodeDocument(d.content);
      setInitialScrollTop(scrollTop);
      setSelected(note);
      setData(d);
      setViewMode("note");
      setError("");
      return true;
    } catch (e) {
      if (request === selectionRequest.current) setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const closeTab = (path: string) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openTabsRef.current;
    const idx = current.findIndex((t) => t.path === path);
    const nextTabs = current.filter((t) => t.path !== path);
    setOpenTabs(nextTabs);
    if (selected?.path === path) {
      if (nextTabs.length > 0) {
        const nextTarget = nextTabs[Math.min(idx >= 0 ? idx : 0, nextTabs.length - 1)];
        setPendingHeading(undefined);
        void select(nextTarget);
      } else {
        setSelected(null);
        setData(null);
        setViewMode(root ? "home" : "note");
      }
    }
  };
  const closeTabsLeft = (index: number) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openTabsRef.current;
    if (index <= 0 || index >= current.length) return;
    const kept = current.slice(index);
    setOpenTabs(kept);
    if (selected && !kept.some((t) => t.path === selected.path)) {
      setPendingHeading(undefined);
      void select(kept[0]);
    }
  };
  const closeTabsRight = (index: number) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openTabsRef.current;
    if (index < 0 || index >= current.length - 1) return;
    const kept = current.slice(0, index + 1);
    setOpenTabs(kept);
    if (selected && !kept.some((t) => t.path === selected.path)) {
      setPendingHeading(undefined);
      void select(kept[kept.length - 1]);
    }
  };
  const reload = async () => {
    if (!selected) return false;
    try {
      const d = await readNote(android === true, root, selected.path);
      if (selected.format === "qingji") decodeDocument(d.content);
      setInitialScrollTop(documentScrollRef.current?.scrollTop || 0);
      setData(d);
      setReloadGeneration((generation) => generation + 1);
      handleStatus("已保存");
      setError("");
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };
  const openPage = async (filename: string) => {
    if (!selected) return;
    if (status !== "已保存" || busy) {
      setError("请先完成当前笔记的保存，再打开链接。");
      return;
    }
    const target = resolveNoteLink(selected.folder, filename);
    if (!target) {
      setError("无法打开此链接，请检查笔记路径。");
      return;
    }
    if (target.path === selected.path) return;
    const scrollTop = documentScrollRef.current?.scrollTop || 0;
    if (await select(target)) {
      setPageReturnStack((previous) => [
        ...previous.slice(-49),
        { note: selected, scrollTop },
      ]);
      setQuery("");
      setFolder(target.folder);
    }
  };
  const returnToPage = async () => {
    const previous = pageReturnStack.at(-1);
    if (!previous || statusRef.current !== "已保存" || busy) return;
    if (await select(previous.note, previous.scrollTop)) {
      setPageReturnStack((stack) => stack.slice(0, -1));
      setQuery("");
      setFolder(previous.note.folder);
    }
  };
  const createFolder = async () => {
    const name = newName.trim();
    if (!name || writePending.current || statusRef.current !== "已保存") return;
    writePending.current = true;
    setBusy(true);
    try {
      await invoke("create_directory", { root, folder, name });
      await refresh(root, folder);
      setCreatingFolder(false);
      setNewName("");
      setError("");
    } catch (e) {
      setCreationError(errorText(e));
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };
  const renameFolder = async () => {
    if (
      !renamingFolder ||
      !newName.trim() ||
      busy ||
      writePending.current ||
      statusRef.current !== "已保存"
    )
      return;
    if (
      selected &&
      (selected.folder === renamingFolder ||
        selected.folder.startsWith(`${renamingFolder}/`))
    ) {
      setFolderError("请先切换到此文件夹以外的笔记，再重命名。");
      return;
    }
    if (newName.trim() === renamingFolder.split("/").pop()) {
      setRenamingFolder(null);
      return;
    }
    writePending.current = true;
    setBusy(true);
    setFolderError("");
    try {
      const newPath = await invoke<string>("rename_folder", {
        root,
        path: renamingFolder,
        name: newName,
      });
      setPageReturnStack((stack) =>
        stack.map((entry) => {
          const note = entry.note;
          if (
            note.folder !== renamingFolder &&
            !note.folder.startsWith(`${renamingFolder}/`)
          )
            return entry;
          const nextFolder = newPath + note.folder.slice(renamingFolder.length);
          const filename = note.path.split("/").pop()!;
          return {
            ...entry,
            note: {
              ...note,
              folder: nextFolder,
              path: `${nextFolder}/${filename}`,
            },
          };
        }),
      );
      await refresh(root, folder);
      setRenamingFolder(null);
      setNewName("");
    } catch (e) {
      setFolderError(errorText(e));
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };
  const trashFolder = async () => {
    if (
      !trashingFolder ||
      busy ||
      writePending.current ||
      statusRef.current !== "已保存"
    )
      return;
    if (
      selected &&
      (selected.folder === trashingFolder ||
        selected.folder.startsWith(`${trashingFolder}/`))
    ) {
      setFolderError("请先切换到此文件夹以外的笔记，再移入废纸篓。");
      return;
    }
    writePending.current = true;
    setBusy(true);
    setFolderError("");
    try {
      await invoke("trash_folder", { root, path: trashingFolder });
      setPageReturnStack((stack) =>
        stack.filter(
          ({ note }) =>
            note.folder !== trashingFolder &&
            !note.folder.startsWith(`${trashingFolder}/`),
        ),
      );
      await refresh(root, folder);
      setTrashingFolder(null);
    } catch (e) {
      setFolderError(errorText(e));
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };
  const trashNoteFromTree = async () => {
    if (
      !trashingNote ||
      !root ||
      android !== false ||
      writePending.current ||
      statusRef.current !== "已保存"
    )
      return;
    writePending.current = true;
    setBusy(true);
    setFolderError("");
    try {
      const latest = await readNote(false, root, trashingNote.path);
      await invoke("trash_note", {
        root,
        path: trashingNote.path,
        expectedRevision: latest.revision,
      });
      if (selected?.path === trashingNote.path) {
        setSelected(null);
        setData(null);
        setViewMode("home");
      }
      setPageReturnStack((stack) =>
        stack.filter(({ note }) => note.path !== trashingNote.path),
      );
      await refresh(root, trashingNote.folder);
      setTrashingNote(null);
    } catch (e) {
      setFolderError(errorText(e));
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };
  const renameSidebarNote = async () => {
    const target = renamingNote;
    const name = newName.trim();
    if (!target || !name || writePending.current || statusRef.current !== "已保存")
      return;
    if (name === target.name) {
      setRenamingNote(null);
      setNewName("");
      return;
    }
    selectionRequest.current++;
    writePending.current = true;
    setBusy(true);
    try {
      const currentData = await invoke<Data>("read_note", {
        root,
        path: target.path,
      });
      const nextPath = await invoke<string>("rename_note", {
        root,
        path: target.path,
        name,
        expectedRevision: currentData.revision,
      });
      const filename = nextPath.split("/").pop() || nextPath;
      const nextName = filename.replace(/\.(qingji|md)$/, "");
      if (selected?.path === target.path) {
        setSelected({
          ...selected,
          path: nextPath,
          name: nextName,
        });
      }
      setPageReturnStack((stack) =>
        stack.map((item) =>
          item.note.path === target.path
            ? { ...item, note: { ...item.note, path: nextPath, name: nextName } }
            : item,
        ),
      );
      await refresh(root, target.folder);
      setRenamingNote(null);
      setNewName("");
      setFolderError("");
    } catch (e) {
      setFolderError(errorText(e));
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };
  const create = async () => {
    const name = newName.trim();
    if (!name || writePending.current || statusRef.current !== "已保存") return;
    selectionRequest.current++;
    writePending.current = true;
    setBusy(true);
    let created = false;
    try {
      const targetFormat: NoteFormat =
        newNoteKind === "qa" ? "qingji" : format;
      let targetFolder = createTargetFolder;
      if (newNoteKind === "qa" && !targetFolder) {
        targetFolder = DIALOG_FOLDER_NAME;
        try {
          await invoke("create_directory", {
            root,
            folder: "",
            name: DIALOG_FOLDER_NAME,
          });
        } catch {
          // Folder may already exist; ignore and proceed to create note inside it.
        }
      }
      if (targetFolder) {
        const parts = targetFolder.split("/").filter(Boolean);
        const nextExpanded = { ...expandedFoldersRef.current };
        for (let i = 0; i < parts.length; i++) {
          nextExpanded[parts.slice(0, i + 1).join("/")] = true;
        }
        expandedFoldersRef.current = nextExpanded;
        setExpandedFolders(nextExpanded);
        setFolder(targetFolder);
      }
      const path = await invoke<string>("create_note", {
        root,
        folder: targetFolder,
        name,
        format: targetFormat,
      });
      created = true;
      let d = await invoke<Data>("read_note", { root, path });
      if (newNoteKind === "qa") {
        const qaContent = encodeDocument({
          type: "doc",
          content: [
            {
              type: "qaBlock",
              attrs: { question: "", collapsed: false },
              content: [{ type: "paragraph" }],
            },
            { type: "paragraph" },
          ],
        });
        const nextRev = await invoke<string>("save_note", {
          root,
          path,
          content: qaContent,
          expectedRevision: d.revision,
        });
        d = { content: qaContent, revision: nextRev };
      }
      await refresh(root, targetFolder);
      const n: Note = {
        path,
        name: name.trim(),
        folder: targetFolder,
        format: targetFormat === "markdown" ? "md" : "qingji",
      };
      if (statusRef.current !== "已保存") {
        setCreationError(
          "文件已创建。当前笔记出现未保存的修改，请保存后从列表打开新文件。",
        );
        return;
      }
      setSelected(n);
      setData(d);
      setViewMode("note");
      setSidebarMode("doc");
      setInitialScrollTop(0);
      setPageReturnStack([]);
      setCreating(false);
      setNewName("");
      setNewNoteKind("normal");
      setError("");
    } catch (e) {
      setCreationError(
        created ? `文件已创建，但打开失败：${errorText(e)}` : errorText(e),
      );
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };
  const convertSuijiToNote = useCallback(
    async (entry: SuijiEntry) => {
      if (!root || android !== false || statusRef.current !== "已保存") return;
      const firstLine =
        entry.content
          .split(/\r?\n/)[0]
          ?.replace(/^[>#\-\s[\]xX]+/, "")
          .trim() || `随记 ${entry.date} ${entry.time}`;
      const title = firstLine.slice(0, 24).replace(/[\\/:*?"<>|]/g, "") || `随记-${entry.date}`;
      try {
        const path = await invoke<string>("create_note", {
          root,
          folder,
          name: title,
          format: "markdown",
        });
        const created = await invoke<Data>("read_note", { root, path });
        await invoke<string>("save_note", {
          root,
          path,
          content: `# ${title}\n\n${entry.content}\n`,
          expectedRevision: created.revision,
        });
        await refresh(root, folder);
        const updated = await invoke<Data>("read_note", { root, path });
        const nextNote: Note = {
          path,
          name: title,
          folder,
          format: "md",
        };
        setSelected(nextNote);
        setData(updated);
        setViewMode("note");
        setSidebarTab("files");
      } catch (e) {
        setError(`转为笔记失败：${errorText(e)}`);
      }
    },
    [root, android, folder],
  );
  const renderTreeLevel = (
    folderList: string[],
    noteList: Note[],
    depth: number,
    visited: Set<string> = new Set(),
  ): React.ReactNode => {
    const indentPx = 10 + depth * 14;
    const visibleFolders = showSuijiInFiles
      ? folderList
      : folderList.filter((f) => !isSuijiPath(f));
    const visibleNotes = showSuijiInFiles
      ? noteList
      : noteList.filter((n) => !isSuijiPath(n.path));
    return (
      <>
        {visibleFolders.map((f) => {
          if (visited.has(f)) return null;
          const isOpen = !!expandedFolders[f];
          const childData = folderChildren[f];
          const nextVisited = new Set(visited);
          nextVisited.add(f);
          const childFolders = childData
            ? childData.folders.filter((cf) => !nextVisited.has(cf))
            : [];
          const childNotes = childData ? childData.notes : [];
          const name = f.split("/").pop() || f;
          const isActiveFolder = folder === f && !selected && viewMode === "directory";
          return (
            <React.Fragment key={f}>
              <div className="folder-row">
                <button
                  type="button"
                  className={
                    "note tree-folder-btn " + (isActiveFolder ? "active" : "")
                  }
                  style={{ paddingLeft: indentPx }}
                  aria-expanded={isOpen}
                  disabled={status !== "已保存" || busy}
                  onClick={() => toggleFolderExpand(f)}
                  onContextMenu={(e) => {
                    if (android !== false || status !== "已保存" || busy) return;
                    e.preventDefault();
                    setNoteContextMenu(null);
                    setFolderContextMenu({
                      folder: f,
                      x: Math.min(e.clientX, Math.max(12, window.innerWidth - 172)),
                      y: Math.min(e.clientY, Math.max(12, window.innerHeight - 132)),
                    });
                  }}
                >
                  <span className="tree-chevron">
                    {isOpen ? (
                      <ChevronDown size={13} />
                    ) : (
                      <ChevronRight size={13} />
                    )}
                  </span>
                  {isSuijiPath(f) ? (
                    <Sparkles size={15} className="tree-suiji-icon" />
                  ) : isDialogPath(f) ? (
                    <MessageSquare size={15} className="tree-dialog-icon" />
                  ) : isOpen ? (
                    <FolderOpen size={15} />
                  ) : (
                    <Folder size={15} />
                  )}
                  <span className="tree-label">{name}</span>
                </button>
              </div>
              {isOpen &&
                childData &&
                (childFolders.length > 0 || childNotes.length > 0 ? (
                  renderTreeLevel(childFolders, childNotes, depth + 1, nextVisited)
                ) : (
                  <div
                    className="tree-empty"
                    style={{ paddingLeft: indentPx + 22 }}
                  >
                    空文件夹
                  </div>
                ))}
            </React.Fragment>
          );
        })}
        {visibleNotes.map((n) => (
          <div key={n.path} className="tree-note-row">
            <button
              type="button"
              className={
                "note tree-note-btn " + (selected?.path === n.path ? "active" : "")
              }
              style={{ paddingLeft: indentPx + (depth > 0 ? 14 : 0) }}
              onClick={() => {
                setPendingHeading(undefined);
                if (n.folder !== folder) setFolder(n.folder);
                void select(n).then((opened) => {
                  if (opened && selected?.path !== n.path) setPageReturnStack([]);
                });
              }}
              onContextMenu={(e) => {
                if (android !== false || status !== "已保存" || busy) return;
                e.preventDefault();
                setFolderContextMenu(null);
                setNoteContextMenu({
                  note: n,
                  x: Math.min(e.clientX, Math.max(12, window.innerWidth - 172)),
                  y: Math.min(e.clientY, Math.max(12, window.innerHeight - 108)),
                });
              }}
              disabled={status !== "已保存" || busy}
            >
              {isSuijiPath(n.path) ? (
                <Sparkles size={15} className="tree-suiji-icon" />
              ) : isDialogPath(n.path) ? (
                <MessageSquare size={15} className="tree-dialog-icon" />
              ) : (
                <FileText size={15} />
              )}
              <span className="tree-label">{n.name}</span>
            </button>
            <button
              type="button"
              className="tree-note-right-open"
              title="在右侧边栏打开"
              aria-label={`在右侧边栏打开 ${n.name}`}
              onClick={() => void openInRightPane(n)}
            >
              <PanelRightOpen size={13} />
            </button>
          </div>
        ))}
      </>
    );
  };
  const shouldRenderAndroid: boolean = android === true;
  if (shouldRenderAndroid) {
    return (
      <Suspense fallback={null}>
        <AndroidApp />
      </Suspense>
    );
  }
  const isFocusFullscreen = writingMode || presentationMode;
  return (
    <div className={"app " + (isFocusFullscreen ? "is-writing-mode" : "")}>
      {isFocusFullscreen ? null : sidebarCollapsed ? (
        <div className="qj-sidebar-collapsed-rail">
          <button
            type="button"
            className="qj-expand-btn"
            title="展开侧栏"
            aria-label="展开侧栏"
            onClick={() => setSidebarCollapsed(false)}
          >
            <PanelLeftOpen size={16} />
          </button>
        </div>
      ) : (
        <aside className={"sidebar " + (selected ? "has-selection" : "")}>
        <div className="brand">
          <BookOpen size={19} /> <strong>轻记</strong>
          <button
            type="button"
            className="qj-brand-collapse-btn"
            title="收起左侧栏（⌘\）"
            aria-label="收起左侧栏"
            onClick={() => setSidebarCollapsed(true)}
          >
            <PanelLeftClose size={17} />
          </button>
        </div>
        <div
          className={
            "qj-sidebar-top-zone " + (query.trim() ? "is-pinned" : "")
          }
        >
          <button
            className="library"
            disabled={status !== "已保存" || android === null || busy}
            onClick={() => void pickRoot()}
          >
            <FolderOpen size={17} />
            <span>
              {root
                ? android
                  ? "我的笔记"
                  : root.split("/").filter(Boolean).pop()
                : "选择笔记文件夹"}
            </span>
          </button>
          <div className="qj-sidebar-top-reveal">
            <div className="search">
              <Search size={16} />
              <input
                ref={searchInput}
                placeholder={
                  sidebarTab === "suiji"
                    ? "搜索笔记或随记"
                    : sidebarTab === "tasks"
                      ? "搜索任务或笔记..."
                      : "搜索笔记标题"
                }
                aria-label="搜索笔记标题"
                value={query}
                onChange={(e) => {
                  selectionRequest.current++;
                  if (sidebarMode === "doc") setSidebarMode("files");
                  setQuery(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setQuery("");
                    e.currentTarget.blur();
                  }
                }}
              />
              {android === false && <kbd>⌘ K</kbd>}
            </div>
            <div className="qj-primary-nav" role="tablist" aria-label="一级导航">
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "files"}
            className={sidebarTab === "files" ? "active" : ""}
            disabled={status !== "已保存" || busy}
            onClick={() => {
              setSidebarTab("files");
              if (viewMode === "suiji" || viewMode === "calendar" || viewMode === "tasks") {
                setViewMode(selected ? "note" : "home");
              }
            }}
          >
            <Files size={13} />
            <span>文件</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "suiji"}
            className={sidebarTab === "suiji" ? "active" : ""}
            disabled={status !== "已保存" || busy}
            onClick={() => {
              selectionRequest.current++;
              setSidebarTab("suiji");
              setViewMode("suiji");
            }}
          >
            <Sparkles size={13} />
            <span>随记</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "tasks"}
            className={sidebarTab === "tasks" ? "active" : ""}
            disabled={status !== "已保存" || busy}
            onClick={() => {
              setSidebarTab("tasks");
              if (!selected && root) {
                setViewMode("tasks");
              } else if (viewMode === "suiji") {
                setViewMode(selected ? "note" : "tasks");
              }
            }}
          >
            <CircleCheck size={13} />
            <span>任务</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === "calendar"}
            className={sidebarTab === "calendar" ? "active" : ""}
            disabled={status !== "已保存" || busy}
            onClick={() => {
              selectionRequest.current++;
              setSidebarTab("calendar");
              setSelected(null);
              setData(null);
              setViewMode("calendar");
            }}
          >
            <CalendarDays size={13} />
            <span>日历</span>
          </button>
        </div>
        </div>
        </div>
        {sidebarTab === "files" && (
          <div
            className="qj-sidebar-mode-toggle"
            role="tablist"
            aria-label="文件与目录模式切换"
          >
            <button
              type="button"
              role="tab"
              aria-selected={sidebarMode === "files"}
              className={sidebarMode === "files" ? "active" : ""}
              onClick={() => setSidebarMode("files")}
            >
              <FolderTree size={13} />
              <span>文件</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sidebarMode === "doc"}
              className={sidebarMode === "doc" ? "active" : ""}
              disabled={!(selected && data && docBridge)}
              title={
                selected && data && docBridge
                  ? "切换到当前文章目录"
                  : "打开一篇笔记后可查看目录"
              }
              onClick={() => setSidebarMode("doc")}
            >
              <ListTree size={13} />
              <span>目录</span>
            </button>
          </div>
        )}
        {sidebarTab === "files" &&
          (sidebarMode === "files" || !(selected && data && docBridge)) && (
          <div className="list-head pen-file-head">
            <div className="pen-file-tabs">
              <span className="pen-file-label">
                {query.trim()
                  ? "搜索结果"
                  : folder
                    ? `${folder.split("/").pop()} · 文件`
                    : "文件"}
              </span>
            </div>
            {android !== true && (
              <div className="list-actions">
                <button
                  title="刷新文件列表"
                  aria-label="刷新文件列表"
                  disabled={!root || busy}
                  onClick={() => {
                    void refresh(root, folder);
                  }}
                >
                  <RefreshCw size={15} />
                </button>
                <button
                  title="新建文件夹"
                  disabled={!root || status !== "已保存" || busy}
                  onClick={() => {
                    selectionRequest.current++;
                    setCreationError("");
                    setNewName("");
                    setCreatingFolder(true);
                  }}
                >
                  <FolderPlus size={15} />
                </button>
                <button
                  title="新建对话笔记"
                  aria-label="新建对话笔记"
                  disabled={
                    !root || android !== false || status !== "已保存" || busy
                  }
                  onClick={() => {
                    selectionRequest.current++;
                    setCreateTargetFolder(folder);
                    setCreationError("");
                    setNewName("");
                    setNewNoteKind("qa");
                    setCreating(true);
                  }}
                >
                  <MessageSquare size={14} />
                </button>
                <button
                  title="新建笔记"
                  disabled={
                    !root || android !== false || status !== "已保存" || busy
                  }
                  onClick={() => {
                    selectionRequest.current++;
                    setCreateTargetFolder(folder);
                    setCreationError("");
                    setNewName("");
                    setNewNoteKind(isDialogPath(folder) ? "qa" : "normal");
                    setCreating(true);
                  }}
                >
                  <Plus size={16} />
                </button>
              </div>
            )}
          </div>
        )}
        <div className="note-list">
          {sidebarTab === "suiji" ? (
            <SuijiSidebarIndex
              days={suijiDays}
              savedTags={suijiSavedTags}
              tagLevels={suijiTagLevels}
              filter={suijiFilter}
              activeDate={suijiActiveDate}
              onChangeFilter={setSuijiFilter}
              onChangeTagLevel={
                android === true ? undefined : handleChangeSuijiTagLevel
              }
              onJumpToDate={(date) =>
                setSuijiJumpDate((prev) => ({ date, seq: (prev?.seq || 0) + 1 }))
              }
              onCreateTag={android === true ? undefined : handleAddSuijiTag}
              onDeleteTag={
                android === true
                  ? undefined
                  : (tag) => {
                      handleRemoveSuijiTag(tag);
                      setSuijiDeleteTag((prev) => ({
                        tag,
                        seq: (prev?.seq || 0) + 1,
                      }));
                    }
              }
            />
          ) : sidebarTab === "tasks" ? (
            <SidebarTaskOverview
              root={root}
              android={android === true}
              selected={selected}
              docBridge={docBridge}
              query={query}
              disabled={status !== "已保存" || busy}
              onOpenNote={(note) => {
                setPendingHeading(undefined);
                void select(note).then((opened) => {
                  if (opened) setPageReturnStack([]);
                });
              }}
              onOpenFullTasksView={() => {
                selectionRequest.current++;
                setSelected(null);
                setData(null);
                setViewMode("tasks");
              }}
            />
          ) : sidebarTab === "files" &&
            sidebarMode === "doc" &&
            selected &&
            data &&
            docBridge ? (
            <DocumentPanel
              embedded
              noteName={selected.name}
              outline={docBridge.outline}
              tasks={docBridge.tasks}
              attachments={docBridge.attachments}
              subpages={docBridge.subpages}
              editable={docBridge.editable}
              highlightOnly={docBridge.highlightOnly}
              highlightSections={docBridge.highlightSections}
              onJumpToPos={docBridge.jumpToPos}
              onJumpToHighlightSection={docBridge.jumpToHighlightSection}
              onToggleTask={docBridge.toggleTask}
              onOpenSubpage={(filename) => void openPage(filename)}
              onSwitchToFiles={() => setSidebarMode("files")}
              onCollapse={() => setSidebarCollapsed(true)}
            />
          ) : (
          <>
          {root && !query.trim() && (
            <>
              <button
                type="button"
                className={"note " + (viewMode === "home" ? "active" : "")}
                disabled={status !== "已保存" || busy}
                onClick={() => {
                  selectionRequest.current++;
                  setFolder("");
                  setSelected(null);
                  setData(null);
                  setViewMode("home");
                }}
              >
                <Files size={15} />
                <span>所有笔记</span>
              </button>
              <div className="sidebar-divider" />
            </>
          )}
          {!query.trim() && renderTreeLevel(folders, notes, 0)}
          {query.trim() && searchLoading && (
            <p className="search-message">正在搜索…</p>
          )}
          {query.trim() && !searchLoading && searchFailed && (
            <p className="search-message">搜索失败，请检查笔记库访问权限。</p>
          )}
          {query.trim() &&
            !searchLoading &&
            !searchFailed &&
            !searchNotes.some(
              (n) =>
                (showSuijiInFiles || !isSuijiPath(n.path)) &&
                (n.name
                  .toLocaleLowerCase()
                  .includes(query.trim().toLocaleLowerCase()) ||
                  Boolean(bodyMatches[n.path])),
            ) && <p className="search-message">没有找到相关笔记</p>}
          {query.trim() &&
            (searchLoading ? [] : searchNotes)
              .filter(
                (n) =>
                  (showSuijiInFiles || !isSuijiPath(n.path)) &&
                  (n.name
                    .toLocaleLowerCase()
                    .includes(query.trim().toLocaleLowerCase()) ||
                    Boolean(bodyMatches[n.path])),
              )
              .map((n) => (
                <button
                  key={n.path}
                  className={
                    "note " + (selected?.path === n.path ? "active" : "")
                  }
                  onClick={() => {
                    setPendingHeading(undefined);
                    void select(n).then((opened) => {
                      if (opened && selected?.path !== n.path)
                        setPageReturnStack([]);
                    });
                  }}
                  disabled={status !== "已保存" || busy}
                >
                  <FileText size={16} />
                  <span>
                    {n.name}
                    <small>
                      {bodyMatches[n.path]?.snippet
                        ? bodyMatches[n.path].snippet
                        : `${n.folder || "笔记库"} · ${n.format === "md" ? "Markdown" : "轻记"}`}
                    </small>
                  </span>
                </button>
              ))}
          </>
          )}
        </div>
      </aside>
      )}
      {error && (
        <div className="global-error" role="alert">
          {error}
        </div>
      )}
      {viewMode === "suiji" ? (
        <SuijiPane
          root={root}
          android={android === true}
          query={query}
          sidebarCollapsed={sidebarCollapsed}
          filter={suijiFilter}
          savedTags={suijiSavedTags}
          tagLevels={suijiTagLevels}
          jumpDateSignal={suijiJumpDate}
          deleteTagSignal={suijiDeleteTag}
          onChangeFilter={setSuijiFilter}
          onChangeTagLevel={
            android === true ? undefined : handleChangeSuijiTagLevel
          }
          onDaysLoaded={setSuijiDays}
          onAddSavedTag={handleAddSuijiTag}
          onRemoveSavedTag={handleRemoveSuijiTag}
          onActiveDateChange={setSuijiActiveDate}
          onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
          onConvertToNote={root && android === false ? convertSuijiToNote : undefined}
        />
      ) : viewMode === "recite" && reciteSession ? (
        <RecitationPane
          root={root}
          folder={folder}
          folderTitle={
            folder
              ? folder.split("/").pop() || folder
              : root.split("/").pop() || "我的笔记"
          }
          items={reciteSession.items}
          initialIndex={reciteSession.startIndex}
          onHighlightSplitChange={handleHighlightSplitChange}
          onExit={() => setViewMode(reciteSession.returnTo || "directory")}
        />
      ) : viewMode === "home" && root ? (
        <HomePane
          root={root}
          android={android === true}
          sidebarCollapsed={sidebarCollapsed}
          showSuijiInFiles={showSuijiInFiles}
          onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
          onOpenNote={(note: Note, targetHeading?: string) => {
            setPendingHeading(targetHeading);
            void select(note).then((opened) => {
              if (opened) setPageReturnStack([]);
            });
          }}
          onCreateNote={() => {
            selectionRequest.current++;
            setCreationError("");
            setNewName("");
            setCreating(true);
          }}
        />
      ) : viewMode === "tasks" && root ? (
        <TasksAggregatePane
          root={root}
          android={android === true}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
          onOpenNote={(note: Note, targetHeading?: string) => {
            setPendingHeading(targetHeading);
            void select(note).then((opened) => {
              if (opened) setPageReturnStack([]);
            });
          }}
        />
      ) : viewMode === "calendar" ? (
        <CalendarPane
          root={root}
          android={android === true}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
          onOpenNote={(note: Note, targetHeading?: string) => {
            setPendingHeading(targetHeading);
            void select(note).then((opened) => {
              if (opened) setPageReturnStack([]);
            });
          }}
          onOpenSuijiDate={(dateKey) => {
            setSidebarTab("suiji");
            setViewMode("suiji");
            setSuijiFilter({ quick: "all", tag: null, date: null });
            setSuijiJumpDate((prev) => ({
              date: dateKey,
              seq: (prev?.seq || 0) + 1,
            }));
          }}
          onOpenOrCreateDaily={openOrCreateDailyNote}
        />
      ) : viewMode === "directory" && root ? (
        <FolderDirectoryPane
          root={root}
          folder={folder}
          folders={
            showSuijiInFiles
              ? folders
              : folders.filter((f) => !isSuijiPath(f))
          }
          notes={
            showSuijiInFiles
              ? notes
              : notes.filter((n) => !isSuijiPath(n.path))
          }
          android={android === true}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
          onOpenFolder={(nextFolder) => {
            selectionRequest.current++;
            setFolder(nextFolder);
          }}
          onOpenNote={(note: Note, targetHeading?: string) => {
            setPendingHeading(targetHeading);
            void select(note).then((opened) => {
              if (opened) setPageReturnStack([]);
            });
          }}
          onOpenInRightPane={(note: Note) => void openInRightPane(note)}
          onExportDirectory={exportFolderDirectory}
          onStartRecitation={(items, startIndex = 0) => {
            setReciteSession({ items, startIndex });
            setViewMode("recite");
          }}
        />
      ) : selected && data ? (
        <div className="qj-editor-column">
          {!isFocusFullscreen && openTabs.length > 0 && (
            <div className="qj-tabs-bar" role="tablist" aria-label="已打开文件切换">
              {openTabs.map((tab, index) => {
                const isActive = selected.path === tab.path;
                return (
                  <div
                    key={tab.path}
                    className={"qj-tab-item " + (isActive ? "active" : "")}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setFolderContextMenu(null);
                      setNoteContextMenu(null);
                      setTabContextMenu({
                        tab,
                        index,
                        x: Math.min(e.clientX, window.innerWidth - 190),
                        y: Math.min(e.clientY, window.innerHeight - 150),
                      });
                    }}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className="qj-tab-btn"
                      disabled={status !== "已保存" || busy}
                      onClick={() => {
                        if (isActive) return;
                        setPendingHeading(undefined);
                        void select(tab);
                      }}
                    >
                      <FileText size={12} />
                      <span>{tab.name}</span>
                    </button>
                    {!isActive && (
                      <button
                        type="button"
                        className="qj-tab-split"
                        title="在右侧打开"
                        aria-label={`在右侧打开 ${tab.name}`}
                        onClick={() => void openInRightPane(tab)}
                      >
                        <PanelRightOpen size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="qj-tab-close"
                      title="关闭当前文件（⌘W）"
                      aria-label={`关闭标签 ${tab.name}`}
                      onClick={() => closeTab(tab.path)}
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <button
            className="mobile-back"
            onClick={() => {
              if (status === "已保存") {
                setSelected(null);
                setData(null);
              }
            }}
          >
            <ChevronLeft size={17} /> 笔记
          </button>
          <ErrorBoundary fallbackTitle="编辑器渲染异常">
          <Suspense fallback={<main className="empty">正在打开…</main>}>
            <EditorPane
              key={`${selected.path}:${data.revision}:${reloadGeneration}`}
              root={root}
              note={selected}
              scrollRef={documentScrollRef}
              initialScrollTop={initialScrollTop}
              initial={data}
              onStatus={handleStatus}
              onReload={reload}
              readOnly={android === true}
              defaultFormat={format}
              editorStyle={editorStyle}
              onEditorStyleChange={handleEditorStyleChange}
              onOpenPage={openPage}
              canGoBack={pageReturnStack.length > 0}
              backDisabled={status !== "已保存" || busy}
              onBack={() => void returnToPage()}
              onLibraryChanged={() => refresh(root, folder)}
              writingMode={writingMode}
              onToggleWritingMode={toggleWritingMode}
              presentationMode={presentationMode}
              onTogglePresentationMode={togglePresentationMode}
              onDocBridge={setDocBridge}
              onHighlightSplitChange={handleHighlightSplitChange}
              initialHeading={pendingHeading}
              onStartNoteRecitation={(items) => {
                setReciteSession({ items, startIndex: 0, returnTo: "note" });
                setViewMode("recite");
              }}
              onDeleted={() => {
                localStorage.removeItem("qingji.last-open");
                setOpenTabs((prev) =>
                  prev.filter((t) => t.path !== selected.path),
                );
                if (rightPaneNote?.note.path === selected.path) {
                  setRightPaneNote(null);
                }
                setSelected(null);
                setData(null);
                setPageReturnStack([]);
                handleStatus("已保存");
                void refresh(root, folder);
              }}
              onSavedCopy={(copy) => {
                const filename = copy.path.split("/").pop() || copy.path;
                setInitialScrollTop(documentScrollRef.current?.scrollTop || 0);
                setSelected({
                  path: copy.path,
                  name: filename.replace(/\.(qingji|md)$/, ""),
                  folder: selected.folder,
                  format: selected.format,
                });
                setData({ content: copy.content, revision: copy.revision });
                handleStatus("已保存");
                void refresh(root, folder);
              }}
              onRenamed={(renamed) => {
                const filename = renamed.path.split("/").pop() || renamed.path;
                setInitialScrollTop(documentScrollRef.current?.scrollTop || 0);
                setPageReturnStack((stack) =>
                  stack.map((item) =>
                    item.note.path === selected.path
                      ? {
                          ...item,
                          note: {
                            ...item.note,
                            path: renamed.path,
                            name: filename.replace(/\.(qingji|md)$/, ""),
                          },
                        }
                      : item,
                  ),
                );
                setSelected({
                  path: renamed.path,
                  name: filename.replace(/\.(qingji|md)$/, ""),
                  folder: selected.folder,
                  format: selected.format,
                });
                setData({
                  content: renamed.content,
                  revision: renamed.revision,
                });
                handleStatus("已保存");
                void refresh(root, folder);
              }}
            />
          </Suspense>
          </ErrorBoundary>
        </div>
      ) : (
        <main className="empty">
          <BookOpen size={34} />
          <h1>给思绪留一点空间</h1>
          <p>
            {isTauri()
              ? "选择一个笔记文件夹，开始记录。"
              : "请在轻记桌面应用中选择笔记文件夹。"}
          </p>
          {isTauri() && (
            <button disabled={android === null} onClick={() => void pickRoot()}>
              选择文件夹
            </button>
          )}
        </main>
      )}
      {rightPaneNote && !isFocusFullscreen && (
        <RightNotePane
          root={root}
          note={rightPaneNote.note}
          data={rightPaneNote.data}
          readOnly={android === true}
          defaultFormat={format}
          editorStyle={editorStyle}
          onEditorStyleChange={handleEditorStyleChange}
          onReload={async () => {
            try {
              const latest = await readNote(
                android === true,
                root,
                rightPaneNote.note.path,
              );
              setRightPaneNote({ note: rightPaneNote.note, data: latest });
              return true;
            } catch {
              return false;
            }
          }}
          onLibraryChanged={() => refresh(root, folder)}
          onOpenPage={openPage}
          onDeleted={() => {
            setRightPaneNote(null);
            void refresh(root, folder);
          }}
          onSavedCopy={(copy) => {
            const filename = copy.path.split("/").pop() || copy.path;
            setRightPaneNote({
              note: {
                path: copy.path,
                name: filename.replace(/\.(qingji|md)$/, ""),
                folder: rightPaneNote.note.folder,
                format: rightPaneNote.note.format,
              },
              data: { content: copy.content, revision: copy.revision },
            });
            void refresh(root, folder);
          }}
          onRenamed={(renamed) => {
            const filename = renamed.path.split("/").pop() || renamed.path;
            setRightPaneNote({
              note: {
                path: renamed.path,
                name: filename.replace(/\.(qingji|md)$/, ""),
                folder: rightPaneNote.note.folder,
                format: rightPaneNote.note.format,
              },
              data: { content: renamed.content, revision: renamed.revision },
            });
            void refresh(root, folder);
          }}
          onClose={() => setRightPaneNote(null)}
        />
      )}
      {creatingFolder && (
        <div
          className="overlay"
          onMouseDown={() => !busy && setCreatingFolder(false)}
        >
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void createFolder();
            }}
          >
            <h2>新建文件夹</h2>
            <label htmlFor="folder-name">文件夹名称</label>
            <p>将保存在当前文件夹中。</p>
            <input
              id="folder-name"
              className="new-name"
              autoFocus
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setCreationError("");
              }}
              placeholder="输入文件夹名称"
            />
            {creationError && <p role="alert">{creationError}</p>}
            <div className="dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setCreatingFolder(false)}
              >
                取消
              </button>
              <button type="submit" disabled={busy || !newName.trim()}>
                创建
              </button>
            </div>
          </form>
        </div>
      )}
      {trashingFolder && (
        <div
          className="overlay"
          onMouseDown={() => !busy && setTrashingFolder(null)}
        >
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>{isSuijiPath(trashingFolder) ? "删除随记文件夹" : "移入废纸篓"}</h2>
            {isSuijiPath(trashingFolder) && (
              <p className="qj-suiji-delete-warn">
                这是「随记」的记录目录，移入废纸篓后「随记」页中对应日期的全部随记记录将被一并移除。
              </p>
            )}
            <p>
              “{trashingFolder.split("/").pop()}
              ”及其中全部文件夹、笔记、附件和其他文件将一起移入 Mac
              废纸篓。其他笔记中指向这些内容的链接可能失效；云盘也可能同步此操作。
            </p>
            {folderError && <p role="alert">{folderError}</p>}
            <div className="dialog-actions">
              <button disabled={busy} onClick={() => setTrashingFolder(null)}>
                取消
              </button>
              <button disabled={busy} onClick={() => void trashFolder()}>
                {busy ? "正在移动…" : "移入废纸篓"}
              </button>
            </div>
          </section>
        </div>
      )}
      {trashingNote && (
        <div
          className="overlay"
          onMouseDown={() => !busy && setTrashingNote(null)}
        >
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>{isSuijiPath(trashingNote.path) ? "删除随记文件" : "移入废纸篓"}</h2>
            {isSuijiPath(trashingNote.path) ? (
              <p className="qj-suiji-delete-warn">
                “{trashingNote.name}.md”是「随记」的每日记录文件。移入废纸篓后，「随记」页中该日期的全部随记内容将被移除，云盘也可能同步此操作。
              </p>
            ) : (
              <p>
                “{trashingNote.name}”将移入 Mac 废纸篓。其他笔记中指向此文件的链接可能失效；云盘也可能同步此操作。
              </p>
            )}
            {folderError && <p role="alert">{folderError}</p>}
            <div className="dialog-actions">
              <button disabled={busy} onClick={() => setTrashingNote(null)}>
                取消
              </button>
              <button disabled={busy} onClick={() => void trashNoteFromTree()}>
                {busy ? "正在移动…" : "移入废纸篓"}
              </button>
            </div>
          </section>
        </div>
      )}
      {renamingFolder && (
        <div
          className="overlay"
          onMouseDown={() => !busy && setRenamingFolder(null)}
        >
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void renameFolder();
            }}
          >
            <h2>重命名文件夹</h2>
            <label htmlFor="rename-folder">文件夹名称</label>
            <p>
              文件夹中的笔记和附件会一起保留。其他位置引用这些笔记或附件的链接不会自动更新。
            </p>
            <input
              id="rename-folder"
              className="new-name"
              autoFocus
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setFolderError("");
              }}
              disabled={busy}
            />
            {folderError && <p role="alert">{folderError}</p>}
            <div className="dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setRenamingFolder(null)}
              >
                取消
              </button>
              <button type="submit" disabled={busy || !newName.trim()}>
                {busy ? "正在重命名…" : "重命名"}
              </button>
            </div>
          </form>
        </div>
      )}
      {renamingNote && (
        <div
          className="overlay"
          onMouseDown={() => !busy && setRenamingNote(null)}
        >
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void renameSidebarNote();
            }}
          >
            <h2>重命名文件</h2>
            <label htmlFor="rename-sidebar-note">文件名称</label>
            <input
              id="rename-sidebar-note"
              className="new-name"
              autoFocus
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setFolderError("");
              }}
              disabled={busy}
            />
            {folderError && <p role="alert">{folderError}</p>}
            <div className="dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setRenamingNote(null)}
              >
                取消
              </button>
              <button type="submit" disabled={busy || !newName.trim()}>
                {busy ? "正在重命名…" : "重命名"}
              </button>
            </div>
          </form>
        </div>
      )}
      {creating && (
        <div
          className="overlay"
          onMouseDown={() => !busy && setCreating(false)}
        >
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <h2>{newNoteKind === "qa" ? "新建对话笔记" : "新建笔记"}</h2>
            <label htmlFor="new-name">
              {newNoteKind === "qa" ? "对话主题" : "笔记名称"}
            </label>
            <p>
              {newNoteKind === "qa"
                ? createTargetFolder
                  ? `将保存在「${createTargetFolder}」中，使用问答折叠块，支持一键背诵。`
                  : `将自动保存在「${DIALOG_FOLDER_NAME}」文件夹中，支持问答折叠与背诵。`
                : createTargetFolder
                  ? `将保存在「${createTargetFolder}」中。`
                  : "将保存在根目录中。"}
            </p>
            <input
              id="new-name"
              className="new-name"
              autoFocus
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                setCreationError("");
              }}
              placeholder={
                newNoteKind === "qa" ? "输入对话或背诵主题" : "输入笔记名称"
              }
            />
            {creationError && <p role="alert">{creationError}</p>}
            <div className="dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setCreating(false)}
              >
                取消
              </button>
              <button type="submit" disabled={busy || !newName.trim()}>
                创建
              </button>
            </div>
          </form>
        </div>
      )}
      {folderContextMenu && (
        <div
          className="qj-folder-context-menu"
          role="menu"
          aria-label="文件夹操作菜单"
          style={{ left: folderContextMenu.x, top: folderContextMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            aria-label={`在文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder} 中新建文件`}
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              selectionRequest.current++;
              setCreateTargetFolder(target);
              setCreationError("");
              setNewName("");
              setNewNoteKind(isDialogPath(target) ? "qa" : "normal");
              setCreating(true);
            }}
          >
            <Plus size={14} />
            <span>新建文件</span>
          </button>
          <button
            type="button"
            role="menuitem"
            aria-label={`重命名文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder}`}
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              selectionRequest.current++;
              setFolderError("");
              setNewName(target.split("/").pop() || "");
              setRenamingFolder(target);
            }}
          >
            重命名文件夹
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger"
            aria-label={`将文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder} 移入废纸篓`}
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              selectionRequest.current++;
              setFolderError("");
              setTrashingFolder(target);
            }}
          >
            <Trash2 size={14} />
            <span>移入废纸篓</span>
          </button>
        </div>
      )}
      {noteContextMenu && (
        <div
          className="qj-folder-context-menu"
          role="menu"
          aria-label="文件操作菜单"
          style={{ left: noteContextMenu.x, top: noteContextMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = noteContextMenu.note;
              setNoteContextMenu(null);
              void openInRightPane(target);
            }}
          >
            <PanelRightOpen size={14} />
            <span>在右侧边栏打开</span>
          </button>
          {android === false && (
            <button
              type="button"
              role="menuitem"
              aria-label={`重命名文件 ${noteContextMenu.note.name}`}
              onClick={() => {
                const target = noteContextMenu.note;
                setNoteContextMenu(null);
                selectionRequest.current++;
                setFolderError("");
                setNewName(target.name);
                setRenamingNote(target);
              }}
            >
              <span>重命名</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="danger"
            aria-label={`将文件 ${noteContextMenu.note.name} 移入废纸篓`}
            onClick={() => {
              const target = noteContextMenu.note;
              setNoteContextMenu(null);
              selectionRequest.current++;
              setFolderError("");
              setTrashingNote(target);
            }}
          >
            <Trash2 size={14} />
            <span>
              {isSuijiPath(noteContextMenu.note.path)
                ? "删除随记文件"
                : "移入废纸篓"}
            </span>
          </button>
        </div>
      )}
      {tabContextMenu && (
        <div
          className="qj-folder-context-menu"
          role="menu"
          aria-label="标签页操作菜单"
          style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targetPath = tabContextMenu.tab.path;
              setTabContextMenu(null);
              closeTab(targetPath);
            }}
          >
            关闭当前文件（⌘W）
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={tabContextMenu.index === 0}
            onClick={() => {
              const idx = tabContextMenu.index;
              setTabContextMenu(null);
              closeTabsLeft(idx);
            }}
          >
            关闭左侧其他文件
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={tabContextMenu.index >= openTabs.length - 1}
            onClick={() => {
              const idx = tabContextMenu.index;
              setTabContextMenu(null);
              closeTabsRight(idx);
            }}
          >
            关闭右侧其他文件
          </button>
        </div>
      )}
      {settings && (
        <div className="overlay" onMouseDown={() => setSettings(false)}>
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>设置</h2>
            <div className="settings-group">
              <label>外观主题</label>
              <p>选择更符合个人审美的画布与强调色，默认采用全白纯净编辑与阅读画布。</p>
              <div className="qj-theme-grid" role="radiogroup" aria-label="外观主题">
                {APP_THEMES.map((theme) => {
                  const active = appTheme === theme.id;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={"qj-theme-card " + (active ? "active" : "")}
                      onClick={() => handleAppThemeChange(theme.id)}
                    >
                      <div
                        className="qj-theme-preview"
                        style={{ background: theme.preview.canvas }}
                      >
                        <div
                          className="qj-theme-preview-side"
                          style={{ background: theme.preview.sidebar }}
                        >
                          <span
                            className="qj-theme-preview-dot"
                            style={{ background: theme.preview.accent }}
                          />
                          <span
                            className="qj-theme-preview-pill"
                            style={{ background: theme.preview.tint }}
                          />
                        </div>
                        <div className="qj-theme-preview-body">
                          <span
                            className="qj-theme-preview-bar title"
                            style={{ background: theme.preview.ink }}
                          />
                          <span
                            className="qj-theme-preview-bar"
                            style={{ background: theme.preview.accent }}
                          />
                          <span
                            className="qj-theme-preview-bar short"
                            style={{ background: theme.preview.ink }}
                          />
                        </div>
                      </div>
                      <div className="qj-theme-meta">
                        <strong>{theme.name}</strong>
                        <span>{theme.desc}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="settings-group">
              <label htmlFor="default-format">新建笔记的默认格式</label>
              <p>只影响之后新建的笔记，不改变已有文件。</p>
              <select
                id="default-format"
                value={format}
                onChange={(e) => {
                  const v = e.target.value as NoteFormat;
                  setFormat(v);
                  localStorage.setItem(key, v);
                }}
              >
                <option value="qingji">轻记格式（默认）</option>
                <option value="markdown">Markdown 格式</option>
              </select>
            </div>
            <div className="settings-group">
              <label htmlFor="editor-style">编辑器排版风格</label>
              <p>控制编辑器内的文字字号、行间距及 Markdown 排版效果，即时生效。</p>
              <select
                id="editor-style"
                value={editorStyle}
                onChange={(e) =>
                  handleEditorStyleChange(e.target.value as EditorStyle)
                }
              >
                <option value="default">默认格式（当前）</option>
                <option value="feishu">飞书格式（参考飞书文档）</option>
              </select>
            </div>
            <div className="settings-group">
              <label
                className="settings-toggle-row"
                htmlFor="show-suiji-in-files"
              >
                <span>在文件列表与首页显示「随记」文件夹</span>
                <input
                  id="show-suiji-in-files"
                  type="checkbox"
                  checked={showSuijiInFiles}
                  onChange={(e) =>
                    handleShowSuijiInFilesChange(e.target.checked)
                  }
                />
              </label>
              <p>
                默认隐藏，随记统一在「随记」页浏览与管理；如需沉淀为正式笔记，可直接使用随记的「转为笔记」功能。
              </p>
            </div>
            <div className="shortcut-section">
              <label>常用快捷键</label>
              <ul className="shortcut-list">
                <li><span>全局搜索</span><kbd>⌘ K</kbd></li>
                <li><span>当前笔记查找</span><kbd>⌘ F</kbd></li>
                <li><span>新建笔记</span><kbd>⌘ N</kbd></li>
                <li><span>关闭当前文件</span><kbd>⌘ W</kbd></li>
                <li><span>收起 / 展开侧栏</span><kbd>⌘ \</kbd></li>
                <li><span>切换首页 / 目录 / 任务 / 日历</span><kbd>⌘ 1~4</kbd></li>
                <li><span>打开设置</span><kbd>⌘ ,</kbd></li>
              </ul>
            </div>
            <button onClick={() => setSettings(false)}>完成</button>
          </section>
        </div>
      )}
    </div>
  );
}
const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary fallbackTitle="轻记遇到未预期异常">
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
