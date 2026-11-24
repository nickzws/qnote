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
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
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
import { SidebarTaskOverview } from "./components/SidebarTaskOverview";
import {
  SuijiPane,
  SuijiSidebarIndex,
  type SuijiFilterState,
} from "./components/SuijiPane";
import {
  isSuijiPath,
  loadSuijiTagCollection,
  normalizeSuijiTag,
  saveSuijiTagCollection,
  type SuijiDayGroup,
  type SuijiEntry,
} from "./suiji";
import { formatDailyNoteTarget } from "./libraryViews";
import { matchNoteQuery, type FullTextMatch } from "./fullTextSearch";
import type { QAItem } from "./folderDirectory";
const EditorPane = lazy(() => import("./EditorPane"));
import "./style.css";

const key = "qingji.default-format";
const editorStyleKey = "qingji.editor-style";
const showSuijiInFilesKey = "qingji.show-suiji-in-files";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function App() {
  const [root, setRoot] = useState(localStorage.getItem("qingji.root") || "");
  const [android, setAndroid] = useState<boolean | null>(
    isTauri() ? null : false,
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
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [creationError, setCreationError] = useState("");
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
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
  const [suijiFilter, setSuijiFilter] = useState<SuijiFilterState>({
    quick: "all",
    tag: null,
    date: null,
  });

  useEffect(() => {
    setSuijiSavedTags(loadSuijiTagCollection(root));
  }, [root]);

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
      } else if (k === "n" && root && android === false && statusRef.current === "已保存" && !busy) {
        event.preventDefault();
        selectionRequest.current++;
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
  }, [root, android, busy]);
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
    if (!folderContextMenu && !noteContextMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".qj-folder-context-menu")) return;
      setFolderContextMenu(null);
      setNoteContextMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFolderContextMenu(null);
        setNoteContextMenu(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [folderContextMenu, noteContextMenu]);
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
      const path = await invoke<string>("create_note", {
        root,
        folder,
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
      await refresh(root, folder);
      const n: Note = {
        path,
        name: name.trim(),
        folder,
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
          <button
            key={n.path}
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
                y: Math.min(e.clientY, Math.max(12, window.innerHeight - 72)),
              });
            }}
            disabled={status !== "已保存" || busy}
          >
            {isSuijiPath(n.path) ? (
              <Sparkles size={15} className="tree-suiji-icon" />
            ) : (
              <FileText size={15} />
            )}
            <span className="tree-label">{n.name}</span>
          </button>
        ))}
      </>
    );
  };
  return (
    <div className="app">
      {sidebarCollapsed ? (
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
          {android !== true && (
            <button aria-label="设置" onClick={() => setSettings(true)}>
              <Settings2 size={18} />
            </button>
          )}
        </div>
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
                  title="新建笔记"
                  disabled={
                    !root || android !== false || status !== "已保存" || busy
                  }
                  onClick={() => {
                    selectionRequest.current++;
                    setCreationError("");
                    setNewName("");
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
              filter={suijiFilter}
              activeDate={suijiActiveDate}
              onChangeFilter={setSuijiFilter}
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
              <button
                type="button"
                className={
                  "note " +
                  (viewMode === "directory" || viewMode === "recite"
                    ? "active"
                    : "")
                }
                disabled={status !== "已保存" || busy}
                onClick={() => {
                  selectionRequest.current++;
                  setSelected(null);
                  setData(null);
                  setViewMode("directory");
                }}
              >
                <BookOpen size={15} />
                <span>{folder ? `${folder.split("/").pop()} · 目录` : "目录"}</span>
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
                n.name
                  .toLocaleLowerCase()
                  .includes(query.trim().toLocaleLowerCase()) ||
                Boolean(bodyMatches[n.path]),
            ) && <p className="search-message">没有找到相关笔记</p>}
          {query.trim() &&
            (searchLoading ? [] : searchNotes)
              .filter(
                (n) =>
                  n.name
                    .toLocaleLowerCase()
                    .includes(query.trim().toLocaleLowerCase()) ||
                  Boolean(bodyMatches[n.path]),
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
          jumpDateSignal={suijiJumpDate}
          deleteTagSignal={suijiDeleteTag}
          onChangeFilter={setSuijiFilter}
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
          onExportDirectory={exportFolderDirectory}
          onStartRecitation={(items, startIndex = 0) => {
            setReciteSession({ items, startIndex });
            setViewMode("recite");
          }}
        />
      ) : selected && data ? (
        <>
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
              onDocBridge={setDocBridge}
              onHighlightSplitChange={handleHighlightSplitChange}
              initialHeading={pendingHeading}
              onStartNoteRecitation={(items) => {
                setReciteSession({ items, startIndex: 0, returnTo: "note" });
                setViewMode("recite");
              }}
              onDeleted={() => {
                localStorage.removeItem("qingji.last-open");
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
        </>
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
            <h2>新建笔记</h2>
            <div className="qj-note-kind-grid" role="radiogroup" aria-label="笔记类型">
              <button
                type="button"
                role="radio"
                aria-checked={newNoteKind === "normal"}
                className={
                  "qj-note-kind-card " + (newNoteKind === "normal" ? "active" : "")
                }
                onClick={() => setNewNoteKind("normal")}
              >
                <FileText size={16} />
                <div>
                  <strong>普通笔记</strong>
                  <span>自由排版、标题、待办与图片</span>
                </div>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={newNoteKind === "qa"}
                className={
                  "qj-note-kind-card " + (newNoteKind === "qa" ? "active" : "")
                }
                onClick={() => setNewNoteKind("qa")}
              >
                <MessageSquare size={16} />
                <div>
                  <strong>对话 / 问答笔记</strong>
                  <span>问答折叠块，支持一键收起与背诵</span>
                </div>
              </button>
            </div>
            <label htmlFor="new-name">笔记名称</label>
            <p>
              {folder ? `将保存在「${folder}」中。` : "将保存在根目录中。"}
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
              placeholder="输入笔记名称"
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
              setFolder(target);
              setCreationError("");
              setNewName("");
              setNewNoteKind("normal");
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
      {settings && (
        <div className="overlay" onMouseDown={() => setSettings(false)}>
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>设置</h2>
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
      <App />
    </React.StrictMode>,
  );
}
