import React, {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  Check,
  CircleCheck,
  ChevronDown,
  Columns2,
  Command,
  ChevronLeft,
  ChevronRight,
  Files,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  ListTree,
  MessageSquare,
  Palette,
  PanelLeftClose,
  PanelTop,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Type,
  Wand2,
  X,
  type LucideIcon,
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
import { toggleZoomOnDoubleClick } from "./windowZoom";
import { DocumentPanel } from "./components/DocumentPanel";
import {
  SearchOverlay,
  type SearchScope,
} from "./components/SearchOverlay";
import type { EditorDocBridge } from "./EditorPane";
import { RightNotePane } from "./components/RightNotePane";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { SidebarTaskOverview } from "./components/SidebarTaskOverview";
import { SidebarExpandButton } from "./components/SidebarExpandButton";
import { CalendarTimeline } from "./components/CalendarTimeline";
import type { CalendarDayActivity } from "./calendarHeatmap";
import {
  POLISH_RULES,
  clearPolishBackup,
  loadPolishBackup,
  loadPolishSettings,
  savePolishSettings,
  type PolishBackup,
  type PolishRuleId,
  type PolishSettings,
} from "./documentPolish";
import { NoteTagBar, TagPicker } from "./components/TagPicker";
import {
  MAX_GLOBAL_TAGS,
  removeNoteMeta,
  removeTagFromAllNotes,
  renameNoteMeta,
  toggleFavorite,
  toggleNoteTag,
  useTagStore,
} from "./tags";
import type { SuijiFilterState } from "./components/SuijiPane";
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
import {
  ensureMonthlyDiaryDay,
  extractNoteTasks,
  formatMonthlyDiaryTarget,
  parseMonthlyDiarySections,
} from "./libraryViews";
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
// 各视图按需加载，避免首屏把日历 / 随记 / 背诵等重模块一起下载
const SuijiPane = lazy(() =>
  import("./components/SuijiPane").then((m) => ({ default: m.SuijiPane })),
);
const SuijiSidebarIndex = lazy(() =>
  import("./components/SuijiPane").then((m) => ({
    default: m.SuijiSidebarIndex,
  })),
);
const CalendarPane = lazy(() =>
  import("./components/CalendarPane").then((m) => ({
    default: m.CalendarPane,
  })),
);
const HomePane = lazy(() =>
  import("./components/HomePane").then((m) => ({ default: m.HomePane })),
);
const TasksAggregatePane = lazy(() =>
  import("./components/TasksAggregatePane").then((m) => ({
    default: m.TasksAggregatePane,
  })),
);
const FolderDirectoryPane = lazy(() =>
  import("./FolderDirectoryPane").then((m) => ({
    default: m.FolderDirectoryPane,
  })),
);
const RecitationPane = lazy(() =>
  import("./RecitationPane").then((m) => ({ default: m.RecitationPane })),
);
const TagViewPane = lazy(() =>
  import("./components/TagViewPane").then((m) => ({ default: m.TagViewPane })),
);
const LibraryPolishDialog = lazy(() =>
  import("./components/LibraryPolishDialog").then((m) => ({
    default: m.LibraryPolishDialog,
  })),
);
import { isAndroidWebPreview } from "./android/mockStorage";
import { installContextMenuGuard } from "./contextMenuGuard";
import "./style.css";

const key = "qingji.default-format";
const editorStyleKey = "qingji.editor-style";
const showSuijiInFilesKey = "qingji.show-suiji-in-files";
const swipeSwitchKey = "qingji.swipe-switch";
const autoHideTabsBarKey = "qingji.auto-hide-tabs-bar";
const pinnedTabsBarKey = "qingji.pinned-tabs-bar";
const autoHideSidebarNavKey = "qingji.sidebar-nav-auto-hide";
const pinnedSidebarNavKey = "qingji.sidebar-nav-pinned";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// 可放进统一标签栏的模块页
type ModuleTabId = "suiji" | "tasks" | "calendar" | "tags" | "settings";
const MODULE_TAB_ORDER: ModuleTabId[] = [
  "suiji",
  "tasks",
  "calendar",
  "tags",
  "settings",
];
const MODULE_TAB_META: Record<
  ModuleTabId,
  { label: string; icon: LucideIcon }
> = {
  suiji: { label: "闪念", icon: Sparkles },
  tasks: { label: "任务", icon: CircleCheck },
  calendar: { label: "日历", icon: CalendarDays },
  tags: { label: "标签", icon: Tag },
  settings: { label: "设置", icon: Settings },
};
const isModuleTab = (mode: string): mode is ModuleTabId =>
  MODULE_TAB_ORDER.includes(mode as ModuleTabId);

const SHORTCUTS: { id: string; label: string; keys: string[][] }[] = [
  { id: "search", label: "全局搜索", keys: [["⌘", "K"], ["⌘", "P"]] },
  { id: "find", label: "当前笔记查找", keys: [["⌘", "F"]] },
  { id: "new-note", label: "新建笔记", keys: [["⌘", "N"]] },
  { id: "new-folder", label: "新建文件夹", keys: [["⌘", "⇧", "N"]] },
  { id: "close", label: "关闭当前文件", keys: [["⌘", "W"]] },
  { id: "reopen", label: "重新打开刚关闭的文件", keys: [["⌘", "⇧", "T"]] },
  { id: "trash", label: "当前笔记移到废纸篓", keys: [["⌘", "⌫"]] },
  { id: "quick-tab", label: "切到第 1~9 个文件", keys: [["⌘", "1~9"]] },
  {
    id: "prev-tab",
    label: "上一个 / 下一个文件",
    keys: [
      ["⌃", "⇧", "Tab"],
      ["⌃", "Tab"],
    ],
  },
  {
    id: "prev-bracket",
    label: "上一个 / 下一个文件",
    keys: [
      ["⌘", "⇧", "["],
      ["⌘", "⇧", "]"],
    ],
  },
  { id: "sidebar", label: "收起 / 展开侧栏", keys: [["⌘", "\\"]] },
  {
    id: "sidebar-nav",
    label: "收起 / 展开侧栏导航",
    keys: [["⌘", "⇧", "\\"]],
  },
  {
    id: "switch-view",
    label: "切换首页 / 目录 / 任务 / 日历 / 标签",
    keys: [["⌥", "⌘", "1~5"]],
  },
  { id: "settings", label: "打开设置", keys: [["⌘", ","]] },
];
type UnifiedTab =
  | { kind: "module"; id: ModuleTabId }
  | { kind: "folder"; folder: string }
  | { kind: "note"; note: Note };

function PaneLoader({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<main className="empty">正在打开…</main>}>
      {children}
    </Suspense>
  );
}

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
  const [polishSettings, setPolishSettings] = useState<PolishSettings>(() =>
    loadPolishSettings(),
  );
  const updatePolishSettings = (next: PolishSettings) => {
    setPolishSettings(next);
    savePolishSettings(next);
  };
  const togglePolishRuleSetting = (id: PolishRuleId) => {
    const rules = polishSettings.rules.includes(id)
      ? polishSettings.rules.filter((rule) => rule !== id)
      : [...polishSettings.rules, id];
    updatePolishSettings({ ...polishSettings, rules });
  };
  const [libraryPolishOpen, setLibraryPolishOpen] = useState(false);
  const [lastPolishBackup, setLastPolishBackup] = useState<PolishBackup | null>(
    () => loadPolishBackup(),
  );
  const [overlayTitlebar, setOverlayTitlebar] = useState(false);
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
  const [swipeSwitchEnabled, setSwipeSwitchEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(swipeSwitchKey) !== "false";
    } catch {
      return true;
    }
  });
  const swipeSwitchEnabledRef = useRef(swipeSwitchEnabled);
  swipeSwitchEnabledRef.current = swipeSwitchEnabled;
  const handleSwipeSwitchChange = (next: boolean) => {
    setSwipeSwitchEnabled(next);
    try {
      localStorage.setItem(swipeSwitchKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
  };
  // 文件顶部标签栏自动隐藏：默认开启（默认收起，鼠标移到顶部才滑出）
  const [autoHideTabsBar, setAutoHideTabsBar] = useState<boolean>(() => {
    try {
      return localStorage.getItem(autoHideTabsBarKey) !== "false";
    } catch {
      return true;
    }
  });
  const autoHideTabsBarRef = useRef(autoHideTabsBar);
  autoHideTabsBarRef.current = autoHideTabsBar;
  // 盯住标签栏：一直展开，不再随鼠标移出收起
  const [pinnedTabsBar, setPinnedTabsBar] = useState<boolean>(() => {
    try {
      return localStorage.getItem(pinnedTabsBarKey) === "true";
    } catch {
      return false;
    }
  });
  const pinnedTabsBarRef = useRef(pinnedTabsBar);
  pinnedTabsBarRef.current = pinnedTabsBar;
  const [tabsBarShown, setTabsBarShown] = useState(false);
  const tabsBarHideTimer = useRef<number | undefined>(undefined);
  const revealTabsBar = useCallback(() => {
    if (!autoHideTabsBarRef.current) return;
    if (tabsBarHideTimer.current) {
      window.clearTimeout(tabsBarHideTimer.current);
      tabsBarHideTimer.current = undefined;
    }
    setTabsBarShown((prev) => (prev ? prev : true));
  }, []);
  const hideTabsBarSoon = useCallback(() => {
    if (!autoHideTabsBarRef.current) return;
    if (pinnedTabsBarRef.current) return;
    if (tabsBarHideTimer.current) return;
    tabsBarHideTimer.current = window.setTimeout(() => {
      tabsBarHideTimer.current = undefined;
      setTabsBarShown(false);
    }, 300);
  }, []);
  useEffect(
    () => () => {
      if (tabsBarHideTimer.current) {
        window.clearTimeout(tabsBarHideTimer.current);
        tabsBarHideTimer.current = undefined;
      }
    },
    [],
  );
  const handleAutoHideTabsBarChange = (next: boolean) => {
    setAutoHideTabsBar(next);
    setTabsBarShown(false);
    try {
      localStorage.setItem(autoHideTabsBarKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
  };
  const handlePinTabsBar = (next: boolean) => {
    setPinnedTabsBar(next);
    try {
      localStorage.setItem(pinnedTabsBarKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
    if (next) {
      if (tabsBarHideTimer.current) {
        window.clearTimeout(tabsBarHideTimer.current);
        tabsBarHideTimer.current = undefined;
      }
      setTabsBarShown(true);
    }
  };
  const handleEditorColumnMouseMove = (
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    if (!autoHideTabsBarRef.current) return;
    if (pinnedTabsBarRef.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    // 隐藏时只有紧贴顶部（16px）才滑出；已显示时整个顶栏区域（标签栏 + 文件信息栏）都保持显示
    const threshold = tabsBarShown ? 100 : 16;
    if (event.clientY - rect.top <= threshold) {
      revealTabsBar();
    } else {
      hideTabsBarSoon();
    }
  };
  const [swipeHint, setSwipeHint] = useState<"prev" | "next" | "">("");
  const [swipeNotice, setSwipeNotice] = useState("");
  // 侧栏顶部导航（库名 + 一级导航）自动收起：点击正文后收起，鼠标贴近顶部临时滑出
  const [autoHideSidebarNav, setAutoHideSidebarNav] = useState<boolean>(() => {
    try {
      return localStorage.getItem(autoHideSidebarNavKey) !== "false";
    } catch {
      return true;
    }
  });
  const autoHideSidebarNavRef = useRef(autoHideSidebarNav);
  autoHideSidebarNavRef.current = autoHideSidebarNav;
  const [pinnedSidebarNav, setPinnedSidebarNav] = useState<boolean>(() => {
    try {
      return localStorage.getItem(pinnedSidebarNavKey) === "true";
    } catch {
      return false;
    }
  });
  const pinnedSidebarNavRef = useRef(pinnedSidebarNav);
  pinnedSidebarNavRef.current = pinnedSidebarNav;
  const [sidebarNavCollapsed, setSidebarNavCollapsed] = useState(false);
  const sidebarNavCollapsedRef = useRef(false);
  sidebarNavCollapsedRef.current = sidebarNavCollapsed;
  const [sidebarNavPeek, setSidebarNavPeek] = useState(false);
  const sidebarNavHideTimer = useRef<number | undefined>(undefined);
  const sidebarNavHintShownRef = useRef(false);
  const clearSidebarNavTimer = useCallback(() => {
    if (sidebarNavHideTimer.current) {
      window.clearTimeout(sidebarNavHideTimer.current);
      sidebarNavHideTimer.current = undefined;
    }
  }, []);
  const revealSidebarNav = useCallback(() => {
    if (!sidebarNavCollapsedRef.current) return;
    if (pinnedSidebarNavRef.current) return;
    clearSidebarNavTimer();
    setSidebarNavPeek(true);
  }, [clearSidebarNavTimer]);
  const hideSidebarNavSoon = useCallback(() => {
    if (pinnedSidebarNavRef.current) return;
    if (sidebarNavHideTimer.current) return;
    sidebarNavHideTimer.current = window.setTimeout(() => {
      sidebarNavHideTimer.current = undefined;
      setSidebarNavPeek(false);
    }, 220);
  }, []);
  useEffect(
    () => () => {
      if (sidebarNavHideTimer.current) {
        window.clearTimeout(sidebarNavHideTimer.current);
        sidebarNavHideTimer.current = undefined;
      }
    },
    [],
  );
  const collapseSidebarNav = useCallback(() => {
    if (!autoHideSidebarNavRef.current) return;
    if (pinnedSidebarNavRef.current) return;
    clearSidebarNavTimer();
    setSidebarNavPeek(false);
    if (sidebarNavCollapsedRef.current) return;
    sidebarNavCollapsedRef.current = true;
    setSidebarNavCollapsed(true);
    if (!sidebarNavHintShownRef.current) {
      sidebarNavHintShownRef.current = true;
      setSwipeNotice("侧栏导航已收起，鼠标移到侧栏顶部可展开");
      window.setTimeout(() => setSwipeNotice(""), 2200);
    }
  }, [clearSidebarNavTimer]);
  const toggleSidebarNav = useCallback(() => {
    clearSidebarNavTimer();
    setSidebarNavPeek(false);
    if (pinnedSidebarNavRef.current) {
      pinnedSidebarNavRef.current = false;
      setPinnedSidebarNav(false);
      try {
        localStorage.setItem(pinnedSidebarNavKey, "false");
      } catch {
        // Ignore storage errors
      }
      sidebarNavCollapsedRef.current = true;
      setSidebarNavCollapsed(true);
      return;
    }
    setSidebarNavCollapsed((prev) => {
      sidebarNavCollapsedRef.current = !prev;
      return !prev;
    });
  }, [clearSidebarNavTimer]);
  const handleAutoHideSidebarNavChange = (next: boolean) => {
    setAutoHideSidebarNav(next);
    autoHideSidebarNavRef.current = next;
    try {
      localStorage.setItem(autoHideSidebarNavKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
    if (!next) {
      clearSidebarNavTimer();
      setSidebarNavPeek(false);
      sidebarNavCollapsedRef.current = false;
      setSidebarNavCollapsed(false);
    }
  };
  const handlePinSidebarNav = (next: boolean) => {
    setPinnedSidebarNav(next);
    pinnedSidebarNavRef.current = next;
    try {
      localStorage.setItem(pinnedSidebarNavKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
    if (next) {
      clearSidebarNavTimer();
      setSidebarNavPeek(false);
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
  const searchInput = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [sidebarMode, setSidebarMode] = useState<"files" | "doc">("files");
  const [sidebarTab, setSidebarTab] = useState<
    "files" | "suiji" | "tasks" | "calendar" | "tags"
  >("files");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.sidebar-width"));
      if (Number.isFinite(saved) && saved >= 200 && saved <= 420) return saved;
    } catch {
      /* ignore */
    }
    return 250;
  });
  const startSidebarResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const clamp = (next: number) => Math.max(200, Math.min(420, next));
    document.body.classList.add("qj-resizing");
    const onMove = (e: MouseEvent) => {
      setSidebarWidth(clamp(startWidth + e.clientX - startX));
    };
    const onUp = (e: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const next = clamp(startWidth + e.clientX - startX);
      try {
        localStorage.setItem("qingji.sidebar-width", String(next));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  // 双栏中间分隔线：默认平分，可左右拖动调整两栏宽度
  const [rightPaneWidth, setRightPaneWidth] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.right-pane-width"));
      if (Number.isFinite(saved) && saved >= 320) return saved;
    } catch {
      /* ignore */
    }
    return null;
  });
  const clampRightPaneWidth = useCallback((next: number) => {
    const appEl = document.querySelector<HTMLElement>(".app");
    const sidebarEl = document.querySelector<HTMLElement>(".app > .sidebar");
    const sidebarWidthNow = sidebarEl?.offsetWidth ?? 0;
    const available =
      (appEl?.clientWidth ?? window.innerWidth) - sidebarWidthNow;
    const max = Math.max(320, available - 340);
    return Math.max(320, Math.min(max, next));
  }, []);
  const startRightPaneResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const handle = event.currentTarget as HTMLElement;
    const paneEl = handle.nextElementSibling as HTMLElement | null;
    const startX = event.clientX;
    const startWidth = paneEl?.offsetWidth ?? window.innerWidth / 2;
    const clamp = (next: number) => clampRightPaneWidth(next);
    document.body.classList.add("qj-resizing");
    const onMove = (e: MouseEvent) => {
      setRightPaneWidth(clamp(startWidth + (startX - e.clientX)));
    };
    const onUp = (e: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const next = clamp(startWidth + (startX - e.clientX));
      setRightPaneWidth(next);
      try {
        localStorage.setItem("qingji.right-pane-width", String(next));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  // 窗口变窄时把已保存的右栏宽度夹回可用范围
  useEffect(() => {
    if (rightPaneWidth == null) return;
    const onResize = () => {
      setRightPaneWidth((prev) =>
        prev == null ? prev : clampRightPaneWidth(prev),
      );
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [rightPaneWidth, clampRightPaneWidth]);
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
      } else if (
        !next &&
        document.fullscreenElement &&
        document.exitFullscreen
      ) {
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
  }, [
    writingMode,
    presentationMode,
    toggleWritingMode,
    togglePresentationMode,
  ]);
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
  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const expandedFoldersRef = useRef<Record<string, boolean>>({});
  const [folderChildren, setFolderChildren] = useState<
    Record<string, { folders: string[]; notes: Note[] }>
  >({});
  const [docBridge, setDocBridge] = useState<EditorDocBridge | null>(null);
  const [viewMode, setViewMode] = useState<
    | "note"
    | "home"
    | "directory"
    | "tasks"
    | "calendar"
    | "recite"
    | "suiji"
    | "tags"
    | "settings"
  >("note");
  const [settingsSection, setSettingsSection] = useState<
    "appearance" | "format" | "polish" | "editor" | "behavior" | "shortcuts"
  >("polish");
  // 详情页来源：从日历/待办进入笔记或闪念详情时隐藏左侧栏，并提供「返回」按钮
  const [detailOrigin, setDetailOrigin] = useState<"calendar" | "tasks" | null>(
    null,
  );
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

  const suijiSavedTagsRef = useRef(suijiSavedTags);
  suijiSavedTagsRef.current = suijiSavedTags;

  const handleAddSuijiTag = useCallback(
    (rawTag: string): boolean => {
      const clean = normalizeSuijiTag(rawTag);
      if (!clean) return false;
      const current = suijiSavedTagsRef.current;
      if (current.includes(clean)) return true;
      if (current.length >= MAX_GLOBAL_TAGS) return false;
      const next = [...current, clean];
      suijiSavedTagsRef.current = next;
      setSuijiSavedTags(next);
      saveSuijiTagCollection(root, next);
      return true;
    },
    [root],
  );

  const handleRemoveSuijiTag = useCallback(
    (tagToRemove: string) => {
      const current = suijiSavedTagsRef.current;
      if (!current.includes(tagToRemove)) return;
      const next = current.filter((t) => t !== tagToRemove);
      suijiSavedTagsRef.current = next;
      setSuijiSavedTags(next);
      saveSuijiTagCollection(root, next);
      removeTagFromAllNotes(root, tagToRemove);
    },
    [root],
  );

  const tagStore = useTagStore(root);
  const fileTags = tagStore.fileTags;
  const favoriteEntries = tagStore.favorites;
  const [tagViewFocus, setTagViewFocus] = useState<string | null>(null);
  const [calendarDays, setCalendarDays] = useState<CalendarDayActivity[]>([]);
  const [calendarActiveDate, setCalendarActiveDate] = useState<string | null>(
    null,
  );
  const [calendarJump, setCalendarJump] = useState<{
    dateKey: string;
    seq: number;
  } | null>(null);
  const favoritePathSet = useMemo(
    () => new Set(favoriteEntries.map((item) => item.path)),
    [favoriteEntries],
  );
  const [tagPicker, setTagPicker] = useState<{
    x: number;
    y: number;
    note: Note;
  } | null>(null);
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
  const [openModuleTabs, setOpenModuleTabs] = useState<ModuleTabId[]>([]);
  const openModuleTabsRef = useRef<ModuleTabId[]>([]);
  openModuleTabsRef.current = openModuleTabs;
  const [openFolderTabs, setOpenFolderTabs] = useState<string[]>([]);
  const openFolderTabsRef = useRef<string[]>([]);
  openFolderTabsRef.current = openFolderTabs;
  const unifiedTabs: UnifiedTab[] = [
    ...MODULE_TAB_ORDER.filter((id) => openModuleTabs.includes(id)).map(
      (id): UnifiedTab => ({ kind: "module", id }),
    ),
    ...openFolderTabs.map(
      (path): UnifiedTab => ({ kind: "folder", folder: path }),
    ),
    ...openTabs.map((note): UnifiedTab => ({ kind: "note", note })),
  ];
  const unifiedTabsRef = useRef<UnifiedTab[]>([]);
  unifiedTabsRef.current = unifiedTabs;
  const noteScrollRef = useRef<Record<string, number>>({});
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const folderRef = useRef(folder);
  folderRef.current = folder;
  const editorColumnRef = useRef<HTMLDivElement>(null);
  const switchTabRef = useRef<(offset: number) => void>(() => {});
  const selectTabAtRef = useRef<(index: number) => void>(() => {});
  const reopenClosedTabRef = useRef<() => void>(() => {});
  const closedTabsRef = useRef<Note[]>([]);
  const rememberClosedTabs = (notes: Note[]) => {
    if (notes.length === 0) return;
    closedTabsRef.current = [
      ...closedTabsRef.current.slice(-(20 - notes.length)),
      ...notes,
    ];
  };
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
  // 文件夹详情页也常驻为一个标签，回到它时不用重新展开目录
  useEffect(() => {
    if (viewMode !== "directory" || !folder) return;
    setOpenFolderTabs((prev) =>
      prev.includes(folder) ? prev : [...prev.slice(-7), folder],
    );
  }, [viewMode, folder]);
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

  const searchResults = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return searchNotes
      .filter((note) => {
        if (searchScope === "folder" && folder) {
          if (
            note.folder !== folder &&
            !note.folder.startsWith(folder + "/")
          ) {
            return false;
          }
        }
        return (
          note.name.toLocaleLowerCase().includes(q) ||
          Boolean(bodyMatches[note.path])
        );
      })
      .sort((a, b) => {
        const aTitle = a.name.toLocaleLowerCase().includes(q) ? 0 : 1;
        const bTitle = b.name.toLocaleLowerCase().includes(q) ? 0 : 1;
        return aTitle - bTitle || a.name.localeCompare(b.name, "zh");
      });
  }, [query, searchNotes, bodyMatches, searchScope, folder]);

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

  const readLegacyDailyBody = async (
    target: ReturnType<typeof formatMonthlyDiaryTarget>,
    year: number,
    month: number,
    hasSection: boolean,
  ): Promise<string> => {
    if (hasSection) return "";
    const legacyMonth = `${year}${String(month).padStart(2, "0")}`;
    const legacyFolder = `${target.folder}/${legacyMonth}`;

    try {
      const legacy = await invoke<Data>("read_note", {
        root,
        path: `${legacyFolder}/${target.dateKey}.md`,
      });
      return legacy.content
        .replace(/^\s*#\s+\d{4}-\d{2}-\d{2}\s*(?:\r?\n)?/, "")
        .trim();
    } catch {
      // Fall through to the legacy .qingji note
    }

    try {
      const legacyPath = `${legacyFolder}/${target.dateKey}.qingji`;
      const legacy = await invoke<Data>("read_note", {
        root,
        path: legacyPath,
      });
      const legacyNote: Note = {
        path: legacyPath,
        name: target.dateKey,
        folder: legacyFolder,
        format: "qingji",
      };
      return extractNoteTasks(legacyNote, legacy.content)
        .map((task) => `- [${task.checked ? "x" : " "}] ${task.text}`)
        .join("\n");
    } catch {
      return "";
    }
  };

  const openOrCreateDailyNote = async (
    date: Date,
    existing?: Note,
    options?: { appendTask?: boolean },
  ) => {
    if (!root || statusRef.current !== "已保存" || writePending.current) return;
    if (existing) {
      setPendingHeading(existing.name);
      await select(existing, 0, "calendar");
      return;
    }

    // 每个月一个 Markdown 文件，每天以一级标题存放，避免每天产生一个文件
    const target = formatMonthlyDiaryTarget(date);
    const dirs: [string, string][] = [
      ["", "Diary"],
      ["Diary", String(date.getFullYear())],
    ];
    for (const [parent, name] of dirs) {
      try {
        await invoke("create_directory", { root, folder: parent, name });
      } catch {
        // Directory may already exist
      }
    }

    const path = `${target.folder}/${target.name}.md`;
    let data: Data;
    try {
      data = await invoke<Data>("read_note", { root, path });
    } catch {
      await invoke<string>("create_note", {
        root,
        folder: target.folder,
        name: target.name,
        format: "markdown",
      });
      data = await invoke<Data>("read_note", { root, path });
    }

    const hasSection = parseMonthlyDiarySections(data.content).some(
      (section) => section.dateKey === target.dateKey,
    );
    const legacyBody = await readLegacyDailyBody(
      target,
      date.getFullYear(),
      date.getMonth() + 1,
      hasSection,
    );
    const { content, changed } = ensureMonthlyDiaryDay(
      data.content,
      target.dateKey,
      {
        appendTask: options?.appendTask,
        body: legacyBody || undefined,
      },
    );
    if (changed) {
      await invoke<string>("save_note", {
        root,
        path,
        content,
        expectedRevision: data.revision,
      });
    }

    const note: Note = {
      path,
      name: target.name,
      folder: target.folder,
      format: "md",
    };
    setFolder(target.folder);
    await refresh(root, target.folder);
    setPendingHeading(target.dateKey);
    // 从日历创建后直接进入详情：隐藏左侧栏，详情页顶部提供「返回日历」
    await select(note, 0, "calendar");
  };

  const quickCreateTaskForDate = async (dateKey: string) => {
    const parts = dateKey.split("-").map(Number);
    if (
      parts.length !== 3 ||
      parts.some((n) => !Number.isFinite(n) || n <= 0)
    ) {
      return;
    }
    try {
      await openOrCreateDailyNote(
        new Date(parts[0], parts[1] - 1, parts[2]),
        undefined,
        { appendTask: true },
      );
    } catch (e) {
      setError(errorText(e));
    }
  };
  // 原生菜单「轻记 > 设置…」→ 打开设置页面（隐藏入口的兜底）
  useEffect(() => {
    if (android !== false) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("qingji-open-settings", () => openModuleTab("settings"))
      .then((un) => {
        if (disposed) un();
        else unlisten = un;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [android]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const k = event.key.toLowerCase();
      const code = event.code;
      const metaOnly =
        event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      const metaShift =
        event.metaKey && !event.ctrlKey && !event.altKey && event.shiftKey;
      const metaAlt =
        event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey;
      const ctrlOnly = event.ctrlKey && !event.metaKey && !event.altKey;
      const canAct = statusRef.current === "已保存" && !busy;
      const focusSearch = () => {
        setQuery("");
        setSearchScope("all");
        setSearchOpen(true);
      };

      // 搜索浮层打开时，键盘交给浮层自己处理
      if (searchOpen) return;

      // ⌃Tab / ⌃⇧Tab：下一个 / 上一个文件（浏览器习惯）
      if (ctrlOnly && code === "Tab") {
        event.preventDefault();
        switchTabRef.current(event.shiftKey ? -1 : 1);
        return;
      }
      // ⌘⇧[ / ⌘⇧]：上一个 / 下一个文件（编辑器习惯）
      if (metaShift && (code === "BracketLeft" || code === "BracketRight")) {
        event.preventDefault();
        switchTabRef.current(code === "BracketRight" ? 1 : -1);
        return;
      }
      // ⌘1~9：直接切到第 N 个内容标签（模块在前，笔记在后）
      if (metaOnly && /^Digit[1-9]$/.test(code)) {
        const index = Number(code.slice(5)) - 1;
        if (unifiedTabsRef.current[index]) {
          event.preventDefault();
          selectTabAtRef.current(index);
        }
        return;
      }
      // ⌘⇧\：收起 / 展开侧栏顶部导航
      if (metaShift && code === "Backslash") {
        event.preventDefault();
        toggleSidebarNav();
        return;
      }
      // ⌘⇧T：重新打开刚关闭的文件
      if (metaShift && code === "KeyT") {
        event.preventDefault();
        reopenClosedTabRef.current();
        return;
      }
      // ⌘⇧N：新建文件夹
      if (metaShift && code === "KeyN") {
        if (root && android === false && canAct) {
          event.preventDefault();
          selectionRequest.current++;
          setCreationError("");
          setNewName("");
          setCreatingFolder(true);
        }
        return;
      }
      // ⌥⌘1~5：首页 / 目录 / 任务 / 日历 / 标签
      if (metaAlt && /^Digit[1-5]$/.test(code)) {
        event.preventDefault();
        if (code === "Digit3" || code === "Digit4" || code === "Digit5") {
          openModuleTab(
            code === "Digit3"
              ? "tasks"
              : code === "Digit4"
                ? "calendar"
                : "tags",
          );
          return;
        }
        selectionRequest.current++;
        setSelected(null);
        setData(null);
        setViewMode(code === "Digit1" ? "home" : "directory");
        return;
      }
      // ⌘⌫：把当前笔记移到废纸篓（输入框内不拦截）
      if (metaOnly && (event.key === "Backspace" || event.key === "Delete")) {
        const target = event.target;
        const inEditable =
          target instanceof Element &&
          Boolean(target.closest("input, textarea, [contenteditable='true']"));
        if (!inEditable && selected && canAct) {
          event.preventDefault();
          setTrashingNote(selected);
        }
        return;
      }
      if (!metaOnly) return;
      if (k === "k" || code === "KeyP") {
        event.preventDefault();
        focusSearch();
      } else if (k === "\\") {
        event.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (k === ",") {
        event.preventDefault();
        openModuleTab("settings");
      } else if (k === "w") {
        // 双栏模式下，⌘W 关闭焦点所在的那一栏
        const el = event.target instanceof Element ? event.target : null;
        const focusEl = document.activeElement;
        const inRightPane =
          (el && el.closest(".qj-right-note-pane")) ||
          (focusEl instanceof Element &&
            focusEl.closest(".qj-right-note-pane"));
        if (inRightPane && rightPaneNote) {
          event.preventDefault();
          setRightPaneNote(null);
        } else if (viewMode === "note" && selected && canAct) {
          event.preventDefault();
          closeTab(selected.path);
        } else if (isModuleTab(viewMode)) {
          event.preventDefault();
          closeModuleTab(viewMode);
        } else if (viewMode === "directory" && folder) {
          event.preventDefault();
          closeFolderTab(folder);
        }
      } else if (k === "n" && root && android === false && canAct) {
        event.preventDefault();
        selectionRequest.current++;
        setCreateTargetFolder(folder);
        setCreationError("");
        setNewName("");
        setCreating(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [root, android, busy, selected, folder, rightPaneNote, viewMode, searchOpen]);
  useEffect(() => {
    if (isTauri())
      void invoke<string>("platform")
        .then((p) => {
          setAndroid(p === "android");
          // macOS 使用原生标题栏叠层：红绿灯直接放进内容区，省掉整条标题栏
          setOverlayTitlebar(p === "macos");
        })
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
  const select = async (
    note: Note,
    scrollTop = 0,
    origin: "calendar" | "tasks" | null = null,
  ) => {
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
      setDetailOrigin(origin);
      setError("");
      return true;
    } catch (e) {
      if (request === selectionRequest.current) setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const focusModeRef = useRef(false);
  focusModeRef.current = writingMode || presentationMode;

  // 打开/聚焦一个模块标签；在笔记里切走前记录滚动位置
  const openModuleTab = (id: ModuleTabId): boolean => {
    if (statusRef.current !== "已保存" || busyRef.current) return false;
    if (selected && viewModeRef.current === "note") {
      noteScrollRef.current[selected.path] =
        documentScrollRef.current?.scrollTop || 0;
    }
    selectionRequest.current++;
    setOpenModuleTabs((prev) =>
      prev.includes(id)
        ? prev
        : MODULE_TAB_ORDER.filter((m) => m === id || prev.includes(m)),
    );
    setPendingHeading(undefined);
    setDetailOrigin(null);
    setSidebarTab(id as typeof sidebarTab);
    setViewMode(id);
    return true;
  };

  // 打开（或切换到）某个文件夹的详情标签
  const openFolderTab = (target: string): boolean => {
    if (statusRef.current !== "已保存" || busyRef.current) return false;
    if (selected && viewModeRef.current === "note") {
      noteScrollRef.current[selected.path] =
        documentScrollRef.current?.scrollTop || 0;
    }
    selectionRequest.current++;
    setOpenFolderTabs((prev) =>
      prev.includes(target) ? prev : [...prev.slice(-7), target],
    );
    setPendingHeading(undefined);
    setDetailOrigin(null);
    setSidebarTab("files");
    setSelected(null);
    setData(null);
    setFolder(target);
    setViewMode("directory");
    return true;
  };

  const activateUnified = (tab: UnifiedTab) => {
    if (tab.kind === "module") {
      openModuleTab(tab.id);
      return;
    }
    if (tab.kind === "folder") {
      if (
        viewModeRef.current === "directory" &&
        folderRef.current === tab.folder
      ) {
        return;
      }
      openFolderTab(tab.folder);
      return;
    }
    if (viewModeRef.current === "note" && selected?.path === tab.note.path) {
      return;
    }
    if (viewModeRef.current === "note" && selected) {
      noteScrollRef.current[selected.path] =
        documentScrollRef.current?.scrollTop || 0;
    }
    setPendingHeading(undefined);
    setSidebarTab("files");
    void select(tab.note, noteScrollRef.current[tab.note.path] ?? 0);
  };

  const closeModuleTab = (id: ModuleTabId) => {
    const before = unifiedTabsRef.current;
    const index = before.findIndex((t) => t.kind === "module" && t.id === id);
    const remainingModules = openModuleTabsRef.current.filter((m) => m !== id);
    setOpenModuleTabs(remainingModules);
    if (viewModeRef.current !== id) return;
    const remaining: UnifiedTab[] = [
      ...MODULE_TAB_ORDER.filter((m) => remainingModules.includes(m)).map(
        (m): UnifiedTab => ({ kind: "module", id: m }),
      ),
      ...openFolderTabsRef.current.map(
        (path): UnifiedTab => ({ kind: "folder", folder: path }),
      ),
      ...openTabsRef.current.map((note): UnifiedTab => ({
        kind: "note",
        note,
      })),
    ];
    if (remaining.length === 0) {
      setSelected(null);
      setData(null);
      setDetailOrigin(null);
      setViewMode(root ? "home" : "note");
      return;
    }
    const targetIndex =
      index < 0 ? 0 : Math.max(0, Math.min(index - 1, remaining.length - 1));
    activateUnified(remaining[targetIndex]);
  };
  const closeFolderTab = (path: string) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openFolderTabsRef.current;
    if (!current.includes(path)) return;
    const before = unifiedTabsRef.current;
    const index = before.findIndex(
      (t) => t.kind === "folder" && t.folder === path,
    );
    setOpenFolderTabs(current.filter((f) => f !== path));
    if (viewModeRef.current !== "directory" || folderRef.current !== path) {
      return;
    }
    const remaining = before.filter(
      (t) => !(t.kind === "folder" && t.folder === path),
    );
    if (remaining.length === 0) {
      setSelected(null);
      setData(null);
      setDetailOrigin(null);
      setViewMode(root ? "home" : "note");
      return;
    }
    const targetIndex =
      index < 0 ? 0 : Math.max(0, Math.min(index - 1, remaining.length - 1));
    activateUnified(remaining[targetIndex]);
  };
  // 快捷键：跳到第 N 个文件 / 重新打开刚关闭的文件
  selectTabAtRef.current = (index: number) => {
    const target = unifiedTabsRef.current[index];
    if (!target) return;
    activateUnified(target);
  };
  reopenClosedTabRef.current = () => {
    const remaining = [...closedTabsRef.current];
    let target: Note | undefined;
    while (!target && remaining.length > 0) {
      const candidate = remaining.pop()!;
      if (!openTabsRef.current.some((t) => t.path === candidate.path)) {
        target = candidate;
      }
    }
    closedTabsRef.current = remaining;
    if (!target) return;
    setPendingHeading(undefined);
    void select(target);
  };
  // 左右滑动 / 快捷键在已打开的内容标签间循环（模块标签在前，笔记在后）
  const swipeSwitchingRef = useRef(false);
  switchTabRef.current = (offset: number) => {
    const tabs = unifiedTabsRef.current;
    if (tabs.length < 2) return;
    if (swipeSwitchingRef.current) return;
    const index = tabs.findIndex((t) => {
      if (t.kind === "module") return viewModeRef.current === t.id;
      if (t.kind === "folder")
        return (
          viewModeRef.current === "directory" &&
          folderRef.current === t.folder
        );
      return viewModeRef.current === "note" && selected?.path === t.note.path;
    });
    const target =
      tabs[
        index < 0
          ? offset > 0
            ? 0
            : tabs.length - 1
          : (index + offset + tabs.length) % tabs.length
      ];
    if (!target) return;
    if (
      target.kind === "note" &&
      viewModeRef.current === "note" &&
      selected?.path === target.note.path
    )
      return;
    if (viewModeRef.current === "note" && selected) {
      noteScrollRef.current[selected.path] =
        documentScrollRef.current?.scrollTop || 0;
    }
    setPendingHeading(undefined);
    swipeSwitchingRef.current = true;
    // 刚输入完还在自动保存时，短暂等待保存完成再切换，避免手势被静默丢弃
    const deadline = performance.now() + 500;
    const attempt = () => {
      if (statusRef.current === "已保存" && !busyRef.current) {
        if (target.kind === "module") {
          openModuleTab(target.id);
          swipeSwitchingRef.current = false;
        } else if (target.kind === "folder") {
          openFolderTab(target.folder);
          swipeSwitchingRef.current = false;
        } else {
          setSidebarTab("files");
          void select(
            target.note,
            noteScrollRef.current[target.note.path] ?? 0,
          ).then(() => {
            swipeSwitchingRef.current = false;
          });
        }
        return;
      }
      if (performance.now() >= deadline) {
        swipeSwitchingRef.current = false;
        setSwipeNotice("保存中，稍候再切换");
        window.setTimeout(() => setSwipeNotice(""), 1600);
        return;
      }
      window.setTimeout(attempt, 60);
    };
    attempt();
  };
  useEffect(() => {
    const GESTURE_GAP_MS = 300;
    const SWITCH_THRESHOLD = 70;
    const HINT_THRESHOLD = 30;
    let accumulated = 0;
    let lastEventAt = 0;
    let consumed = false;
    let blocked = false;
    let samples = 0;
    let hintTimer: number | undefined;

    // 横向可滚动区域（代码块、表格等）里的滑动交给它们自己处理
    const isHorizontallyScrollable = (target: EventTarget | null) => {
      let node = target instanceof HTMLElement ? target : null;
      while (node) {
        if (node.scrollWidth > node.clientWidth + 1) {
          const overflowX = getComputedStyle(node).overflowX;
          if (overflowX === "auto" || overflowX === "scroll") return true;
        }
        node = node.parentElement;
      }
      return false;
    };

    const clearHintSoon = () => {
      if (hintTimer) window.clearTimeout(hintTimer);
      hintTimer = window.setTimeout(() => setSwipeHint(""), 320);
    };

    const onWheel = (event: WheelEvent) => {
      if (!swipeSwitchEnabledRef.current) return;
      const column = editorColumnRef.current;
      if (!column || !(event.target instanceof Element)) return;
      if (focusModeRef.current) return;
      if (viewModeRef.current !== "note") return;
      if (unifiedTabsRef.current.length < 2) return;
      // 右侧分屏、设置等浮层不参与；左侧任意位置都可滑动，避免“必须先点正文”
      if (event.target.closest(".qj-right-note-pane, .overlay")) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
        return;
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      const inTabsBar = Boolean(event.target.closest(".qj-tabs-bar"));
      if (!inTabsBar && isHorizontallyScrollable(event.target)) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim())
        return;

      event.preventDefault();
      const now = performance.now();
      if (now - lastEventAt > GESTURE_GAP_MS) {
        accumulated = 0;
        consumed = false;
        blocked = false;
        samples = 0;
      }
      lastEventAt = now;
      samples += 1;
      // 起手几帧必须是明确的水平手势，斜向滚动不触发
      if (
        samples <= 3 &&
        Math.abs(event.deltaX) < Math.abs(event.deltaY) * 1.5
      ) {
        blocked = true;
      }
      if (blocked || consumed) return;

      accumulated += event.deltaX;
      const distance = Math.abs(accumulated);
      if (distance >= HINT_THRESHOLD) {
        setSwipeHint(accumulated > 0 ? "prev" : "next");
      }
      if (distance < SWITCH_THRESHOLD) {
        clearHintSoon();
        return;
      }
      // 双指左滑时 deltaX > 0，切到左侧文件；右滑切到右侧文件
      switchTabRef.current(accumulated > 0 ? -1 : 1);
      consumed = true;
      accumulated = 0;
      setSwipeHint("");
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", onWheel);
      if (hintTimer) window.clearTimeout(hintTimer);
    };
  }, []);
  const closeTab = (path: string) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openTabsRef.current;
    const idx = current.findIndex((t) => t.path === path);
    if (idx < 0) return;
    rememberClosedTabs([current[idx]]);
    const nextTabs = current.filter((t) => t.path !== path);
    setOpenTabs(nextTabs);
    if (viewModeRef.current === "note" && selected?.path === path) {
      if (nextTabs.length > 0) {
        const nextTarget =
          nextTabs[Math.min(idx >= 0 ? idx : 0, nextTabs.length - 1)];
        setPendingHeading(undefined);
        setSidebarTab("files");
        void select(nextTarget);
      } else {
        setSelected(null);
        setData(null);
        setDetailOrigin(null);
        setViewMode(root ? "home" : "note");
      }
    }
  };
  const closeTabsLeft = (index: number) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openTabsRef.current;
    if (index <= 0 || index >= current.length) return;
    rememberClosedTabs(current.slice(0, index));
    const kept = current.slice(index);
    setOpenTabs(kept);
    if (
      viewModeRef.current === "note" &&
      selected &&
      !kept.some((t) => t.path === selected.path)
    ) {
      setPendingHeading(undefined);
      setSidebarTab("files");
      void select(kept[0]);
    }
  };
  const closeTabsRight = (index: number) => {
    if (statusRef.current !== "已保存" || busy) return;
    const current = openTabsRef.current;
    if (index < 0 || index >= current.length - 1) return;
    rememberClosedTabs(current.slice(index + 1));
    const kept = current.slice(0, index + 1);
    setOpenTabs(kept);
    if (
      viewModeRef.current === "note" &&
      selected &&
      !kept.some((t) => t.path === selected.path)
    ) {
      setPendingHeading(undefined);
      setSidebarTab("files");
      void select(kept[kept.length - 1]);
    }
  };
  const closeAllTabs = () => {
    if (statusRef.current !== "已保存" || busy) return;
    rememberClosedTabs(openTabsRef.current);
    setOpenTabs([]);
    setOpenModuleTabs([]);
    setOpenFolderTabs([]);
    setRightPaneNote(null);
    setSelected(null);
    setData(null);
    setDetailOrigin(null);
    setPendingHeading(undefined);
    setViewMode(root ? "home" : "note");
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
      removeNoteMeta(root, trashingNote.path);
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
    if (
      !target ||
      !name ||
      writePending.current ||
      statusRef.current !== "已保存"
    )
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
      const nextName = filename.replace(/\.(qnote|md)$/, "");
      renameNoteMeta(root, target.path, nextPath, nextName);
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
            ? {
                ...item,
                note: { ...item.note, path: nextPath, name: nextName },
              }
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
      const targetFormat: NoteFormat = newNoteKind === "qa" ? "qingji" : format;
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
          .trim() || `闪念 ${entry.date} ${entry.time}`;
      const title =
        firstLine.slice(0, 24).replace(/[\\/:*?"<>|]/g, "") ||
        `闪念-${entry.date}`;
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
          const visibleChildFolders = showSuijiInFiles
            ? childFolders
            : childFolders.filter((cf) => !isSuijiPath(cf));
          const visibleChildNotes = showSuijiInFiles
            ? childNotes
            : childNotes.filter((n) => !isSuijiPath(n.path));
          // 空文件夹不显示展开箭头，也不显示「空文件夹」占位
          const isEmptyFolder =
            Boolean(childData) &&
            visibleChildFolders.length === 0 &&
            visibleChildNotes.length === 0;
          const name = f.split("/").pop() || f;
          const isActiveFolder =
            folder === f && !selected && viewMode === "directory";
          return (
            <React.Fragment key={f}>
              <div className="folder-row">
                <button
                  type="button"
                  className={
                    "note tree-folder-btn " + (isActiveFolder ? "active" : "")
                  }
                  style={{ paddingLeft: indentPx }}
                  aria-expanded={isEmptyFolder ? undefined : isOpen}
                  disabled={status !== "已保存" || busy}
                  onClick={() => toggleFolderExpand(f)}
                  onContextMenu={(e) => {
                    if (android !== false || status !== "已保存" || busy)
                      return;
                    e.preventDefault();
                    setNoteContextMenu(null);
                    setFolderContextMenu({
                      folder: f,
                      x: Math.min(
                        e.clientX,
                        Math.max(12, window.innerWidth - 172),
                      ),
                      y: Math.min(
                        e.clientY,
                        Math.max(12, window.innerHeight - 132),
                      ),
                    });
                  }}
                >
                  <span className="tree-chevron" aria-hidden="true">
                    {!isEmptyFolder &&
                      (isOpen ? (
                        <ChevronDown size={13} />
                      ) : (
                        <ChevronRight size={13} />
                      ))}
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
                !isEmptyFolder &&
                renderTreeLevel(
                  childFolders,
                  childNotes,
                  depth + 1,
                  nextVisited,
                )}
            </React.Fragment>
          );
        })}
        {visibleNotes.map((n) => (
          <div key={n.path} className="tree-note-row">
            <button
              type="button"
              className={
                "note tree-note-btn " +
                (selected?.path === n.path ? "active" : "")
              }
              style={{ paddingLeft: indentPx + (depth > 0 ? 14 : 0) }}
              onClick={() => {
                setPendingHeading(undefined);
                if (n.folder !== folder) setFolder(n.folder);
                void select(n).then((opened) => {
                  if (opened && selected?.path !== n.path)
                    setPageReturnStack([]);
                });
              }}
              onContextMenu={(e) => {
                if (android !== false || status !== "已保存" || busy) return;
                e.preventDefault();
                setFolderContextMenu(null);
                setNoteContextMenu({
                  note: n,
                  x: Math.min(e.clientX, Math.max(12, window.innerWidth - 172)),
                  y: Math.min(
                    e.clientY,
                    Math.max(12, window.innerHeight - 200),
                  ),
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
              <Columns2 size={13} />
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
  const isOriginDetail =
    detailOrigin !== null && (viewMode === "note" || viewMode === "suiji");
  const detailOriginLabel = detailOrigin === "tasks" ? "任务" : "日历";
  const returnToOrigin = () => {
    const origin = detailOrigin;
    if (!origin) return;
    setPendingHeading(undefined);
    openModuleTab(origin);
  };
  // 模块页与笔记共用的标签栏
  const tabsBarAutoHide = autoHideTabsBar && !pinnedTabsBar;
  // 侧栏顶部导航是否收起（固定或设置关闭时不收起）
  const sidebarNavHidden = !pinnedSidebarNav && sidebarNavCollapsed;
  // 标签栏可见时与内容页贴合成一个整体，去掉中间的灰色空隙
  const tabsBarAttached =
    !tabsBarAutoHide || tabsBarShown || !!tabContextMenu;
  const renderTabsBar = () => (
    <div
      className={
        "qj-tabs-bar" +
        (tabsBarAutoHide ? " qj-tabs-bar-autohide" : "") +
        (tabsBarAutoHide && (tabsBarShown || tabContextMenu) ? " is-shown" : "")
      }
      role="tablist"
      aria-label="已打开内容切换"
      data-tauri-drag-region="deep"
      onDoubleClick={toggleZoomOnDoubleClick}
      onMouseEnter={tabsBarAutoHide ? revealTabsBar : undefined}
      onMouseLeave={tabsBarAutoHide ? hideTabsBarSoon : undefined}
      onFocusCapture={tabsBarAutoHide ? revealTabsBar : undefined}
      onBlurCapture={
        tabsBarAutoHide
          ? (event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                )
              ) {
                hideTabsBarSoon();
              }
            }
          : undefined
      }
    >
      {sidebarCollapsed && !isOriginDetail && (
        <SidebarExpandButton onClick={() => setSidebarCollapsed(false)} />
      )}
      <div className="qj-tabs-scroll">
        {MODULE_TAB_ORDER.filter((id) => openModuleTabs.includes(id)).map(
        (id) => {
          const meta = MODULE_TAB_META[id];
          const Icon = meta.icon;
          const isActive = viewMode === id;
          return (
            <div
              key={`module:${id}`}
              className={"qj-tab-item module-tab " + (isActive ? "active" : "")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className="qj-tab-btn"
                disabled={status !== "已保存" || busy}
                onClick={() => {
                  if (isActive) return;
                  activateUnified({ kind: "module", id });
                }}
              >
                <Icon size={12} />
                <span>{meta.label}</span>
              </button>
              <button
                type="button"
                className="qj-tab-close"
                title="关闭标签（⌘W）"
                aria-label={`关闭标签 ${meta.label}`}
                onClick={() => closeModuleTab(id)}
              >
                <X size={11} />
              </button>
            </div>
          );
        },
      )}
      {openFolderTabs.map((path) => {
        const isActive = viewMode === "directory" && folder === path;
        const label = path.split("/").filter(Boolean).pop() || path;
        return (
          <div
            key={`folder:${path}`}
            className={"qj-tab-item folder-tab" + (isActive ? " active" : "")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={isActive}
              className="qj-tab-btn"
              disabled={status !== "已保存" || busy}
              onClick={() => {
                if (isActive) return;
                activateUnified({ kind: "folder", folder: path });
              }}
            >
              <Folder size={12} />
              <span>{label}</span>
            </button>
            <button
              type="button"
              className="qj-tab-close"
              title="关闭标签（⌘W）"
              aria-label={`关闭标签 ${label}`}
              onClick={() => closeFolderTab(path)}
            >
              <X size={11} />
            </button>
          </div>
        );
      })}
      {openTabs.map((tab, index) => {
        const isActive = viewMode === "note" && selected?.path === tab.path;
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
                y: Math.min(e.clientY, window.innerHeight - 190),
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
                activateUnified({ kind: "note", note: tab });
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
                <Columns2 size={12} />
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
      <button
        type="button"
        className={"qj-tabs-pin" + (pinnedTabsBar ? " is-pinned" : "")}
        title={pinnedTabsBar ? "取消盯住标签栏" : "盯住标签栏"}
        aria-label={pinnedTabsBar ? "取消盯住标签栏" : "盯住标签栏"}
        aria-pressed={pinnedTabsBar}
        onClick={() => handlePinTabsBar(!pinnedTabsBar)}
      >
        <Pin size={14} />
      </button>
    </div>
  );
  return (
    <div
      className={
        "app " +
        (overlayTitlebar ? "has-overlay-titlebar " : "") +
        (isFocusFullscreen ? "is-writing-mode " : "") +
        (sidebarCollapsed ? "is-sidebar-collapsed " : "") +
        (isOriginDetail ? "is-origin-detail" : "") +
        (rightPaneNote && !isFocusFullscreen ? " has-right-pane" : "")
      }
      style={
        !isFocusFullscreen && !isOriginDetail && !sidebarCollapsed
          ? ({
              "--qj-sidebar-width": `${sidebarWidth}px`,
            } as React.CSSProperties)
          : undefined
      }
    >
      {isFocusFullscreen || isOriginDetail || sidebarCollapsed ? null : (
        <>
          <aside
            className={"sidebar " + (selected ? "has-selection" : "")}
            data-tauri-drag-region="deep"
          >
            <div
              className="brand"
              data-tauri-drag-region="deep"
              onDoubleClick={toggleZoomOnDoubleClick}
            >
              <button
                type="button"
                className="qj-brand-collapse-btn"
                title="收起左侧栏（⌘\）"
                aria-label="收起左侧栏"
                onClick={() => setSidebarCollapsed(true)}
              >
                <PanelLeftClose size={15} />
              </button>
              <button
                type="button"
                className="qj-brand-search"
                title="搜索笔记与闪念（⌘ K）"
                aria-label="搜索笔记与闪念"
                onClick={() => {
                  setQuery("");
                  setSearchScope("all");
                  setSearchOpen(true);
                }}
              >
                <Search size={16} />
              </button>
            </div>
            <div
              className={
                "qj-sidebar-top-zone" +
                (sidebarNavHidden ? " is-collapsed" : "") +
                (sidebarNavHidden && sidebarNavPeek ? " is-peek" : "")
              }
            >
              <div
                className="qj-sidebar-top-zone-inner"
                onMouseEnter={revealSidebarNav}
                onMouseLeave={hideSidebarNavSoon}
                onFocusCapture={revealSidebarNav}
                onBlurCapture={(event) => {
                  if (
                    !event.currentTarget.contains(
                      event.relatedTarget as Node | null,
                    )
                  ) {
                    hideSidebarNavSoon();
                  }
                }}
              >
                <div className="qj-library-row">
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
                  <button
                    type="button"
                    className={
                      "qj-nav-pin" + (pinnedSidebarNav ? " is-pinned" : "")
                    }
                    title={
                      pinnedSidebarNav
                        ? "取消固定侧栏导航"
                        : "固定侧栏导航（点击正文时也不收起）"
                    }
                    aria-label={
                      pinnedSidebarNav ? "取消固定侧栏导航" : "固定侧栏导航"
                    }
                    aria-pressed={pinnedSidebarNav}
                    onClick={() => handlePinSidebarNav(!pinnedSidebarNav)}
                  >
                    <Pin
                      size={14}
                      fill={pinnedSidebarNav ? "currentColor" : "none"}
                    />
                  </button>
                </div>
                <div
                  className="qj-primary-nav"
                  role="tablist"
                  aria-label="一级导航"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarTab === "files"}
                    className={sidebarTab === "files" ? "active" : ""}
                    disabled={status !== "已保存" || busy}
                    onClick={() => {
                      setDetailOrigin(null);
                      setSidebarTab("files");
                      if (isModuleTab(viewMode)) {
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
                    onClick={() => openModuleTab("suiji")}
                  >
                    <Sparkles size={13} />
                    <span>闪念</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarTab === "tasks"}
                    className={sidebarTab === "tasks" ? "active" : ""}
                    disabled={status !== "已保存" || busy}
                    onClick={() => openModuleTab("tasks")}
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
                    onClick={() => openModuleTab("calendar")}
                  >
                    <CalendarDays size={13} />
                    <span>日历</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sidebarTab === "tags"}
                    className={sidebarTab === "tags" ? "active" : ""}
                    disabled={status !== "已保存" || busy}
                    onClick={() => openModuleTab("tags")}
                  >
                    <Tag size={13} />
                    <span>标签</span>
                  </button>
                </div>
              </div>
            </div>
            {sidebarNavHidden && (
              <div
                className="qj-sidebar-nav-hotzone"
                onMouseEnter={revealSidebarNav}
                onMouseLeave={hideSidebarNavSoon}
              >
                <button
                  type="button"
                  title="展开侧栏导航（⌘⇧\）"
                  aria-label="展开侧栏导航"
                  aria-expanded={sidebarNavPeek}
                  onFocus={revealSidebarNav}
                  onClick={revealSidebarNav}
                />
              </div>
            )}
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
                      {folder ? `${folder.split("/").pop()} · 文件` : "文件"}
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
                          !root ||
                          android !== false ||
                          status !== "已保存" ||
                          busy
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
                          !root ||
                          android !== false ||
                          status !== "已保存" ||
                          busy
                        }
                        onClick={() => {
                          selectionRequest.current++;
                          setCreateTargetFolder(folder);
                          setCreationError("");
                          setNewName("");
                          setNewNoteKind(
                            isDialogPath(folder) ? "qa" : "normal",
                          );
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
              {sidebarTab === "calendar" ? (
                <CalendarTimeline
                  days={calendarDays}
                  activeDate={calendarActiveDate}
                  onJump={(dateKey) =>
                    setCalendarJump((prev) => ({
                      dateKey,
                      seq: (prev?.seq ?? 0) + 1,
                    }))
                  }
                />
              ) : sidebarTab === "suiji" ? (
                <Suspense fallback={null}>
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
                      setSuijiJumpDate((prev) => ({
                        date,
                        seq: (prev?.seq || 0) + 1,
                      }))
                    }
                    onCreateTag={
                      android === true ? undefined : handleAddSuijiTag
                    }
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
                </Suspense>
              ) : sidebarTab === "tasks" ? (
                <SidebarTaskOverview
                  root={root}
                  android={android === true}
                  selected={selected}
                  docBridge={docBridge}
                  query=""
                  disabled={status !== "已保存" || busy}
                  onOpenNote={(note) => {
                    setPendingHeading(undefined);
                    void select(note, 0, "tasks").then((opened) => {
                      if (opened) setPageReturnStack([]);
                    });
                  }}
                  onOpenFullTasksView={() => {
                    openModuleTab("tasks");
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
                  {root && favoriteEntries.length > 0 && (
                    <>
                      <div className="qj-fav-head">
                        <Star size={12} fill="currentColor" />
                        <span>收藏</span>
                        <em>{favoriteEntries.length}</em>
                      </div>
                      {favoriteEntries.map((fav) => (
                        <div
                          key={fav.path}
                          className="tree-note-row qj-fav-row"
                        >
                          <button
                            type="button"
                            className={
                              "note tree-note-btn " +
                              (selected?.path === fav.path ? "active" : "")
                            }
                            title={fav.path}
                            disabled={status !== "已保存" || busy}
                            onClick={() => {
                              setPendingHeading(undefined);
                              if (fav.folder !== folder) setFolder(fav.folder);
                              void select({
                                path: fav.path,
                                name: fav.name,
                                folder: fav.folder,
                                format: fav.format,
                              });
                            }}
                          >
                            <Star
                              size={14}
                              className="qj-fav-star"
                              fill="currentColor"
                            />
                            <span className="tree-label">{fav.name}</span>
                          </button>
                          <button
                            type="button"
                            className="qj-fav-remove"
                            title="取消收藏"
                            aria-label={`取消收藏 ${fav.name}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              toggleFavorite(root, {
                                path: fav.path,
                                name: fav.name,
                                folder: fav.folder,
                                format: fav.format,
                              });
                            }}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                      <div className="sidebar-divider" />
                    </>
                  )}
                  {root && (
                    <>
                      <button
                        type="button"
                        className={
                          "note " + (viewMode === "home" ? "active" : "")
                        }
                        disabled={status !== "已保存" || busy}
                        onClick={() => {
                          selectionRequest.current++;
                          setDetailOrigin(null);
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
                  {renderTreeLevel(folders, notes, 0)}
                </>
              )}
            </div>
            <div className="qj-sidebar-footer">
              <button
                type="button"
                className={
                  "qj-sidebar-settings" +
                  (viewMode === "settings" ? " active" : "")
                }
                title="设置（⌘ ,）"
                aria-label="打开设置"
                onClick={() => openModuleTab("settings")}
              >
                <Settings size={15} />
                <span>设置</span>
                <kbd>⌘ ,</kbd>
              </button>
            </div>
          </aside>
          <div
            className="qj-split-resizer qj-sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整左侧栏宽度"
            title="左右拖动调整宽度"
            onMouseDown={startSidebarResize}
          />
        </>
      )}
      {error && (
        <div className="global-error" role="alert">
          {error}
        </div>
      )}
      {swipeHint && (
        <div className="qj-swipe-hint" aria-hidden="true">
          {swipeHint === "prev" ? "← 上一篇" : "下一篇 →"}
        </div>
      )}
      {swipeNotice && (
        <div className="qj-swipe-hint is-notice" role="status">
          {swipeNotice}
        </div>
      )}
      <div
        className={
          "qj-main-column" +
          (tabsBarAutoHide ? " has-autohide-tabs" : "") +
          (tabsBarAttached ? " has-tabs-visible" : "")
        }
        ref={editorColumnRef}
        data-tauri-drag-region="deep"
        onMouseMove={autoHideTabsBar ? handleEditorColumnMouseMove : undefined}
        onMouseLeave={autoHideTabsBar ? hideTabsBarSoon : undefined}
      >
        {!isFocusFullscreen && unifiedTabs.length > 0 && renderTabsBar()}
        <div
          className="qj-main-body"
          onMouseDownCapture={(event) => {
            if (event.button === 0) collapseSidebarNav();
          }}
        >
          {viewMode === "suiji" ? (
            <PaneLoader>
              <SuijiPane
                root={root}
                android={android === true}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                query={query}
                filter={suijiFilter}
                savedTags={suijiSavedTags}
                tagLevels={suijiTagLevels}
                jumpDateSignal={suijiJumpDate}
                deleteTagSignal={suijiDeleteTag}
                backLabel={isOriginDetail ? detailOriginLabel : undefined}
                onBackToOrigin={isOriginDetail ? returnToOrigin : undefined}
                onChangeFilter={setSuijiFilter}
                onChangeTagLevel={
                  android === true ? undefined : handleChangeSuijiTagLevel
                }
                onDaysLoaded={setSuijiDays}
                onAddSavedTag={handleAddSuijiTag}
                onRemoveSavedTag={handleRemoveSuijiTag}
                onActiveDateChange={setSuijiActiveDate}
                onConvertToNote={
                  root && android === false ? convertSuijiToNote : undefined
                }
              />
            </PaneLoader>
          ) : viewMode === "tags" && root ? (
            <PaneLoader>
              <TagViewPane
                root={root}
                android={android === true}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                poolTags={suijiSavedTags}
                tagLevels={suijiTagLevels}
                fileTags={fileTags}
                favorites={favoriteEntries}
                focusTag={tagViewFocus}
                initialSuijiDays={suijiDays}
                onOpenNote={(note: Note) => {
                  setPendingHeading(undefined);
                  void select(note).then((opened) => {
                    if (opened) setPageReturnStack([]);
                  });
                }}
                onOpenSuiji={(tag: string, date: string) => {
                  setSuijiFilter({ quick: "all", tag, date: null });
                  setSuijiJumpDate((prev) => ({
                    date,
                    seq: (prev?.seq || 0) + 1,
                  }));
                  openModuleTab("suiji");
                }}
                onCreateTag={handleAddSuijiTag}
                onRemoveTag={handleRemoveSuijiTag}
                onToggleFavorite={(note: Note) => toggleFavorite(root, note)}
              />
            </PaneLoader>
          ) : viewMode === "recite" && reciteSession ? (
            <PaneLoader>
              <RecitationPane
                root={root}
                folder={folder}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                folderTitle={
                  folder
                    ? folder.split("/").pop() || folder
                    : root.split("/").pop() || "我的笔记"
                }
                items={reciteSession.items}
                initialIndex={reciteSession.startIndex}
                onHighlightSplitChange={handleHighlightSplitChange}
                onExit={() =>
                  setViewMode(reciteSession.returnTo || "directory")
                }
              />
            </PaneLoader>
          ) : viewMode === "home" && root ? (
            <PaneLoader>
              <HomePane
                root={root}
                android={android === true}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                showSuijiInFiles={showSuijiInFiles}
                favorites={favoriteEntries}
                fileTags={fileTags}
                tagLevels={suijiTagLevels}
                onToggleFavorite={(note: Note) => toggleFavorite(root, note)}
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
            </PaneLoader>
          ) : viewMode === "tasks" && root ? (
            <PaneLoader>
              <TasksAggregatePane
                root={root}
                android={android === true}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                tags={suijiSavedTags}
                tagLevels={suijiTagLevels}
                onCreateTag={handleAddSuijiTag}
                onOpenNote={(note: Note, targetHeading?: string) => {
                  setPendingHeading(targetHeading);
                  void select(note, 0, "tasks").then((opened) => {
                    if (opened) setPageReturnStack([]);
                  });
                }}
              />
            </PaneLoader>
          ) : viewMode === "calendar" ? (
            <PaneLoader>
              <CalendarPane
                root={root}
                android={android === true}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                onActivityChange={setCalendarDays}
                onActiveDateChange={setCalendarActiveDate}
                externalJump={calendarJump}
                onOpenNote={(note: Note, targetHeading?: string) => {
                  setPendingHeading(targetHeading);
                  void select(note, 0, "calendar").then((opened) => {
                    if (opened) setPageReturnStack([]);
                  });
                }}
                onOpenSuijiDate={(dateKey) => {
                  setSuijiFilter({ quick: "all", tag: null, date: null });
                  setSuijiJumpDate((prev) => ({
                    date: dateKey,
                    seq: (prev?.seq || 0) + 1,
                  }));
                  if (openModuleTab("suiji")) setDetailOrigin("calendar");
                }}
                onQuickCreateTask={quickCreateTaskForDate}
                onOpenOrCreateDaily={openOrCreateDailyNote}
              />
            </PaneLoader>
          ) : viewMode === "directory" && root ? (
            <PaneLoader>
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
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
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
                favorites={favoriteEntries}
                onToggleFavorite={(note: Note) => toggleFavorite(root, note)}
              />
            </PaneLoader>
          ) : viewMode === "settings" ? (
            <div className="qj-settings-app">
              <nav className="qj-settings-nav" role="navigation">
                <div className="qj-settings-nav-head">
                  <Settings size={15} />
                  <span>设置</span>
                </div>
                <ul className="qj-settings-nav-list" role="tablist">
                  {(
                    [
                      {
                        id: "polish",
                        label: "文档整理",
                        desc: "表格宽度、对齐与整理规则",
                        icon: Wand2,
                      },
                      {
                        id: "appearance",
                        label: "外观主题",
                        desc: "画布与强调色",
                        icon: Palette,
                      },
                      {
                        id: "format",
                        label: "新建笔记",
                        desc: "默认文件格式",
                        icon: FilePlus2,
                      },
                      {
                        id: "editor",
                        label: "编辑器排版",
                        desc: "字号与 Markdown 风格",
                        icon: Type,
                      },
                      {
                        id: "behavior",
                        label: "行为",
                        desc: "闪念、滑动、顶栏",
                        icon: Sparkles,
                      },
                      {
                        id: "shortcuts",
                        label: "快捷键",
                        desc: "高频操作一览",
                        icon: Command,
                      },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = settingsSection === item.id;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={active}
                          className={
                            "qj-settings-nav-item" +
                            (active ? " active" : "")
                          }
                          onClick={() => setSettingsSection(item.id)}
                        >
                          <span className="qj-settings-nav-icon">
                            <Icon size={14} />
                          </span>
                          <span className="qj-settings-nav-copy">
                            <strong>{item.label}</strong>
                            <span>{item.desc}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              <div className="qj-settings-content">
                {settingsSection === "polish" && (
                  <section className="qj-settings-section">
                    <div className="qj-settings-section-head">
                      <span className="qj-settings-icon">
                        <Wand2 size={15} />
                      </span>
                      <div>
                        <h3>文档整理</h3>
                        <p>
                          编辑器里的「整理」按钮会按这些规则处理当前文档，应用后可撤销。
                        </p>
                      </div>
                    </div>
                    <div className="qj-polish-setting-fit">
                      <span className="qj-polish-setting-label">表格宽度</span>
                      <div
                        className="qj-segmented qj-polish-fit-segmented"
                        role="radiogroup"
                        aria-label="表格自适应宽度"
                      >
                        {(
                          [
                            { value: "narrow", label: "紧凑" },
                            { value: "standard", label: "标准" },
                            { value: "wide", label: "宽松" },
                          ] as const
                        ).map((option) => {
                          const active = polishSettings.tableFit === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className={
                                "qj-segmented-option " + (active ? "active" : "")
                              }
                              onClick={() =>
                                updatePolishSettings({
                                  ...polishSettings,
                                  tableFit: option.value,
                                })
                              }
                            >
                              <span className="qj-segmented-label">
                                {option.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="qj-polish-setting-fit">
                      <span className="qj-polish-setting-label">
                        表格列对齐
                      </span>
                      <div
                        className="qj-segmented qj-polish-fit-segmented"
                        role="radiogroup"
                        aria-label="表格列默认对齐方式"
                      >
                        {(
                          [
                            { value: "left", label: "向左", icon: AlignLeft },
                            { value: "center", label: "居中", icon: AlignCenter },
                            { value: "right", label: "靠右", icon: AlignRight },
                          ] as const
                        ).map((option) => {
                          const active =
                            polishSettings.defaultColumnAlign === option.value;
                          const Icon = option.icon;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className={
                                "qj-segmented-option " + (active ? "active" : "")
                              }
                              onClick={() =>
                                updatePolishSettings({
                                  ...polishSettings,
                                  defaultColumnAlign: option.value,
                                })
                              }
                            >
                              <Icon size={12} />
                              <span className="qj-segmented-label">
                                {option.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="qj-polish-setting-rules">
                      {POLISH_RULES.map((rule) => (
                        <label
                          key={rule.id}
                          className="qj-settings-switch-row qj-polish-setting-rule"
                          htmlFor={`polish-rule-${rule.id}`}
                        >
                          <span className="qj-settings-switch-copy">
                            <strong>{rule.label}</strong>
                            <span>{rule.desc}</span>
                          </span>
                          <span className="qj-switch">
                            <input
                              id={`polish-rule-${rule.id}`}
                              type="checkbox"
                              checked={polishSettings.rules.includes(rule.id)}
                              onChange={() => togglePolishRuleSetting(rule.id)}
                            />
                            <span
                              className="qj-switch-track"
                              aria-hidden="true"
                            >
                              <span className="qj-switch-knob" />
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                    <div className="qj-polish-setting-batch">
                      <div className="qj-polish-setting-batch-copy">
                        <strong>整库批量整理</strong>
                        <span>
                          扫描笔记库里的轻记文件，预览差异后统一整理；应用前自动备份，可回滚。
                        </span>
                      </div>
                      <div className="qj-polish-setting-batch-actions">
                        {lastPolishBackup && lastPolishBackup.root === root && (
                          <button
                            type="button"
                            className="qj-polish-batch-rollback"
                            onClick={async () => {
                              try {
                                await invoke<number>("restore_backup", {
                                  root,
                                  backup: lastPolishBackup.id,
                                });
                                clearPolishBackup();
                                setLastPolishBackup(null);
                                await refresh(root, "");
                              } catch (reason) {
                                setError(errorText(reason));
                              }
                            }}
                          >
                            回滚上次整理（{lastPolishBackup.files} 个文件）
                          </button>
                        )}
                        <button
                          type="button"
                          className="qj-polish-batch-open"
                          disabled={!root || android !== false || !isTauri()}
                          onClick={() => setLibraryPolishOpen(true)}
                        >
                          开始整理
                        </button>
                      </div>
                    </div>
                  </section>
                )}
                {settingsSection === "appearance" && (
                  <section className="qj-settings-section">
                    <div className="qj-settings-section-head">
                      <span className="qj-settings-icon">
                        <Palette size={15} />
                      </span>
                      <div>
                        <h3>外观主题</h3>
                        <p>选择画布与强调色，切换后即时生效。</p>
                      </div>
                    </div>
                    <div
                      className="qj-theme-grid"
                      role="radiogroup"
                      aria-label="外观主题"
                    >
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
                            <span
                              className="qj-theme-preview"
                              style={{ background: theme.preview.canvas }}
                            >
                              <span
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
                              </span>
                              <span className="qj-theme-preview-body">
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
                              </span>
                              {active && (
                                <span className="qj-theme-check" aria-hidden="true">
                                  <Check size={11} strokeWidth={3} />
                                </span>
                              )}
                            </span>
                            <span className="qj-theme-meta">
                              <strong>{theme.name}</strong>
                              <span>{theme.desc}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                {settingsSection === "format" && (
                  <section className="qj-settings-section">
                    <div className="qj-settings-section-head">
                      <span className="qj-settings-icon">
                        <FilePlus2 size={15} />
                      </span>
                      <div>
                        <h3>新建笔记的默认格式</h3>
                        <p>只影响之后新建的笔记，不改变已有文件。</p>
                      </div>
                    </div>
                    <div
                      className="qj-segmented"
                      role="radiogroup"
                      aria-label="新建笔记的默认格式"
                    >
                      {(
                        [
                          {
                            value: "qingji",
                            label: "轻记格式",
                            desc: "结构化 .qnote 文件",
                          },
                          {
                            value: "markdown",
                            label: "Markdown",
                            desc: "通用 .md 文件",
                          },
                        ] as const
                      ).map((option) => {
                        const active = format === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={
                              "qj-segmented-option " + (active ? "active" : "")
                            }
                            onClick={() => {
                              setFormat(option.value);
                              localStorage.setItem(key, option.value);
                            }}
                          >
                            <span className="qj-segmented-label">
                              {option.label}
                            </span>
                            <span className="qj-segmented-desc">{option.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                {settingsSection === "editor" && (
                  <section className="qj-settings-section">
                    <div className="qj-settings-section-head">
                      <span className="qj-settings-icon">
                        <Type size={15} />
                      </span>
                      <div>
                        <h3>编辑器排版风格</h3>
                        <p>控制字号、行间距与 Markdown 排版效果，即时生效。</p>
                      </div>
                    </div>
                    <div
                      className="qj-segmented"
                      role="radiogroup"
                      aria-label="编辑器排版风格"
                    >
                      {(
                        [
                          {
                            value: "default",
                            label: "默认格式",
                            desc: "舒适的中文阅读排版",
                          },
                          {
                            value: "feishu",
                            label: "飞书格式",
                            desc: "参考飞书文档的紧凑排版",
                          },
                        ] as const
                      ).map((option) => {
                        const active = editorStyle === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            className={
                              "qj-segmented-option " + (active ? "active" : "")
                            }
                            onClick={() =>
                              handleEditorStyleChange(option.value as EditorStyle)
                            }
                          >
                            <span className="qj-segmented-label">
                              {option.label}
                            </span>
                            <span className="qj-segmented-desc">{option.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
                {settingsSection === "behavior" && (
                  <>
                    <section className="qj-settings-section">
                      <div className="qj-settings-section-head">
                        <span className="qj-settings-icon">
                          <Sparkles size={15} />
                        </span>
                        <div>
                          <h3>闪念</h3>
                          <p>默认隐藏，闪念统一在「闪念」页浏览与管理。</p>
                        </div>
                      </div>
                      <label
                        className="qj-settings-switch-row"
                        htmlFor="show-suiji-in-files"
                      >
                        <span className="qj-settings-switch-copy">
                          <strong>在文件列表与首页显示「闪念」文件夹</strong>
                          <span>
                            如需沉淀为正式笔记，可直接使用闪念的「转为笔记」功能。
                          </span>
                        </span>
                        <span className="qj-switch">
                          <input
                            id="show-suiji-in-files"
                            type="checkbox"
                            checked={showSuijiInFiles}
                            onChange={(e) =>
                              handleShowSuijiInFilesChange(e.target.checked)
                            }
                          />
                          <span
                            className="qj-switch-track"
                            aria-hidden="true"
                          >
                            <span className="qj-switch-knob" />
                          </span>
                        </span>
                      </label>
                    </section>
                    <section className="qj-settings-section">
                      <div className="qj-settings-section-head">
                        <span className="qj-settings-icon">
                          <ArrowLeftRight size={15} />
                        </span>
                        <div>
                          <h3>滑动切换文件</h3>
                          <p>在左侧任意位置双指左右滑动，切换已打开的文件。</p>
                        </div>
                      </div>
                      <label
                        className="qj-settings-switch-row"
                        htmlFor="swipe-switch"
                      >
                        <span className="qj-settings-switch-copy">
                          <strong>启用双指左右滑动切换文件</strong>
                          <span>关闭后仍可点击顶部标签切换。</span>
                        </span>
                        <span className="qj-switch">
                          <input
                            id="swipe-switch"
                            type="checkbox"
                            checked={swipeSwitchEnabled}
                            onChange={(e) =>
                              handleSwipeSwitchChange(e.target.checked)
                            }
                          />
                          <span
                            className="qj-switch-track"
                            aria-hidden="true"
                          >
                            <span className="qj-switch-knob" />
                          </span>
                        </span>
                      </label>
                    </section>
                    <section className="qj-settings-section">
                      <div className="qj-settings-section-head">
                        <span className="qj-settings-icon">
                          <PanelTop size={15} />
                        </span>
                        <div>
                          <h3>文件顶栏自动隐藏</h3>
                          <p>默认收起文件上方的标签栏，鼠标上滑到顶部时才显示。</p>
                        </div>
                      </div>
                      <label
                        className="qj-settings-switch-row"
                        htmlFor="auto-hide-tabs-bar"
                      >
                        <span className="qj-settings-switch-copy">
                          <strong>默认隐藏文件顶部标签栏</strong>
                          <span>关闭后标签栏始终显示在文件顶部。</span>
                        </span>
                        <span className="qj-switch">
                          <input
                            id="auto-hide-tabs-bar"
                            type="checkbox"
                            checked={autoHideTabsBar}
                            onChange={(e) =>
                              handleAutoHideTabsBarChange(e.target.checked)
                            }
                          />
                          <span
                            className="qj-switch-track"
                            aria-hidden="true"
                          >
                            <span className="qj-switch-knob" />
                          </span>
                        </span>
                      </label>
                    </section>
                    <section className="qj-settings-section">
                      <div className="qj-settings-section-head">
                        <span className="qj-settings-icon">
                          <PanelLeftClose size={15} />
                        </span>
                        <div>
                          <h3>侧栏导航自动收起</h3>
                          <p>
                            点击正文后收起库名与一级导航，把高度让给文件树和目录。
                          </p>
                        </div>
                      </div>
                      <label
                        className="qj-settings-switch-row"
                        htmlFor="auto-hide-sidebar-nav"
                      >
                        <span className="qj-settings-switch-copy">
                          <strong>点击正文时自动收起侧栏导航</strong>
                          <span>
                            鼠标移到侧栏顶部即可临时展开，也可用 ⌘⇧\ 切换。
                          </span>
                        </span>
                        <span className="qj-switch">
                          <input
                            id="auto-hide-sidebar-nav"
                            type="checkbox"
                            checked={autoHideSidebarNav}
                            onChange={(e) =>
                              handleAutoHideSidebarNavChange(e.target.checked)
                            }
                          />
                          <span className="qj-switch-track" aria-hidden="true">
                            <span className="qj-switch-knob" />
                          </span>
                        </span>
                      </label>
                    </section>
                  </>
                )}
                {settingsSection === "shortcuts" && (
                  <section className="qj-settings-section">
                    <div className="qj-settings-section-head">
                      <span className="qj-settings-icon">
                        <Command size={15} />
                      </span>
                      <div>
                        <h3>常用快捷键</h3>
                        <p>高频操作，一触即达。</p>
                      </div>
                    </div>
                    <ul className="qj-shortcut-grid">
                      {SHORTCUTS.map((item) => (
                        <li key={item.id}>
                          <span className="qj-shortcut-label">{item.label}</span>
                          <span className="qj-shortcut-keys">
                            {item.keys.map((combo, comboIndex) => (
                              <React.Fragment key={comboIndex}>
                                {comboIndex > 0 && (
                                  <span className="qj-shortcut-or">/</span>
                                )}
                                <span className="qj-shortcut-combo">
                                  {combo.map((keyName, keyIndex) => (
                                    <kbd key={keyIndex}>{keyName}</kbd>
                                  ))}
                                </span>
                              </React.Fragment>
                            ))}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            </div>
          ) : selected && data ? (
            <div className="qj-editor-column">
              <button
                className="mobile-back"
                onClick={() => {
                  if (status === "已保存") {
                    setDetailOrigin(null);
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
                    originBackLabel={
                      isOriginDetail ? detailOriginLabel : undefined
                    }
                    onOriginBack={isOriginDetail ? returnToOrigin : undefined}
                    onLibraryChanged={() => refresh(root, folder)}
                    writingMode={writingMode}
                    onToggleWritingMode={toggleWritingMode}
                    presentationMode={presentationMode}
                    onTogglePresentationMode={togglePresentationMode}
                    onDocBridge={setDocBridge}
                    onHighlightSplitChange={handleHighlightSplitChange}
                    initialHeading={pendingHeading}
                    headerExtra={
                      <NoteTagBar
                        tags={fileTags[selected.path] || []}
                        levels={suijiTagLevels}
                        pool={suijiSavedTags}
                        favorite={favoritePathSet.has(selected.path)}
                        onToggleFavorite={() => toggleFavorite(root, selected)}
                        onOpenTag={(tag) => {
                          if (status !== "已保存" || busy) return;
                          setTagViewFocus(tag);
                          openModuleTab("tags");
                        }}
                        onOpenPicker={(rect) =>
                          setTagPicker({
                            x: rect.left,
                            y: rect.bottom + 6,
                            note: selected,
                          })
                        }
                      />
                    }
                    onStartNoteRecitation={(items) => {
                      setReciteSession({
                        items,
                        startIndex: 0,
                        returnTo: "note",
                      });
                      setViewMode("recite");
                    }}
                    onDeleted={() => {
                      localStorage.removeItem("qingji.last-open");
                      removeNoteMeta(root, selected.path);
                      setOpenTabs((prev) =>
                        prev.filter((t) => t.path !== selected.path),
                      );
                      if (rightPaneNote?.note.path === selected.path) {
                        setRightPaneNote(null);
                      }
                      setSelected(null);
                      setData(null);
                      setPageReturnStack([]);
                      setDetailOrigin(null);
                      handleStatus("已保存");
                      void refresh(root, folder);
                    }}
                    onSavedCopy={(copy) => {
                      const filename = copy.path.split("/").pop() || copy.path;
                      setInitialScrollTop(
                        documentScrollRef.current?.scrollTop || 0,
                      );
                      setSelected({
                        path: copy.path,
                        name: filename.replace(/\.(qnote|md)$/, ""),
                        folder: selected.folder,
                        format: selected.format,
                      });
                      setData({
                        content: copy.content,
                        revision: copy.revision,
                      });
                      handleStatus("已保存");
                      void refresh(root, folder);
                    }}
                    onRenamed={(renamed) => {
                      const filename =
                        renamed.path.split("/").pop() || renamed.path;
                      renameNoteMeta(
                        root,
                        selected.path,
                        renamed.path,
                        filename.replace(/\.(qnote|md)$/, ""),
                      );
                      setInitialScrollTop(
                        documentScrollRef.current?.scrollTop || 0,
                      );
                      setPageReturnStack((stack) =>
                        stack.map((item) =>
                          item.note.path === selected.path
                            ? {
                                ...item,
                                note: {
                                  ...item.note,
                                  path: renamed.path,
                                  name: filename.replace(/\.(qnote|md)$/, ""),
                                },
                              }
                            : item,
                        ),
                      );
                      setSelected({
                        path: renamed.path,
                        name: filename.replace(/\.(qnote|md)$/, ""),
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
                <button
                  disabled={android === null}
                  onClick={() => void pickRoot()}
                >
                  选择文件夹
                </button>
              )}
            </main>
          )}
        </div>
      </div>
      {rightPaneNote && !isFocusFullscreen && (
        <>
          {android !== true && (
            <div
              className="qj-split-resizer qj-pane-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="拖动调整左右分栏宽度"
              title="左右拖动调整两栏宽度"
              onMouseDown={startRightPaneResize}
            />
          )}
          <RightNotePane
            width={rightPaneWidth}
            root={root}
            note={rightPaneNote.note}
            data={rightPaneNote.data}
            readOnly={
              android === true || rightPaneNote.note.path === selected?.path
            }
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
              removeNoteMeta(root, rightPaneNote.note.path);
              setRightPaneNote(null);
              void refresh(root, folder);
            }}
            onSavedCopy={(copy) => {
              const filename = copy.path.split("/").pop() || copy.path;
              setRightPaneNote({
                note: {
                  path: copy.path,
                  name: filename.replace(/\.(qnote|md)$/, ""),
                  folder: rightPaneNote.note.folder,
                  format: rightPaneNote.note.format,
                },
                data: { content: copy.content, revision: copy.revision },
              });
              void refresh(root, folder);
            }}
            onRenamed={(renamed) => {
              const filename = renamed.path.split("/").pop() || renamed.path;
              renameNoteMeta(
                root,
                rightPaneNote.note.path,
                renamed.path,
                filename.replace(/\.(qnote|md)$/, ""),
              );
              setRightPaneNote({
                note: {
                  path: renamed.path,
                  name: filename.replace(/\.(qnote|md)$/, ""),
                  folder: rightPaneNote.note.folder,
                  format: rightPaneNote.note.format,
                },
                data: { content: renamed.content, revision: renamed.revision },
              });
              void refresh(root, folder);
            }}
            onClose={() => setRightPaneNote(null)}
          />
        </>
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
            <h2>
              {isSuijiPath(trashingFolder) ? "删除闪念文件夹" : "移入废纸篓"}
            </h2>
            {isSuijiPath(trashingFolder) && (
              <p className="qj-suiji-delete-warn">
                这是「闪念」的记录目录，移入废纸篓后「闪念」页中对应日期的全部闪念记录将被一并移除。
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
            <h2>
              {isSuijiPath(trashingNote.path) ? "删除闪念文件" : "移入废纸篓"}
            </h2>
            {isSuijiPath(trashingNote.path) ? (
              <p className="qj-suiji-delete-warn">
                “{trashingNote.name}
                .md”是「闪念」的每日记录文件。移入废纸篓后，「闪念」页中该日期的全部闪念内容将被移除，云盘也可能同步此操作。
              </p>
            ) : (
              <p>
                “{trashingNote.name}”将移入 Mac
                废纸篓。其他笔记中指向此文件的链接可能失效；云盘也可能同步此操作。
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
            <Columns2 size={14} />
            <span>在右侧边栏打开</span>
          </button>
          {android === false && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = noteContextMenu.note;
                setNoteContextMenu(null);
                toggleFavorite(root, target);
              }}
            >
              <Star
                size={14}
                fill={
                  favoritePathSet.has(noteContextMenu.note.path)
                    ? "currentColor"
                    : "none"
                }
              />
              <span>
                {favoritePathSet.has(noteContextMenu.note.path)
                  ? "取消收藏"
                  : "收藏"}
              </span>
            </button>
          )}
          {android === false && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = noteContextMenu.note;
                const { x, y } = noteContextMenu;
                setNoteContextMenu(null);
                setTagPicker({
                  x: Math.min(x, Math.max(12, window.innerWidth - 280)),
                  y: Math.min(y, Math.max(12, window.innerHeight - 330)),
                  note: target,
                });
              }}
            >
              <Tag size={14} />
              <span>编辑标签</span>
            </button>
          )}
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
                ? "删除闪念文件"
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
          {unifiedTabs.length > 1 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setTabContextMenu(null);
                closeAllTabs();
              }}
            >
              关闭所有窗口
            </button>
          )}
        </div>
      )}
      {tagPicker && (
        <TagPicker
          x={tagPicker.x}
          y={tagPicker.y}
          tags={suijiSavedTags}
          selected={fileTags[tagPicker.note.path] || []}
          levels={suijiTagLevels}
          title={`标签 · ${tagPicker.note.name}`}
          onToggle={(tag) => {
            const next = toggleNoteTag(root, tagPicker.note.path, tag);
            if (next.includes(tag) && !suijiSavedTags.includes(tag)) {
              handleAddSuijiTag(tag);
            }
          }}
          onCreate={(tag) => {
            if (!handleAddSuijiTag(tag)) return false;
            toggleNoteTag(root, tagPicker.note.path, tag);
            return true;
          }}
          onClose={() => setTagPicker(null)}
        />
      )}
      {searchOpen && (
        <SearchOverlay
          query={query}
          results={searchResults}
          bodyMatches={bodyMatches}
          loading={searchLoading}
          failed={searchFailed}
          scope={searchScope}
          folderLabel={folder.split("/").filter(Boolean).pop() || "当前文件夹"}
          showScope={Boolean(folder)}
          onScopeChange={setSearchScope}
          onQueryChange={(value) => {
            selectionRequest.current++;
            setQuery(value);
          }}
          onClose={() => {
            setSearchOpen(false);
            setQuery("");
            setSearchScope("all");
          }}
          onOpenNote={(note) => {
            setSearchOpen(false);
            setQuery("");
            setFolder(note.folder);
            setPendingHeading(undefined);
            void select(note).then((opened) => {
              if (opened) setPageReturnStack([]);
            });
          }}
        />
      )}
      {libraryPolishOpen && root && (
        <Suspense fallback={null}>
          <LibraryPolishDialog
            root={root}
            excludePath={selected?.path ?? null}
            onClose={() => setLibraryPolishOpen(false)}
            onApplied={(backup) => setLastPolishBackup(backup)}
            onChanged={() => void refresh(root, "")}
          />
        </Suspense>
      )}
    </div>
  );
}
const rootElement = document.getElementById("root");
if (rootElement) {
  installContextMenuGuard();
  createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary fallbackTitle="轻记遇到未预期异常">
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
