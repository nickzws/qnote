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
import { isClipNotePath, remapClipTargetPath } from "./clipLinks";
import {
  PASTE_IMAGE_MODE_KEY,
  readPasteImageMode,
  type PasteImageMode,
} from "./markdownPaste";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowLeftRight,
  BookOpen,
  CalendarDays,
  Check,
  CircleCheck,
  ChevronDown,
  Cloud,
  Columns2,
  Command,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  Files,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  HardDrive,
  Info,
  Leaf,
  ListTree,
  MessageCircle,
  MessageCircleQuestion,
  MessageSquare,
  Palette,
  PanelLeftClose,
  PanelTop,
  Pencil,
  PictureInPicture2,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Settings,
  Sparkles,
  Star,
  Save,
  Clock,
  History,
  StickyNote,
  Tag,
  Trash2,
  Type,
  Upload,
  Wand2,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  DEFAULT_TAPE_SETTINGS,
  TAPE_CLICK_OPTIONS,
  TAPE_HOVER_OPTIONS,
  saveTapeSettings,
  useTapeSettings,
} from "./tapeSettings";
import {
  DEFAULT_VIEW_FILTER_PREFS,
  VIEW_HIDE_STYLE_OPTIONS,
  VIEW_MEMORY_SCOPE_OPTIONS,
  saveViewFilterPrefs,
  useViewFilterPrefs,
} from "./viewFilterSettings";
import {
  ANNOTATION_MODE_OPTIONS,
  saveAnnotationMode,
  useAnnotationMode,
} from "./annotations";
import {
  decodeDocument,
  encodeDocument,
  NOTE_EXTENSION,
  noteNameFromFilename,
  EDITOR_STYLE_OPTIONS,
  EDITOR_STYLE_GROUPS,
  readEditorStyle,
  migrateEditorStyleStorage,
  type EditorStyle,
  type EditorStyleOption,
} from "./model";
import type { Data, Note, SaveState } from "./types";
import { isAttachmentNote } from "./types";
import { DocumentAttachmentPreview } from "./components/DocumentAttachmentPreview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  chooseLibrary,
  invalidateLibraryCache,
  listDirectory,
  listNotes,
  primeNoteCache,
  readNote,
} from "./storage";
import { exportLibraryAsMarkdown } from "./libraryExport";
import { clearNoteDraft } from "./draftJournal";
import { flushOpenNote, getOpenNote } from "./openNotesRegistry";
import { resolveNoteLink } from "./links";
import {
  computeRelativeSubpagePath,
  extractSubpageRefs,
  type SubpageRef,
} from "./subpages";
import { readLastOpened } from "./lastOpened";
import { guardedSelection } from "./guardedSelection";
import { enqueueNoteIo, noteIoKey, pendingNoteIo } from "./noteSaveQueue";
import { fileManagerName, setPlatformKind, trashCopy } from "./platformTerms";
import {
  installDeepDragRegionSupport,
  toggleZoomOnDoubleClick,
} from "./windowZoom";
import {
  DocumentPanel,
  type DocOutlineItem,
  type DocSubpageItem,
} from "./components/DocumentPanel";
import {
  extractOutlineFromRaw,
  extractSubpagesFromRaw,
} from "./outlineExtract";
import { SearchOverlay, type SearchScope } from "./components/SearchOverlay";
import type { EditorDocBridge } from "./EditorPane";
import { RightNotePane } from "./components/RightNotePane";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GlobalHoverPreview } from "./components/GlobalHoverPreview";
import { ToolbarTooltipOverlay } from "./components/ToolbarTooltipOverlay";
import {
  SettingsSubNav,
  type SettingsSubItem,
} from "./components/SettingsSubNav";
import {
  SecuritySettingsSection,
  type VaultSecurityStatus,
} from "./components/SecuritySettingsSection";
import { VaultUnlockModal } from "./components/VaultUnlockModal";
import {
  RecoveryBanner,
  type RecoveryDraft,
} from "./components/RecoveryBanner";
import { SidebarTaskOverview } from "./components/SidebarTaskOverview";
import { SidebarExpandButton } from "./components/SidebarExpandButton";
import {
  LibraryFooterPopover,
  loadFileSortMode,
  loadRecentRoots,
  recordRecentRoot,
  saveFileSortMode,
  saveRecentRoots,
  type FileSortMode,
  type RecentRootEntry,
} from "./components/LibraryFooterPopover";
import { CalendarTimeline } from "./components/CalendarTimeline";
import { SyncSettings } from "./components/SyncSettings";
import { CloudSyncPanel } from "./components/CloudSyncPanel";
import { SyncFloatingToast } from "./components/SyncFloatingToast";
import { RecentFilesPopover } from "./components/RecentFilesPopover";
import {
  recordRecentFile,
  removeRecentFile,
  renameRecentFile,
  seedRecentFilesFromNotes,
} from "./recentFiles";
import {
  formatSyncClock,
  isSyncConfigReady,
  loadDirtyQueue,
  loadSyncManifest,
  loadWebDavConfig,
} from "./webdavSync";
import {
  recordDeletedNote,
  recordDeletedNotes,
} from "./syncTombstones";
import {
  enqueueNoteSync,
  requestSmartWebDavSync,
  scheduleForegroundSyncCheck,
  showSyncToast,
  startBackgroundWebDavSync,
  useSyncStatus,
} from "./syncStatus";
import { ScheduleDialog } from "./components/ScheduleDialog";
import { InputDialog } from "./components/InputDialog";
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
  addTagToNotes,
  createFileTag,
  importTagStore,
  removeNoteMeta,
  removeTagFromAllNotes,
  removeTagFromNotes,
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
  DEFAULT_FONT_SIZE_OPTIONS,
  DEFAULT_TEXT_COLOR_PRESETS,
  EDITOR_FONT_PRESETS,
  applyEditorTypography,
  defaultEditorTypography,
  loadEditorTypography,
  saveEditorTypography,
  syncTypographyForEditorStyle,
  type EditorTypographySettings,
} from "./typography";
import {
  CONTENT_WIDTH_OPTIONS,
  loadContentWidth,
  saveContentWidth,
  subscribeContentWidth,
  type ContentWidth,
} from "./contentWidth";
import {
  DOC_LINE_HEIGHT_OPTIONS,
  applyDocLineHeight,
  loadDocLineHeight,
  saveDocLineHeight,
  subscribeDocLineHeight,
  type DocLineHeight,
} from "./docLineHeight";
import {
  AUTOSAVE_DELAY_OPTIONS,
  DRAFT_KEEP_DAYS_OPTIONS,
  loadEditorSettings,
  saveEditorSettings,
  subscribeEditorSettings,
  type EditorSettings,
} from "./editorSettings";
import {
  toggleStyleFavorite,
  useStyleFavorites,
} from "./styleFavorites";
import { MoveTargetDialog } from "./components/MoveTargetDialog";
import {
  currentTimeString,
  extractSuijiTags,
  isSuijiPath,
  loadAllSuijiDays,
  loadSuijiTagCollection,
  loadSuijiTagLevels,
  normalizeSuijiTag,
  saveSuijiDay,
  saveSuijiTagCollection,
  saveSuijiTagLevels,
  todayDateString,
  type SuijiDayGroup,
  type SuijiEntry,
  type SuijiTagLevel,
} from "./suiji";
import { ClipperSettingsCard } from "./components/ClipperSettingsCard";
import { loadClipperSettings, syncClipperServer } from "./clipperClient";
import {
  DAILY_NOTES_FOLDER,
  MEETING_NOTES_FOLDER,
  appendDailyReportToQNoteDoc,
  appendEmptyTaskToQNoteDoc,
  buildDailyNoteTemplateDoc,
  buildMeetingNoteTemplateDoc,
  formatDailyNoteTarget,
  invalidateTaskIndex,
  isDailyNotesPath,
  loadShowDailyNotesInFiles,
  saveShowDailyNotesInFiles,
  type DailyReportBlock,
} from "./libraryViews";
import type { RemoteEvent } from "./sync";
import {
  extractPlainText,
  matchPlainText,
  type FullTextMatch,
} from "./fullTextSearch";
import {
  DIALOG_FOLDER_NAME,
  isDialogPath,
  type QAItem,
} from "./folderDirectory";
import {
  FLOATING_DOCK_EVENT,
  FLOATING_NOTE_SAVED_EVENT,
  currentWindowLabel,
  loadSecondaryOpenMode,
  openFloatingNoteWindow,
  readFloatingWindowParams,
  emitNoteSaved,
  resolveSecondaryOpenAction,
  saveSecondaryOpenMode,
  type DockNotePayload,
  type NoteSavedPayload,
  type SecondaryOpenMode,
} from "./floatingWindow";
const EditorPane = lazy(() => import("./EditorPane"));
const FloatingNoteWindow = lazy(() =>
  import("./components/FloatingNoteWindow").then((m) => ({
    default: m.FloatingNoteWindow,
  })),
);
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
const QADropboxModal = lazy(() =>
  import("./components/QADropboxModal").then((m) => ({
    default: m.QADropboxModal,
  })),
);
const ImportModal = lazy(() =>
  import("./components/ImportModal").then((m) => ({
    default: m.ImportModal,
  })),
);
import {
  appendQABlocksToQNoteDoc,
  encodeMarkdownAsQNoteDocument,
  type ParsedQAEntry,
} from "./qaDropbox";
import {
  canAutoConvertMdNote,
  convertMarkdownNoteToQNote,
  importMarkdownFilesAsQNote,
} from "./noteConversion";
import { isAndroidWebPreview } from "./android/mockStorage";
import { installContextMenuGuard } from "./contextMenuGuard";
import { AdaptiveFixedMenu } from "./components/AdaptiveFixedMenu";
import "./style.css";
import "./openArtifactDesktop.css";

const editorStyleKey = "qingji.editor-style";
const BODY_SEARCH_CONCURRENCY = 6;
const showSuijiInFilesKey = "qingji.show-suiji-in-files";
const swipeSwitchKey = "qingji.swipe-switch";
const autoHideTabsBarKey = "qingji.auto-hide-tabs-bar"; // 旧版本残留：功能已下线，仅用于清理历史偏好
const pinnedTabsBarKey = "qingji.pinned-tabs-bar";
const autoHideSidebarNavKey = "qingji.sidebar-nav-auto-hide";
const pinnedSidebarNavKey = "qingji.sidebar-nav-pinned";
const qaDefaultCollapsedKey = "qingji.qa-default-collapsed";
const outlinePlacementKey = "qingji.outline-placement";
const outlineColumnOpenKey = "qingji.outline-column-open";
const outlineColumnWidthKey = "qingji.outline-column-width";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type OutlinePlacement = "sidebar" | "column";
function loadOutlinePlacement(): OutlinePlacement {
  try {
    return localStorage.getItem(outlinePlacementKey) === "column"
      ? "column"
      : "sidebar";
  } catch {
    return "sidebar";
  }
}
function loadOutlineColumnOpen(): boolean {
  try {
    return localStorage.getItem(outlineColumnOpenKey) !== "0";
  } catch {
    return true;
  }
}
function loadOutlineColumnWidth(): number {
  try {
    const saved = Number(localStorage.getItem(outlineColumnWidthKey));
    if (Number.isFinite(saved) && saved >= 180 && saved <= 360) return saved;
  } catch {
    /* ignore */
  }
  return 232;
}

const APP_VERSION = "0.1.7";
/** 仅开发模式显示 TestData 导入入口，正式构建不暴露测试数据工具。 */
const IS_DEV = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV,
);
const IS_MAC =
  typeof navigator === "undefined" ||
  /Mac|iPhone|iPad|iPod/i.test(
    (navigator as Navigator & { platform?: string }).platform ||
      navigator.userAgent,
  );
/** 只清除偏好设置，绝不触碰笔记库路径、最近打开、标签等用户数据 */
const PREFERENCE_KEYS = [
  editorStyleKey,
  showSuijiInFilesKey,
  swipeSwitchKey,
  autoHideTabsBarKey,
  pinnedTabsBarKey,
  autoHideSidebarNavKey,
  pinnedSidebarNavKey,
  qaDefaultCollapsedKey,
  "qingji.theme.v1",
  "qingji.polish.rules",
  "qingji.polish.tableFit",
  "qingji.polish.defaultColumnAlign",
  "qingji.sidebar-width",
  "qingji.right-pane-width",
  outlinePlacementKey,
  outlineColumnOpenKey,
  outlineColumnWidthKey,
  // 编辑器排版相关：以前漏在这里，点「恢复默认设置」后这些项其实没被还原
  "qingji.content-width",
  "qingji.doc-line-height",
  "qingji.editor-typography.v1",
  "qingji.tape-settings.v1",
  "qingji.view-filter.prefs.v1",
  "qingji.annotation-mode.v1",
  "qingji.paste-image-mode",
];
const SECTION_TITLES: Record<string, { title: string; desc: string }> = {
  appearance: { title: "外观主题", desc: "挑选一套看得舒服的画布与强调色。" },
  polish: {
    title: "文档整理",
    desc: "设置表格与整理的默认规则，让排版保持一致。",
  },
  editor: {
    title: "编辑器排版",
    desc: "调整阅读密度、目录位置与问答笔记的呈现方式。",
  },
  sync: {
    title: "同步与备份",
    desc: "配置 WebDAV / 坚果云笔记与闪念云同步，以及 CalDAV 日程双向同步。",
  },
  behavior: { title: "行为", desc: "决定侧栏、标签栏与手势如何响应你。" },
  shortcuts: { title: "快捷键", desc: "高频操作，一触即达。" },
  about: { title: "关于 QNote", desc: "版本、笔记库与数据导出。" },
};
/**
 * 二级锚点分组：区块较多的一级菜单在详情页顶部露出一排粘性标签，
 * 点击平滑滚动到对应区块，滚动时高亮当前所在区块。分组顺序即标签顺序。
 */
const SETTINGS_SUB_NAV: Record<string, SettingsSubItem[]> = {
  editor: [
    { id: "reading", label: "阅读版式" },
    { id: "style", label: "排版风格" },
    { id: "typography", label: "字体与颜色" },
    { id: "elements", label: "笔记元素" },
    { id: "import", label: "导入与粘贴" },
    { id: "saving", label: "保存与统计" },
  ],
  behavior: [
    { id: "window", label: "窗口与分栏" },
    { id: "clip", label: "闪念" },
    { id: "nav", label: "导航与手势" },
  ],
  sync: [
    { id: "webdav", label: "笔记同步" },
    { id: "caldav", label: "日程同步" },
    { id: "clipper", label: "剪摘" },
  ],
  about: [
    { id: "library", label: "版本与笔记库" },
    { id: "export", label: "导出" },
    { id: "prefs", label: "偏好与安全" },
  ],
};
/** 快捷键在非 Mac 平台显示 Ctrl / Alt，避免只给一套 macOS 符号 */
function displayShortcutKey(keyName: string): string {
  if (IS_MAC) return keyName;
  const map: Record<string, string> = {
    "⌘": "Ctrl",
    "⌃": "Ctrl",
    "⌥": "Alt",
    "⇧": "Shift",
    "⌫": "Backspace",
    "↵": "Enter",
  };
  return map[keyName] ?? keyName;
}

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
  {
    id: "search",
    label: "全局搜索",
    keys: [
      ["⌘", "K"],
      ["⌘", "P"],
    ],
  },
  { id: "find", label: "当前笔记查找", keys: [["⌘", "F"]] },
  {
    id: "new-note",
    label: "新建（任务 / 闪念模块里建对应内容）",
    keys: [["⌘", "N"]],
  },
  { id: "new-folder", label: "新建文件夹", keys: [["⌘", "⇧", "N"]] },
  { id: "close", label: "关闭当前文件", keys: [["⌘", "W"]] },
  { id: "reopen", label: "重新打开刚关闭的文件", keys: [["⌘", "⇧", "T"]] },
  { id: "trash", label: "删除当前笔记", keys: [["⌘", "⌫"]] },
  { id: "quick-tab", label: "切到第 1~9 个文件", keys: [["⌘", "1~9"]] },
  {
    id: "prev-tab",
    label: "切换标签页（系统快捷键）",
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
  { kind: "folder"; folder: string } | { kind: "note"; note: Note };

function PaneLoader({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<main className="empty">正在打开…</main>}>
      {children}
    </Suspense>
  );
}

export function App() {
  const [root, setRoot] = useState(localStorage.getItem("qingji.root") || "");
  const [recentRoots, setRecentRoots] = useState<RecentRootEntry[]>(() => {
    const initialRoot = localStorage.getItem("qingji.root") || "";
    return initialRoot ? recordRecentRoot(initialRoot) : loadRecentRoots();
  });
  const [fileSortMode, setFileSortMode] = useState<FileSortMode>(() =>
    loadFileSortMode(),
  );
  useEffect(() => {
    if (root) {
      setRecentRoots(recordRecentRoot(root));
    }
  }, [root]);
  const handleChangeFileSortMode = (next: FileSortMode) => {
    setFileSortMode(next);
    saveFileSortMode(next);
  };
  const handleTogglePinRecentRoot = (path: string) => {
    setRecentRoots((prev) => {
      const next = prev
        .map((e) => (e.path === path ? { ...e, pinned: !e.pinned } : e))
        .sort((a, b) => {
          if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
          return (b.lastUsed || 0) - (a.lastUsed || 0);
        });
      saveRecentRoots(next);
      return next;
    });
  };
  const handleRemoveRecentRoot = (path: string) => {
    setRecentRoots((prev) => {
      const next = prev.filter((e) => e.path !== path);
      saveRecentRoots(next);
      return next;
    });
  };
  const switchToRoot = (chosen: string) => {
    if (!chosen || chosen === root) return;
    if (statusRef.current !== "已保存" || writePending.current) {
      setError("当前笔记有未保存的修改，请等待保存后再切换笔记库。");
      return;
    }
    setRoot(chosen);
    setFolder("");
    localStorage.setItem("qingji.root", chosen);
    setSelected(null);
    setData(null);
    setPageReturnStack([]);
    setInitialScrollTop(0);
  };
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
  const tapeSettings = useTapeSettings();
  const viewFilterPrefs = useViewFilterPrefs();
  const [annotationMode, setAnnotationMode] = useAnnotationMode();
  const [editorStyle, setEditorStyle] = useState<EditorStyle>(
    readEditorStyle(localStorage.getItem(editorStyleKey)),
  );
  const [editorTypography, setEditorTypography] =
    useState<EditorTypographySettings>(() => loadEditorTypography());
  useEffect(() => {
    applyEditorTypography(editorTypography);
  }, [editorTypography]);
  useEffect(() => {
    const onTypographyChange = (e: Event) => {
      const detail = (e as CustomEvent<EditorTypographySettings>).detail;
      if (detail) setEditorTypography(detail);
    };
    window.addEventListener("qingji:typography-change", onTypographyChange);
    return () =>
      window.removeEventListener("qingji:typography-change", onTypographyChange);
  }, []);
  const updateEditorTypography = (patch: Partial<EditorTypographySettings>) => {
    const next = { ...editorTypography, ...patch };
    setEditorTypography(next);
    saveEditorTypography(next);
  };
  // 正文页宽：设置面板与编辑器内格式栏、Android 端共用同一份数据
  const [contentWidth, setContentWidth] = useState<ContentWidth>(() =>
    loadContentWidth(),
  );
  useEffect(() => subscribeContentWidth((next) => setContentWidth(next)), []);
  const handleContentWidthChange = (next: ContentWidth) => {
    setContentWidth(next);
    saveContentWidth(next);
  };
  // 正文行距：设置面板改动后已打开的编辑器立刻跟随
  const [docLineHeight, setDocLineHeight] = useState<DocLineHeight>(() =>
    loadDocLineHeight(),
  );
  useEffect(() => applyDocLineHeight(docLineHeight), [docLineHeight]);
  useEffect(() => subscribeDocLineHeight((next) => setDocLineHeight(next)), []);
  const handleDocLineHeightChange = (next: DocLineHeight) => {
    setDocLineHeight(next);
    saveDocLineHeight(next);
  };
  // 保存与恢复：自动保存间隔 / 草稿保留 / 字数统计
  const [editorSettings, setEditorSettings] = useState<EditorSettings>(() =>
    loadEditorSettings(),
  );
  useEffect(() => subscribeEditorSettings((next) => setEditorSettings(next)), []);
  const updateEditorSettings = (patch: Partial<EditorSettings>) => {
    setEditorSettings(saveEditorSettings(patch));
  };
  // 排版风格收藏：收藏的排最前，方便挑常用两三套
  const styleFavorites = useStyleFavorites();
  const handleResetEditorLook = () => {
    updateEditorTypography(defaultEditorTypography());
    handleEditorStyleChange("default");
    handleContentWidthChange("standard");
    handleDocLineHeightChange("normal");
  };
  const [qaDefaultCollapsed, setQaDefaultCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(qaDefaultCollapsedKey) !== "false";
    } catch {
      return true;
    }
  });
  const [pasteImageMode, setPasteImageMode] = useState<PasteImageMode>(() => {
    try {
      return readPasteImageMode(localStorage.getItem(PASTE_IMAGE_MODE_KEY));
    } catch {
      return "remote";
    }
  });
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
    syncTypographyForEditorStyle(next);
  };
  const handleQaDefaultCollapsedChange = (next: boolean) => {
    setQaDefaultCollapsed(next);
    try {
      localStorage.setItem(qaDefaultCollapsedKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors.
    }
  };
  const handlePasteImageModeChange = (next: PasteImageMode) => {
    setPasteImageMode(next);
    try {
      localStorage.setItem(PASTE_IMAGE_MODE_KEY, next);
    } catch {
      // Ignore storage errors.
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
  const [showDailyNotesInFiles, setShowDailyNotesInFiles] = useState<boolean>(
    () => loadShowDailyNotesInFiles(),
  );
  const handleShowDailyNotesInFilesChange = (next: boolean) => {
    setShowDailyNotesInFiles(next);
    saveShowDailyNotesInFiles(next);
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
  // 顶部标签栏显示控制：钉住 = 始终显示标签页；取消钉住 = 隐藏标签页（悬停顶部边缘可临时呼出），与左侧栏顶部导航互不影响
  const [pinnedTabsBar, setPinnedTabsBar] = useState<boolean>(() => {
    try {
      return localStorage.getItem(pinnedTabsBarKey) !== "false";
    } catch {
      return true;
    }
  });
  const pinnedTabsBarRef = useRef(pinnedTabsBar);
  pinnedTabsBarRef.current = pinnedTabsBar;
  const [tabsBarPeek, setTabsBarPeek] = useState(false);
  const tabsBarPeekTimer = useRef<number | undefined>(undefined);
  const clearTabsBarPeekTimer = useCallback(() => {
    if (tabsBarPeekTimer.current) {
      window.clearTimeout(tabsBarPeekTimer.current);
      tabsBarPeekTimer.current = undefined;
    }
  }, []);
  const revealTabsBar = useCallback(() => {
    clearTabsBarPeekTimer();
    if (!pinnedTabsBarRef.current) setTabsBarPeek(true);
  }, [clearTabsBarPeekTimer]);
  const hideTabsBarSoon = useCallback(() => {
    if (pinnedTabsBarRef.current) return;
    if (tabsBarPeekTimer.current) return;
    tabsBarPeekTimer.current = window.setTimeout(() => {
      tabsBarPeekTimer.current = undefined;
      setTabsBarPeek(false);
    }, 220);
  }, []);
  useEffect(
    () => () => {
      if (tabsBarPeekTimer.current) {
        window.clearTimeout(tabsBarPeekTimer.current);
        tabsBarPeekTimer.current = undefined;
      }
    },
    [],
  );
  useEffect(() => installDeepDragRegionSupport(), []);

  const handlePinTabsBar = (next: boolean) => {
    clearTabsBarPeekTimer();
    setPinnedTabsBar(next);
    pinnedTabsBarRef.current = next;
    setTabsBarPeek(false);
    try {
      localStorage.setItem(pinnedTabsBarKey, next ? "true" : "false");
    } catch {
      // Ignore storage errors
    }
  };
  const [swipeHint, setSwipeHint] = useState<"prev" | "next" | "">("");
  const [swipeNotice, setSwipeNotice] = useState("");
  // 侧栏顶部导航（库名 + 一级导航）自动收起：默认关闭，点击正文不再让顶部「动一下」
  const [autoHideSidebarNav, setAutoHideSidebarNav] = useState<boolean>(() => {
    try {
      return localStorage.getItem(autoHideSidebarNavKey) === "true";
    } catch {
      return false;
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
    setSidebarNavCollapsed(false);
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
  const [createFolderTarget, setCreateFolderTarget] = useState("");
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
    tab: UnifiedTab;
    x: number;
    y: number;
  } | null>(null);
  const [folderError, setFolderError] = useState("");
  const [newName, setNewName] = useState("");
  // 「移动到…」：目标文件夹选择器（单篇 / 单文件夹 / 批量共用）
  const [moveDialog, setMoveDialog] = useState<
    | { kind: "note"; note: Note; label: string }
    | { kind: "folder"; path: string; label: string }
    | { kind: "batch"; paths: string[]; label: string }
    | null
  >(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState("");
  // 批量打标签：复用 TagPicker，多选笔记一起加/删
  const [batchTagPicker, setBatchTagPicker] = useState<{
    x: number;
    y: number;
    paths: string[];
    label: string;
  } | null>(null);
  const [newNoteKind, setNewNoteKind] = useState<"normal" | "qa">("normal");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [qaDropboxOpen, setQaDropboxOpen] = useState(false);
  const [importModal, setImportModal] = useState<{
    open: boolean;
    targetFolder: string;
    droppedPaths?: string[];
  }>({ open: false, targetFolder: "" });
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [error, setError] = useState("");
  const desktopSyncStatus = useSyncStatus();
  const [vaultUnlockOpen, setVaultUnlockOpen] = useState(false);
  const [recoveryDrafts, setRecoveryDrafts] = useState<RecoveryDraft[]>([]);

  useEffect(() => {
    if (!root || android !== false || !isTauri()) {
      setRecoveryDrafts([]);
      return;
    }
    let cancelled = false;
    void Promise.resolve()
      .then(() => invoke<VaultSecurityStatus>("vault_security_status", { root }))
      .then((st) => {
        if (!cancelled && st && st.l2Enabled && !st.unlocked) {
          setVaultUnlockOpen(true);
        }
      })
      .catch(() => {
        /* ignore */
      });
    void Promise.resolve()
      .then(() => invoke<RecoveryDraft[]>("list_recovery_drafts", { root }))
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setRecoveryDrafts(list.filter((d) => Boolean(d && typeof d.path === "string")));
        }
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, [root, android]);

  // 保存失败时 Rust 已写好 recovery draft，但上面的 effect 只在换库时拉一次。
  // 监听编辑器发出的失败事件立刻重拉，否则恢复横幅要等下次启动才出现。
  useEffect(() => {
    if (!root || android !== false || !isTauri()) return;
    let cancelled = false;
    const reload = () => {
      void Promise.resolve()
        .then(() => invoke<RecoveryDraft[]>("list_recovery_drafts", { root }))
        .then((list) => {
          if (!cancelled && Array.isArray(list)) {
            setRecoveryDrafts(
              list.filter((d) => Boolean(d && typeof d.path === "string")),
            );
          }
        })
        .catch(() => {
          /* ignore */
        });
    };
    const onSaveFailed = (event: Event) => {
      const detail = (event as CustomEvent<{ root?: string }>).detail;
      if (detail?.root && detail.root !== root) return;
      reload();
    };
    window.addEventListener("qingji:save-failed", onSaveFailed);
    return () => {
      cancelled = true;
      window.removeEventListener("qingji:save-failed", onSaveFailed);
    };
  }, [root, android]);

  useEffect(() => {
    if (error && error.includes("VAULT_LOCKED")) {
      setVaultUnlockOpen(true);
    }
  }, [error]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [sidebarMode, setSidebarMode] = useState<"files" | "doc">("files");
  const [outlinePlacement, setOutlinePlacement] =
    useState<OutlinePlacement>(loadOutlinePlacement);
  const [outlineColumnOpen, setOutlineColumnOpen] = useState<boolean>(
    loadOutlineColumnOpen,
  );
  const [outlineColumnWidth, setOutlineColumnWidth] = useState<number>(
    loadOutlineColumnWidth,
  );
  const [outlineWindowWidth, setOutlineWindowWidth] = useState<number>(() =>
    typeof window === "undefined" ? 1440 : window.innerWidth,
  );
  const outlineAutoCollapsedRef = useRef(false);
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
  // 窗口宽度变化时更新目录栏的自动收起判断
  useEffect(() => {
    const onResize = () => setOutlineWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const persistOutlineColumnOpen = (next: boolean) => {
    setOutlineColumnOpen(next);
    try {
      localStorage.setItem(outlineColumnOpenKey, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };
  const startOutlineColumnResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = outlineColumnWidth;
    const clamp = (next: number) => Math.max(180, Math.min(360, next));
    document.body.classList.add("qj-resizing");
    const onMove = (e: MouseEvent) => {
      setOutlineColumnWidth(clamp(startWidth + e.clientX - startX));
    };
    const onUp = (e: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const next = clamp(startWidth + e.clientX - startX);
      setOutlineColumnWidth(next);
      try {
        localStorage.setItem(outlineColumnWidthKey, String(next));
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
    const max = Math.max(280, available - 280);
    return Math.max(280, Math.min(max, next));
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
  // 文件树拖拽：把文件 / 文件夹拖到别的文件夹里（指针事件驱动，60fps 丝滑且兼容 WKWebView）
  const [treeDrag, setTreeDrag] = useState<{
    kind: "folder" | "note";
    path: string;
    label: string;
  } | null>(null);
  const [treeDrop, setTreeDrop] = useState<{
    key: string;
    folder: string;
    label: string;
  } | null>(null);
  const [treeDragPos, setTreeDragPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [treeMoving, setTreeMoving] = useState(false);
  const [treeMovedPath, setTreeMovedPath] = useState<string | null>(null);
  const treeDragRef = useRef<{
    kind: "folder" | "note";
    path: string;
    label: string;
  } | null>(null);
  const treeDropRef = useRef<{
    key: string;
    folder: string;
    label: string;
  } | null>(null);
  const suppressTreeClickRef = useRef(false);
  const treeExpandTimerRef = useRef<number | undefined>(undefined);
  const [docBridge, setDocBridge] = useState<EditorDocBridge | null>(null);
  // 锚定式父子目录：从父文档进入子页面时，左侧目录保持锚定在父文档
  const [anchorSnapshot, setAnchorSnapshot] = useState<{
    path: string;
    name: string;
    folder: string;
    outline: DocOutlineItem[];
    subpages: DocSubpageItem[];
  } | null>(null);
  const [subpageOutlineMap, setSubpageOutlineMap] = useState<
    Record<string, DocOutlineItem[]>
  >({});
  const [subpageChildrenMap, setSubpageChildrenMap] = useState<
    Record<string, DocSubpageItem[]>
  >({});
  const subpageOutlineLoadingRef = useRef<Set<string>>(new Set());
  const anchorNote =
    pageReturnStack.length > 0 ? pageReturnStack[0].note : selected;
  const isViewingRoot =
    !anchorNote || !selected || anchorNote.path === selected.path;
  const anchoredOutline = useMemo(() => {
    if (isViewingRoot) return docBridge?.outline ?? [];
    if (anchorSnapshot && anchorNote && anchorSnapshot.path === anchorNote.path) {
      return anchorSnapshot.outline;
    }
    return anchorNote ? subpageOutlineMap[anchorNote.path] ?? [] : [];
  }, [isViewingRoot, docBridge?.outline, anchorSnapshot, anchorNote, subpageOutlineMap]);
  const anchoredSubpages = useMemo(() => {
    if (isViewingRoot) return docBridge?.subpages ?? [];
    if (anchorSnapshot && anchorNote && anchorSnapshot.path === anchorNote.path) {
      return anchorSnapshot.subpages;
    }
    return [];
  }, [isViewingRoot, docBridge?.subpages, anchorSnapshot, anchorNote]);
  const activeSubpageFilename = useMemo(() => {
    if (isViewingRoot || !selected || !anchorNote) return null;
    const matched = anchoredSubpages.find((sp) => {
      const target = resolveNoteLink(anchorNote.folder, sp.filename);
      return target?.path === selected.path;
    });
    return matched ? matched.filename : null;
  }, [isViewingRoot, selected, anchorNote, anchoredSubpages]);
  const panelSubpageOutlines = useMemo(() => {
    const map: Record<string, DocOutlineItem[]> = {};
    if (!anchorNote) return map;
    const seen = new Set<string>();
    const collect = (items: DocSubpageItem[], baseFolder: string) => {
      for (const sp of items) {
        if (seen.has(sp.filename)) continue;
        seen.add(sp.filename);
        const resolved = resolveNoteLink(baseFolder, sp.filename);
        if (selected && resolved?.path === selected.path && docBridge) {
          map[sp.filename] = docBridge.outline;
          collect(docBridge.subpages, selected.folder);
          continue;
        }
        if (resolved && subpageOutlineMap[resolved.path]) {
          map[sp.filename] = subpageOutlineMap[resolved.path];
        }
        if (resolved && subpageChildrenMap[resolved.path]) {
          collect(subpageChildrenMap[resolved.path], resolved.folder);
        }
      }
    };
    collect(anchoredSubpages, anchorNote.folder);
    if (!isViewingRoot && docBridge) {
      collect(docBridge.subpages, selected?.folder ?? anchorNote.folder);
    }
    return map;
  }, [
    anchorNote,
    anchoredSubpages,
    selected,
    isViewingRoot,
    docBridge,
    subpageOutlineMap,
    subpageChildrenMap,
  ]);
  const panelSubpageChildren = useMemo(() => {
    const map: Record<string, DocSubpageItem[]> = {};
    if (!anchorNote) return map;
    const seen = new Set<string>();
    const collect = (items: DocSubpageItem[], baseFolder: string) => {
      for (const sp of items) {
        if (seen.has(sp.filename)) continue;
        seen.add(sp.filename);
        const resolved = resolveNoteLink(baseFolder, sp.filename);
        if (selected && resolved?.path === selected.path && docBridge) {
          map[sp.filename] = docBridge.subpages;
          collect(docBridge.subpages, selected.folder);
          continue;
        }
        if (resolved && subpageChildrenMap[resolved.path]) {
          map[sp.filename] = subpageChildrenMap[resolved.path];
          collect(subpageChildrenMap[resolved.path], resolved.folder);
        }
      }
    };
    collect(anchoredSubpages, anchorNote.folder);
    if (!isViewingRoot && docBridge) {
      collect(docBridge.subpages, selected?.folder ?? anchorNote.folder);
    }
    return map;
  }, [
    anchorNote,
    anchoredSubpages,
    selected,
    isViewingRoot,
    docBridge,
    subpageChildrenMap,
  ]);
  const requestSubpageOutline = useCallback(
    (filename: string) => {
      if (!root || !anchorNote) return;
      const baseFolder = selected?.folder ?? anchorNote.folder;
      const target =
        resolveNoteLink(baseFolder, filename) ??
        resolveNoteLink(anchorNote.folder, filename);
      if (!target) return;
      if (selected && target.path === selected.path) return;
      if (subpageOutlineLoadingRef.current.has(target.path)) return;
      subpageOutlineLoadingRef.current.add(target.path);
      void readNote(android === true, root, target.path)
        .then((d) => {
          const parsed = extractOutlineFromRaw(d.content, target.format);
          const nested = extractSubpagesFromRaw(d.content, target.format);
          setSubpageOutlineMap((prev) => ({ ...prev, [target.path]: parsed }));
          setSubpageChildrenMap((prev) => ({ ...prev, [target.path]: nested }));
        })
        .catch(() => {
          /* ignore */
        })
        .finally(() => {
          subpageOutlineLoadingRef.current.delete(target.path);
        });
    },
    [root, anchorNote, selected, android],
  );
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
    | "appearance"
    | "polish"
    | "editor"
    | "sync"
    | "behavior"
    | "shortcuts"
    | "about"
  >("appearance");
  const settingsSubItems = useMemo(
    () => SETTINGS_SUB_NAV[settingsSection],
    [settingsSection],
  );
  const [resetConfirm, setResetConfirm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [importingTestData, setImportingTestData] = useState(false);
  const [testDataMessage, setTestDataMessage] = useState("");
  // 开启自动云同步时，启动加载笔记库后在后台静默同步一次
  const autoSyncedRootRef = useRef("");
  useEffect(() => {
    if (!root || android !== false) return;
    if (autoSyncedRootRef.current === root) return;
    const cfg = loadWebDavConfig(root);
    if (!cfg.autoSync || !cfg.connected || !isSyncConfigReady(cfg)) {
      return;
    }
    autoSyncedRootRef.current = root;
    void startBackgroundWebDavSync({
      android: false,
      root,
      config: cfg,
      mode: "sync",
      silent: true,
      onSynced: () => {
        void refresh(root, folder);
      },
    }).catch(() => {
      /* 后台静默同步失败时由全局浮出通知提示 */
    });
  }, [root, android]);
  useEffect(() => {
    if (!root || android !== false) return;
    const onForeground = () => {
      if (document.visibilityState === "visible") {
        scheduleForegroundSyncCheck(false, root, () => {
          void refresh(root, folder);
        });
      }
    };
    const onFocus = () => {
      scheduleForegroundSyncCheck(false, root, () => {
        void refresh(root, folder);
      });
    };
    const onSyncCompleted = (event: Event) => {
      const detail = (event as CustomEvent<{ root?: string }>).detail;
      if (!detail?.root || detail.root === root) {
        void refresh(root, folder);
      }
    };
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("focus", onFocus);
    window.addEventListener("qingji-sync-completed", onSyncCompleted);
    const heartbeatTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        scheduleForegroundSyncCheck(false, root, () => {
          void refresh(root, folder);
        });
      }
    }, 45_000);
    let unlistenFs: (() => void) | null = null;
    let fsDisposed = false;
    if (
      isTauri() &&
      typeof (
        window as unknown as {
          __TAURI_INTERNALS__?: { transformCallback?: unknown };
        }
      ).__TAURI_INTERNALS__?.transformCallback === "function"
    ) {
      void invoke("watch_notes_root", { root }).catch(() => {
        /* 监听启动失败时仍保留手动与前台同步兜底 */
      });
      void listen<{ root?: string; paths?: string[] }>(
        "qingji://fs-changed",
        (event) => {
          const payload = event.payload;
          if (!payload || (payload.root && payload.root !== root)) return;
          const changed = Array.isArray(payload.paths) ? payload.paths : [];
          if (changed.length === 0) return;
          void refresh(root, folder);
          for (const relPath of changed) {
            if (/\.(qn|md|markdown)$/i.test(relPath)) {
              enqueueNoteSync(false, root, relPath);
            }
          }
        },
      ).then((fn) => {
        if (fsDisposed) fn();
        else unlistenFs = fn;
      });
    }
    return () => {
      fsDisposed = true;
      unlistenFs?.();
      window.clearInterval(heartbeatTimer);
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("qingji-sync-completed", onSyncCompleted);
    };
  }, [root, android, folder]);

  // 桌面端浏览器剪藏本地 HTTP 服务自启 & 实时接收通知
  useEffect(() => {
    if (!root || android !== false || !isTauri()) return;
    const cfg = loadClipperSettings();
    void syncClipperServer(root, cfg).catch(() => {});

    let unlistenClip: (() => void) | null = null;
    let unlistenSuiji: (() => void) | null = null;
    let disposed = false;

    void listen<{
      root?: string;
      path?: string;
      folder?: string;
      title?: string;
      mode?: string;
    }>("qnote-clipper-received", (ev) => {
      if (disposed || !ev.payload?.path) return;
      if (ev.payload.root && ev.payload.root !== root) return;
      const p = ev.payload.path;
      const title = ev.payload.title || "网页剪藏";
      recordRecentFile(root, {
        path: p,
        name: title,
        folder: ev.payload.folder || "剪藏",
        format: "qingji",
      });
      enqueueNoteSync(false, root, p);
      void refresh(root, ev.payload.folder || folder);
      showSyncToast({
        channel: "webdav",
        kind: "ok",
        title: "已从浏览器剪藏",
        detail: `${ev.payload.folder || "剪藏"}/${title}`,
        durationMs: 3200,
      });
    }).then((fn) => {
      if (disposed) fn();
      else unlistenClip = fn;
    });

    void listen<{
      root?: string;
      text?: string;
      url?: string;
      title?: string;
      tags?: string[];
      assetPaths?: string[];
    }>("qnote-clipper-suiji", (ev) => {
      if (disposed || !ev.payload) return;
      if (ev.payload.root && ev.payload.root !== root) return;
      void (async () => {
        const now = new Date();
        const date = todayDateString(now);
        const time = currentTimeString(now);
        const parts: string[] = [];
        const bodyText = (ev.payload.text || "").trim();
        if (bodyText) parts.push(bodyText);
        if (ev.payload.url) {
          const label = (ev.payload.title || ev.payload.url).trim();
          parts.push(`[${label}](${ev.payload.url})`);
        }
        if (Array.isArray(ev.payload.assetPaths)) {
          for (const ap of ev.payload.assetPaths) {
            parts.push(`![](${ap})`);
          }
        }
        if (Array.isArray(ev.payload.tags) && ev.payload.tags.length > 0) {
          parts.push(
            ev.payload.tags
              .map((t) => `#${String(t).trim().replace(/^#+/, "")}`)
              .join(" "),
          );
        }
        const content = parts.join("\n").trim();
        if (!content) return;
        const days = await loadAllSuijiDays(false, root);
        const existingDay = days.find((d) => d.date === date);
        const nextEntries: SuijiEntry[] = [
          ...(existingDay?.entries || []),
          {
            id: `${date}-${time}-${Date.now()}`,
            date,
            time,
            content,
            tags: extractSuijiTags(content),
          },
        ];
        await saveSuijiDay(false, root, date, nextEntries);
        showSyncToast({
          channel: "webdav",
          kind: "ok",
          title: "已存入闪念",
          detail: ev.payload.title || "来自浏览器插件",
          durationMs: 2800,
        });
      })();
    }).then((fn) => {
      if (disposed) fn();
      else unlistenSuiji = fn;
    });

    return () => {
      disposed = true;
      unlistenClip?.();
      unlistenSuiji?.();
    };
  }, [root, android, folder]);
  /** 恢复默认只重置偏好，笔记库路径、笔记内容、标签、最近打开都不动 */
  const resetPreferences = () => {
    try {
      for (const preferenceKey of PREFERENCE_KEYS) {
        localStorage.removeItem(preferenceKey);
      }
    } catch {
      // 受限环境下只重置内存中的状态
    }
    setEditorStyle(readEditorStyle(null));
    setQaDefaultCollapsed(true);
    setShowSuijiInFiles(false);
    setSwipeSwitchEnabled(true);
    handleAutoHideSidebarNavChange(false);
    setPinnedTabsBar(true);
    setPinnedSidebarNav(false);
    pinnedTabsBarRef.current = true;
    pinnedSidebarNavRef.current = false;
    setTabsBarPeek(false);
    setOutlinePlacement("sidebar");
    setOutlineColumnOpen(true);
    setOutlineColumnWidth(232);
    outlineAutoCollapsedRef.current = false;
    setPolishSettings(loadPolishSettings());
    const theme = loadAppTheme();
    setAppTheme(theme);
    applyAppTheme(theme);
    // 只清 localStorage 不够：这些项的内存 state 也得回默认，否则界面仍显示旧值
    updateEditorTypography(defaultEditorTypography());
    handleContentWidthChange("standard");
    handleDocLineHeightChange("normal");
    saveTapeSettings(DEFAULT_TAPE_SETTINGS);
    saveViewFilterPrefs(DEFAULT_VIEW_FILTER_PREFS);
    saveAnnotationMode("compact");
    setPasteImageMode(readPasteImageMode(null));
    // 留在用户当前所在的分区，别把人踢回「外观主题」
    setResetConfirm(false);
  };
  /** 整库导出：先选目标文件夹，再逐篇转换，同名文件跳过不覆盖 */
  const exportLibrary = async () => {
    if (!root || android !== false || exporting) return;
    const destination = await openDialog({ directory: true, multiple: false });
    if (typeof destination !== "string") return;
    const libraryRoot = root.replace(/\/+$/, "");
    if (
      destination === libraryRoot ||
      destination.startsWith(`${libraryRoot}/`)
    ) {
      setExportMessage("请选择笔记库以外的文件夹，避免导出文件混进笔记库。");
      return;
    }
    setExporting(true);
    setExportMessage("正在读取笔记列表…");
    try {
      const all = await listNotes(false, root);
      let lastReported = 0;
      const result = await exportLibraryAsMarkdown(
        root,
        destination,
        all,
        (done, total, name) => {
          if (done < total && done - lastReported < 3) return;
          lastReported = done;
          setExportMessage(
            total && name
              ? `正在导出 ${Math.min(done + 1, total)}/${total} · ${name}`
              : "正在复制附件…",
          );
        },
      );
      const parts = [`已导出 ${result.written} 篇`];
      if (result.skipped) parts.push(`跳过 ${result.skipped} 篇同名文件`);
      if (result.assets) parts.push(`复制 ${result.assets} 个附件`);
      if (result.failed) parts.push(`${result.failed} 篇失败`);
      const detail = result.errors.length ? `（${result.errors[0]}）` : "";
      setExportMessage(`${parts.join("，")}。${detail}`);
      if (result.errors.length) {
        console.warn("整库导出存在失败项", result.errors);
      }
    } catch (e) {
      setExportMessage(`导出失败：${errorText(e)}`);
    } finally {
      setExporting(false);
    }
  };
  /** DEV：把 TestData/.qingji-test-meta.json 的标签与收藏写入当前笔记库 */
  const importTestData = async () => {
    if (!root || android !== false || importingTestData) return;
    const rootClean = root.replace(/\/+$/, "");
    const isTestRoot = /(^|\/)TestData$/i.test(rootClean);
    const metaPath = isTestRoot
      ? ".qingji-test-meta.json"
      : "TestData/.qingji-test-meta.json";
    setImportingTestData(true);
    setTestDataMessage("正在读取 TestData 标签清单…");
    try {
      const data = await readNote(false, root, metaPath);
      const meta = JSON.parse(data.content) as {
        base?: string;
        poolTags?: string[];
        fileTags?: Record<string, string[]>;
        favorites?: Array<{
          path: string;
          name?: string;
          folder?: string;
          format?: string;
        }>;
      };
      const base = (meta.base || "TestData").replace(/^\/+|\/+$/g, "");
      const prefix = isTestRoot ? "" : `${base}/`;
      const fileTags = Object.fromEntries(
        Object.entries(meta.fileTags || {}).map(([path, tags]) => [
          `${prefix}${path}`,
          tags,
        ]),
      );
      const favorites = (meta.favorites || []).map((item) => ({
        path: `${prefix}${item.path}`,
        name: item.name || item.path.split("/").pop() || item.path,
        folder: item.folder || "",
        format: item.format === "md" ? ("md" as const) : ("qingji" as const),
      }));
      const next = importTagStore(root, {
        poolTags: meta.poolTags || [],
        fileTags,
        favorites,
      });
      setTestDataMessage(
        `已导入 ${next.poolTags.length} 个标签、${Object.keys(next.fileTags).length} 个文件标签、${next.favorites.length} 个收藏。`,
      );
    } catch (error) {
      setTestDataMessage(`导入失败：${errorText(error)}`);
    } finally {
      setImportingTestData(false);
    }
  };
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
    },
    [root],
  );

  const tagStore = useTagStore(root);
  const fileTagPool = tagStore.poolTags;
  const fileTags = tagStore.fileTags;
  const favoriteEntries = tagStore.favorites;

  /**
   * 全库文件夹路径（含各层级），供「移动到…」选目标用。
   * `folders` 只有第一层，这里用笔记的 folder 字段补全深层，
   * 再加上已展开目录里缓存的子文件夹。
   */
  const allFolderPaths = useMemo(() => {
    const set = new Set<string>();
    for (const f of folders) if (f) set.add(f);
    for (const note of notes) {
      let current = note.folder || "";
      while (current) {
        set.add(current);
        const idx = current.lastIndexOf("/");
        current = idx >= 0 ? current.slice(0, idx) : "";
      }
    }
    for (const [folderPath, children] of Object.entries(folderChildren)) {
      if (folderPath) set.add(folderPath);
      for (const f of children.folders) if (f) set.add(f);
    }
    return Array.from(set);
  }, [folders, notes, folderChildren]);

  const handleCreateFileTag = useCallback(
    (rawTag: string): boolean => createFileTag(root, rawTag),
    [root],
  );

  const handleRemoveFileTag = useCallback(
    (tagToRemove: string) => {
      removeTagFromAllNotes(root, tagToRemove);
    },
    [root],
  );

  const handleRemoveTagFromNotes = useCallback(
    (paths: string[], tag: string) => {
      removeTagFromNotes(root, paths, tag);
    },
    [root],
  );

  const handleDeleteTaggedNotes = useCallback(
    async (targets: Note[]) => {
      if (!root || android !== false || targets.length === 0) return;
      const affectedFolders = new Set<string>();
      for (const target of targets) {
        const latest = await readNote(false, root, target.path);
        const trashedAssets = await invoke<string[]>("trash_note", {
          root,
          path: target.path,
          expectedRevision: latest.revision,
        });
        recordDeletedNotes(
          root,
          Array.isArray(trashedAssets)
            ? [target.path, ...trashedAssets]
            : [target.path],
        );
        removeNoteMeta(root, target.path);
        affectedFolders.add(target.folder);
      }
      const removedPaths = new Set(targets.map((n) => n.path));
      if (selected && removedPaths.has(selected.path)) {
        setSelected(null);
        setData(null);
      }
      setOpenTabs((prev) => prev.filter((t) => !removedPaths.has(t.path)));
      setRightPaneNote((prev) =>
        prev && removedPaths.has(prev.note.path) ? null : prev,
      );
      setPageReturnStack((stack) =>
        stack.filter(({ note }) => !removedPaths.has(note.path)),
      );
      await refresh(root, folder);
      for (const f of affectedFolders) {
        if (f !== folder) await refresh(root, f);
      }
    },
    [root, android, selected, folder],
  );
  const [tagViewFocus, setTagViewFocus] = useState<string | null>(null);
  const [calendarDays, setCalendarDays] = useState<CalendarDayActivity[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<RemoteEvent[]>([]);
  const [calendarEventNotes, setCalendarEventNotes] = useState<
    Record<string, string>
  >({});
  useEffect(() => {
    if (!root) {
      setCalendarEventNotes({});
      return;
    }
    try {
      const raw = localStorage.getItem(`qingji.calendar-event-notes.v1:${root}`);
      setCalendarEventNotes(raw ? (JSON.parse(raw) as Record<string, string>) : {});
    } catch {
      setCalendarEventNotes({});
    }
  }, [root]);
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
  // ⌘N 在任务 / 闪念模块里改为聚焦各自的快速新建入口
  const [taskComposerSignal, setTaskComposerSignal] = useState(0);
  const [focusedTask, setFocusedTask] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  const [suijiComposerSignal, setSuijiComposerSignal] = useState<{
    seq: number;
    openTags?: boolean;
  } | null>(null);
  const [reciteSession, setReciteSession] = useState<{
    items: QAItem[];
    startIndex: number;
    returnTo?: "directory" | "note";
  } | null>(null);
  const [pendingHeading, setPendingHeading] = useState<string | undefined>(
    undefined,
  );
  const [libraryRefreshTick, setLibraryRefreshTick] = useState(0);
  const [openTabs, setOpenTabs] = useState<Note[]>([]);
  const openTabsRef = useRef<Note[]>([]);
  openTabsRef.current = openTabs;
  const [openModuleTabs, setOpenModuleTabs] = useState<ModuleTabId[]>([]);
  const openModuleTabsRef = useRef<ModuleTabId[]>([]);
  openModuleTabsRef.current = openModuleTabs;
  const [openFolderTabs, setOpenFolderTabs] = useState<string[]>([]);
  const openFolderTabsRef = useRef<string[]>([]);
  openFolderTabsRef.current = openFolderTabs;
  const PINNED_TABS_KEY = "qingji.pinned-tabs.v1";
  const tabKey = (tab: UnifiedTab): string =>
    tab.kind === "folder" ? `folder:${tab.folder}` : `note:${tab.note.path}`;
  const [pinnedTabKeys, setPinnedTabKeys] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(PINNED_TABS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((x): x is string => typeof x === "string")
        : [];
    } catch {
      return [];
    }
  });
  const pinnedTabKeysRef = useRef<string[]>(pinnedTabKeys);
  pinnedTabKeysRef.current = pinnedTabKeys;
  const isTabPinned = useCallback(
    (key: string) => pinnedTabKeysRef.current.includes(key),
    [],
  );
  const togglePinTab = useCallback((tab: UnifiedTab) => {
    const key = tabKey(tab);
    setPinnedTabKeys((prev) => {
      const next = prev.includes(key)
        ? prev.filter((k) => k !== key)
        : [...prev, key];
      try {
        localStorage.setItem(PINNED_TABS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);
  // 文件树置顶/钉住（同时支持文件夹 folder:<path> 与笔记 note:<path>，按库隔离持久化）
  const pinnedTreeStorageKey = (libRoot: string) =>
    `qingji.pinned-tree.v1:${libRoot || "default"}`;
  const [pinnedTreeKeys, setPinnedTreeKeys] = useState<string[]>([]);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(pinnedTreeStorageKey(root));
      const parsed = raw ? JSON.parse(raw) : [];
      setPinnedTreeKeys(
        Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === "string")
          : [],
      );
    } catch {
      setPinnedTreeKeys([]);
    }
  }, [root]);
  const togglePinTreeItem = useCallback(
    (key: string) => {
      setPinnedTreeKeys((prev) => {
        const next = prev.includes(key)
          ? prev.filter((k) => k !== key)
          : [key, ...prev];
        try {
          localStorage.setItem(
            pinnedTreeStorageKey(root),
            JSON.stringify(next),
          );
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [root],
  );
  // 记录标签打开顺序，保证任何新打开的笔记或文件夹标签永远追加在最右侧
  const [tabOrder, setTabOrder] = useState<string[]>([]);
  const appendTabOrder = useCallback((key: string) => {
    setTabOrder((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }, []);
  const tabsScrollRef = useRef<HTMLDivElement>(null);
  // 每次 render 重建这 3 个数组会让下方所有依赖 unifiedTabs 的 JSX
  // 全部 diff 一遍；标签集合没变时直接复用。钉住的标签固定在最左侧，其余按打开先后顺序排列。
  const unifiedTabs: UnifiedTab[] = useMemo(() => {
    const map = new Map<string, UnifiedTab>();
    for (const path of openFolderTabs) {
      map.set(`folder:${path}`, { kind: "folder", folder: path });
    }
    for (const note of openTabs) {
      map.set(`note:${note.path}`, { kind: "note", note });
    }
    const ordered: UnifiedTab[] = [];
    const seen = new Set<string>();
    for (const key of tabOrder) {
      const item = map.get(key);
      if (item) {
        ordered.push(item);
        seen.add(key);
      }
    }
    for (const [key, item] of map.entries()) {
      if (!seen.has(key)) ordered.push(item);
    }
    const pinnedSet = new Set(pinnedTabKeys);
    const pinned: UnifiedTab[] = [];
    const unpinned: UnifiedTab[] = [];
    for (const item of ordered) {
      if (pinnedSet.has(tabKey(item))) pinned.push(item);
      else unpinned.push(item);
    }
    return [...pinned, ...unpinned];
  }, [openFolderTabs, openTabs, tabOrder, pinnedTabKeys]);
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
  const [secondaryOpenMode, setSecondaryOpenMode] = useState<SecondaryOpenMode>(
    loadSecondaryOpenMode,
  );
  const secondaryOpenModeRef = useRef<SecondaryOpenMode>(secondaryOpenMode);
  secondaryOpenModeRef.current = secondaryOpenMode;
  const handleSecondaryOpenModeChange = (next: SecondaryOpenMode) => {
    setSecondaryOpenMode(next);
    secondaryOpenModeRef.current = next;
    saveSecondaryOpenMode(next);
  };
  const [rightPaneNote, setRightPaneNote] = useState<{
    note: Note;
    data: Data;
  } | null>(null);
  const rightPaneNoteRef = useRef(rightPaneNote);
  rightPaneNoteRef.current = rightPaneNote;
  const outlineTooNarrow =
    outlineWindowWidth < 1180 || Boolean(rightPaneNote);
  // 窄窗口或打开右侧分栏时自动收起，空间恢复后再自动展开；用户手动切换不受影响
  useEffect(() => {
    if (outlinePlacement !== "column") {
      outlineAutoCollapsedRef.current = false;
      return;
    }
    if (outlineTooNarrow) {
      setOutlineColumnOpen((prev) => {
        if (prev) outlineAutoCollapsedRef.current = true;
        return prev ? false : prev;
      });
      return;
    }
    if (outlineAutoCollapsedRef.current) {
      outlineAutoCollapsedRef.current = false;
      setOutlineColumnOpen(true);
    }
  }, [outlineTooNarrow, outlinePlacement]);
  const handleOutlinePlacementChange = (next: OutlinePlacement) => {
    setOutlinePlacement(next);
    try {
      localStorage.setItem(outlinePlacementKey, next);
    } catch {
      /* ignore */
    }
    if (next === "column") {
      setSidebarMode("files");
      outlineAutoCollapsedRef.current = false;
      persistOutlineColumnOpen(true);
    }
  };
  const handleToggleDocOutline = () => {
    if (android === true) return;
    if (outlinePlacement === "column") {
      outlineAutoCollapsedRef.current = false;
      persistOutlineColumnOpen(!outlineColumnOpen);
      return;
    }
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      setSidebarTab("files");
      setSidebarMode("doc");
      return;
    }
    if (sidebarTab !== "files") {
      setSidebarTab("files");
      setSidebarMode("doc");
      return;
    }
    setSidebarMode((prev) => (prev === "doc" ? "files" : "doc"));
  };
  const openInRightPane = useCallback(
    async (note: Note, options?: { forceSplit?: boolean }) => {
      if (!root) return;
      if (android !== true && !options?.forceSplit) {
        const action = resolveSecondaryOpenAction(
          secondaryOpenModeRef.current,
          Boolean(rightPaneNoteRef.current),
          note.path,
          rightPaneNoteRef.current?.note.path,
        );
        if (action === "floating") {
          await openFloatingNoteWindow(root, note);
          return;
        }
      }
      try {
        const d = await readNote(android === true, root, note.path);
        setRightPaneNote({ note, data: d });
      } catch (e) {
        setError(errorText(e));
      }
    },
    [root, android],
  );
  const floatMainPane = useCallback(async () => {
    if (!root || !selected || android === true) return;
    const opened = await openFloatingNoteWindow(root, selected);
    if (!opened) return;
    const currentRight = rightPaneNoteRef.current;
    if (currentRight) {
      setSelected(currentRight.note);
      setData(currentRight.data);
      setRightPaneNote(null);
    }
  }, [root, selected, android]);
  const floatRightPane = useCallback(async () => {
    const currentRight = rightPaneNoteRef.current;
    if (!root || !currentRight || android === true) return;
    const opened = await openFloatingNoteWindow(root, currentRight.note);
    if (opened) {
      setRightPaneNote(null);
    }
  }, [root, android]);
  // 监听独立悬浮窗的「收回主窗口」与跨窗保存同步事件
  useEffect(() => {
    if (!isTauri() || !root) return;
    let active = true;
    const myLabel = currentWindowLabel();
    const unlistenDock = listen<DockNotePayload>(
      FLOATING_DOCK_EVENT,
      (event) => {
        if (!active || event.payload.root !== root) return;
        const docked = event.payload.note;
        void (async () => {
          try {
            // 如果主窗口或右侧分栏已经打开了这篇笔记，保持现状即可，无需重复重载
            const alreadyInMain = selected?.path === docked.path;
            const alreadyInRight =
              rightPaneNoteRef.current?.note.path === docked.path;
            if (!alreadyInMain && !alreadyInRight) {
              const loaded = await readNote(false, root, docked.path);
              if (!active) return;
              if (selected && selected.path !== docked.path) {
                setRightPaneNote({ note: docked, data: loaded });
              } else {
                setSelected(docked);
                setData(loaded);
                setViewMode("note");
              }
            }
            const win = getCurrentWindow();
            await win.unminimize().catch(() => {});
            await win.show().catch(() => {});
            await win.setFocus().catch(() => {});
          } catch (e) {
            setError(errorText(e));
          }
        })();
      },
    ).catch(() => () => {});
    const unlistenSaved = listen<NoteSavedPayload>(
      FLOATING_NOTE_SAVED_EVENT,
      (event) => {
        if (!active) return;
        const p = event.payload;
        if (p.sourceWindow === myLabel || p.root !== root) return;
        if (selected?.path === p.path) {
          void readNote(false, root, p.path)
            .then((latest) => {
              if (active) setData(latest);
            })
            .catch(() => {});
        }
        if (rightPaneNoteRef.current?.note.path === p.path) {
          const rNote = rightPaneNoteRef.current.note;
          void readNote(false, root, p.path)
            .then((latest) => {
              if (active) setRightPaneNote({ note: rNote, data: latest });
            })
            .catch(() => {});
        }
      },
    ).catch(() => () => {});
    return () => {
      active = false;
      void unlistenDock.then((fn) => fn());
      void unlistenSaved.then((fn) => fn());
    };
  }, [root, selected]);
  const [subpageMap, setSubpageMap] = useState<Record<string, SubpageRef[]>>(
    {},
  );
  const [expandedSubpages, setExpandedSubpages] = useState<
    Record<string, boolean>
  >({});
  const scannedSubpagePathsRef = useRef<Set<string>>(new Set());
  const refreshSubpagesForNote = useCallback(
    async (notePath: string, noteFolder: string, noteFormat = "qingji") => {
      if (!root) return;
      try {
        const d = await readNote(android === true, root, notePath);
        const refs = extractSubpageRefs(d.content, noteFormat, noteFolder);
        scannedSubpagePathsRef.current.add(notePath);
        setSubpageMap((prev) => {
          const prevRefs = prev[notePath];
          if (
            prevRefs &&
            prevRefs.length === refs.length &&
            prevRefs.every(
              (r, i) =>
                r.path === refs[i].path &&
                r.title === refs[i].title &&
                r.relativePath === refs[i].relativePath,
            )
          ) {
            return prev;
          }
          return { ...prev, [notePath]: refs };
        });
      } catch {
        /* ignore unreadable */
      }
    },
    [root, android],
  );
  const toggleSubpageExpand = useCallback(
    (notePath: string) => {
      setExpandedSubpages((prev) => {
        const nextOpen = !prev[notePath];
        if (nextOpen) {
          const children = subpageMap[notePath] || [];
          for (const child of children) {
            if (!scannedSubpagePathsRef.current.has(child.path)) {
              const parts = child.path.split("/");
              const childFolder = parts.slice(0, -1).join("/");
              const childFmt = child.path.endsWith(".md") ? "md" : "qingji";
              void refreshSubpagesForNote(child.path, childFolder, childFmt);
            }
          }
        }
        return { ...prev, [notePath]: nextOpen };
      });
    },
    [subpageMap, refreshSubpagesForNote],
  );
  const openPageInRight = useCallback(
    async (filename: string, baseFolder?: string) => {
      const folderRef = baseFolder ?? selected?.folder ?? "";
      const target = resolveNoteLink(folderRef, filename);
      if (!target) {
        setError("无法在右边栏打开此链接，请检查笔记路径。");
        return;
      }
      await openInRightPane(target);
    },
    [selected?.folder, openInRightPane],
  );
  // 切换笔记库时清空子页面扫描缓存
  useEffect(() => {
    scannedSubpagePathsRef.current.clear();
    setSubpageMap({});
    setExpandedSubpages({});
  }, [root]);
  // 按需扫描当前可见笔记的子页面引用，点亮左侧小树叶
  useEffect(() => {
    if (!root || android === true) return;
    const candidates: Note[] = [...notes];
    for (const child of Object.values(folderChildren)) {
      candidates.push(...child.notes);
    }
    const toScan = candidates.filter(
      (n) =>
        n.format === "qingji" && !scannedSubpagePathsRef.current.has(n.path),
    );
    if (toScan.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < toScan.length; i += 4) {
        if (cancelled) break;
        const batch = toScan.slice(i, i + 4);
        await Promise.all(
          batch.map((n) => refreshSubpagesForNote(n.path, n.folder, n.format)),
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, android, notes, folderChildren, refreshSubpagesForNote]);
  useEffect(() => {
    if (!selected) return;
    const key = `note:${selected.path}`;
    appendTabOrder(key);
    setOpenTabs((prev) => {
      const exists = prev.some((t) => t.path === selected.path);
      if (exists) {
        return prev.map((t) => (t.path === selected.path ? selected : t));
      }
      const pinned = prev.filter((t) => isTabPinned(`note:${t.path}`));
      const unpinned = prev.filter((t) => !isTabPinned(`note:${t.path}`));
      const maxUnpinned = Math.max(4, 15 - pinned.length);
      return [...pinned, ...unpinned.slice(-(maxUnpinned - 1)), selected];
    });
  }, [selected, appendTabOrder, isTabPinned]);
  // 文件夹详情页也常驻为一个标签，回到它时不用重新展开目录
  useEffect(() => {
    if (viewMode !== "directory" || !folder) return;
    const key = `folder:${folder}`;
    appendTabOrder(key);
    setOpenFolderTabs((prev) => {
      if (prev.includes(folder)) return prev;
      const pinned = prev.filter((f) => isTabPinned(`folder:${f}`));
      const unpinned = prev.filter((f) => !isTabPinned(`folder:${f}`));
      const maxUnpinned = Math.max(3, 9 - pinned.length);
      return [...pinned, ...unpinned.slice(-(maxUnpinned - 1)), folder];
    });
  }, [viewMode, folder, appendTabOrder, isTabPinned]);
  // 切换内容页时，自动把当前激活标签滚动到可视区，避免开多标签后找不到当前页
  useEffect(() => {
    const container = tabsScrollRef.current;
    if (!container) return;
    const raf = requestAnimationFrame(() => {
      const activeEl = container.querySelector<HTMLElement>(".qj-tab-item.active");
      if (activeEl && typeof activeEl.scrollIntoView === "function") {
        activeEl.scrollIntoView({
          behavior: "smooth",
          inline: "nearest",
          block: "nearest",
        });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [viewMode, selected?.path, folder, unifiedTabs.length]);
  const [bodyMatches, setBodyMatches] = useState<Record<string, FullTextMatch>>(
    {},
  );
  const [bodySearching, setBodySearching] = useState(false);
  const writePending = useRef(false);
  // 正文纯文本缓存：以文件修改时间为失效依据。用户连续改关键词时
  // 不必每次重新读盘 + JSON.parse 全库；refresh 会整体清空。
  const bodyTextCache = useRef(
    new Map<string, { stamp: number; text: string }>(),
  );

  useEffect(() => {
    const q = query.trim();
    if (!q || !root || searchLoading || searchNotes.length === 0) {
      setBodyMatches({});
      setBodySearching(false);
      return;
    }
    // 查询或范围变化时先清空旧正文匹配，避免旧关键词的结果短暂混入
    setBodyMatches({});
    let active = true;
    const timer = setTimeout(() => {
      const candidates = searchNotes.filter((note) => {
        if (searchScope === "folder" && folder) {
          return note.folder === folder || note.folder.startsWith(folder + "/");
        }
        return true;
      });
      if (candidates.length === 0) {
        setBodyMatches({});
        setBodySearching(false);
        return;
      }

      // 全文搜索分片并发读取，避免一次性发起大量 IPC；后续可替换为 Rust 索引
      const results: Record<string, FullTextMatch> = {};
      let cursor = 0;
      let processed = 0;
      let lastFlush = 0;
      const flush = (done = false) => {
        if (!active) return;
        lastFlush = processed;
        setBodyMatches({ ...results });
        if (done) setBodySearching(false);
      };
      const workers = Array.from(
        { length: Math.min(BODY_SEARCH_CONCURRENCY, candidates.length) },
        async () => {
          while (active) {
            const index = cursor++;
            if (index >= candidates.length) break;
            const note = candidates[index];
            try {
              // 没有 modifiedMs 的条目（如 Android 文件提供器）不缓存，
              // 仍走每次读取，避免把过期内容当最新结果。
              const cacheable = typeof note.modifiedMs === "number";
              const stamp = cacheable ? (note.modifiedMs as number) : -1;
              const cached = cacheable
                ? bodyTextCache.current.get(note.path)
                : undefined;
              let plain = cached?.text;
              if (!cached || cached.stamp !== stamp) {
                const d = await readNote(android === true, root, note.path);
                if (!active) return;
                plain = extractPlainText(note, d.content);
                if (cacheable) {
                  bodyTextCache.current.set(note.path, {
                    stamp,
                    text: plain,
                  });
                }
              }
              if (!active) return;
              const match = matchPlainText(note, plain ?? "", q);
              if (match) results[note.path] = match;
            } catch {
              /* ignore unreadable files */
            }
            processed += 1;
            if (processed - lastFlush >= 40) flush();
          }
        },
      );
      setBodySearching(true);
      void Promise.all(workers).then(() => {
        flush(true);
      });
    }, 180);
    return () => {
      active = false;
      setBodySearching(false);
      clearTimeout(timer);
    };
  }, [query, root, android, searchLoading, searchNotes, searchScope, folder]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return searchNotes
      .filter((note) => {
        if (searchScope === "folder" && folder) {
          if (note.folder !== folder && !note.folder.startsWith(folder + "/")) {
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
          format: "qingji",
        });
        break;
      } catch (e) {
        if (attempt === 20) throw e;
      }
    }
    const qnContent = encodeMarkdownAsQNoteDocument(markdown);
    const saved = await invoke<Data>("read_note", { root, path: createdPath });
    await invoke<string>("save_note", {
      root,
      path: createdPath,
      content: qnContent,
      expectedRevision: saved.revision,
    });
    await refresh(root, folder);
    return createdPath;
  };

  const handleSubmitQADropbox = async (
    targetPath: string,
    entries: ParsedQAEntry[],
  ) => {
    if (!root) throw new Error("请先打开一个笔记库");
    const lastSlash = targetPath.lastIndexOf("/");
    const targetFolder = lastSlash >= 0 ? targetPath.slice(0, lastSlash) : "";
    const fileName =
      lastSlash >= 0 ? targetPath.slice(lastSlash + 1) : targetPath;
    const baseName = fileName.replace(/\.(?:qn|md)$/i, "");

    if (targetFolder) {
      const parts = targetFolder.split("/").filter(Boolean);
      let parent = "";
      for (const seg of parts) {
        try {
          await invoke("create_directory", { root, folder: parent, name: seg });
        } catch {
          // Directory may already exist
        }
        parent = parent ? `${parent}/${seg}` : seg;
      }
    }

    // 目标笔记若正开着（主编辑区或右侧分栏），先把未落盘的输入写盘，
    // 再串行进入 noteIoKey 队列执行读改写，彻底杜绝与编辑器异步保存并发冲突导致「未保存草稿」
    await flushOpenNote(root, targetPath);
    const outcome = await enqueueNoteIo(noteIoKey(root, targetPath), async () => {
      let noteData: Data;
      let newlyCreated = false;
      try {
        noteData = await invoke<Data>("read_note", { root, path: targetPath });
      } catch {
        await invoke<string>("create_note", {
          root,
          folder: targetFolder,
          name: baseName,
          format: "qingji",
        });
        noteData = await invoke<Data>("read_note", { root, path: targetPath });
        newlyCreated = true;
      }

      const { content, addedCount, skippedCount, totalQaCount } =
        appendQABlocksToQNoteDoc(noteData.content, entries);

      if (addedCount > 0) {
        // 投递问答前在后台记录一条「投递前」历史里程碑
        void invoke("record_note_history_version", {
          root,
          path: targetPath,
          content: noteData.content,
          trigger: "pre_qa",
          label: "投递问答前",
        }).catch(() => {});
        const nextRevision = await invoke<string>("save_note", {
          root,
          path: targetPath,
          content,
          expectedRevision: noteData.revision,
        });
        primeNoteCache(root, targetPath, { content, revision: nextRevision });
        invalidateLibraryCache(root);
        void emitNoteSaved(root, targetPath, nextRevision);
        const hadOpenEditor = Boolean(getOpenNote(root, targetPath));
        // 先通知当前挂载的编辑器实例原地追加刷新内容并同步修订号
        window.dispatchEvent(
          new CustomEvent("qingji:local-note-saved", {
            detail: {
              root,
              path: targetPath,
              content,
              revision: nextRevision,
              replaceFromExternal: true,
            },
          }),
        );
        clearNoteDraft(root, targetPath);
        if (!hadOpenEditor) {
          if (selected && selected.path === targetPath) {
            setData({ content, revision: nextRevision });
          }
          if (rightPaneNoteRef.current?.note.path === targetPath) {
            setRightPaneNote((prev) =>
              prev && prev.note.path === targetPath
                ? { ...prev, data: { content, revision: nextRevision } }
                : prev,
            );
          }
        }
        queueMicrotask(() => clearNoteDraft(root, targetPath));
        if (newlyCreated) {
          await refresh(root, folder);
        }
      }

      return { addedCount, skippedCount, targetPath, totalQaCount };
    });

    return outcome;
  };

  const openOrCreateDailyNote = async (
    date: Date,
    existing?: Note,
    options?: { appendTask?: boolean; report?: DailyReportBlock[] },
  ) => {
    if (!root || statusRef.current !== "已保存" || writePending.current) return;
    if (existing && !options?.appendTask && !options?.report?.length) {
      await select(existing, 0, "calendar");
      return;
    }

    // 每日笔记：一天一个 .qn 文件，统一存放在「每日笔记/YYYY-MM-DD.qn」
    const target = formatDailyNoteTarget(date);
    try {
      await invoke("create_directory", {
        root,
        folder: "",
        name: DAILY_NOTES_FOLDER,
      });
    } catch {
      // Directory may already exist
    }

    const path = existing?.path ?? `${target.folder}/${target.name}.qn`;
    let data: Data;
    let newlyCreated = false;
    try {
      data = await invoke<Data>("read_note", { root, path });
    } catch {
      await invoke<string>("create_note", {
        root,
        folder: target.folder,
        name: target.name,
        format: "qingji",
      });
      data = await invoke<Data>("read_note", { root, path });
      newlyCreated = true;
    }

    let content = data.content;
    let changed = false;

    if (newlyCreated) {
      content = encodeDocument(buildDailyNoteTemplateDoc());
      changed = true;
    }
    if (options?.appendTask) {
      const appended = appendEmptyTaskToQNoteDoc(content);
      content = appended.content;
      changed = changed || appended.changed;
    }
    if (options?.report?.length) {
      const merged = appendDailyReportToQNoteDoc(content, options.report);
      content = merged.content;
      changed = changed || merged.changed;
    }
    if (changed) {
      await invoke<string>("save_note", {
        root,
        path,
        content,
        expectedRevision: data.revision,
      });
      invalidateTaskIndex();
    }

    const note: Note = existing ?? {
      path,
      name: target.name,
      folder: target.folder,
      format: "qingji",
    };
    setFolder(note.folder);
    await refresh(root, note.folder);
    await select(note, 0, "calendar");
  };

  const openOrCreateMeetingNote = async (
    event: RemoteEvent,
    dateKey: string,
  ) => {
    if (!root || statusRef.current !== "已保存" || writePending.current) return;
    const mapKey = `qingji.calendar-event-notes.v1:${root}`;
    const existingPath = calendarEventNotes[event.uid];
    if (existingPath) {
      const found = notes.find((n) => n.path === existingPath);
      if (found) {
        await select(found, 0, "calendar");
        return;
      }
    }

    try {
      await invoke("create_directory", {
        root,
        folder: "",
        name: MEETING_NOTES_FOLDER,
      });
    } catch {
      // Directory may already exist
    }

    const safeTitle = (event.title || "会议笔记")
      .replace(/[\\/:*?"<>|]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const noteName = `${dateKey} ${safeTitle || "会议笔记"}`;
    const path = `${MEETING_NOTES_FOLDER}/${noteName}.qn`;

    let data: Data;
    let newlyCreated = false;
    try {
      data = await invoke<Data>("read_note", { root, path });
    } catch {
      await invoke<string>("create_note", {
        root,
        folder: MEETING_NOTES_FOLDER,
        name: noteName,
        format: "qingji",
      });
      data = await invoke<Data>("read_note", { root, path });
      newlyCreated = true;
    }

    if (newlyCreated) {
      const startStr = event.start || "";
      const endStr = event.end || "";
      const timeRange = startStr.includes("T")
        ? endStr.includes("T")
          ? `${startStr.slice(11, 16)} - ${endStr.slice(11, 16)}`
          : startStr.slice(11, 16)
        : "全天";
      const content = encodeDocument(
        buildMeetingNoteTemplateDoc({
          title: event.title || "会议笔记",
          dateKey,
          timeRange,
          location: event.location || undefined,
          description: event.description || undefined,
        }),
      );
      await invoke<string>("save_note", {
        root,
        path,
        content,
        expectedRevision: data.revision,
      });
    }

    const nextMap = { ...calendarEventNotes, [event.uid]: path };
    setCalendarEventNotes(nextMap);
    try {
      localStorage.setItem(mapKey, JSON.stringify(nextMap));
    } catch {
      // Ignore storage errors
    }

    const note: Note = {
      path,
      name: noteName,
      folder: MEETING_NOTES_FOLDER,
      format: "qingji",
    };
    setFolder(MEETING_NOTES_FOLDER);
    await refresh(root, MEETING_NOTES_FOLDER);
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

  // 日历里的「汇总日报」：把当天的闪念与产出并进当天日记小节，只追加不改写
  const generateDailyReport = async (
    dateKey: string,
    blocks: DailyReportBlock[],
  ) => {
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
        { report: blocks },
      );
    } catch (e) {
      setError(errorText(e));
    }
  };
  const nativeMenuHandlerRef = useRef<(id: string) => void>(() => {});
  nativeMenuHandlerRef.current = (id: string) => {
    switch (id) {
      case "file:new-note":
        if (root && android === false && statusRef.current === "已保存" && !busy) {
          selectionRequest.current++;
          setCreateTargetFolder(folder);
          setCreationError("");
          setNewName("");
          setNewNoteKind(isDialogPath(folder) ? "qa" : "normal");
          setCreating(true);
        }
        break;
      case "file:new-qa":
        if (root && android === false && statusRef.current === "已保存" && !busy) {
          openCreateDialog(folder, "qa");
        }
        break;
      case "file:qa-dropbox":
        if (root && android === false) {
          setQaDropboxOpen(true);
        }
        break;
      case "file:new-folder":
        if (root && statusRef.current === "已保存" && !busy) {
          selectionRequest.current++;
          setCreationError("");
          setNewName("");
          setCreateFolderTarget(folderRef.current || "");
          setCreatingFolder(true);
        }
        break;
      case "file:open-folder":
        void pickRoot();
        break;
      case "file:quick-open":
      case "edit:global-search":
        if (root) setSearchOpen(true);
        break;
      case "file:reveal-in-finder":
        if (root && android === false) {
          void invoke("reveal_in_finder", {
            root,
            path: selected?.path || "",
          }).catch((e) => setError(errorText(e)));
        }
        break;
      case "file:refresh":
        if (root && !busy) void refresh(root, folder);
        break;
      case "file:save":
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "s",
            metaKey: true,
            bubbles: true,
          }),
        );
        break;
      case "file:rename":
        if (selected && android === false) {
          selectionRequest.current++;
          setFolderError("");
          setNewName(selected.name);
          setRenamingNote(selected);
        }
        break;
      case "file:trash":
        if (selected && android === false) {
          selectionRequest.current++;
          setFolderError("");
          setTrashingNote(selected);
        }
        break;
      case "file:close-tab": {
        const activeTab = unifiedTabs.find(
          (t) =>
            (t.kind === "note" && selected && t.note.path === selected.path) ||
            (t.kind === "folder" && viewMode === "directory" && t.folder === folder),
        );
        if (activeTab) closeUnifiedTab(activeTab);
        break;
      }
      case "file:close-all-tabs":
        closeAllTabs();
        break;
      case "file:export-markdown":
        openModuleTab("settings");
        break;
      case "file:print":
        window.print();
        break;
      case "view:toggle-sidebar":
        setSidebarCollapsed((v) => !v);
        break;
      case "view:toggle-outline":
        if (outlinePlacement === "column") {
          persistOutlineColumnOpen(!outlineColumnOpen);
        } else {
          setSidebarMode((m) => (m === "doc" ? "files" : "doc"));
        }
        break;
      case "view:home":
        setSidebarTab("files");
        setViewMode("home");
        break;
      case "view:files":
        setSidebarTab("files");
        setSidebarMode("files");
        break;
      case "view:suiji":
        openModuleTab("suiji");
        break;
      case "view:tasks":
        openModuleTab("tasks");
        break;
      case "view:calendar":
        openModuleTab("calendar");
        break;
      case "theme:qnote-pure":
      case "theme:qnote-iris":
      case "theme:qnote-sage":
      case "theme:qnote-rose":
      case "theme:qnote-dark":
        handleAppThemeChange(id.slice("theme:".length) as AppThemeId);
        break;
      default:
        break;
    }
  };
  // 原生菜单事件监听（设置 + 全部中文菜单栏动作）
  useEffect(() => {
    if (android !== false) return;
    let disposed = false;
    let unlistenSettings: (() => void) | undefined;
    let unlistenMenu: (() => void) | undefined;
    void listen("qingji-open-settings", () => openModuleTab("settings"))
      .then((un) => {
        if (disposed) un();
        else unlistenSettings = un;
      })
      .catch(() => {});
    void listen<string>("qingji-menu", (ev) => {
      if (typeof ev.payload === "string") {
        nativeMenuHandlerRef.current(ev.payload);
      }
    })
      .then((un) => {
        if (disposed) un();
        else unlistenMenu = un;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlistenSettings?.();
      unlistenMenu?.();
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

      // ⌘⇧Q：随时打开/关闭问答投递箱
      if (metaShift && k === "q") {
        if (root && android === false) {
          event.preventDefault();
          setQaDropboxOpen((v) => !v);
        }
        return;
      }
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
          setCreateFolderTarget(folderRef.current || "");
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
          setSidebarTab("files");
          setViewMode(root ? "home" : "note");
        } else if (viewMode === "directory" && folder) {
          event.preventDefault();
          closeFolderTab(folder);
        }
      } else if (k === "n" && root && android === false && canAct) {
        event.preventDefault();
        // 问答投递箱打开时，⌘N 直接聚焦提问框继续录下一条
        if (qaDropboxOpen) {
          const qInput = document.querySelector<HTMLTextAreaElement>(
            ".qj-dropbox-modal textarea",
          );
          qInput?.focus();
          return;
        }
        // 新建跟随当前模块：任务里建任务、闪念里记闪念、问答/对话区建问答、其余新建笔记
        if (viewMode === "tasks") {
          setTaskComposerSignal((value) => value + 1);
          return;
        }
        if (viewMode === "suiji") {
          setSuijiComposerSignal((prev) => ({
            seq: (prev?.seq || 0) + 1,
            openTags: false,
          }));
          return;
        }
        if (
          viewMode === "recite" ||
          isDialogPath(folder) ||
          (viewMode === "note" && selected && isDialogPath(selected.path))
        ) {
          const targetQaFolder = isDialogPath(folder)
            ? folder
            : selected && isDialogPath(selected.path)
              ? selected.folder
              : DIALOG_FOLDER_NAME;
          openCreateDialog(targetQaFolder, "qa");
          return;
        }
        openCreateDialog(folder, "normal");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    root,
    android,
    busy,
    selected,
    folder,
    rightPaneNote,
    viewMode,
    searchOpen,
    qaDropboxOpen,
  ]);
  useEffect(() => {
    if (isTauri())
      void invoke<string>("platform")
        .then((p) => {
          setPlatformKind(p);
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
  // 让悬浮窗知道主窗口此刻是不是正停在同一篇笔记上（决定「收回」时直接关还是跳转）
  useEffect(() => {
    if (android !== false) return;
    try {
      if (viewMode === "note" && root && selected) {
        localStorage.setItem(
          "qingji.main-current-note",
          `${root}::${selected.path}`,
        );
      } else {
        localStorage.removeItem("qingji.main-current-note");
      }
    } catch {
      /* ignore */
    }
  }, [root, selected, android, viewMode]);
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
    async (path: string, dir: string, options?: { force?: boolean }) => {
      if (!path || !dir || !isTauri() || android === null) return;
      try {
        const listing = await listDirectory(
          android === true,
          path,
          dir,
          options,
        );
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
      if (root) {
        void loadFolderChildren(root, dir, { force: true });
        setLibraryRefreshTick((v) => v + 1);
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
      bodyTextCache.current.clear();
      invalidateTaskIndex(root);
      invalidateLibraryCache(path);
      setSearchVersion((version) => version + 1);
      setLibraryRefreshTick((v) => v + 1);
      try {
        const listing = await listDirectory(android === true, path, "", {
          force: true,
        });
        if (request !== listingRequest.current) return;
        setNotes(listing.notes);
        seedRecentFilesFromNotes(path, listing.notes);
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
                const sub = await listDirectory(android === true, path, d, {
                  force: true,
                });
                return [
                  d,
                  { folders: sub.folders, notes: sub.notes } as const,
                ] as const;
              } catch {
                return [d, null] as const;
              }
            }),
          );
          if (request !== listingRequest.current) return;
          setFolderChildren((prev) => {
            const next = { ...prev };
            for (const [d, val] of entries) {
              if (val) {
                next[d] = { folders: val.folders, notes: val.notes };
              } else {
                delete next[d];
              }
            }
            return next;
          });
        }
      } catch (e) {
        if (request === listingRequest.current) setError(errorText(e));
      }
    },
    [android, root],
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
        async () => {
          await pendingNoteIo(noteIoKey(root, note.path)).catch(() => {});
          return readNote(android === true, root, note.path);
        },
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
  // ===== 文件树拖拽移动 =====
  const treeDragEnabled = status === "已保存" && !busy && !treeMoving;

  const clearTreeDrag = useCallback(() => {
    treeDragRef.current = null;
    treeDropRef.current = null;
    setTreeDrag(null);
    setTreeDrop(null);
    setTreeDragPos(null);
    document.body.classList.remove("qj-tree-dragging");
    if (treeExpandTimerRef.current) {
      window.clearTimeout(treeExpandTimerRef.current);
      treeExpandTimerRef.current = undefined;
    }
  }, []);

  /** 目录页「移动到…」：单篇 / 单文件夹 / 批量共用一个入口 */
  const confirmMove = useCallback(
    async (targetFolder: string) => {
      if (!root || !moveDialog || moveBusy) return;
      const entries =
        moveDialog.kind === "note"
          ? [{ path: moveDialog.note.path }]
          : moveDialog.kind === "folder"
            ? [{ path: moveDialog.path }]
            : moveDialog.paths.map((p) => ({ path: p }));
      setMoveBusy(true);
      setMoveError("");
      const failed: string[] = [];
      let moved = 0;
      try {
        for (const entry of entries) {
          try {
            const newPath = await invoke<string>("move_entry", {
              root,
              path: entry.path,
              targetFolder,
            });
            remapClipTargetPath(root, entry.path, newPath);
            // 打开中的笔记跟着搬家，否则下次保存会写回旧位置
            if (selected && selected.path === entry.path) {
              await select({
                ...selected,
                path: newPath,
                folder: newPath.split("/").slice(0, -1).join("/"),
              });
            }
            moved += 1;
          } catch (e) {
            // 目标已有同名条目时后端会报错：跳过这一项，不影响其它项
            failed.push(
              `${entry.path.split("/").pop() || entry.path}：${errorText(e)}`,
            );
          }
        }
        await refresh(root, folder);
        if (targetFolder) void loadFolderChildren(root, targetFolder);
        if (failed.length === 0) {
          setMoveDialog(null);
        } else if (moved === 0) {
          setMoveError(`移动失败：${failed[0]}`);
        } else {
          setMoveError(
            `已移动 ${moved} 项，${failed.length} 项未移动：${failed.join("；")}`,
          );
        }
      } finally {
        setMoveBusy(false);
      }
    },
    [
      root,
      moveDialog,
      moveBusy,
      selected,
      select,
      folder,
      refresh,
      loadFolderChildren,
    ],
  );

  /** 目录页批量导出选中笔记到库外文件夹 */
  const exportSelectedNotes = useCallback(
    async (targets: Note[]) => {
      if (!root || android !== false || targets.length === 0) return;
      const destination = await openDialog({
        directory: true,
        multiple: false,
      });
      if (typeof destination !== "string") return;
      const libraryRoot = root.replace(/\/+$/, "");
      if (
        destination === libraryRoot ||
        destination.startsWith(`${libraryRoot}/`)
      ) {
        setExportMessage("请选择笔记库以外的文件夹，避免导出文件混进笔记库。");
        return;
      }
      setExporting(true);
      setExportMessage(`正在导出 ${targets.length} 篇…`);
      try {
        const result = await exportLibraryAsMarkdown(
          root,
          destination,
          targets,
          (done, total, name) =>
            setExportMessage(`正在导出 ${done}/${total}：${name}`),
        );
        setExportMessage(
          `已导出 ${result.written} 篇到 ${destination}${
            result.skipped > 0 ? `，跳过 ${result.skipped} 篇同名文件` : ""
          }${result.failed > 0 ? `，${result.failed} 篇失败` : ""}`,
        );
      } catch (e) {
        setExportMessage(`导出失败：${errorText(e)}`);
      } finally {
        setExporting(false);
      }
    },
    [root, android],
  );

  const canDropTreeItem = useCallback(
    (
      drag: { kind: "folder" | "note"; path: string },
      targetFolder: string,
    ): boolean => {
      const lastSlash = drag.path.lastIndexOf("/");
      const currentParent = lastSlash >= 0 ? drag.path.slice(0, lastSlash) : "";
      if (targetFolder === currentParent) return false;
      if (
        drag.kind === "folder" &&
        (targetFolder === drag.path ||
          targetFolder.startsWith(`${drag.path}/`))
      ) {
        return false;
      }
      return true;
    },
    [],
  );

  // 悬停在文件夹上 0.65 秒自动展开，方便继续往更深处拖
  const scheduleTreeAutoExpand = useCallback(
    (folderPath: string) => {
      if (treeExpandTimerRef.current) {
        window.clearTimeout(treeExpandTimerRef.current);
        treeExpandTimerRef.current = undefined;
      }
      if (expandedFoldersRef.current[folderPath]) return;
      treeExpandTimerRef.current = window.setTimeout(() => {
        treeExpandTimerRef.current = undefined;
        const nextMap = {
          ...expandedFoldersRef.current,
          [folderPath]: true,
        };
        expandedFoldersRef.current = nextMap;
        setExpandedFolders(nextMap);
        if (root) void loadFolderChildren(root, folderPath);
      }, 650);
    },
    [root, loadFolderChildren],
  );

  const moveTreeEntry = useCallback(
    async (targetFolder: string) => {
      const drag = treeDragRef.current;
      clearTreeDrag();
      if (!drag || !root) return;
      // 不能拖进自己或自己的子目录
      if (
        drag.kind === "folder" &&
        (targetFolder === drag.path ||
          targetFolder.startsWith(`${drag.path}/`))
      ) {
        return;
      }
      setTreeMoving(true);
      try {
        const newPath = await invoke<string>("move_entry", {
          root,
          path: drag.path,
          targetFolder,
        });
        remapClipTargetPath(root, drag.path, newPath);
        // 打开中的笔记跟着搬家，避免保存时又写回旧位置
        if (
          selected &&
          (selected.path === drag.path ||
            selected.path.startsWith(`${drag.path}/`))
        ) {
          const suffix = selected.path.slice(drag.path.length);
          const nextPath = `${newPath}${suffix}`;
          await select({
            ...selected,
            path: nextPath,
            folder: nextPath.split("/").slice(0, -1).join("/"),
          });
        }
        // 当前浏览的文件夹跟着搬家
        const nextFolder =
          folder &&
          (folder === drag.path || folder.startsWith(`${drag.path}/`))
            ? `${newPath}${folder.slice(drag.path.length)}`
            : folder;
        if (nextFolder !== folder) setFolder(nextFolder);
        // 展开目标文件夹，让搬过去的条目一眼可见
        if (targetFolder) {
          const nextMap = {
            ...expandedFoldersRef.current,
            [targetFolder]: true,
          };
          expandedFoldersRef.current = nextMap;
          setExpandedFolders(nextMap);
          if (root) void loadFolderChildren(root, targetFolder);
        }
        await refresh(root, nextFolder);
        setTreeMovedPath(newPath);
        window.setTimeout(
          () =>
            setTreeMovedPath((prev) => (prev === newPath ? null : prev)),
          1400,
        );
      } catch (error) {
        setError(errorText(error));
      } finally {
        setTreeMoving(false);
      }
    },
    [
      clearTreeDrag,
      root,
      selected,
      select,
      folder,
      setFolder,
      refresh,
      loadFolderChildren,
      setError,
    ],
  );

  const beginTreePointerDrag = useCallback(
    (
      event: React.PointerEvent<HTMLElement>,
      kind: "folder" | "note",
      path: string,
      label: string,
    ) => {
      if (!treeDragEnabled || android !== false || event.button !== 0) return;
      const startX = event.clientX;
      const startY = event.clientY;
      let active = false;
      const payload = { kind, path, label };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
      };

      const onMove = (ev: PointerEvent) => {
        if (!active) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
          active = true;
          treeDragRef.current = payload;
          setTreeDrag(payload);
          document.body.classList.add("qj-tree-dragging");
        }
        setTreeDragPos({ x: ev.clientX, y: ev.clientY });

        const hit = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest<HTMLElement>("[data-tree-drop-folder]");
        if (!hit) {
          if (treeDropRef.current) {
            treeDropRef.current = null;
            setTreeDrop(null);
          }
          return;
        }
        const targetFolder = hit.getAttribute("data-tree-drop-folder") ?? "";
        const targetKey = hit.getAttribute("data-tree-drop-key") ?? "";
        const targetLabel =
          hit.getAttribute("data-tree-drop-label") || "根目录";
        if (!canDropTreeItem(payload, targetFolder)) {
          if (treeDropRef.current) {
            treeDropRef.current = null;
            setTreeDrop(null);
          }
          return;
        }
        if (treeDropRef.current?.key !== targetKey) {
          const nextDrop = {
            key: targetKey,
            folder: targetFolder,
            label: targetLabel,
          };
          treeDropRef.current = nextDrop;
          setTreeDrop(nextDrop);
          if (targetFolder) scheduleTreeAutoExpand(targetFolder);
        }
      };

      const finish = (shouldDrop: boolean) => {
        cleanup();
        if (active) {
          suppressTreeClickRef.current = true;
          window.setTimeout(() => {
            suppressTreeClickRef.current = false;
          }, 0);
        }
        const target = shouldDrop ? treeDropRef.current : null;
        if (target) {
          void moveTreeEntry(target.folder);
        } else if (active) {
          clearTreeDrag();
        }
      };

      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") finish(false);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
    },
    [
      treeDragEnabled,
      android,
      canDropTreeItem,
      scheduleTreeAutoExpand,
      moveTreeEntry,
      clearTreeDrag,
    ],
  );

  const focusModeRef = useRef(false);
  focusModeRef.current = writingMode || presentationMode;

  // 打开/聚焦一个模块视图；在笔记里切走前记录滚动位置
  const openModuleTab = (id: ModuleTabId): boolean => {
    if (statusRef.current !== "已保存" || busyRef.current) return false;
    if (selected && viewModeRef.current === "note") {
      noteScrollRef.current[selected.path] =
        documentScrollRef.current?.scrollTop || 0;
    }
    selectionRequest.current++;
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
    appendTabOrder(`folder:${target}`);
    setOpenFolderTabs((prev) => {
      if (prev.includes(target)) return prev;
      const pinned = prev.filter((f) => isTabPinned(`folder:${f}`));
      const unpinned = prev.filter((f) => !isTabPinned(`folder:${f}`));
      const maxUnpinned = Math.max(3, 9 - pinned.length);
      return [...pinned, ...unpinned.slice(-(maxUnpinned - 1)), target];
    });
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
    setPageReturnStack([]);
    void select(tab.note, noteScrollRef.current[tab.note.path] ?? 0);
  };

  const closeFolderTab = (path: string) => {
    if (statusRef.current !== "已保存" || busy) return;
    if (isTabPinned(`folder:${path}`)) return;
    const current = openFolderTabsRef.current;
    if (!current.includes(path)) return;
    const before = unifiedTabsRef.current;
    const index = before.findIndex(
      (t) => t.kind === "folder" && t.folder === path,
    );
    setOpenFolderTabs(current.filter((f) => f !== path));
    setTabOrder((prev) => prev.filter((k) => k !== `folder:${path}`));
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
  // 左右滑动 / 快捷键在已打开的内容标签间循环
  const swipeSwitchingRef = useRef(false);
  switchTabRef.current = (offset: number) => {
    const tabs = unifiedTabsRef.current;
    if (tabs.length < 2) return;
    if (swipeSwitchingRef.current) return;
    const index = tabs.findIndex((t) => {
      if (t.kind === "folder")
        return (
          viewModeRef.current === "directory" && folderRef.current === t.folder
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
    // 刚输入完还在自动保存时，最长等 3 秒让保存完成再切换
    const deadline = performance.now() + 3000;
    let notified = false;
    const attempt = () => {
      if (statusRef.current === "已保存" && !busyRef.current) {
        if (target.kind === "folder") {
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
        if (!notified) {
          notified = true;
          setSwipeNotice("保存中，请稍候再切换…");
          window.setTimeout(() => setSwipeNotice(""), 2400);
        }
        return;
      }
      window.setTimeout(attempt, 80);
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
    if (isTabPinned(`note:${path}`)) return;
    const current = openTabsRef.current;
    const idx = current.findIndex((t) => t.path === path);
    if (idx < 0) return;
    rememberClosedTabs([current[idx]]);
    const nextTabs = current.filter((t) => t.path !== path);
    setOpenTabs(nextTabs);
    setTabOrder((prev) => prev.filter((k) => k !== `note:${path}`));
    if (viewModeRef.current === "note" && selected?.path === path) {
      if (nextTabs.length > 0) {
        const nextTarget =
          nextTabs[Math.min(idx >= 0 ? idx : 0, nextTabs.length - 1)];
        setPendingHeading(undefined);
        setSidebarTab("files");
        void select(nextTarget);
      } else {
        const remainingFolders = openFolderTabsRef.current;
        if (remainingFolders.length > 0) {
          openFolderTab(remainingFolders[remainingFolders.length - 1]);
          return;
        }
        setSelected(null);
        setData(null);
        setDetailOrigin(null);
        setViewMode(root ? "home" : "note");
      }
    }
  };
  const closeUnifiedTab = (tab: UnifiedTab) => {
    if (tab.kind === "folder") {
      closeFolderTab(tab.folder);
      return;
    }
    closeTab(tab.note.path);
  };
  // 关闭除目标标签和已钉住标签外的所有内容标签（文件 / 文件夹）
  const closeOtherTabs = (target: UnifiedTab) => {
    if (statusRef.current !== "已保存" || busy) return;
    const keepFolders = openFolderTabsRef.current.filter(
      (f) =>
        (target.kind === "folder" && f === target.folder) ||
        isTabPinned(`folder:${f}`),
    );
    const keepNotes = openTabsRef.current.filter(
      (tab) =>
        (target.kind === "note" && tab.path === target.note.path) ||
        isTabPinned(`note:${tab.path}`),
    );
    const keepNotePaths = new Set(keepNotes.map((t) => t.path));
    rememberClosedTabs(
      openTabsRef.current.filter((tab) => !keepNotePaths.has(tab.path)),
    );
    const keepKeys = new Set([
      ...keepFolders.map((f) => `folder:${f}`),
      ...keepNotes.map((t) => `note:${t.path}`),
    ]);
    setOpenFolderTabs(keepFolders);
    setOpenTabs(keepNotes);
    setTabOrder((prev) => prev.filter((k) => keepKeys.has(k)));
    setRightPaneNote(null);
    if (target.kind === "note") {
      setPendingHeading(undefined);
      setSidebarTab("files");
      void select(target.note, noteScrollRef.current[target.note.path] ?? 0);
      return;
    }
    activateUnified(target);
  };
  const closeAllTabs = () => {
    if (statusRef.current !== "已保存" || busy) return;
    const pinnedFolders = openFolderTabsRef.current.filter((f) =>
      isTabPinned(`folder:${f}`),
    );
    const pinnedNotes = openTabsRef.current.filter((t) =>
      isTabPinned(`note:${t.path}`),
    );
    const pinnedNotePaths = new Set(pinnedNotes.map((t) => t.path));
    rememberClosedTabs(
      openTabsRef.current.filter((t) => !pinnedNotePaths.has(t.path)),
    );
    const keepKeys = new Set([
      ...pinnedFolders.map((f) => `folder:${f}`),
      ...pinnedNotes.map((t) => `note:${t.path}`),
    ]);
    setOpenTabs(pinnedNotes);
    setOpenFolderTabs(pinnedFolders);
    setTabOrder((prev) => prev.filter((k) => keepKeys.has(k)));
    setRightPaneNote(null);
    if (pinnedNotes.length > 0) {
      setPendingHeading(undefined);
      setSidebarTab("files");
      void select(pinnedNotes[0], noteScrollRef.current[pinnedNotes[0].path] ?? 0);
      return;
    }
    if (pinnedFolders.length > 0) {
      openFolderTab(pinnedFolders[0]);
      return;
    }
    setSelected(null);
    setData(null);
    setDetailOrigin(null);
    setPendingHeading(undefined);
    setViewMode(root ? "home" : "note");
  };
  const reload = async () => {
    if (!selected) return false;
    try {
      await pendingNoteIo(noteIoKey(root, selected.path)).catch(() => {});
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
    if (pageReturnStack.length === 0 && docBridge) {
      setAnchorSnapshot({
        path: selected.path,
        name: selected.name,
        folder: selected.folder,
        outline: docBridge.outline,
        subpages: docBridge.subpages,
      });
    }
    if (await select(target)) {
      setPageReturnStack((previous) => {
        // 如果目标页已在返回栈中，直接截断到该层，避免循环跳转导致面包屑无限重复
        const existingTargetIdx = previous.findIndex(
          (item) => item.note.path === target.path,
        );
        if (existingTargetIdx >= 0) {
          return previous.slice(0, existingTargetIdx);
        }
        // 避免重复压入当前页
        const deduped = previous.filter(
          (item) => item.note.path !== selected.path,
        );
        return [...deduped.slice(-49), { note: selected, scrollTop }];
      });
      setQuery("");
      setFolder(target.folder);
    }
  };
  const openSubpageFromOutline = async (
    filename: string,
    headingTitle?: string,
  ) => {
    if (!selected || !anchorNote) return;
    if (status !== "已保存" || busy) {
      setError("请先完成当前笔记的保存，再切换页面。");
      return;
    }
    const target = resolveNoteLink(anchorNote.folder, filename);
    if (!target) {
      setError("无法打开此子页面，请检查路径。");
      return;
    }
    if (target.path === selected.path) {
      if (headingTitle) setPendingHeading(headingTitle);
      return;
    }
    const scrollTop = documentScrollRef.current?.scrollTop || 0;
    if (isViewingRoot && docBridge) {
      setAnchorSnapshot({
        path: selected.path,
        name: selected.name,
        folder: selected.folder,
        outline: docBridge.outline,
        subpages: docBridge.subpages,
      });
    }
    setPendingHeading(headingTitle);
    if (await select(target)) {
      setPageReturnStack((previous) =>
        previous.length > 0
          ? [previous[0]]
          : [{ note: anchorNote, scrollTop }],
      );
      setQuery("");
      setFolder(target.folder);
    }
  };
  const openSubpageInRight = async (filename: string) => {
    const baseFolder = anchorNote?.folder ?? selected?.folder;
    if (baseFolder === undefined) return;
    const target = resolveNoteLink(baseFolder, filename);
    if (!target) {
      setError("无法在右侧打开此子页面，请检查路径。");
      return;
    }
    await openInRightPane(target);
  };
  const returnToRootFromOutline = async (headingTitle?: string) => {
    if (pageReturnStack.length === 0 || statusRef.current !== "已保存" || busy)
      return;
    setPendingHeading(headingTitle);
    await returnToPageIndex(0);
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
  const returnToPageIndex = async (targetIndex: number) => {
    const target = pageReturnStack[targetIndex];
    if (!target || statusRef.current !== "已保存" || busy) return;
    if (await select(target.note, target.scrollTop)) {
      setPageReturnStack((stack) => stack.slice(0, targetIndex));
      setQuery("");
      setFolder(target.note.folder);
    }
  };
  const createFolder = async () => {
    const name = newName.trim();
    if (!name || writePending.current || statusRef.current !== "已保存") return;
    writePending.current = true;
    setBusy(true);
    try {
      await invoke("create_directory", {
        root,
        folder: createFolderTarget,
        name,
      });
      await refresh(root, createFolderTarget);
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
      remapClipTargetPath(root, renamingFolder, newPath);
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
      setFolderError(
        `请先切换到此文件夹以外的笔记，再${trashCopy().menu}。`,
      );
      return;
    }
    writePending.current = true;
    setBusy(true);
    setFolderError("");
    try {
      await invoke("trash_folder", { root, path: trashingFolder });
      // 文件夹里的笔记也要传播删除：同时从同步清单与当前笔记列表收集该目录下的路径
      {
        const folderPrefix = `${trashingFolder.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
        const folderClean = folderPrefix.slice(0, -1);
        const candidates = new Set<string>();
        for (const p of Object.keys(loadSyncManifest(root))) {
          if (p === folderClean || p.startsWith(folderPrefix)) {
            candidates.add(p);
          }
        }
        for (const n of notes) {
          if (n.path === folderClean || n.path.startsWith(folderPrefix)) {
            candidates.add(n.path);
          }
        }
        recordDeletedNotes(root, Array.from(candidates));
      }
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
      const trashedAssets = await invoke<string[]>("trash_note", {
        root,
        path: trashingNote.path,
        expectedRevision: latest.revision,
      });
      recordDeletedNotes(
        root,
        Array.isArray(trashedAssets)
          ? [trashingNote.path, ...trashedAssets]
          : [trashingNote.path],
      );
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
      remapClipTargetPath(root, target.path, nextPath);
      const filename = nextPath.split("/").pop() || nextPath;
      const nextName = noteNameFromFilename(filename);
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
  // 普通文件夹也允许建对话笔记：只决定「建什么」，不再按文件夹类型限制
  const openCreateDialog = (targetFolder: string, kind: "normal" | "qa") => {
    const effectiveKind = isDialogPath(targetFolder) ? "qa" : kind;
    selectionRequest.current++;
    setCreateTargetFolder(targetFolder);
    setCreationError("");
    setNewName("");
    setNewNoteKind(effectiveKind);
    setCreating(true);
  };

  const create = async () => {
    const name = newName.trim();
    if (!name || writePending.current || statusRef.current !== "已保存") return;
    selectionRequest.current++;
    writePending.current = true;
    setBusy(true);
    let created = false;
    try {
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
        format: "qingji",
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
        format: "qingji",
      };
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
          format: "qingji",
        });
        const qnContent = encodeMarkdownAsQNoteDocument(
          `# ${title}\n\n${entry.content}\n`,
        );
        const created = await invoke<Data>("read_note", { root, path });
        await invoke<string>("save_note", {
          root,
          path,
          content: qnContent,
          expectedRevision: created.revision,
        });
        await refresh(root, folder);
        const updated = await invoke<Data>("read_note", { root, path });
        const nextNote: Note = {
          path,
          name: title,
          folder,
          format: "qingji",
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
    const indentPx = 8 + depth * 14;
    const rawFolders = folderList.filter(
      (f) =>
        (showSuijiInFiles || !isSuijiPath(f)) &&
        (showDailyNotesInFiles || !isDailyNotesPath(f)),
    );
    const visibleFolders = [...rawFolders].sort((a, b) => {
      // 专属「问答」目录（物理路径 对话/）默认固定在文件树最顶部
      if (depth === 0) {
        if (a === DIALOG_FOLDER_NAME && b !== DIALOG_FOLDER_NAME) return -1;
        if (b === DIALOG_FOLDER_NAME && a !== DIALOG_FOLDER_NAME) return 1;
      }
      const pinA = pinnedTreeKeys.indexOf(`folder:${a}`);
      const pinB = pinnedTreeKeys.indexOf(`folder:${b}`);
      if (pinA !== -1 || pinB !== -1) {
        if (pinA === -1) return 1;
        if (pinB === -1) return -1;
        return pinA - pinB;
      }
      return fileSortMode === "name-desc"
        ? b.localeCompare(a, "zh-CN")
        : a.localeCompare(b, "zh-CN");
    });
    const rawNotes = noteList.filter(
      (n) =>
        (showSuijiInFiles || !isSuijiPath(n.path)) &&
        (showDailyNotesInFiles || !isDailyNotesPath(n.path)),
    );
    const visibleNotes = [...rawNotes].sort((a, b) => {
      const pinA = pinnedTreeKeys.indexOf(`note:${a.path}`);
      const pinB = pinnedTreeKeys.indexOf(`note:${b.path}`);
      if (pinA !== -1 || pinB !== -1) {
        if (pinA === -1) return 1;
        if (pinB === -1) return -1;
        return pinA - pinB;
      }
      if (fileSortMode === "name-desc") return b.name.localeCompare(a.name, "zh-CN");
      if (fileSortMode === "mtime-desc") return (b.modifiedMs ?? 0) - (a.modifiedMs ?? 0);
      if (fileSortMode === "mtime-asc") return (a.modifiedMs ?? 0) - (b.modifiedMs ?? 0);
      return a.name.localeCompare(b.name, "zh-CN");
    });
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
          const visibleChildFolders = childFolders.filter(
            (cf) =>
              (showSuijiInFiles || !isSuijiPath(cf)) &&
              (showDailyNotesInFiles || !isDailyNotesPath(cf)),
          );
          const visibleChildNotes = childNotes.filter(
            (n) =>
              (showSuijiInFiles || !isSuijiPath(n.path)) &&
              (showDailyNotesInFiles || !isDailyNotesPath(n.path)),
          );
          // 空文件夹不显示展开箭头，也不显示「空文件夹」占位
          const isEmptyFolder =
            Boolean(childData) &&
            visibleChildFolders.length === 0 &&
            visibleChildNotes.length === 0;
          const name = f === DIALOG_FOLDER_NAME ? "问答" : f.split("/").pop() || f;
          const isPinnedFolder = pinnedTreeKeys.includes(`folder:${f}`);
          const isActiveFolder =
            folder === f && !selected && viewMode === "directory";
          return (
            <React.Fragment key={f}>
              <div className={"folder-row" + (isPinnedFolder ? " is-pinned" : "")}>
                <button
                  type="button"
                  className={
                    "note tree-folder-btn " +
                    (isActiveFolder ? "active " : "") +
                    (isPinnedFolder ? "is-pinned " : "") +
                    (treeDrag?.kind === "folder" && treeDrag.path === f
                      ? "is-dragging "
                      : "") +
                    (treeDrop?.key === `folder:${f}` ? "is-drop-target " : "") +
                    (treeMovedPath === f ? "is-just-moved " : "")
                  }
                  data-hover-full={name}
                  data-tree-drop-folder={f}
                  data-tree-drop-key={`folder:${f}`}
                  data-tree-drop-label={name}
                  style={{ paddingLeft: indentPx }}
                  onPointerDown={(e) =>
                    beginTreePointerDrag(e, "folder", f, name)
                  }
                  aria-expanded={isEmptyFolder ? undefined : isOpen}
                  disabled={status !== "已保存" || busy}
                  onClick={() => {
                    if (suppressTreeClickRef.current) return;
                    toggleFolderExpand(f);
                  }}
                  onContextMenu={(e) => {
                    if (android !== false || status !== "已保存" || busy)
                      return;
                    e.preventDefault();
                    setNoteContextMenu(null);
                    setFolderContextMenu({
                      folder: f,
                      x: e.clientX,
                      y: e.clientY,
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
                    <MessageCircleQuestion size={15} className="tree-dialog-icon" />
                  ) : isOpen ? (
                    <FolderOpen size={15} />
                  ) : (
                    <Folder size={15} />
                  )}
                  <span className="tree-label">{name}</span>
                  {isPinnedFolder && (
                    <span
                      className="tree-pin-badge"
                      title="已置顶"
                      aria-label="已置顶"
                    >
                      <Pin size={11} fill="currentColor" />
                    </span>
                  )}
                  {visibleChildNotes.length > 0 && (
                    <span className="tree-count">
                      {visibleChildNotes.length}
                    </span>
                  )}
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
        {visibleNotes.map((n) => {
          const childRefs = subpageMap[n.path] || [];
          const hasSubpages = childRefs.length > 0;
          const isSubOpen = !!expandedSubpages[n.path];
          const renderSubpages = (
            parentNote: Note,
            refs: SubpageRef[],
            subDepth: number,
            ancestors: Note[],
            seenSub: Set<string>,
          ): React.ReactNode =>
            refs.map((ref) => {
              if (seenSub.has(ref.path)) return null;
              const nextSeen = new Set(seenSub);
              nextSeen.add(ref.path);
              const subParts = ref.path.split("/");
              const subFilename = subParts.pop() || ref.path;
              const subFolder = subParts.join("/");
              const subNote: Note = {
                path: ref.path,
                name: noteNameFromFilename(subFilename),
                folder: subFolder,
                format: subFilename.endsWith(".md") ? "md" : "qingji",
              };
              const grandChildren = subpageMap[ref.path] || [];
              const hasGrand = grandChildren.length > 0;
              const isGrandOpen = !!expandedSubpages[ref.path];
              const subPad = indentPx + (depth > 0 ? 14 : 0) + subDepth * 14;
              return (
                <React.Fragment key={`${parentNote.path}::${ref.path}`}>
                  <div className="tree-note-row tree-subpage-row">
                    {hasGrand && (
                      <button
                        type="button"
                        className={
                          "tree-leaf-btn" + (isGrandOpen ? " expanded" : "")
                        }
                        style={{ left: Math.max(2, subPad - 16) }}
                        title={isGrandOpen ? "收起子页面" : "展开子页面"}
                        aria-label={isGrandOpen ? "收起子页面" : "展开子页面"}
                        aria-expanded={isGrandOpen}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSubpageExpand(ref.path);
                        }}
                      >
                        <Leaf size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={
                        "note tree-note-btn tree-subpage-btn " +
                        (selected?.path === ref.path ? "active" : "")
                      }
                      style={{ paddingLeft: subPad }}
                      data-hover-full={ref.title || subNote.name}
                      disabled={status !== "已保存" || busy}
                      onClick={() => {
                        setPendingHeading(undefined);
                        void select(subNote).then((opened) => {
                          if (opened) {
                            setPageReturnStack(
                              ancestors.map((a) => ({ note: a, scrollTop: 0 })),
                            );
                          }
                        });
                      }}
                    >
                      <Leaf size={13} className="tree-subpage-icon" />
                      <span className="tree-label">
                        {ref.title || subNote.name}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="tree-note-right-open"
                      title="在右侧边栏打开"
                      aria-label={`在右侧边栏打开 ${ref.title || subNote.name}`}
                      onClick={() => void openInRightPane(subNote)}
                    >
                      <Columns2 size={13} />
                    </button>
                  </div>
                  {hasGrand &&
                    isGrandOpen &&
                    renderSubpages(
                      subNote,
                      grandChildren,
                      subDepth + 1,
                      [...ancestors, subNote],
                      nextSeen,
                    )}
                </React.Fragment>
              );
            });
          const isPinnedNote = pinnedTreeKeys.includes(`note:${n.path}`);
          return (
            <React.Fragment key={n.path}>
              <div className={"tree-note-row" + (isPinnedNote ? " is-pinned" : "")}>
                {hasSubpages && (
                  <button
                    type="button"
                    className={"tree-leaf-btn" + (isSubOpen ? " expanded" : "")}
                    style={{
                      left: Math.max(2, indentPx + (depth > 0 ? 14 : 0) - 16),
                    }}
                    title={
                      isSubOpen
                        ? `收起 ${childRefs.length} 个子页面`
                        : `展开 ${childRefs.length} 个子页面`
                    }
                    aria-label={isSubOpen ? "收起子页面" : "展开子页面"}
                    aria-expanded={isSubOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSubpageExpand(n.path);
                    }}
                  >
                    <Leaf size={12} />
                  </button>
                )}
                <button
                  type="button"
                  className={
                    "note tree-note-btn " +
                    (selected?.path === n.path ? "active " : "") +
                    (treeDrag?.kind === "note" && treeDrag.path === n.path
                      ? "is-dragging "
                      : "") +
                    (treeMovedPath === n.path ? "is-just-moved " : "")
                  }
                  style={{ paddingLeft: indentPx + (depth > 0 ? 14 : 0) }}
                  data-hover-full={n.name}
                  onPointerDown={(e) =>
                    beginTreePointerDrag(e, "note", n.path, n.name)
                  }
                  onClick={() => {
                    if (suppressTreeClickRef.current) return;
                    setPendingHeading(undefined);
                    if (n.folder !== folder) setFolder(n.folder);
                    void select(n).then((opened) => {
                      if (opened && selected?.path !== n.path)
                        setPageReturnStack([]);
                    });
                  }}
                  onContextMenu={(e) => {
                    if (android !== false || status !== "已保存" || busy)
                      return;
                    e.preventDefault();
                    setFolderContextMenu(null);
                    setNoteContextMenu({
                      note: n,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  disabled={status !== "已保存" || busy}
                >
                  {isSuijiPath(n.path) ? (
                    <Sparkles size={15} className="tree-suiji-icon" />
                  ) : isDialogPath(n.path) ? (
                    <MessageCircleQuestion
                      size={15}
                      strokeWidth={1.85}
                      className="tree-dialog-icon"
                    />
                  ) : isClipNotePath(root, n.path) ? (
                    <Scissors size={14} className="tree-clip-icon" />
                  ) : n.format === "html" ? (
                    <FileCode2 size={15} />
                  ) : (
                    <FileText size={15} />
                  )}
                  <span className="tree-label">{n.name}</span>
                  {isAttachmentNote(n) && (
                    <span className={`tree-format-badge is-${n.format}`}>
                      {n.format.toUpperCase()}
                    </span>
                  )}
                  {isPinnedNote && (
                    <span
                      className="tree-pin-badge"
                      title="已置顶"
                      aria-label="已置顶"
                    >
                      <Pin size={11} fill="currentColor" />
                    </span>
                  )}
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
              {hasSubpages &&
                isSubOpen &&
                renderSubpages(n, childRefs, 1, [n], new Set([n.path]))}
            </React.Fragment>
          );
        })}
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
  const showOutlineColumn =
    outlinePlacement === "column" &&
    outlineColumnOpen &&
    viewMode === "note" &&
    Boolean(selected && data && docBridge) &&
    !isFocusFullscreen &&
    !isOriginDetail;
  const returnToOrigin = () => {
    const origin = detailOrigin;
    if (!origin) return;
    setPendingHeading(undefined);
    openModuleTab(origin);
  };
  // 侧栏顶部导航是否收起（固定或设置关闭时不收起）
  const sidebarNavHidden = !pinnedSidebarNav && sidebarNavCollapsed;
  // 标签栏显示态：钉住常驻时在流内占位，取消钉住后不显示（悬停顶部边缘时浮层呼出）
  const tabsBarVisible = pinnedTabsBar || tabsBarPeek;
  const tabsBarAttached = pinnedTabsBar;
  const renderTabsBar = () => (
    <div
      className={
        "qj-tabs-bar" +
        (!pinnedTabsBar && tabsBarPeek ? " is-peek" : "")
      }
      role="tablist"
      aria-label="已打开内容切换"
      data-tauri-drag-region="deep"
      onDoubleClick={toggleZoomOnDoubleClick}
      onMouseEnter={!pinnedTabsBar ? revealTabsBar : undefined}
      onMouseLeave={!pinnedTabsBar ? hideTabsBarSoon : undefined}
    >
      {sidebarCollapsed && !isOriginDetail && pinnedTabsBar && (
        <SidebarExpandButton onClick={() => setSidebarCollapsed(false)} />
      )}
      {(() => {
        const pinnedItems = unifiedTabs.filter((item) =>
          pinnedTabKeys.includes(tabKey(item)),
        );
        const regularItems = unifiedTabs.filter(
          (item) => !pinnedTabKeys.includes(tabKey(item)),
        );
        const renderTabItem = (item: UnifiedTab, pinned: boolean) => {
          const key = tabKey(item);
          if (item.kind === "folder") {
            const path = item.folder;
            const isActive = viewMode === "directory" && folder === path;
            const label = path.split("/").filter(Boolean).pop() || path;
            return (
              <div
                key={key}
                className={
                  "qj-tab-item folder-tab" +
                  (isActive ? " active" : "") +
                  (pinned ? " is-pinned" : "")
                }
                onContextMenu={(event) => {
                  event.preventDefault();
                  setFolderContextMenu(null);
                  setNoteContextMenu(null);
                  setTabContextMenu({
                    tab: item,
                    x: event.clientX,
                    y: event.clientY,
                  });
                }}
              >
                {pinned && (
                  <button
                    type="button"
                    className="qj-tab-pin-badge is-leading"
                    title="已钉住（⌘W 不会关闭），点击取消钉住"
                    aria-label={`取消钉住标签 ${label}`}
                    onClick={() => togglePinTab(item)}
                  >
                    <Pin size={11} fill="currentColor" />
                  </button>
                )}
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className="qj-tab-btn"
                  data-hover-full={label}
                  disabled={status !== "已保存" || busy}
                  onClick={() => {
                    if (isActive) return;
                    activateUnified(item);
                  }}
                >
                  {!pinned && <Folder size={12} />}
                  <span className="qj-tab-label">{label}</span>
                </button>
                {!pinned && (
                  <button
                    type="button"
                    className="qj-tab-close"
                    title="关闭标签（⌘W）"
                    aria-label={`关闭标签 ${label}`}
                    onClick={() => closeFolderTab(path)}
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            );
          }
          const tab = item.note;
          const isActive = viewMode === "note" && selected?.path === tab.path;
          return (
            <div
              key={key}
              className={
                "qj-tab-item" +
                (isActive ? " active" : "") +
                (pinned ? " is-pinned" : "")
              }
              onContextMenu={(e) => {
                e.preventDefault();
                setFolderContextMenu(null);
                setNoteContextMenu(null);
                setTabContextMenu({
                  tab: item,
                  x: e.clientX,
                  y: e.clientY,
                });
              }}
            >
              {pinned && (
                <button
                  type="button"
                  className="qj-tab-pin-badge is-leading"
                  title="已钉住（⌘W 不会关闭），点击取消钉住"
                  aria-label={`取消钉住标签 ${tab.name}`}
                  onClick={() => togglePinTab(item)}
                >
                  <Pin size={11} fill="currentColor" />
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className="qj-tab-btn"
                data-hover-full={tab.name}
                disabled={status !== "已保存" || busy}
                onClick={() => {
                  if (isActive) return;
                  activateUnified(item);
                }}
              >
                {!pinned &&
                  (isDialogPath(tab.path) ? (
                    <MessageCircleQuestion size={12} strokeWidth={1.85} className="tree-dialog-icon" />
                  ) : tab.format === "html" ? (
                    <FileCode2 size={12} />
                  ) : (
                    <FileText size={12} />
                  ))}
                <span className="qj-tab-label">{tab.name}</span>
                {isAttachmentNote(tab) && (
                  <span className={`tree-format-badge is-${tab.format}`}>
                    {tab.format.toUpperCase()}
                  </span>
                )}
              </button>
              {!pinned && (
                <button
                  type="button"
                  className="qj-tab-close"
                  title="关闭当前文件（⌘W）"
                  aria-label={`关闭标签 ${tab.name}`}
                  onClick={() => closeTab(tab.path)}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          );
        };
        return (
          <>
            {pinnedItems.length > 0 && (
              <div className="qj-tabs-pinned-group" aria-label="置顶标签页">
                {pinnedItems.map((item) => renderTabItem(item, true))}
              </div>
            )}
            <div
              className="qj-tabs-scroll"
              ref={tabsScrollRef}
              data-tauri-drag-region
            >
              {regularItems.map((item) => renderTabItem(item, false))}
            </div>
          </>
        );
      })()}
      <button
        type="button"
        className={"qj-tabs-pin" + (pinnedTabsBar ? " is-pinned" : "")}
        title={
          pinnedTabsBar
            ? "隐藏标签页：取消钉住并隐藏顶部标签栏（鼠标移到顶部边缘可临时呼出）"
            : "显示并钉住标签页：让顶部标签栏始终保持显示"
        }
        aria-label={pinnedTabsBar ? "隐藏标签页" : "显示并钉住标签页"}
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
        (pinnedTabsBar && unifiedTabs.length > 0 ? "is-tabs-pinned " : "") +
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
      onDragOver={(e) => {
        if (!root || android !== false || e.defaultPrevented) return;
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
        }
      }}
      onDrop={(e) => {
        if (!root || android !== false || e.defaultPrevented) return;
        const rawFiles = Array.from(e.dataTransfer?.files || []).filter((f) =>
          /\.(?:md|markdown|txt)$/i.test(f.name),
        );
        if (rawFiles.length === 0) return;
        e.preventDefault();
        const targetFolder = selected?.folder ?? folder ?? "";
        void (async () => {
          try {
            const payloads = await Promise.all(
              rawFiles.map(async (f) => ({
                name: f.name,
                text: await f.text(),
              })),
            );
            const imported = await importMarkdownFilesAsQNote({
              root,
              folder: targetFolder,
              files: payloads,
            });
            if (imported.length > 0) {
              await refresh(root, targetFolder);
              const last = imported[imported.length - 1];
              setSelected(last.note);
              setData(last.data);
              setViewMode("note");
            }
          } catch (err) {
            setError(`导入并转换为 QNote 格式失败：${errorText(err)}`);
          }
        })();
      }}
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
                title="收起左侧栏（⌘\\）：隐藏文件导航，获得更宽专注阅读空间"
                aria-label="收起左侧栏"
                onClick={() => setSidebarCollapsed(true)}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="m15 16-4-4 4-4" />
                </svg>
              </button>
              <button
                type="button"
                className="qj-brand-search"
                title="全局搜索（⌘K）：按关键词检索全部笔记标题、正文与闪念"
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
                  <span
                    className="qj-library-badge"
                    aria-hidden="true"
                    title={root || undefined}
                  >
                    <BookOpen size={12} strokeWidth={2.2} />
                  </span>
                  <button
                    className="library"
                    disabled={status !== "已保存" || android === null || busy}
                    onClick={() => void pickRoot()}
                  >
                    <span>
                      {root
                        ? android
                          ? "我的笔记"
                          : root.split("/").filter(Boolean).pop()
                        : "选择笔记文件夹"}
                    </span>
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
                    title="文件库：按文件夹浏览与管理所有笔记"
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
                    title="闪念随记：像发动态一样随手记录零散灵感"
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
                    title="全局任务：汇总全库各笔记与闪念中的待办事项"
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
                    title="学习与日程日历：按日期回看每日新建笔记、任务和记录热力"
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
                    title="标签视图：按自定义标签聚合筛选相关笔记与闪念"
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
            {sidebarTab === "files" && outlinePlacement === "sidebar" && (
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
            <div className="note-list">
              {sidebarTab === "calendar" ? (
                <CalendarTimeline
                  days={calendarDays}
                  events={calendarEvents}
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
                    onChangeFilter={(next) => {
                      setSuijiFilter(next);
                      if (viewMode !== "suiji") openModuleTab("suiji");
                    }}
                    onChangeTagLevel={
                      android === true ? undefined : handleChangeSuijiTagLevel
                    }
                    onJumpToDate={(date) => {
                      setSuijiFilter((prev) =>
                        prev.tag || prev.quick !== "all" || prev.date
                          ? { quick: "all", tag: null, date: null }
                          : prev,
                      );
                      if (viewMode !== "suiji") openModuleTab("suiji");
                      setSuijiJumpDate((prev) => ({
                        date,
                        seq: (prev?.seq || 0) + 1,
                      }));
                    }}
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
                  onSelectTask={(task) => {
                    if (openModuleTab("tasks")) {
                      setFocusedTask({ id: task.id, seq: Date.now() });
                    }
                  }}
                />
              ) : sidebarTab === "files" &&
                outlinePlacement === "sidebar" &&
                sidebarMode === "doc" &&
                selected &&
                data &&
                docBridge ? (
                <DocumentPanel
                  embedded
                  root={root}
                  notePath={selected.path}
                  noteName={selected.name}
                  outline={anchoredOutline}
                  tasks={docBridge.tasks}
                  attachments={docBridge.attachments}
                  subpages={anchoredSubpages}
                  editable={docBridge.editable}
                  highlightOnly={docBridge.highlightOnly}
                  highlightSections={docBridge.highlightSections}
                  rootNoteName={anchorNote?.name}
                  isViewingRoot={isViewingRoot}
                  activeSubpageFilename={activeSubpageFilename}
                  currentOutline={docBridge.outline}
                  currentSubpages={docBridge.subpages}
                  subpageOutlines={panelSubpageOutlines}
                  subpageChildrenMap={panelSubpageChildren}
                  onRequestSubpageOutline={requestSubpageOutline}
                  onReturnToRoot={(heading) =>
                    void returnToRootFromOutline(heading)
                  }
                  onOpenSubpageHeading={(filename, heading) =>
                    void openSubpageFromOutline(filename, heading)
                  }
                  onJumpToPos={docBridge.jumpToPos}
                  onJumpToHighlightSection={docBridge.jumpToHighlightSection}
                  onToggleTask={docBridge.toggleTask}
                  onOpenSubpage={(filename) =>
                    void openSubpageFromOutline(filename)
                  }
                  onOpenSubpageInRight={(filename) =>
                    void openSubpageInRight(filename)
                  }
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
                            data-hover-full={fav.name}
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
                          "note tree-root-btn " +
                          ((viewMode === "directory" && folder === "") ||
                          viewMode === "home"
                            ? "active "
                            : "") +
                          (treeDrop?.key === "root" ? "is-drop-target " : "")
                        }
                        disabled={status !== "已保存" || busy}
                        data-tree-drop-folder=""
                        data-tree-drop-key="root"
                        data-tree-drop-label="根目录"
                        onClick={() => {
                          if (suppressTreeClickRef.current) return;
                          openFolderTab("");
                          if (root) void refresh(root, "");
                        }}
                        onContextMenu={(e) => {
                          if (android !== false || !root) return;
                          e.preventDefault();
                          void invoke("reveal_in_finder", {
                            root,
                            path: "",
                          }).catch((err) => setError(errorText(err)));
                        }}
                        title={`根目录（右键在${fileManagerName()}中打开）`}
                      >
                        <Files size={15} />
                        <span>根目录</span>
                      </button>
                      <div className="sidebar-divider" />
                    </>
                  )}
                  {renderTreeLevel(folders, notes, 0)}
                </>
              )}
            </div>
            <div className="qj-sidebar-footer qj-sidebar-footer-split">
              {android !== true && (
                <LibraryFooterPopover
                  root={root}
                  disabled={status !== "已保存" || busy}
                  recentRoots={recentRoots}
                  sortMode={fileSortMode}
                  onChangeSortMode={handleChangeFileSortMode}
                  onNewNote={() => {
                    selectionRequest.current++;
                    setCreateTargetFolder(folder);
                    setCreationError("");
                    setNewName("");
                    setNewNoteKind(isDialogPath(folder) ? "qa" : "normal");
                    setCreating(true);
                  }}
                  onNewQaNote={() => openCreateDialog(folder, "qa")}
                  onOpenQADropbox={() => setQaDropboxOpen(true)}
                  onImport={() =>
                    setImportModal({ open: true, targetFolder: folder || "" })
                  }
                  onNewFolder={() => {
                    selectionRequest.current++;
                    setCreationError("");
                    setNewName("");
                    setCreateFolderTarget(folder || "");
                    setCreatingFolder(true);
                  }}
                  onSearch={() => setSearchOpen(true)}
                  onRevealInFinder={() => {
                    if (!root) return;
                    void invoke("reveal_in_finder", { root, path: "" }).catch(
                      (e) => setError(errorText(e)),
                    );
                  }}
                  onOpenFolder={() => void pickRoot()}
                  onRefresh={() => {
                    if (root) void refresh(root, folder);
                  }}
                  onSelectRecentRoot={switchToRoot}
                  onTogglePinRecentRoot={handleTogglePinRecentRoot}
                  onRemoveRecentRoot={handleRemoveRecentRoot}
                />
              )}
              {root && (
                <RecentFilesPopover
                  root={root}
                  activePath={selected?.path}
                  disabled={status !== "已保存" || busy}
                  onSelectFile={(entry) =>
                    void select({
                      path: entry.path,
                      name: entry.name,
                      folder: entry.folder,
                      format: entry.format,
                    })
                  }
                />
              )}
              {root && (() => {
                const cfg = loadWebDavConfig(root);
                if (!cfg.connected) return null;
                void desktopSyncStatus.dirtyVersion;
                const dirtyCount = loadDirtyQueue(root).length;
                const isSyncing = Boolean(desktopSyncStatus.activeTask);
                const scheduledAt = desktopSyncStatus.scheduledSyncAt;
                const isQueued = !isSyncing && scheduledAt !== null;
                const waitSec = scheduledAt
                  ? Math.max(1, Math.ceil((scheduledAt - Date.now()) / 1000))
                  : 0;
                const stateClass = isSyncing
                  ? "is-syncing"
                  : dirtyCount > 0
                    ? isQueued
                      ? "is-dirty is-queued"
                      : "is-dirty"
                    : isQueued
                      ? "is-queued"
                      : "is-synced";
                const stateTitle = isSyncing
                  ? "正在后台双向同步…"
                  : isQueued
                    ? `已进入防限流队列，约 ${waitSec} 秒后自动同步`
                    : dirtyCount > 0
                      ? `有 ${dirtyCount} 项修改等待同步，点击立即同步`
                      : `云同步已是最新（${cfg.lastSyncAt ? formatSyncClock(cfg.lastSyncAt) : "已连接"}），点击检查云端更新`;
                return (
                  <button
                    type="button"
                    className="qj-sidebar-sync-indicator"
                    title={stateTitle}
                    aria-label={stateTitle}
                    onClick={() => {
                      if (!isSyncConfigReady(cfg)) {
                        setSettingsSection("sync");
                        openModuleTab("settings");
                        return;
                      }
                      void requestSmartWebDavSync({
                        android: false,
                        root,
                        config: cfg,
                        mode: "sync",
                        silent: false,
                        onSynced: () => {
                          void refresh(root, folder);
                        },
                      })
                        .then((res) => {
                          if (res.status === "deferred" && res.waitMs) {
                            const sec = Math.max(1, Math.ceil(res.waitMs / 1000));
                            showSyncToast({
                              channel: "webdav",
                              kind: "ok",
                              title: "已加入防限流队列",
                              detail: `为避免坚果云频繁请求限流，将在 ${sec} 秒后自动同步`,
                              durationMs: 3200,
                            });
                          }
                        })
                        .catch(() => {
                          /* 错误已由全局浮出通知提示，状态点保持黄色 */
                        });
                    }}
                  >
                    <span className={`qj-desktop-sync-dot ${stateClass}`} />
                  </button>
                );
              })()}
              <button
                type="button"
                className={
                  "qj-sidebar-settings-icon" +
                  (viewMode === "settings" ? " active" : "")
                }
                title="偏好设置（⌘,）：调整主题外观、排版风格、同步与快捷方式"
                aria-label="打开设置"
                onClick={() => openModuleTab("settings")}
              >
                <Settings size={15} />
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
      {showOutlineColumn && selected && docBridge && (
        <>
          <aside
            className={
              "qj-outline-column" +
              (sidebarCollapsed ? " is-at-window-left" : "")
            }
            data-editor-style={editorStyle}
            style={{ width: outlineColumnWidth }}
            aria-label="独立目录栏"
          >
            <div
              className="qj-outline-column-head"
              data-tauri-drag-region="deep"
              onDoubleClick={toggleZoomOnDoubleClick}
            >
              <span>文档</span>
            </div>
            <div className="qj-outline-column-body">
              <DocumentPanel
                root={root}
                notePath={selected.path}
                noteName={selected.name}
                outline={anchoredOutline}
                tasks={docBridge.tasks}
                attachments={docBridge.attachments}
                subpages={anchoredSubpages}
                editable={docBridge.editable}
                highlightOnly={docBridge.highlightOnly}
                highlightSections={docBridge.highlightSections}
                rootNoteName={anchorNote?.name}
                isViewingRoot={isViewingRoot}
                activeSubpageFilename={activeSubpageFilename}
                currentOutline={docBridge.outline}
                currentSubpages={docBridge.subpages}
                subpageOutlines={panelSubpageOutlines}
                subpageChildrenMap={panelSubpageChildren}
                onRequestSubpageOutline={requestSubpageOutline}
                onReturnToRoot={(heading) =>
                  void returnToRootFromOutline(heading)
                }
                onOpenSubpageHeading={(filename, heading) =>
                  void openSubpageFromOutline(filename, heading)
                }
                onJumpToPos={docBridge.jumpToPos}
                onJumpToHighlightSection={docBridge.jumpToHighlightSection}
                onToggleTask={docBridge.toggleTask}
                onOpenSubpage={(filename) =>
                  void openSubpageFromOutline(filename)
                }
                onOpenSubpageInRight={(filename) =>
                  void openSubpageInRight(filename)
                }
                onSwitchToFiles={() => handleOutlinePlacementChange("sidebar")}
                onCollapse={() => persistOutlineColumnOpen(false)}
              />
            </div>
          </aside>
          <div
            className="qj-split-resizer qj-outline-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整目录栏宽度"
            title="左右拖动调整目录栏宽度"
            onMouseDown={startOutlineColumnResize}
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
          (tabsBarAttached && unifiedTabs.length > 0 ? " has-tabs-visible" : "")
        }
        ref={editorColumnRef}
        data-tauri-drag-region="deep"
      >
        {!isFocusFullscreen && unifiedTabs.length > 0 && !pinnedTabsBar && (
          <div
            className="qj-tabs-hotzone"
            onMouseEnter={revealTabsBar}
            onMouseLeave={hideTabsBarSoon}
          >
            <button
              type="button"
              title="显示顶部标签栏：悬停或点击临时呼出标签页"
              aria-label="显示顶部标签栏"
              onClick={revealTabsBar}
            />
          </div>
        )}
        {!isFocusFullscreen &&
          unifiedTabs.length > 0 &&
          tabsBarVisible &&
          renderTabsBar()}
        <RecoveryBanner
          drafts={recoveryDrafts}
          onRestore={(draft) => {
            void (async () => {
              try {
                const copy = await invoke<{ path: string }>("save_copy", {
                  root: draft.root,
                  path: draft.path,
                  content: draft.content,
                });
                await invoke("dismiss_recovery_draft", { id: draft.id });
                setRecoveryDrafts((prev) =>
                  prev.filter((item) => item.id !== draft.id),
                );
                if (root) {
                  await refresh(root, folder);
                  const lastSlash = copy.path.lastIndexOf("/");
                  const targetFolder =
                    lastSlash >= 0 ? copy.path.slice(0, lastSlash) : "";
                  const name = (
                    lastSlash >= 0 ? copy.path.slice(lastSlash + 1) : copy.path
                  ).replace(/\.(?:qn|md)$/i, "");
                  await select({
                    path: copy.path,
                    name,
                    folder: targetFolder,
                    format: copy.path.endsWith(".md") ? "md" : "qingji",
                  });
                }
              } catch (e) {
                setError(errorText(e));
              }
            })();
          }}
          onDismiss={(draft) => {
            void invoke("dismiss_recovery_draft", { id: draft.id })
              .then(() => {
                setRecoveryDrafts((prev) =>
                  prev.filter((item) => item.id !== draft.id),
                );
              })
              .catch(() => {
                /* ignore */
              });
          }}
        />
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
                quickComposerSignal={suijiComposerSignal}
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
                poolTags={fileTagPool}
                fileTags={fileTags}
                focusTag={tagViewFocus}
                onOpenNote={(note: Note) => {
                  setPendingHeading(undefined);
                  void select(note).then((opened) => {
                    if (opened) setPageReturnStack([]);
                  });
                }}
                onCreateTag={handleCreateFileTag}
                onRemoveTag={handleRemoveFileTag}
                onRemoveTagFromNotes={handleRemoveTagFromNotes}
                onDeleteNotes={
                  android === false ? handleDeleteTaggedNotes : undefined
                }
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
                composerSignal={taskComposerSignal}
                focusedTask={focusedTask}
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
                onEventsChange={setCalendarEvents}
                onActiveDateChange={setCalendarActiveDate}
                externalJump={calendarJump}
                eventNoteMap={calendarEventNotes}
                onOpenOrCreateMeetingNote={openOrCreateMeetingNote}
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
                onGenerateDailyReport={generateDailyReport}
                onOpenOrCreateDaily={openOrCreateDailyNote}
              />
            </PaneLoader>
          ) : viewMode === "directory" && root ? (
            <PaneLoader>
              <FolderDirectoryPane
                root={root}
                folder={folder}
                refreshTick={libraryRefreshTick}
                folders={folders.filter(
                  (f) =>
                    (showSuijiInFiles || !isSuijiPath(f)) &&
                    (showDailyNotesInFiles || !isDailyNotesPath(f)),
                )}
                notes={notes.filter(
                  (n) =>
                    (showSuijiInFiles || !isSuijiPath(n.path)) &&
                    (showDailyNotesInFiles || !isDailyNotesPath(n.path)),
                )}
                android={android === true}
                sidebarCollapsed={sidebarCollapsed && !isOriginDetail}
                onToggleSidebar={() => setSidebarCollapsed(false)}
                onOpenFolder={(nextFolder) => {
                  selectionRequest.current++;
                  setFolder(nextFolder);
                  if (root) {
                    if (nextFolder) {
                      void loadFolderChildren(root, nextFolder, {
                        force: true,
                      });
                    } else {
                      void refresh(root, "");
                    }
                    setLibraryRefreshTick((v) => v + 1);
                  }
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
                onCreateNote={(kind) => openCreateDialog(folder, kind)}
                favorites={favoriteEntries}
                onToggleFavorite={(note: Note) => toggleFavorite(root, note)}
                onRequestRenameNote={(note) => {
                  selectionRequest.current++;
                  setFolderError("");
                  setNewName(note.name);
                  setRenamingNote(note);
                }}
                onRequestRenameFolder={(folderPath) => {
                  selectionRequest.current++;
                  setFolderError("");
                  setNewName(folderPath.split("/").pop() || "");
                  setRenamingFolder(folderPath);
                }}
                onRequestTrashNote={(note) => {
                  selectionRequest.current++;
                  setFolderError("");
                  setTrashingNote(note);
                }}
                onRequestTrashFolder={(folderPath) => {
                  selectionRequest.current++;
                  setFolderError("");
                  setTrashingFolder(folderPath);
                }}
                onRequestCreateFolder={(parentFolder) => {
                  selectionRequest.current++;
                  setCreationError("");
                  setNewName("");
                  setCreateFolderTarget(parentFolder);
                  setCreatingFolder(true);
                }}
                onRequestMove={(target) => {
                  setMoveError("");
                  if (target.kind === "note") {
                    setMoveDialog({
                      kind: "note",
                      note: target.note,
                      label: target.note.name,
                    });
                  } else {
                    setMoveDialog({
                      kind: "folder",
                      path: target.path,
                      label: target.path.split("/").pop() || target.path,
                    });
                  }
                }}
                onBatchMove={(targets) => {
                  setMoveError("");
                  setMoveDialog({
                    kind: "batch",
                    paths: targets.map((n) => n.path),
                    label: `${targets.length} 篇笔记`,
                  });
                }}
                onBatchTag={(targets, anchor) =>
                  setBatchTagPicker({
                    x: anchor.x,
                    y: anchor.y,
                    paths: targets.map((n) => n.path),
                    label: `${targets.length} 篇笔记`,
                  })
                }
                onBatchExport={(targets) => void exportSelectedNotes(targets)}
                onBatchTrash={(targets) => void handleDeleteTaggedNotes(targets)}
                allFolders={allFolderPaths}
              />
            </PaneLoader>
          ) : viewMode === "settings" ? (
            <div className="qj-settings-app">
              <nav className="qj-settings-nav" role="navigation">
                <div className="qj-settings-nav-head">
                  {sidebarCollapsed && !isOriginDetail && (
                    <SidebarExpandButton
                      onClick={() => setSidebarCollapsed(false)}
                    />
                  )}
                  <Settings size={15} />
                  <span>设置</span>
                </div>
                <ul className="qj-settings-nav-list" role="tablist">
                  {(
                    [
                      {
                        id: "appearance",
                        label: "外观主题",
                        desc: "画布与强调色",
                        icon: Palette,
                      },
                      {
                        id: "editor",
                        label: "编辑器排版",
                        desc: "阅读密度、目录与问答",
                        icon: Type,
                      },
                      {
                        id: "polish",
                        label: "文档整理",
                        desc: "表格与整理规则",
                        icon: Wand2,
                      },
                      {
                        id: "sync",
                        label: "同步与备份",
                        desc: "WebDAV 笔记与 CalDAV 日程",
                        icon: RefreshCw,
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
                      {
                        id: "about",
                        label: "关于",
                        desc: "笔记库、导出与版本",
                        icon: Info,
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
                            "qj-settings-nav-item" + (active ? " active" : "")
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
                <div className="qj-settings-nav-foot">
                  <strong>QNote</strong>
                  版本 {APP_VERSION} · 本地优先
                </div>
              </nav>
              <div className="qj-settings-content">
                <div className="qj-settings-inner">
                  <div className="qj-settings-hero">
                    <h2>{SECTION_TITLES[settingsSection].title}</h2>
                    <p>{SECTION_TITLES[settingsSection].desc}</p>
                  </div>
                  {settingsSubItems && (
                    <SettingsSubNav items={settingsSubItems} />
                  )}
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
                        <span className="qj-polish-setting-label">
                          表格宽度
                        </span>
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
                            const active =
                              polishSettings.tableFit === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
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
                              {
                                value: "left",
                                label: "左对齐",
                                icon: AlignLeft,
                              },
                              {
                                value: "center",
                                label: "居中",
                                icon: AlignCenter,
                              },
                              {
                                value: "right",
                                label: "右对齐",
                                icon: AlignRight,
                              },
                            ] as const
                          ).map((option) => {
                            const active =
                              polishSettings.defaultColumnAlign ===
                              option.value;
                            const Icon = option.icon;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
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
                                onChange={() =>
                                  togglePolishRuleSetting(rule.id)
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
                        ))}
                      </div>
                      <div className="qj-polish-setting-batch">
                        <div className="qj-polish-setting-batch-copy">
                          <strong>整库批量整理</strong>
                          <span>
                            扫描笔记库里的 QNote 文件，预览差异后统一整理；应用前自动备份，可回滚。
                          </span>
                        </div>
                        <div className="qj-polish-setting-batch-actions">
                          {lastPolishBackup &&
                            lastPolishBackup.root === root && (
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
                              className={
                                "qj-theme-card " + (active ? "active" : "")
                              }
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
                                  <span
                                    className="qj-theme-check"
                                    aria-hidden="true"
                                  >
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
                  {settingsSection === "editor" && (
                    <>
                      <section className="qj-settings-section" data-settings-sub="reading">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <ListTree size={15} />
                          </span>
                          <div>
                            <h3>目录位置</h3>
                            <p>
                              决定文档目录住在左侧栏，还是独立成一列；窄窗口或打开右侧分栏时会自动收起。
                            </p>
                          </div>
                        </div>
                        <div
                          className="qj-settings-seg-grid"
                          role="radiogroup"
                          aria-label="目录位置"
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={outlinePlacement === "sidebar"}
                            className={
                              "qj-settings-seg-card" +
                              (outlinePlacement === "sidebar" ? " active" : "")
                            }
                            onClick={() =>
                              handleOutlinePlacementChange("sidebar")
                            }
                          >
                            <FolderTree size={16} />
                            <div>
                              <strong>侧栏内切换（默认）</strong>
                              <span>
                                文件与目录共用左侧一栏，需要时切换查看。
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={outlinePlacement === "column"}
                            className={
                              "qj-settings-seg-card" +
                              (outlinePlacement === "column" ? " active" : "")
                            }
                            onClick={() =>
                              handleOutlinePlacementChange("column")
                            }
                          >
                            <Columns2 size={16} />
                            <div>
                              <strong>独立目录栏</strong>
                              <span>
                                文件树常驻左侧，目录在文件和正文之间单独成列。
                              </span>
                            </div>
                          </button>
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="reading">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <ArrowLeftRight size={15} />
                          </span>
                          <div>
                            <h3>正文页宽</h3>
                            <p>
                              控制正文画布的左右留白；编辑器格式栏、手机端与这里共用同一份设置。
                            </p>
                          </div>
                        </div>
                        <div
                          className="qj-settings-seg-grid is-triple"
                          role="radiogroup"
                          aria-label="正文页宽"
                        >
                          {CONTENT_WIDTH_OPTIONS.map((option) => {
                            const active = contentWidth === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-settings-seg-card" +
                                  (active ? " active" : "")
                                }
                                onClick={() =>
                                  handleContentWidthChange(option.value)
                                }
                              >
                                <ArrowLeftRight size={16} />
                                <div>
                                  <strong>{option.label}版</strong>
                                  <span>{option.desc}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="reading">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <AlignJustify size={15} />
                          </span>
                          <div>
                            <h3>正文行距</h3>
                            <p>
                              调整段落之间的呼吸感；「标准」沿用当前排版风格自带的行距。
                            </p>
                          </div>
                        </div>
                        <div
                          className="qj-settings-seg-grid"
                          role="radiogroup"
                          aria-label="正文行距"
                        >
                          {DOC_LINE_HEIGHT_OPTIONS.map((option) => {
                            const active = docLineHeight === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-settings-seg-card" +
                                  (active ? " active" : "")
                                }
                                onClick={() =>
                                  handleDocLineHeightChange(option.value)
                                }
                              >
                                <AlignJustify size={16} />
                                <div>
                                  <strong>{option.label}</strong>
                                  <span>{option.desc}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="saving">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Save size={15} />
                          </span>
                          <div>
                            <h3>保存与恢复</h3>
                            <p>
                              自动保存的节奏、兜底草稿保留多久，以及是否显示字数统计。
                            </p>
                          </div>
                        </div>
                        <div
                          className="qj-settings-seg-grid"
                          role="radiogroup"
                          aria-label="自动保存间隔"
                        >
                          {AUTOSAVE_DELAY_OPTIONS.map((option) => {
                            const active =
                              editorSettings.autosaveDelayMs === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-settings-seg-card" +
                                  (active ? " active" : "")
                                }
                                onClick={() =>
                                  updateEditorSettings({
                                    autosaveDelayMs: option.value,
                                  })
                                }
                              >
                                <Clock size={16} />
                                <div>
                                  <strong>{option.label}</strong>
                                  <span>{option.desc}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <p className="qj-settings-subhead">兜底草稿保留</p>
                        <div
                          className="qj-settings-seg-grid is-triple"
                          role="radiogroup"
                          aria-label="兜底草稿保留天数"
                        >
                          {DRAFT_KEEP_DAYS_OPTIONS.map((option) => {
                            const active =
                              editorSettings.draftKeepDays === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-settings-seg-card" +
                                  (active ? " active" : "")
                                }
                                onClick={() =>
                                  updateEditorSettings({
                                    draftKeepDays: option.value,
                                  })
                                }
                              >
                                <History size={16} />
                                <div>
                                  <strong>{option.label}</strong>
                                  <span>{option.desc}</span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                        <label
                          className="qj-settings-switch-row"
                          htmlFor="qj-show-word-count"
                        >
                          <span className="qj-settings-switch-copy">
                            <strong>显示字数统计</strong>
                            <span>
                              正文末尾显示「N 字 · 预计阅读 M 分钟」，关掉后不再显示
                            </span>
                          </span>
                          <span className="qj-switch">
                            <input
                              id="qj-show-word-count"
                              type="checkbox"
                              checked={editorSettings.showWordCount}
                              onChange={(e) =>
                                updateEditorSettings({
                                  showWordCount: e.target.checked,
                                })
                              }
                            />
                            <span className="qj-switch-track" aria-hidden="true">
                              <span className="qj-switch-knob" />
                            </span>
                          </span>
                        </label>
                        <p className="qj-settings-note">
                          落盘失败时内容会留在本地草稿里，下次打开仍可恢复；笔记正文另有历史版本可回退，
                          这两项始终开启，不提供关闭开关。
                        </p>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="style">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Type size={15} />
                          </span>
                          <div>
                            <h3>编辑器排版风格</h3>
                            <p>
                              每一张都是真实排版预览，点一下立刻生效；星标收藏常用的两三套。
                            </p>
                          </div>
                          <button
                            type="button"
                            className="qj-settings-reset-btn"
                            title="把排版风格、字体字号、正文页宽与行距恢复为默认"
                            onClick={handleResetEditorLook}
                          >
                            恢复默认
                          </button>
                        </div>
                        {(() => {
                          // 收藏的排最前，其余按用途分组，避免 11 套平铺挑不出常用
                          const favoriteOptions = EDITOR_STYLE_OPTIONS.filter(
                            (o) => styleFavorites.includes(o.value),
                          );
                          const groups = EDITOR_STYLE_GROUPS.map((group) => ({
                            group,
                            options: EDITOR_STYLE_OPTIONS.filter(
                              (o) =>
                                o.group === group.value &&
                                !styleFavorites.includes(o.value),
                            ),
                          })).filter((entry) => entry.options.length > 0);
                          const renderCard = (option: EditorStyleOption) => {
                            const active = editorStyle === option.value;
                            const favorite = styleFavorites.includes(
                              option.value,
                            );
                            return (
                              <div
                                key={option.value}
                                className={
                                  "qj-style-card" + (active ? " active" : "")
                                }
                              >
                                <div className="qj-style-card-head">
                                  <button
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    className="qj-style-card-pick"
                                    onClick={() =>
                                      handleEditorStyleChange(
                                        option.value as EditorStyle,
                                      )
                                    }
                                  >
                                    <span
                                      className="qj-style-chip-dot"
                                      style={{ background: option.accent }}
                                    />
                                    <strong>{option.label}</strong>
                                    <span className="qj-style-card-desc">
                                      {option.desc}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    className={
                                      "qj-style-card-fav" +
                                      (favorite ? " active" : "")
                                    }
                                    title={
                                      favorite ? "取消收藏这套风格" : "收藏这套风格"
                                    }
                                    aria-label={
                                      favorite
                                        ? `取消收藏 ${option.label}`
                                        : `收藏 ${option.label}`
                                    }
                                    aria-pressed={favorite}
                                    onClick={() =>
                                      toggleStyleFavorite(option.value)
                                    }
                                  >
                                    <Star
                                      size={13}
                                      fill={favorite ? "currentColor" : "none"}
                                    />
                                  </button>
                                </div>
                                <div
                                  className="paper qj-style-preview"
                                  data-editor-style={option.value}
                                  aria-hidden="true"
                                >
                                  <div className="prose">
                                    <h2>章节标题</h2>
                                    <p>正文一段，看清行距与字号。</p>
                                  </div>
                                </div>
                              </div>
                            );
                          };
                          return (
                            <>
                              {favoriteOptions.length > 0 && (
                                <div className="qj-style-group">
                                  <div className="qj-style-group-head">
                                    <strong>收藏</strong>
                                    <span>常用的排版风格，排在最前</span>
                                  </div>
                                  <div
                                    className="qj-style-card-grid"
                                    role="radiogroup"
                                    aria-label="收藏的排版风格"
                                  >
                                    {favoriteOptions.map(renderCard)}
                                  </div>
                                </div>
                              )}
                              {groups.map(({ group, options }) => (
                                <div className="qj-style-group" key={group.value}>
                                  <div className="qj-style-group-head">
                                    <strong>{group.label}</strong>
                                    <span>{group.desc}</span>
                                  </div>
                                  <div
                                    className="qj-style-card-grid"
                                    role="radiogroup"
                                    aria-label={`${group.label}排版风格`}
                                  >
                                    {options.map(renderCard)}
                                  </div>
                                </div>
                              ))}
                            </>
                          );
                        })()}
                      </section>
                      <section className="qj-settings-section" data-settings-sub="elements">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <MessageSquare size={15} />
                          </span>
                          <div>
                            <h3>文档备注</h3>
                            <p>
                              为选中文字、整段或图片添加旁注；默认使用简约课本序号，可随时切换为红框引线审阅模式。
                            </p>
                          </div>
                        </div>
                        <div
                          className="qj-segmented"
                          role="radiogroup"
                          aria-label="文档备注显示模式"
                        >
                          {ANNOTATION_MODE_OPTIONS.map((option) => {
                            const active = annotationMode === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
                                }
                                onClick={() => setAnnotationMode(option.value)}
                              >
                                <span className="qj-segmented-label">
                                  {option.label}
                                </span>
                                <span className="qj-segmented-desc">
                                  {option.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="elements">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <StickyNote size={15} />
                          </span>
                          <div>
                            <h3>记忆胶带</h3>
                            <p>
                              控制遮盖重点时的偷看方式与单击节奏；内容页、问答对照与背诵模式共用同一套设置。
                            </p>
                          </div>
                        </div>
                        <div className="qj-settings-subhead">悬停效果</div>
                        <div
                          className="qj-segmented is-triple"
                          role="radiogroup"
                          aria-label="胶带悬停效果"
                        >
                          {TAPE_HOVER_OPTIONS.map((option) => {
                            const active = tapeSettings.hover === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
                                }
                                onClick={() =>
                                  saveTapeSettings({ hover: option.value })
                                }
                              >
                                <span className="qj-segmented-label">
                                  {option.label}
                                </span>
                                <span className="qj-segmented-desc">
                                  {option.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="qj-settings-subhead">单击循环</div>
                        <div
                          className="qj-segmented"
                          role="radiogroup"
                          aria-label="胶带单击循环"
                        >
                          {TAPE_CLICK_OPTIONS.map((option) => {
                            const active = tapeSettings.click === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
                                }
                                onClick={() =>
                                  saveTapeSettings({ click: option.value })
                                }
                              >
                                <span className="qj-segmented-label">
                                  {option.label}
                                </span>
                                <span className="qj-segmented-desc">
                                  {option.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="qj-settings-subhead">高亮与划线默认遮盖</div>
                        <div className="qj-settings-mask-rows">
                          {(
                            [
                              {
                                key: "highlightMask" as const,
                                label: "高亮文字",
                              },
                              {
                                key: "underlineMask" as const,
                                label: "划线文字",
                              },
                            ] as const
                          ).map((row) => (
                            <div key={row.key} className="qj-settings-mask-row">
                              <span className="qj-settings-mask-label">
                                {row.label}
                              </span>
                              <div
                                className="qj-segmented"
                                role="radiogroup"
                                aria-label={`${row.label}默认遮盖`}
                              >
                                {(
                                  [
                                    { value: "transparent", label: "全透明" },
                                    { value: "cloze", label: "部分遮盖" },
                                    { value: "cover", label: "全遮" },
                                  ] as const
                                ).map((opt) => {
                                  const active =
                                    tapeSettings[row.key] === opt.value;
                                  return (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      role="radio"
                                      aria-checked={active}
                                      className={
                                        "qj-segmented-option " +
                                        (active ? "active" : "")
                                      }
                                      onClick={() =>
                                        saveTapeSettings({
                                          [row.key]: opt.value,
                                        })
                                      }
                                    >
                                      <span className="qj-segmented-label">
                                        {opt.label}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                        <p className="qj-settings-note">
                          左键单击永远只做一次状态切换；换色、换态与撕掉，用右键（手机长按）调出快捷气泡。
                        </p>
                        <div className="qj-settings-subhead">
                          清爽隐藏过滤（隐藏效果）
                        </div>
                        <div
                          className="qj-segmented"
                          role="radiogroup"
                          aria-label="内容隐藏效果"
                        >
                          {VIEW_HIDE_STYLE_OPTIONS.map((option) => {
                            const active =
                              viewFilterPrefs.hideStyle === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
                                }
                                onClick={() =>
                                  saveViewFilterPrefs({
                                    hideStyle: option.value,
                                  })
                                }
                              >
                                <span className="qj-segmented-label">
                                  {option.label}
                                </span>
                                <span className="qj-segmented-desc">
                                  {option.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="qj-settings-subhead">
                          清爽隐藏过滤（记忆方式）
                        </div>
                        <div
                          className="qj-segmented"
                          role="radiogroup"
                          aria-label="隐藏状态记忆方式"
                        >
                          {VIEW_MEMORY_SCOPE_OPTIONS.map((option) => {
                            const active =
                              viewFilterPrefs.memoryScope === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-segmented-option " +
                                  (active ? "active" : "")
                                }
                                onClick={() =>
                                  saveViewFilterPrefs({
                                    memoryScope: option.value,
                                  })
                                }
                              >
                                <span className="qj-segmented-label">
                                  {option.label}
                                </span>
                                <span className="qj-segmented-desc">
                                  {option.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="typography">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Type size={15} />
                          </span>
                          <div>
                            <h3>默认显示字体与字色</h3>
                            <p>
                              同时作用于内容页与问答正文，切换后立即生效，随个人偏好自由定制。
                            </p>
                          </div>
                        </div>

                        <div
                          className="qj-font-preset-grid"
                          role="radiogroup"
                          aria-label="默认显示字体"
                        >
                          {EDITOR_FONT_PRESETS.map((preset) => {
                            const active =
                              editorTypography.fontPreset === preset.id;
                            return (
                              <button
                                key={preset.id}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                className={
                                  "qj-font-preset-card" +
                                  (active ? " active" : "")
                                }
                                onClick={() =>
                                  updateEditorTypography({
                                    fontPreset: preset.id,
                                  })
                                }
                              >
                                <span
                                  className="qj-font-preset-sample"
                                  style={{ fontFamily: preset.fontFamily }}
                                >
                                  {preset.sample}
                                </span>
                                <strong className="qj-font-preset-name">
                                  {preset.name}
                                </strong>
                                <span className="qj-font-preset-desc">
                                  {preset.desc}
                                </span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="qj-typography-inline-row">
                          <span className="qj-typography-inline-label">
                            默认字号
                          </span>
                          <div
                            className="qj-typography-size-group"
                            role="radiogroup"
                            aria-label="默认正文字号"
                          >
                            {DEFAULT_FONT_SIZE_OPTIONS.map((sz) => (
                              <button
                                key={sz}
                                type="button"
                                role="radio"
                                aria-checked={editorTypography.fontSize === sz}
                                className={
                                  "qj-typography-size-btn" +
                                  (editorTypography.fontSize === sz
                                    ? " active"
                                    : "")
                                }
                                onClick={() =>
                                  updateEditorTypography({ fontSize: sz })
                                }
                              >
                                {sz}px
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="qj-typography-inline-row">
                          <span className="qj-typography-inline-label">
                            默认字色
                          </span>
                          <div className="qj-typography-color-group">
                            {DEFAULT_TEXT_COLOR_PRESETS.map((preset) => {
                              const active =
                                editorTypography.textColor.toLowerCase() ===
                                preset.value.toLowerCase();
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  title={preset.label}
                                  aria-label={`默认字色 ${preset.label}`}
                                  className={
                                    "qj-typography-color-dot" +
                                    (active ? " active" : "")
                                  }
                                  style={{ background: preset.swatch }}
                                  onClick={() =>
                                    updateEditorTypography({
                                      textColor: preset.value,
                                    })
                                  }
                                />
                              );
                            })}
                            <label
                              className="qj-typography-color-dot qj-typography-color-custom"
                              title="自定义默认字色"
                              style={{
                                background:
                                  editorTypography.textColor || "#2B332C",
                              }}
                            >
                              <input
                                type="color"
                                aria-label="自定义默认字色"
                                value={editorTypography.textColor || "#2B332C"}
                                onChange={(e) =>
                                  updateEditorTypography({
                                    textColor: e.target.value,
                                  })
                                }
                              />
                            </label>
                          </div>
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="elements">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <MessageCircleQuestion size={15} />
                          </span>
                          <div>
                            <h3>问答笔记</h3>
                            <p>
                              控制问答笔记的展开与浏览方式，背诵模式保持为独立入口。
                            </p>
                          </div>
                        </div>
                        <label
                          className="qj-settings-switch-row"
                          htmlFor="qa-default-collapsed"
                        >
                          <span className="qj-settings-switch-copy">
                            <strong>默认折叠回答</strong>
                            <span>打开问答笔记时答案默认收起，点击展开。</span>
                          </span>
                          <span className="qj-switch">
                            <input
                              id="qa-default-collapsed"
                              type="checkbox"
                              checked={qaDefaultCollapsed}
                              onChange={(e) =>
                                handleQaDefaultCollapsedChange(e.target.checked)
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
                      <section className="qj-settings-section" data-settings-sub="import">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <FileText size={15} />
                          </span>
                          <div>
                            <h3>外部 Markdown 粘贴</h3>
                            <p>
                              从 AI 对话、其他编辑器 或网页复制 Markdown 贴入时，自动还原标题、表格、代码块、公式、高亮块与折叠块。
                            </p>
                          </div>
                        </div>
                        <div className="qj-settings-switch-row qj-qa-side-row">
                          <span className="qj-settings-switch-copy">
                            <strong>外链图片处理</strong>
                            <span>
                              粘贴包含网络图片的 Markdown 时，保持在线链接或自动下载到本地附件目录
                            </span>
                          </span>
                          <div
                            className="qj-segmented qj-qa-side-segmented"
                            role="radiogroup"
                            aria-label="外链图片处理"
                          >
                            {(
                              [
                                { value: "remote", label: "保持在线链接" },
                                { value: "local", label: "自动下载到本地" },
                              ] as const
                            ).map((option) => {
                              const active = pasteImageMode === option.value;
                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  role="radio"
                                  aria-checked={active}
                                  className={
                                    "qj-segmented-option" +
                                    (active ? " active" : "")
                                  }
                                  onClick={() =>
                                    handlePasteImageModeChange(option.value)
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
                      </section>
                      <section className="qj-settings-section" data-settings-sub="elements">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Leaf size={15} />
                          </span>
                          <div>
                            <h3>层级下沉（子页面）</h3>
                            <p>
                              将段落或选区一键下沉为子页面；正文中点击卡片图标进入子页，点击标题即可改名。
                            </p>
                          </div>
                        </div>
                      </section>
                    </>
                  )}
                  {settingsSection === "sync" && (
                    <>
                      <section className="qj-settings-section" data-settings-sub="webdav">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Cloud size={15} />
                          </span>
                          <div>
                            <h3>笔记与闪念云同步（WebDAV）</h3>
                            <p>
                              内置坚果云一键预设，兼容 Alist（阿里云盘等）与 NAS；电脑与手机互通。
                            </p>
                          </div>
                        </div>
                        <CloudSyncPanel
                          root={root}
                          android={false}
                          onSynced={() => void refresh(root, folder)}
                        />
                      </section>
                      <div data-settings-sub="caldav">
                        <SyncSettings />
                      </div>
                      <div data-settings-sub="clipper">
                        <ClipperSettingsCard root={root} />
                      </div>
                    </>
                  )}
                  {settingsSection === "behavior" && (
                    <>
                      <section className="qj-settings-section" data-settings-sub="window">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <PictureInPicture2 size={15} />
                          </span>
                          <div>
                            <h3>附加打开（分栏 / 悬浮窗）</h3>
                            <p>
                              决定打开第二栏笔记时的默认展示方式；双栏占满后再开第三栏时会自动以独立悬浮窗打开。
                            </p>
                          </div>
                        </div>
                        <div
                          className="qj-settings-seg-grid"
                          role="radiogroup"
                          aria-label="附加打开默认方式"
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={secondaryOpenMode === "split"}
                            className={
                              "qj-settings-seg-card" +
                              (secondaryOpenMode === "split" ? " active" : "")
                            }
                            onClick={() =>
                              handleSecondaryOpenModeChange("split")
                            }
                          >
                            <Columns2 size={16} />
                            <div>
                              <strong>右侧分栏（默认）</strong>
                              <span>
                                第 2 栏显示在右侧；双栏占满后再开第 3
                                栏时自动悬浮
                              </span>
                            </div>
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={secondaryOpenMode === "floating"}
                            className={
                              "qj-settings-seg-card" +
                              (secondaryOpenMode === "floating"
                                ? " active"
                                : "")
                            }
                            onClick={() =>
                              handleSecondaryOpenModeChange("floating")
                            }
                          >
                            <PictureInPicture2 size={16} />
                            <div>
                              <strong>独立悬浮窗</strong>
                              <span>
                                从第 2 栏起直接弹出置顶独立窗口，主窗口保持单栏
                              </span>
                            </div>
                          </button>
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="clip">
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
                        <label
                          className="qj-settings-switch-row"
                          htmlFor="show-daily-notes-in-files"
                        >
                          <span className="qj-settings-switch-copy">
                            <strong>在文件树中显示「每日笔记」</strong>
                            <span>
                              默认隐藏，每日笔记统一在「日历」中查看与编辑。
                            </span>
                          </span>
                          <span className="qj-switch">
                            <input
                              id="show-daily-notes-in-files"
                              type="checkbox"
                              checked={showDailyNotesInFiles}
                              onChange={(e) =>
                                handleShowDailyNotesInFilesChange(e.target.checked)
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
                      <section className="qj-settings-section" data-settings-sub="nav">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <ArrowLeftRight size={15} />
                          </span>
                          <div>
                            <h3>滑动切换文件</h3>
                            <p>
                              在左侧任意位置双指左右滑动，切换已打开的文件。
                            </p>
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
                      <section className="qj-settings-section" data-settings-sub="nav">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Pin size={15} />
                          </span>
                          <div>
                            <h3>顶部标签栏显示</h3>
                            <p>
                              与标签栏右上角「钉住」图标同步；取消后不显示标签页，鼠标移到顶部边缘可临时呼出。
                            </p>
                          </div>
                        </div>
                        <label
                          className="qj-settings-switch-row"
                          htmlFor="pinned-tabs-bar-setting"
                        >
                          <span className="qj-settings-switch-copy">
                            <strong>常驻显示顶部标签页</strong>
                            <span>关闭后可腾出顶部高度专注阅读与写作。</span>
                          </span>
                          <span className="qj-switch">
                            <input
                              id="pinned-tabs-bar-setting"
                              type="checkbox"
                              checked={pinnedTabsBar}
                              onChange={(e) =>
                                handlePinTabsBar(e.target.checked)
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
                      <section className="qj-settings-section" data-settings-sub="nav">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <PanelLeftClose size={15} />
                          </span>
                          <div>
                            <h3>侧栏导航自动收起</h3>
                            <p>
                              默认关闭；开启后点击正文会收起库名与一级导航，把高度让给文件树和目录。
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
                            <span
                              className="qj-switch-track"
                              aria-hidden="true"
                            >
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
                            <span className="qj-shortcut-label">
                              {item.label}
                            </span>
                            <span className="qj-shortcut-keys">
                              {item.keys.map((combo, comboIndex) => (
                                <React.Fragment key={comboIndex}>
                                  {comboIndex > 0 && (
                                    <span className="qj-shortcut-or">/</span>
                                  )}
                                  <span className="qj-shortcut-combo">
                                    {combo.map((keyName, keyIndex) => (
                                      <kbd key={keyIndex}>
                                        {displayShortcutKey(keyName)}
                                      </kbd>
                                    ))}
                                  </span>
                                </React.Fragment>
                              ))}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="qj-settings-note">
                        {IS_MAC
                          ? "当前显示 macOS 快捷键；⌘ 为 Command，⌥ 为 Option，⌃ 为 Control。"
                          : "当前显示 Windows / Linux 快捷键；部分系统级组合键可能被系统占用。"}
                      </p>
                    </section>
                  )}
                  {settingsSection === "about" && (
                    <>
                      <section className="qj-settings-section" data-settings-sub="library">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Info size={15} />
                          </span>
                          <div>
                            <h3>版本与笔记库</h3>
                            <p>
                              笔记优先保存在你自己的设备里，无需注册官方账号；如需多端互通，可按需连接你自己的 WebDAV / 坚果云或 S3 私有云。
                            </p>
                          </div>
                        </div>
                        <div className="qj-settings-about-row">
                          <span className="qj-settings-switch-copy">
                            <strong>当前版本</strong>
                            <span>QNote {APP_VERSION}</span>
                          </span>
                          <span className="qj-settings-path">
                            v{APP_VERSION}
                          </span>
                        </div>
                        <div className="qj-settings-about-row">
                          <span className="qj-settings-switch-copy">
                            <strong>
                              <HardDrive size={12} /> 当前笔记库
                            </strong>
                            <span>所有笔记、附件与闪念都存放在这个目录。</span>
                          </span>
                          <span
                            className="qj-settings-path"
                            title={root || "尚未选择笔记库"}
                          >
                            {root || "尚未选择笔记库"}
                          </span>
                        </div>
                        <div className="qj-settings-actions">
                          <button
                            type="button"
                            className="qj-settings-btn"
                            disabled={
                              busy || status !== "已保存" || android !== false
                            }
                            onClick={() => void pickRoot()}
                          >
                            <FolderOpen size={14} />
                            切换笔记库
                          </button>
                        </div>
                      </section>
                      <section className="qj-settings-section" data-settings-sub="export">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <Download size={15} />
                          </span>
                          <div>
                            <h3>导出全部笔记</h3>
                            <p>
                              把整个笔记库转成 Markdown
                              文件夹，图片等附件一并复制。导出后随时可以用别的编辑器打开，不需要 QNote。
                            </p>
                          </div>
                        </div>
                        <div className="qj-settings-actions">
                          <button
                            type="button"
                            className="qj-settings-btn"
                            disabled={
                              !root ||
                              exporting ||
                              busy ||
                              status !== "已保存" ||
                              android !== false
                            }
                            onClick={() => void exportLibrary()}
                          >
                            <Download size={14} />
                            {exporting ? "正在导出…" : "导出到文件夹"}
                          </button>
                        </div>
                        {exportMessage && (
                          <p className="qj-settings-note">{exportMessage}</p>
                        )}
                      </section>
                      {IS_DEV && (
                        <section className="qj-settings-section" data-settings-sub="prefs">
                          <div className="qj-settings-section-head">
                            <span className="qj-settings-icon">
                              <Sparkles size={15} />
                            </span>
                            <div>
                              <h3>测试数据（DEV）</h3>
                              <p>
                                读取 TestData/.qingji-test-meta.json，导入
                                10 个文件标签与示例收藏（会覆盖当前笔记库的标签数据）。仅在开发模式显示。
                              </p>
                            </div>
                          </div>
                          <div className="qj-settings-actions">
                            <button
                              type="button"
                              className="qj-settings-btn"
                              disabled={
                                !root ||
                                importingTestData ||
                                busy ||
                                status !== "已保存" ||
                                android !== false
                              }
                              onClick={() => void importTestData()}
                            >
                              <Sparkles size={14} />
                              {importingTestData
                                ? "正在导入…"
                                : "导入 TestData 标签与收藏"}
                            </button>
                          </div>
                          {testDataMessage && (
                            <p className="qj-settings-note">
                              {testDataMessage}
                            </p>
                          )}
                        </section>
                      )}
                      <div data-settings-sub="prefs">
                        <SecuritySettingsSection
                          root={root}
                          android={android === true}
                          onRequestUnlock={() => setVaultUnlockOpen(true)}
                          onVaultLocked={() => {
                            setSelected(null);
                            setData(null);
                            setVaultUnlockOpen(true);
                          }}
                        />
                      </div>
                      <section className="qj-settings-section" data-settings-sub="prefs">
                        <div className="qj-settings-section-head">
                          <span className="qj-settings-icon">
                            <RotateCcw size={15} />
                          </span>
                          <div>
                            <h3>偏好设置</h3>
                            <p>设置会立即生效并保存在本机，只影响这台设备。</p>
                          </div>
                        </div>
                        <div className="qj-settings-actions">
                          {!resetConfirm ? (
                            <button
                              type="button"
                              className="qj-settings-btn"
                              onClick={() => setResetConfirm(true)}
                            >
                              <RotateCcw size={14} />
                              恢复默认设置
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="qj-settings-btn is-danger"
                                onClick={resetPreferences}
                              >
                                确认恢复默认
                              </button>
                              <button
                                type="button"
                                className="qj-settings-btn"
                                onClick={() => setResetConfirm(false)}
                              >
                                取消
                              </button>
                              <span className="qj-settings-reset-hint">
                                只重置偏好设置，不会删除笔记、标签或笔记库路径。
                              </span>
                            </>
                          )}
                        </div>
                      </section>
                    </>
                  )}
                </div>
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
                {isAttachmentNote(selected) ? (
                  <DocumentAttachmentPreview
                    root={root}
                    note={selected}
                    data={data}
                    android={android === true}
                    sidebarCollapsed={sidebarCollapsed}
                    onToggleSidebar={() => setSidebarCollapsed(false)}
                    onLibraryChanged={() => refresh(root, folder)}
                    onOpenNote={openPage}
                    onOpenInRightPane={
                      android === false
                        ? async (targetNote) => {
                            // 附件点击「右侧分栏」时，在右侧打开或新建配套笔记（而非重复显示同一份 PDF）
                            const noteName = `${targetNote.name} - 笔记`;
                            const noteRelPath = targetNote.folder
                              ? `${targetNote.folder}/${noteName}.qn`
                              : `${noteName}.qn`;
                            try {
                              await readNote(false, root, noteRelPath);
                            } catch {
                              const createdPath = await invoke<string>("create_note", {
                                root,
                                folder: targetNote.folder,
                                name: noteName,
                                format: "qingji",
                              });
                              await refresh(root, folder);
                              await openInRightPane(
                                {
                                  path: createdPath,
                                  name: noteName,
                                  folder: targetNote.folder,
                                  format: "qingji",
                                },
                                { forceSplit: true },
                              );
                              return;
                            }
                            await openInRightPane(
                              {
                                path: noteRelPath,
                                name: noteName,
                                folder: targetNote.folder,
                                format: "qingji",
                              },
                              { forceSplit: true },
                            );
                          }
                        : undefined
                    }
                    onReload={reload}
                  />
                ) : (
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
                    editorStyle={editorStyle}
                    onEditorStyleChange={handleEditorStyleChange}
                    qaDefaultCollapsed={qaDefaultCollapsed}
                    libraryNotes={notes}
                    onOpenQADropbox={
                      android === false
                        ? () => setQaDropboxOpen(true)
                        : undefined
                    }
                    onConvertMdToQNote={
                      android === false &&
                      root &&
                      selected &&
                      data &&
                      canAutoConvertMdNote(selected)
                        ? async (mdContent) => {
                            if (statusRef.current !== "已保存" || busy) return;
                            try {
                              const converted =
                                await convertMarkdownNoteToQNote({
                                  android: false,
                                  root,
                                  note: selected,
                                  mdContent,
                                  mdRevision: data.revision,
                                });
                              setOpenTabs((tabs) =>
                                tabs.map((t) =>
                                  t.path === selected.path ? converted.note : t,
                                ),
                              );
                              setTabOrder((order) =>
                                order.map((k) =>
                                  k === `note:${selected.path}`
                                    ? `note:${converted.note.path}`
                                    : k,
                                ),
                              );
                              setSelected(converted.note);
                              setData(converted.data);
                              await refresh(root, converted.note.folder);
                            } catch {
                              /* 只读目录或测试替身下保持原样兼容 */
                            }
                          }
                        : undefined
                    }
                    onOpenPage={openPage}
                    onOpenPageInRight={(filename) =>
                      void openPageInRight(filename, selected.folder)
                    }
                    onSubpageCreated={(parentPath) => {
                      void refreshSubpagesForNote(
                        parentPath,
                        selected.folder,
                        selected.format,
                      );
                      setExpandedSubpages((prev) => ({
                        ...prev,
                        [parentPath]: true,
                      }));
                    }}
                    breadcrumbs={
                      pageReturnStack.length > 0
                        ? (() => {
                            const seen = new Set<string>([selected.path]);
                            const items: { label: string; onClick: () => void }[] =
                              [];
                            pageReturnStack.forEach((item, idx) => {
                              if (seen.has(item.note.path)) return;
                              seen.add(item.note.path);
                              items.push({
                                label: item.note.name,
                                onClick: () => void returnToPageIndex(idx),
                              });
                            });
                            return items.length > 0 ? items : undefined;
                          })()
                        : undefined
                    }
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
                    docOutlineOpen={
                      outlinePlacement === "column"
                        ? showOutlineColumn
                        : !sidebarCollapsed &&
                          sidebarTab === "files" &&
                          sidebarMode === "doc" &&
                          Boolean(selected && data && docBridge)
                    }
                    onToggleDocOutline={
                      isOriginDetail || isFocusFullscreen
                        ? undefined
                        : handleToggleDocOutline
                    }
                    onHighlightSplitChange={handleHighlightSplitChange}
                    onFloatPane={
                      android === false ? () => void floatMainPane() : undefined
                    }
                    initialHeading={pendingHeading}
                    headerLeading={
                      sidebarCollapsed && !isOriginDetail ? (
                        <SidebarExpandButton
                          onClick={() => setSidebarCollapsed(false)}
                        />
                      ) : null
                    }
                    headerExtra={
                      <NoteTagBar
                        tags={fileTags[selected.path] || []}
                        pool={fileTagPool}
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
                      removeRecentFile(root, selected.path);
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
                        name: noteNameFromFilename(filename),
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
                        noteNameFromFilename(filename),
                      );
                      renameRecentFile(root, selected.path, {
                        path: renamed.path,
                        name: noteNameFromFilename(filename),
                        folder: selected.folder,
                        format: selected.format,
                      });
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
                                  name: noteNameFromFilename(filename),
                                },
                              }
                            : item,
                        ),
                      );
                      setSelected({
                        path: renamed.path,
                        name: noteNameFromFilename(filename),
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
                )}
              </ErrorBoundary>
            </div>
          ) : (
            <main className="empty">
              <BookOpen size={34} />
              <h1>给思绪留一点空间</h1>
              <p>
                {isTauri()
                  ? "选择一个笔记文件夹，开始记录。"
                  : "请在 QNote 桌面应用中选择笔记文件夹。"}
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
      {rightPaneNote && !isFocusFullscreen && viewMode !== "suiji" && (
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
            android={android === true}
            readOnly={
              android === true || rightPaneNote.note.path === selected?.path
            }
            editorStyle={editorStyle}
            onEditorStyleChange={handleEditorStyleChange}
            qaDefaultCollapsed={qaDefaultCollapsed}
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
            onOpenPageInRight={(filename) =>
              void openPageInRight(filename, rightPaneNote.note.folder)
            }
            onSubpageCreated={(parentPath) => {
              void refreshSubpagesForNote(
                parentPath,
                rightPaneNote.note.folder,
                rightPaneNote.note.format,
              );
              setExpandedSubpages((prev) => ({ ...prev, [parentPath]: true }));
            }}
            onDeleted={() => {
              removeNoteMeta(root, rightPaneNote.note.path);
              removeRecentFile(root, rightPaneNote.note.path);
              setRightPaneNote(null);
              void refresh(root, folder);
            }}
            onSavedCopy={(copy) => {
              const filename = copy.path.split("/").pop() || copy.path;
              setRightPaneNote({
                note: {
                  path: copy.path,
                  name: noteNameFromFilename(filename),
                  folder: rightPaneNote.note.folder,
                  format: rightPaneNote.note.format,
                },
                data: { content: copy.content, revision: copy.revision },
              });
              void refresh(root, folder);
            }}
            onRenamed={(renamed) => {
              const oldPath = rightPaneNote.note.path;
              const filename = renamed.path.split("/").pop() || renamed.path;
              const newTitle = noteNameFromFilename(filename);
              renameNoteMeta(root, oldPath, renamed.path, newTitle);
              // 若改名的是当前左侧父文档引用的子页面，自动同步更新左侧卡片/链接标题与路径
              if (selected && docBridge?.syncSubpageRef) {
                const oldRel = computeRelativeSubpagePath(
                  selected.folder,
                  oldPath,
                );
                const newRel = computeRelativeSubpagePath(
                  selected.folder,
                  renamed.path,
                );
                const synced = docBridge.syncSubpageRef(
                  oldRel,
                  newRel,
                  newTitle,
                );
                if (synced) {
                  setTimeout(() => {
                    void refreshSubpagesForNote(
                      selected.path,
                      selected.folder,
                      selected.format,
                    );
                  }, 120);
                }
              }
              setRightPaneNote({
                note: {
                  path: renamed.path,
                  name: newTitle,
                  folder: rightPaneNote.note.folder,
                  format: rightPaneNote.note.format,
                },
                data: { content: renamed.content, revision: renamed.revision },
              });
              void refresh(root, folder);
            }}
            onClose={() => setRightPaneNote(null)}
            onFloat={
              android === false ? () => void floatRightPane() : undefined
            }
          />
        </>
      )}
      {creatingFolder && (
        <InputDialog
          icon={<FolderPlus size={18} strokeWidth={1.9} />}
          title="新建文件夹"
          subtitle={
            <>
              <span>创建在</span>
              <span className="qj-dialog-path">
                <Folder size={12} strokeWidth={2.2} aria-hidden="true" />
                <span>{createFolderTarget || "根目录"}</span>
              </span>
              {folder && (
                <button
                  type="button"
                  className="qj-dialog-target-toggle"
                  onClick={() =>
                    setCreateFolderTarget((prev) => (prev ? "" : folder))
                  }
                >
                  {createFolderTarget
                    ? "切到根目录"
                    : `切回 ${folder.split("/").pop()}`}
                </button>
              )}
            </>
          }
          label="文件夹名称"
          inputId="folder-name"
          value={newName}
          onChange={(v) => {
            setNewName(v);
            setCreationError("");
          }}
          onSubmit={() => void createFolder()}
          onClose={() => setCreatingFolder(false)}
          error={creationError}
          hint="文件夹会出现在左侧文件树中，可用于归类笔记。"
          submitLabel="创建"
          submitBusyLabel="创建中…"
          busy={busy}
          submitDisabled={!newName.trim()}
          placeholder="输入文件夹名称"
        />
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
              {isSuijiPath(trashingFolder) ? "删除闪念文件夹" : trashCopy().title}
            </h2>
            {isSuijiPath(trashingFolder) && (
              <p className="qj-suiji-delete-warn">
                {`这是「闪念」的记录目录，${trashCopy().afterVerb}「闪念」页中对应日期的全部闪念记录将被一并移除。`}
              </p>
            )}
            <p>
              {`“${trashingFolder.split("/").pop()}”及其中全部文件夹、笔记、附件和其他文件将一起${trashCopy().destination}。其他笔记中指向这些内容的链接可能失效；云盘也可能同步此操作。`}
            </p>
            {folderError && <p role="alert">{folderError}</p>}
            <div className="dialog-actions">
              <button
                type="button"
                className="qj-dialog-btn is-ghost"
                disabled={busy}
                onClick={() => setTrashingFolder(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="qj-dialog-btn is-danger"
                disabled={busy}
                onClick={() => void trashFolder()}
              >
                {busy ? trashCopy().busy : trashCopy().menu}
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
              {isSuijiPath(trashingNote.path) ? "删除闪念文件" : trashCopy().title}
            </h2>
            {isSuijiPath(trashingNote.path) ? (
              <p className="qj-suiji-delete-warn">
                {`“${trashingNote.name}.md”是「闪念」的每日记录文件。${trashCopy().afterVerb}，「闪念」页中该日期的全部闪念内容将被移除，云盘也可能同步此操作。`}
              </p>
            ) : (
              <p>
                {`“${trashingNote.name}”将${trashCopy().destination}。其他笔记中指向此文件的链接可能失效；云盘也可能同步此操作。`}
              </p>
            )}
            {folderError && <p role="alert">{folderError}</p>}
            <div className="dialog-actions">
              <button
                type="button"
                className="qj-dialog-btn is-ghost"
                disabled={busy}
                onClick={() => setTrashingNote(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="qj-dialog-btn is-danger"
                disabled={busy}
                onClick={() => void trashNoteFromTree()}
              >
                {busy ? trashCopy().busy : trashCopy().menu}
              </button>
            </div>
          </section>
        </div>
      )}
      {renamingFolder && (
        <InputDialog
          icon={<FolderPlus size={18} strokeWidth={1.9} />}
          title="重命名文件夹"
          subtitle={
            <>
              <span>原名称</span>
              <span className="qj-dialog-path">
                <Folder size={12} strokeWidth={2.2} aria-hidden="true" />
                <span>{renamingFolder.split("/").pop() || renamingFolder}</span>
              </span>
            </>
          }
          label="文件夹名称"
          inputId="rename-folder"
          value={newName}
          onChange={(v) => {
            setNewName(v);
            setFolderError("");
          }}
          onSubmit={() => void renameFolder()}
          onClose={() => setRenamingFolder(null)}
          error={folderError}
          hint="文件夹中的笔记和附件会一起保留；其他位置引用它们的链接不会自动更新。"
          submitLabel="重命名"
          submitBusyLabel="正在重命名…"
          busy={busy}
          submitDisabled={!newName.trim()}
          selectOnFocus
        />
      )}
      {renamingNote && (
        <InputDialog
          icon={<FileText size={18} strokeWidth={1.9} />}
          title="重命名文件"
          subtitle={
            <>
              <span>原名称</span>
              <span className="qj-dialog-path">
                <FileText size={12} strokeWidth={2.2} aria-hidden="true" />
                <span>{renamingNote.name}</span>
              </span>
            </>
          }
          label="文件名称"
          inputId="rename-sidebar-note"
          value={newName}
          onChange={(v) => {
            setNewName(v);
            setFolderError("");
          }}
          onSubmit={() => void renameSidebarNote()}
          onClose={() => setRenamingNote(null)}
          error={folderError}
          hint="仅修改文件名，笔记内容与所在位置保持不变。"
          submitLabel="重命名"
          submitBusyLabel="正在重命名…"
          busy={busy}
          submitDisabled={!newName.trim()}
          selectOnFocus
        />
      )}
      {creating && (
        <InputDialog
          icon={
            newNoteKind === "qa" ? (
              <MessageCircleQuestion size={18} strokeWidth={1.9} />
            ) : (
              <FileText size={18} strokeWidth={1.9} />
            )
          }
          title={newNoteKind === "qa" ? "新建问答笔记" : "新建笔记"}
          subtitle={
            <>
              <span>保存到</span>
              <span className="qj-dialog-path">
                <Folder size={12} strokeWidth={2.2} aria-hidden="true" />
                <span>
                  {createTargetFolder ||
                    (newNoteKind === "qa" ? DIALOG_FOLDER_NAME : "根目录")}
                </span>
              </span>
            </>
          }
          label={newNoteKind === "qa" ? "问答主题" : "笔记名称"}
          inputId="new-name"
          value={newName}
          onChange={(v) => {
            setNewName(v);
            setCreationError("");
          }}
          onSubmit={() => void create()}
          onClose={() => setCreating(false)}
          error={creationError}
          hint={
            newNoteKind === "qa"
              ? "将自动插入问答块，支持逐题展开与一键背诵。"
              : "创建后会立即打开，可在左侧文件树中随时重命名。"
          }
          submitLabel="创建"
          submitBusyLabel="创建中…"
          busy={busy}
          submitDisabled={!newName.trim()}
          placeholder={
            newNoteKind === "qa" ? "输入问答或背诵主题" : "输入笔记名称"
          }
        />
      )}
      {folderContextMenu && (
        <AdaptiveFixedMenu
          className="qj-folder-context-menu"
          ariaLabel="文件夹操作菜单"
          anchorX={folderContextMenu.x}
          anchorY={folderContextMenu.y}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              togglePinTreeItem(`folder:${target}`);
            }}
          >
            <Pin
              size={14}
              fill={
                pinnedTreeKeys.includes(`folder:${folderContextMenu.folder}`)
                  ? "currentColor"
                  : "none"
              }
            />
            <span>
              {pinnedTreeKeys.includes(`folder:${folderContextMenu.folder}`)
                ? "取消置顶"
                : "置顶到文件树顶部"}
            </span>
          </button>
          {android === false && root && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = folderContextMenu.folder;
                setFolderContextMenu(null);
                void invoke("reveal_in_finder", { root, path: target }).catch(
                  (e) => setError(errorText(e)),
                );
              }}
            >
              <FolderOpen size={14} />
              <span>在{fileManagerName()}中打开</span>
            </button>
          )}
          {!isDialogPath(folderContextMenu.folder) && (
            <button
              type="button"
              role="menuitem"
              aria-label={`在文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder} 中新建笔记`}
              onClick={() => {
                const target = folderContextMenu.folder;
                setFolderContextMenu(null);
                openCreateDialog(target, "normal");
              }}
            >
              <Plus size={14} />
              <span>新建笔记</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            aria-label={`在文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder} 中新建问答`}
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              openCreateDialog(target, "qa");
            }}
          >
            <MessageCircleQuestion size={14} className="tree-dialog-icon" />
            <span>新建问答</span>
          </button>
          <button
            type="button"
            role="menuitem"
            title="在这个文件夹里再建一个子文件夹"
            aria-label={`在文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder} 中新建文件夹`}
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              selectionRequest.current++;
              setCreationError("");
              setNewName("");
              setCreateFolderTarget(target);
              setCreatingFolder(true);
            }}
          >
            <FolderPlus size={14} />
            <span>新建文件夹</span>
          </button>
          {android !== true && (
            <button
              type="button"
              role="menuitem"
              title="将本地 Markdown 或 .qn 笔记导入此文件夹"
              onClick={() => {
                const target = folderContextMenu.folder;
                setFolderContextMenu(null);
                setImportModal({ open: true, targetFolder: target });
              }}
            >
              <Upload size={14} />
              <span>导入笔记到此处…</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            title="给这个文件夹换个名字"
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
            <Pencil size={14} />
            <span>重命名文件夹</span>
          </button>
          <div className="qj-menu-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="danger"
            aria-label={`将文件夹 ${folderContextMenu.folder.split("/").pop() || folderContextMenu.folder} ${trashCopy().menu}`}
            onClick={() => {
              const target = folderContextMenu.folder;
              setFolderContextMenu(null);
              selectionRequest.current++;
              setFolderError("");
              setTrashingFolder(target);
            }}
          >
            <Trash2 size={14} />
            <span>{trashCopy().menu}</span>
          </button>
        </AdaptiveFixedMenu>
      )}
      {noteContextMenu && (
        <AdaptiveFixedMenu
          className="qj-folder-context-menu"
          ariaLabel="文件操作菜单"
          anchorX={noteContextMenu.x}
          anchorY={noteContextMenu.y}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = noteContextMenu.note;
              setNoteContextMenu(null);
              togglePinTreeItem(`note:${target.path}`);
            }}
          >
            <Pin
              size={14}
              fill={
                pinnedTreeKeys.includes(`note:${noteContextMenu.note.path}`)
                  ? "currentColor"
                  : "none"
              }
            />
            <span>
              {pinnedTreeKeys.includes(`note:${noteContextMenu.note.path}`)
                ? "取消置顶"
                : "置顶到文件树顶部"}
            </span>
          </button>
          {android === false && root && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = noteContextMenu.note;
                setNoteContextMenu(null);
                void invoke("reveal_in_finder", {
                  root,
                  path: target.path,
                }).catch((e) => setError(errorText(e)));
              }}
            >
              <FolderOpen size={14} />
              <span>在{fileManagerName()}中打开</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = noteContextMenu.note;
              setNoteContextMenu(null);
              void openInRightPane(target, { forceSplit: true });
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
                void openFloatingNoteWindow(root, target);
              }}
            >
              <PictureInPicture2 size={14} />
              <span>以悬浮窗打开</span>
            </button>
          )}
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
          <div className="qj-menu-sep" role="separator" />
          {!isDialogPath(noteContextMenu.note.folder || "") && (
            <button
              type="button"
              role="menuitem"
              aria-label={`在同级目录中新建笔记`}
              onClick={() => {
                const targetFolder = noteContextMenu.note.folder || "";
                setNoteContextMenu(null);
                openCreateDialog(targetFolder, "normal");
              }}
            >
              <Plus size={14} />
              <span>新建笔记</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            aria-label={`在同级目录中新建问答`}
            onClick={() => {
              const targetFolder = noteContextMenu.note.folder || "";
              setNoteContextMenu(null);
              openCreateDialog(targetFolder, "qa");
            }}
          >
            <MessageCircleQuestion size={14} className="tree-dialog-icon" />
            <span>新建问答</span>
          </button>
          <button
            type="button"
            role="menuitem"
            title="在这个文件所在目录中新建文件夹"
            aria-label={`在同级目录中新建文件夹`}
            onClick={() => {
              const targetFolder = noteContextMenu.note.folder || "";
              setNoteContextMenu(null);
              selectionRequest.current++;
              setCreationError("");
              setNewName("");
              setCreateFolderTarget(targetFolder);
              setCreatingFolder(true);
            }}
          >
            <FolderPlus size={14} />
            <span>新建文件夹</span>
          </button>
          <div className="qj-menu-sep" role="separator" />
          {android === false && !isClipNotePath(root, noteContextMenu.note.path) && (
            <button
              type="button"
              role="menuitem"
              title="修改这篇笔记的名称"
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
              <Pencil size={14} />
              <span>重命名</span>
            </button>
          )}
          <div className="qj-menu-sep" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="danger"
            aria-label={`将文件 ${noteContextMenu.note.name} ${trashCopy().menu}`}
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
                : trashCopy().menu}
            </span>
          </button>
        </AdaptiveFixedMenu>
      )}
      {tabContextMenu &&
        (() => {
          const targetPinned = pinnedTabKeys.includes(
            tabKey(tabContextMenu.tab),
          );
          return (
            <AdaptiveFixedMenu
              className="qj-folder-context-menu"
              ariaLabel="标签页操作菜单"
              anchorX={tabContextMenu.x}
              anchorY={tabContextMenu.y}
            >
              <button
                type="button"
                role="menuitem"
                title={
                  targetPinned
                    ? "取消钉住后即可通过 ⌘W 关闭"
                    : "钉住后无法通过 ⌘W 误关"
                }
                onClick={() => {
                  const target = tabContextMenu.tab;
                  setTabContextMenu(null);
                  togglePinTab(target);
                }}
              >
                {targetPinned ? <PinOff size={14} /> : <Pin size={14} />}
                <span>{targetPinned ? "取消钉住" : "钉住标签页"}</span>
              </button>
              {tabContextMenu.tab.kind === "note" && (
                <button
                  type="button"
                  role="menuitem"
                  title="在右侧双栏打开此笔记"
                  onClick={() => {
                    const target = tabContextMenu.tab;
                    setTabContextMenu(null);
                    if (target.kind === "note") {
                      void openInRightPane(target.note, { forceSplit: true });
                    }
                  }}
                >
                  <Columns2 size={14} />
                  <span>双栏显示</span>
                </button>
              )}
              {tabContextMenu.tab.kind === "note" && android !== true && root && (
                <button
                  type="button"
                  role="menuitem"
                  title="在独立悬浮窗口中打开此笔记"
                  onClick={() => {
                    const target = tabContextMenu.tab;
                    setTabContextMenu(null);
                    if (target.kind === "note") {
                      void openFloatingNoteWindow(root, target.note);
                    }
                  }}
                >
                  <PictureInPicture2 size={14} />
                  <span>悬浮显示</span>
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                disabled={targetPinned}
                title={
                  targetPinned
                    ? "已钉住，需先取消钉住才能关闭"
                    : "关闭当前标签页"
                }
                onClick={() => {
                  const target = tabContextMenu.tab;
                  setTabContextMenu(null);
                  closeUnifiedTab(target);
                }}
              >
                <X size={14} />
                <span>关闭当前</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={unifiedTabs.length <= 1}
                title="关闭除当前与已钉住以外的标签页"
                onClick={() => {
                  const target = tabContextMenu.tab;
                  setTabContextMenu(null);
                  closeOtherTabs(target);
                }}
              >
                <span className="qj-menu-icon-placeholder" aria-hidden="true" />
                <span>关闭其他</span>
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={unifiedTabs.length === 0}
                title="关闭所有未钉住的标签页"
                onClick={() => {
                  setTabContextMenu(null);
                  closeAllTabs();
                }}
              >
                <span className="qj-menu-icon-placeholder" aria-hidden="true" />
                <span>关闭所有</span>
              </button>
            </AdaptiveFixedMenu>
          );
        })()}
      {tagPicker && (
        <TagPicker
          x={tagPicker.x}
          y={tagPicker.y}
          tags={fileTagPool}
          selected={fileTags[tagPicker.note.path] || []}
          title={`文件标签 · ${tagPicker.note.name}`}
          onToggle={(tag) => {
            toggleNoteTag(root, tagPicker.note.path, tag);
          }}
          onCreate={(tag) => {
            if (!handleCreateFileTag(tag)) return false;
            toggleNoteTag(root, tagPicker.note.path, tag);
            return true;
          }}
          onClose={() => setTagPicker(null)}
        />
      )}
      {batchTagPicker && (
        <TagPicker
          x={batchTagPicker.x}
          y={batchTagPicker.y}
          tags={fileTagPool}
          // 批量：只有全部选中笔记都带这个标签才算「已选」，点一下才全摘掉；
          // 否则点一下是给缺的补上，不会误删已有标签。
          selected={fileTagPool.filter((tag) =>
            batchTagPicker.paths.every((p) => (fileTags[p] || []).includes(tag)),
          )}
          title={`批量标签 · ${batchTagPicker.label}`}
          onToggle={(tag) => {
            const allHave = batchTagPicker.paths.every((p) =>
              (fileTags[p] || []).includes(tag),
            );
            if (allHave) {
              removeTagFromNotes(root, batchTagPicker.paths, tag);
            } else {
              addTagToNotes(root, batchTagPicker.paths, tag);
            }
          }}
          onCreate={(tag) => {
            if (!handleCreateFileTag(tag)) return false;
            addTagToNotes(root, batchTagPicker.paths, tag);
            return true;
          }}
          onClose={() => setBatchTagPicker(null)}
        />
      )}
      {moveDialog && (
        <MoveTargetDialog
          rootName={
            root ? root.split("/").filter(Boolean).pop() || "根目录" : "根目录"
          }
          folders={allFolderPaths}
          moving={
            moveDialog.kind === "note"
              ? {
                  kind: "note",
                  path: moveDialog.note.path,
                  label: moveDialog.label,
                }
              : moveDialog.kind === "folder"
                ? {
                    kind: "folder",
                    path: moveDialog.path,
                    label: moveDialog.label,
                  }
                : {
                    kind: "batch",
                    paths: moveDialog.paths,
                    label: moveDialog.label,
                  }
          }
          busy={moveBusy}
          error={moveError}
          onConfirm={(target) => void confirmMove(target)}
          onClose={() => {
            if (moveBusy) return;
            setMoveDialog(null);
            setMoveError("");
          }}
        />
      )}
      {searchOpen && (
        <SearchOverlay
          query={query}
          results={searchResults}
          bodyMatches={bodyMatches}
          loading={searchLoading}
          bodySearching={bodySearching}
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
      {importModal.open && root && android !== true && (
        <Suspense fallback={null}>
          <ImportModal
            root={root}
            folders={folders}
            initialFolder={importModal.targetFolder}
            initialDroppedPaths={importModal.droppedPaths}
            onClose={() => setImportModal({ open: false, targetFolder: "" })}
            onImported={(res, targetFolder) => {
              void refresh(root, targetFolder).then(() => {
                const firstPath = res.importedPaths[0];
                if (firstPath) {
                  const lastSlash = firstPath.lastIndexOf("/");
                  const noteFolder =
                    lastSlash >= 0 ? firstPath.slice(0, lastSlash) : "";
                  const name = (
                    lastSlash >= 0 ? firstPath.slice(lastSlash + 1) : firstPath
                  ).replace(/\.(?:qn|md)$/i, "");
                  void select({
                    path: firstPath,
                    name,
                    folder: noteFolder,
                    format: "qingji",
                  });
                }
              });
            }}
          />
        </Suspense>
      )}
      {qaDropboxOpen && root && (
        <Suspense fallback={null}>
          <QADropboxModal
            notes={notes}
            currentNote={selected}
            onClose={() => setQaDropboxOpen(false)}
            onSubmitEntries={handleSubmitQADropbox}
            onOpenTargetNote={(path) => {
              const found = notes.find((n) => n.path === path);
              if (found) {
                void select(found);
              } else {
                const lastSlash = path.lastIndexOf("/");
                const targetFolder = lastSlash >= 0 ? path.slice(0, lastSlash) : "";
                const name = (lastSlash >= 0 ? path.slice(lastSlash + 1) : path).replace(
                  /\.(?:qn|md)$/i,
                  "",
                );
                void select({
                  path,
                  name,
                  folder: targetFolder,
                  format: "qingji",
                });
              }
            }}
          />
        </Suspense>
      )}
      {root && android === false && (
        <VaultUnlockModal
          open={vaultUnlockOpen}
          root={root}
          onUnlocked={() => {
            setVaultUnlockOpen(false);
            setError("");
            void refresh(root, folder);
            if (selected) void select(selected);
          }}
          onClose={() => setVaultUnlockOpen(false)}
        />
      )}
      <SyncFloatingToast android={false} />
      <GlobalHoverPreview />
      {treeDrag && treeDragPos && (
        <div
          className={
            "qj-tree-drag-ghost" + (treeDrop ? " has-target" : "")
          }
          style={{
            transform: `translate3d(${treeDragPos.x + 14}px, ${treeDragPos.y + 12}px, 0)`,
          }}
          aria-hidden="true"
        >
          {treeDrag.kind === "folder" ? (
            <Folder size={14} />
          ) : (
            <FileText size={14} />
          )}
          <span className="qj-tree-drag-ghost-name">{treeDrag.label}</span>
          {treeDrop && (
            <span className="qj-tree-drag-ghost-target">
              移入「{treeDrop.label}」
            </span>
          )}
        </div>
      )}
    </div>
  );
}
const rootElement = document.getElementById("root");
if (rootElement) {
  migrateEditorStyleStorage();
  installContextMenuGuard();
  const floatingParams = readFloatingWindowParams(window.location.search);
  createRoot(rootElement).render(
    <React.StrictMode>
      <ErrorBoundary fallbackTitle="QNote 遇到未预期异常">
        <ToolbarTooltipOverlay />
        {floatingParams ? (
          <Suspense fallback={<main className="empty">正在打开…</main>}>
            <FloatingNoteWindow
              root={floatingParams.root}
              initialNote={floatingParams.note}
            />
          </Suspense>
        ) : (
          <App />
        )}
      </ErrorBoundary>
    </React.StrictMode>,
  );
}
