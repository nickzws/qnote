import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Cloud,
  Code2,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  Highlighter,
  Layers,
  ListTree,
  Lock,
  MessageCircleQuestion,
  MoreHorizontal,
  Plus,
  Search,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Underline as UnderlineIcon,
  Unlock,
  User,
  X,
} from "lucide-react";
import type { EditorDocBridge } from "../EditorPane";
import { CalendarPane } from "../components/CalendarPane";
import {
  SuijiPane,
  type SuijiFilterState,
} from "../components/SuijiPane";
import { TasksAggregatePane } from "../components/TasksAggregatePane";
import { DocumentPanel } from "../components/DocumentPanel";
import { TagViewPane } from "../components/TagViewPane";
import { CloudSyncPanel } from "../components/CloudSyncPanel";
import { SyncFloatingToast } from "../components/SyncFloatingToast";
import {
  formatSyncClock,
  isSyncConfigReady,
  loadDirtyQueue,
  loadWebDavConfig,
} from "../webdavSync";
import {
  clearSyncUnreadBadge,
  enqueueNoteSync,
  getSyncSnapshot,
  requestSmartWebDavSync,
  scheduleForegroundSyncCheck,
  useSyncStatus,
} from "../syncStatus";
import {
  removeRecentFile,
  seedRecentFilesFromNotes,
} from "../recentFiles";
import { createFileTag, removeTagFromAllNotes, useTagStore } from "../tags";
import { resolveNoteLink } from "../links";
import { FolderDirectoryPane } from "../FolderDirectoryPane";
import {
  loadContentWidth,
  saveContentWidth,
  subscribeContentWidth,
  type ContentWidth,
} from "../contentWidth";
import { RecitationPane } from "../RecitationPane";
import {
  DIALOG_FOLDER_NAME,
  isDialogPath,
  type QAItem,
} from "../folderDirectory";
import {
  buildDailyNoteTemplateDoc,
  formatDailyNoteTarget,
  loadShowDailyNotesInFiles,
  saveShowDailyNotesInFiles,
} from "../libraryViews";
import { encodeMarkdownAsQNoteDocument } from "../qaDropbox";
import {
  canAutoConvertMdNote,
  convertMarkdownNoteToQNote,
} from "../noteConversion";
import {
  decodeDocument,
  encodeDocument,
  readEditorStyle,
  EDITOR_STYLE_OPTIONS,
  type EditorStyle,
} from "../model";
import {
  chooseLibrary,
  createAndroidDirectory,
  deleteAndroidDirectory,
  deleteAndroidNote,
  listDirectory,
  listNotes,
  pickAndroidMarkdownFiles,
  readNote,
  writeAndroidNote,
} from "../storage";
import {
  isSuijiPath,
  loadSuijiTagCollection,
  loadSuijiTagLevels,
  migrateLocalStorageSuijiToVault,
  saveSuijiTagCollection,
  saveSuijiTagLevels,
  type SuijiTagLevel,
} from "../suiji";
import {
  applyAppTheme,
  loadAppTheme,
  saveAppTheme,
  APP_THEMES,
  type AppThemeId,
} from "../theme";
import {
  TAPE_CLICK_OPTIONS,
  saveTapeSettings,
  useTapeSettings,
  type ReviewMaskMode,
} from "../tapeSettings";
import {
  DEFAULT_FONT_SIZE_OPTIONS,
  DEFAULT_TEXT_COLOR_PRESETS,
  EDITOR_FONT_PRESETS,
  applyEditorTypography,
  loadEditorTypography,
  saveEditorTypography,
  syncTypographyForEditorStyle,
  type EditorTypographySettings,
} from "../typography";
import type { Data, Note } from "../types";
import { AndroidCreateSheet, type AndroidCreateKind } from "./AndroidCreateSheet";
import { AndroidFilesView } from "./AndroidFilesView";
import { useAndroidScrollSync } from "./scrollSync";
import { isAndroidWebPreview, MOCK_ANDROID_ROOT } from "./mockStorage";
import "./android.css";
import "../openArtifactMobile.css";

const EditorPane = lazy(() => import("../EditorPane"));

const ROOT_KEY = "qingji.root";
const EDITOR_STYLE_KEY = "qingji.editor-style";
/** 手机端上下滑动触发云同步的最小间隔，避免惯性滚动与阅读时频繁请求 */
const SCROLL_SYNC_COOLDOWN_MS = 30_000;

export type AndroidTab = "files" | "suiji" | "tasks" | "calendar";

type AndroidOverlayView =
  | { kind: "none" }
  | { kind: "note"; note: Note; data: Data; heading?: string }
  | { kind: "directory"; folder: string }
  | { kind: "recite"; folder: string; items: QAItem[]; startIndex: number }
  | { kind: "search" }
  | { kind: "tags" }
  | { kind: "settings" }
  | { kind: "cloudSync" };

const errorText = (e: unknown) =>
  typeof e === "string"
    ? e
    : e instanceof Error
      ? e.message
      : "操作未能完成，请重试。";

export function AndroidApp() {
  const syncStatus = useSyncStatus();
  const [root, setRoot] = useState(() => {
    if (isAndroidWebPreview()) return MOCK_ANDROID_ROOT;
    return localStorage.getItem(ROOT_KEY) || "";
  });
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [qaDefaultCollapsed, setQaDefaultCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("qingji.qa-default-collapsed") === "true";
    } catch {
      return false;
    }
  });
  const handleQaDefaultCollapsedChange = (next: boolean) => {
    setQaDefaultCollapsed(next);
    try {
      localStorage.setItem("qingji.qa-default-collapsed", next ? "true" : "false");
    } catch {
      /* ignore */
    }
  };
  // 正文页宽与桌面端共用同一份数据（src/contentWidth.ts）
  const [contentWidth, setContentWidth] = useState<ContentWidth>(() =>
    loadContentWidth(),
  );
  useEffect(() => subscribeContentWidth((next) => setContentWidth(next)), []);
  const handleWidthChange = (next: ContentWidth) => {
    setContentWidth(next);
    saveContentWidth(next);
  };
  const tagStore = useTagStore(root);
  const [tab, setTab] = useState<AndroidTab>("files");
  // 记录已访问过的一级标签页并常驻挂载，切换标签或打开笔记后再回来无需重新加载
  const [visitedTabs, setVisitedTabs] = useState<Set<AndroidTab>>(
    () => new Set<AndroidTab>(["files"]),
  );
  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, [tab]);
  // 笔记正文内存缓存：再次打开同一篇笔记时零等待瞬开，并在后台静默校对最新版本
  const noteCacheRef = useRef<Map<string, Data>>(new Map());
  const [overlay, setOverlay] = useState<AndroidOverlayView>({ kind: "none" });
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // 安卓软键盘弹出时同步 visualViewport 高度，避免顶部操作栏被系统滚动顶出视野
  const [vvStyle, setVvStyle] = useState<{ height?: string; top?: string }>({});
  useEffect(() => {
    if (overlay.kind !== "note") {
      setVvStyle({});
      return;
    }
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = () => {
      setVvStyle({
        height: `${Math.round(vv.height)}px`,
        top: `${Math.round(vv.offsetTop)}px`,
      });
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    };
    syncViewport();
    vv.addEventListener("resize", syncViewport);
    vv.addEventListener("scroll", syncViewport);
    return () => {
      vv.removeEventListener("resize", syncViewport);
      vv.removeEventListener("scroll", syncViewport);
    };
  }, [overlay.kind]);

  // Nested folder tree state (always rooted at "")
  const [folders, setFolders] = useState<string[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [activeFolder, setActiveFolder] = useState("");
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const expandedRef = useRef<Record<string, boolean>>({});
  const [folderChildren, setFolderChildren] = useState<
    Record<string, { folders: string[]; notes: Note[] }>
  >({});

  // Create bottom sheet
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState("");
  const [noteMoreOpen, setNoteMoreOpen] = useState(false);
  const [noteDeleteConfirm, setNoteDeleteConfirm] = useState(false);

  // Suiji state
  const [suijiFilter, setSuijiFilter] = useState<SuijiFilterState>({
    quick: "all",
    tag: null,
    date: null,
  });
  const [suijiSavedTags, setSuijiSavedTags] = useState<string[]>(() =>
    loadSuijiTagCollection(localStorage.getItem(ROOT_KEY) || ""),
  );
  const [suijiTagLevels, setSuijiTagLevels] = useState<
    Record<string, SuijiTagLevel>
  >(() => loadSuijiTagLevels(localStorage.getItem(ROOT_KEY) || ""));
  const [suijiJumpDate, setSuijiJumpDate] = useState<{
    date: string;
    seq: number;
  } | null>(null);
  const [suijiQuickComposer, setSuijiQuickComposer] = useState<{
    seq: number;
    initialText?: string;
  } | null>(null);
  // Mobile on-demand outline drawer, lock, and save state
  const [noteDocBridge, setNoteDocBridge] = useState<EditorDocBridge | null>(
    null,
  );
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [maskSheetOpen, setMaskSheetOpen] = useState(false);
  const [noteScrolled, setNoteScrolled] = useState(false);
  const [mobileLocked, setMobileLocked] = useState(false);
  const [noteSaveStatus, setNoteSaveStatus] = useState("已保存");
  const noteSaveStatusRef = useRef(noteSaveStatus);
  noteSaveStatusRef.current = noteSaveStatus;
  const [saveSignal, setSaveSignal] = useState(0);
  const [saveFlash, setSaveFlash] = useState(false);
  const saveFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Note reader back stack
  const [noteStack, setNoteStack] = useState<{ note: Note; data: Data }[]>([]);
  const [showDailyNotesInFiles, setShowDailyNotesInFiles] = useState<boolean>(
    () => loadShowDailyNotesInFiles(),
  );
  const handleShowDailyNotesInFilesChange = (next: boolean) => {
    setShowDailyNotesInFiles(next);
    saveShowDailyNotesInFiles(next);
  };
  const [backExitHint, setBackExitHint] = useState(false);
  const lastRootBackAtRef = useRef(0);
  const backExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleManualSaveTap = useCallback(() => {
    setSaveSignal((s) => s + 1);
    setSaveFlash(true);
    if (saveFlashTimerRef.current) clearTimeout(saveFlashTimerRef.current);
    saveFlashTimerRef.current = setTimeout(() => setSaveFlash(false), 1600);
  }, []);

  const handleGoBackOverlay = useCallback(() => {
    if (noteDeleteConfirm) {
      setNoteDeleteConfirm(false);
      return true;
    }
    if (noteMoreOpen) {
      setNoteMoreOpen(false);
      return true;
    }
    if (maskSheetOpen) {
      setMaskSheetOpen(false);
      return true;
    }
    if (outlineOpen) {
      setOutlineOpen(false);
      return true;
    }
    if (createOpen) {
      setCreateOpen(false);
      return true;
    }
    const calOverlay = (
      window as unknown as {
        __qnoteCalendarCloseOverlay?: () => boolean;
      }
    ).__qnoteCalendarCloseOverlay;
    if (calOverlay?.()) return true;
    const tasksOverlay = (
      window as unknown as {
        __qnoteTasksCloseOverlay?: () => boolean;
      }
    ).__qnoteTasksCloseOverlay;
    if (tasksOverlay?.()) return true;
    // 闪念内部的详情页 / 操作面板 / 分享图优先关闭
    const suijiOverlay = (
      window as unknown as {
        __qnoteSuijiCloseOverlay?: () => boolean;
      }
    ).__qnoteSuijiCloseOverlay;
    if (suijiOverlay?.()) return true;
    if (overlay.kind === "note") {
      setMobileLocked(false);
      const prev = noteStack[noteStack.length - 1];
      if (prev) {
        setNoteStack((s) => s.slice(0, -1));
        setOverlay({ kind: "note", note: prev.note, data: prev.data });
      } else {
        setOverlay({ kind: "none" });
      }
      return true;
    }
    if (overlay.kind === "recite") {
      setOverlay({ kind: "directory", folder: overlay.folder });
      return true;
    }
    if (overlay.kind === "cloudSync") {
      setOverlay({ kind: "settings" });
      return true;
    }
    if (overlay.kind === "settings") {
      setOverlay({ kind: "none" });
      setTab("files");
      return true;
    }
    if (
      overlay.kind === "directory" ||
      overlay.kind === "search" ||
      overlay.kind === "tags"
    ) {
      setOverlay({ kind: "none" });
      return true;
    }
    if (tab !== "files") {
      setTab("files");
      return true;
    }
    return false;
  }, [
    noteDeleteConfirm,
    noteMoreOpen,
    maskSheetOpen,
    outlineOpen,
    createOpen,
    overlay,
    noteStack,
    tab,
  ]);

  // Intercept Android system back / edge-swipe gesture so it navigates back instead of exiting the app
  useEffect(() => {
    const win = window as unknown as {
      __qnoteHandleAndroidBack?: () => "handled" | "exit";
      __qingjiHandleAndroidBack?: () => "handled" | "exit";
    };
    const handler = (): "handled" | "exit" => {
      if (handleGoBackOverlay()) return "handled";
      const now = Date.now();
      if (now - lastRootBackAtRef.current < 2000) {
        setBackExitHint(false);
        return "exit";
      }
      lastRootBackAtRef.current = now;
      setBackExitHint(true);
      if (backExitTimerRef.current) clearTimeout(backExitTimerRef.current);
      backExitTimerRef.current = setTimeout(() => setBackExitHint(false), 2000);
      return "handled";
    };
    win.__qnoteHandleAndroidBack = handler;
    win.__qingjiHandleAndroidBack = handler;
    return () => {
      delete win.__qnoteHandleAndroidBack;
      delete win.__qingjiHandleAndroidBack;
      if (backExitTimerRef.current) clearTimeout(backExitTimerRef.current);
    };
  }, [handleGoBackOverlay]);

  // Apply persisted theme & editor typography on mount
  const [editorTypography, setEditorTypography] =
    useState<EditorTypographySettings>(() => loadEditorTypography());
  const tapeSettings = useTapeSettings();
  // 外观主题：以前只在 mount 时 apply 一次，设置页也没有入口，等于手机端被锁死在桌面设好的值上。
  const [appTheme, setAppTheme] = useState<AppThemeId>(() => loadAppTheme());
  useEffect(() => {
    applyAppTheme(appTheme);
  }, [appTheme]);
  const handleAppThemeChange = (next: AppThemeId) => {
    setAppTheme(next);
    saveAppTheme(next);
  };
  useEffect(() => {
    applyEditorTypography(loadEditorTypography());
  }, []);
  const updateEditorTypography = (patch: Partial<EditorTypographySettings>) => {
    const next = { ...editorTypography, ...patch };
    setEditorTypography(next);
    saveEditorTypography(next);
  };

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

  // Global mobile search state
  const [searchQuery, setSearchQuery] = useState("");
  const [allNotes, setAllNotes] = useState<Note[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  // 排版风格：以前是 useMemo([]) 只读，手机端无法切换。
  // 注意必须同时把 onEditorStyleChange 传给 EditorPane，否则它会走受控分支，
  // 内部改了 localStorage 但界面不变。
  const [editorStyle, setEditorStyle] = useState<EditorStyle>(() =>
    readEditorStyle(localStorage.getItem(EDITOR_STYLE_KEY)),
  );
  const handleEditorStyleChange = useCallback((next: EditorStyle) => {
    setEditorStyle(next);
    try {
      localStorage.setItem(EDITOR_STYLE_KEY, next);
    } catch {
      /* ignore storage errors */
    }
    syncTypographyForEditorStyle(next);
  }, []);

  const loadFolderChildren = useCallback(async (libRoot: string, dir: string) => {
    if (!libRoot || !dir) return;
    try {
      const listing = await listDirectory(true, libRoot, dir);
      setFolderChildren((prev) => ({
        ...prev,
        [dir]: { folders: listing.folders, notes: listing.notes },
      }));
    } catch {
      // Keep rest of tree usable
    }
  }, []);

  const refreshTree = useCallback(async (libRoot: string, extraDir = "") => {
    if (!libRoot) return;
    try {
      const listing = await listDirectory(true, libRoot, "");
      setFolders(listing.folders);
      setNotes(listing.notes);
      seedRecentFilesFromNotes(libRoot, listing.notes);
      setError("");
      const dirs = new Set(
        Object.entries(expandedRef.current)
          .filter(([, open]) => open)
          .map(([k]) => k),
      );
      // 预取一级文件夹子项，空文件夹无需展开即可隐藏箭头与「目录」按钮
      for (const f of listing.folders) {
        if (!isSuijiPath(f)) dirs.add(f);
      }
      if (extraDir) dirs.add(extraDir);
      if (dirs.size > 0) {
        const loaded = await Promise.all(
          Array.from(dirs).map(async (d) => {
            try {
              const sub = await listDirectory(true, libRoot, d);
              return [d, { folders: sub.folders, notes: sub.notes }] as const;
            } catch {
              return null;
            }
          }),
        );
        setFolderChildren((prev) => {
          const next = { ...prev };
          for (const item of loaded) {
            if (item) next[item[0]] = item[1];
          }
          return next;
        });
      }
      } catch (e) {
        const msg = errorText(e);
        // Android SAF 刚冷启动时偶发瞬时挂载延迟，静默重试一次
        if (!extraDir && !msg.includes("权限") && !msg.includes("SecurityException")) {
          await new Promise((r) => window.setTimeout(r, 350));
          try {
            const retryListing = await listDirectory(true, libRoot, "");
            setFolders(retryListing.folders);
            setNotes(retryListing.notes);
            setError("");
            return;
          } catch {
            /* fallthrough */
          }
        }
        // 若系统回收了 SAF 目录持久化权限，温和清空并引导重新授权，避免红条报错
        if (
          msg.includes("文件夹权限已失效") ||
          msg.includes("SecurityException") ||
          msg.includes("Permission Denial")
        ) {
          try {
            localStorage.removeItem(ROOT_KEY);
          } catch {
            /* ignore */
          }
          setRoot("");
          setError("");
          return;
        }
        setError(msg);
      }
  }, []);

  useEffect(() => {
    expandedRef.current = {};
    noteCacheRef.current.clear();
    setExpandedFolders({});
    setFolderChildren({});
    setSuijiSavedTags(loadSuijiTagCollection(root));
    setSuijiTagLevels(loadSuijiTagLevels(root));
    let syncTimer: number | null = null;
    if (root) {
      void refreshTree(root);
      void migrateLocalStorageSuijiToVault(true, root)
        .then((cnt) => {
          if (cnt > 0) setLibraryVersion((v) => v + 1);
        })
        .catch(() => {});
      // 延迟 2.2 秒启动后台增量云同步，避免冷启动瞬间与 SAF 目录扫描争抢 IO
      const cfg = loadWebDavConfig(root);
      if (cfg.autoSync && cfg.connected && isSyncConfigReady(cfg)) {
        syncTimer = window.setTimeout(() => {
          void requestSmartWebDavSync({
            android: true,
            root,
            config: cfg,
            mode: "sync",
            silent: true,
            onSynced: () => {
              noteCacheRef.current.clear();
              void refreshTree(root);
              setLibraryVersion((v) => v + 1);
            },
          }).catch(() => {
            /* 后台静默同步失败由全局顶部胶囊与通知提示 */
          });
        }, 2200);
      }
    }
    const onForeground = () => {
      if (document.visibilityState === "visible" && root) {
        scheduleForegroundSyncCheck(true, root, () => {
          noteCacheRef.current.clear();
          void refreshTree(root);
          setLibraryVersion((v) => v + 1);
        });
      }
    };
    const onSyncCompleted = (ev: Event) => {
      const detail = (ev as CustomEvent<{ root?: string }>).detail;
      if (detail?.root && detail.root !== root) return;
      noteCacheRef.current.clear();
      void refreshTree(root);
      setLibraryVersion((v) => v + 1);
    };
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener("qingji-sync-completed", onSyncCompleted);
    const heartbeatTimer = window.setInterval(() => {
      if (document.visibilityState === "visible" && root) {
        scheduleForegroundSyncCheck(true, root, () => {
          noteCacheRef.current.clear();
          void refreshTree(root);
          setLibraryVersion((v) => v + 1);
        });
      }
    }, 45_000);
    return () => {
      window.clearInterval(heartbeatTimer);
      if (syncTimer !== null) window.clearTimeout(syncTimer);
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener("qingji-sync-completed", onSyncCompleted);
    };
  }, [root, refreshTree]);

  /* ---------------- 手机端上下滑动 → 仅本地落盘（云同步统一走 15s 防抖队列） ---------------- */

  const pendingEditorScrollSyncRef = useRef(false);

  const handlePageScrollEnd = useCallback(() => {
    if (!root) return;
    if (overlayRef.current.kind === "note") {
      if (noteSaveStatusRef.current === "已保存") return;
      pendingEditorScrollSyncRef.current = true;
      setSaveSignal((s) => s + 1);
    }
  }, [root]);

  useAndroidScrollSync({
    enabled: Boolean(root),
    onScrollEnd: handlePageScrollEnd,
  });

  const handleSaveSettled = useCallback(
    (saved: boolean, wrote: boolean) => {
      pendingEditorScrollSyncRef.current = false;
      if (!saved) return;
      const current = overlayRef.current;
      if (wrote && current.kind === "note") {
        // 笔记落盘后统一纳入 15s 防抖自动云同步队列（与 Mac 端一致）
        enqueueNoteSync(true, root, current.note.path);
      }
    },
    [root],
  );

  const handlePickLibrary = async () => {
    try {
      const picked = await chooseLibrary(true);
      if (!picked) return;
      localStorage.setItem(ROOT_KEY, picked);
      expandedRef.current = {};
      setExpandedFolders({});
      setFolderChildren({});
      setActiveFolder("");
      setFolders([]);
      setNotes([]);
      setRoot(picked);
      setLibraryVersion((v) => v + 1);
      setOverlay({ kind: "none" });
      setError("");
      await refreshTree(picked);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleToggleFolder = (dir: string) => {
    const nextOpen = !expandedRef.current[dir];
    const nextMap = { ...expandedRef.current, [dir]: nextOpen };
    expandedRef.current = nextMap;
    setExpandedFolders(nextMap);
    if (nextOpen) {
      setActiveFolder(dir);
      if (root) void loadFolderChildren(root, dir);
    } else if (activeFolder === dir) {
      setActiveFolder("");
    }
  };

  const handleOpenNote = useCallback(
    async (note: Note, heading?: string) => {
      if (!root) return;
      setError("");
      const cached = noteCacheRef.current.get(note.path);
      if (cached) {
        if (overlay.kind === "note") {
          setNoteStack((prev) => [
            ...prev,
            { note: overlay.note, data: overlay.data },
          ]);
        }
        setNoteDocBridge(null);
        setOutlineOpen(false);
        setNoteScrolled(false);
        setOverlay({ kind: "note", note, data: cached, heading });
        // 后台静默校对磁盘最新版本，有变化再刷新缓存
        void readNote(true, root, note.path)
          .then((fresh) => {
            noteCacheRef.current.set(note.path, fresh);
          })
          .catch(() => {
            /* 保留缓存内容 */
          });
        return;
      }
      setBusy(true);
      try {
        let targetNote = note;
        let d = await readNote(true, root, targetNote.path);
        if (canAutoConvertMdNote(targetNote)) {
          try {
            const converted = await convertMarkdownNoteToQNote({
              android: true,
              root,
              note: targetNote,
              mdContent: d.content,
              mdRevision: d.revision,
            });
            targetNote = converted.note;
            d = converted.data;
            void refreshTree(root, targetNote.folder);
          } catch {
            /* 无法清理原文件时按原样展示 */
          }
        }
        if (targetNote.format === "qingji") decodeDocument(d.content);
        noteCacheRef.current.set(targetNote.path, d);
        if (overlay.kind === "note") {
          setNoteStack((prev) => [
            ...prev,
            { note: overlay.note, data: overlay.data },
          ]);
        }
        setNoteDocBridge(null);
        setOutlineOpen(false);
        setNoteScrolled(false);
        setOverlay({ kind: "note", note: targetNote, data: d, heading });
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [root, overlay],
  );

  /** 打开笔记内的子页面卡片 / 链接；handleOpenNote 会自动把当前笔记压栈。 */
  const handleOpenPage = useCallback(
    async (filename: string) => {
      if (overlay.kind !== "note") return;
      const target = resolveNoteLink(overlay.note.folder, filename);
      if (!target) {
        setError("无法打开这个子页面，请检查链接路径。");
        return;
      }
      if (target.path === overlay.note.path) return;
      await handleOpenNote(target);
    },
    [overlay, handleOpenNote],
  );

  const handleOpenSearch = async () => {
    setOverlay({ kind: "search" });
    setSearchQuery("");
    if (!root) return;
    setSearchLoading(true);
    try {
      const items = await listNotes(true, root);
      setAllNotes(items);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSearchLoading(false);
    }
  };

  const filteredSearchNotes = useMemo(() => {
    const visible = allNotes.filter(
      (n) => !isSuijiPath(n.path) && n.format === "qingji",
    );
    const q = searchQuery.trim().toLocaleLowerCase();
    if (!q) return visible.slice(0, 30);
    return visible.filter(
      (n) =>
        n.name.toLocaleLowerCase().includes(q) ||
        n.folder.toLocaleLowerCase().includes(q),
    );
  }, [allNotes, searchQuery]);

  const handleOpenOrCreateDaily = useCallback(
    async (date: Date, existing?: Note) => {
      if (!root) return;
      if (existing) {
        await handleOpenNote(existing);
        return;
      }
      const { folder, dateKey } = formatDailyNoteTarget(date);
      const qnPath = `${folder}/${dateKey}.qn`;
      const legacyMdPath = `${folder}/${dateKey}.md`;
      try {
        await readNote(true, root, qnPath);
        await handleOpenNote({
          path: qnPath,
          name: dateKey,
          folder,
          format: "qingji",
        });
      } catch {
        try {
          await readNote(true, root, legacyMdPath);
          await handleOpenNote({
            path: legacyMdPath,
            name: dateKey,
            folder,
            format: "md",
          });
          return;
        } catch {
          /* 全新每日笔记直接以唯一 `.qn` 格式创建 */
        }
        const content = encodeDocument(buildDailyNoteTemplateDoc());
        const res = await writeAndroidNote(root, qnPath, content);
        enqueueNoteSync(true, root, qnPath);
        await refreshTree(root);
        setNoteDocBridge(null);
        setOutlineOpen(false);
        setOverlay({
          kind: "note",
          note: {
            path: qnPath,
            name: dateKey,
            folder,
            format: "qingji",
          },
          data: { content, revision: res.revision },
        });
      }
    },
    [root, handleOpenNote, refreshTree],
  );

  const handleDeleteFolder = useCallback(
    async (folderPath: string) => {
      if (!root) return;
      const prefix = `${folderPath}/`;
      setFolders((prev) =>
        prev.filter((f) => f !== folderPath && !f.startsWith(prefix)),
      );
      setNotes((prev) =>
        prev.filter(
          (n) => n.folder !== folderPath && !n.path.startsWith(prefix),
        ),
      );
      setFolderChildren((prev) => {
        const next: Record<string, { folders: string[]; notes: Note[] }> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (k === folderPath || k.startsWith(prefix)) continue;
          next[k] = {
            folders: v.folders.filter(
              (f) => f !== folderPath && !f.startsWith(prefix),
            ),
            notes: v.notes.filter(
              (n) => n.folder !== folderPath && !n.path.startsWith(prefix),
            ),
          };
        }
        return next;
      });
      if (activeFolder === folderPath || activeFolder.startsWith(prefix)) {
        setActiveFolder("");
      }
      setLibraryVersion((v) => v + 1);
      try {
        await deleteAndroidDirectory(root, folderPath);
      } catch (e) {
        setError(errorText(e));
        await refreshTree(root);
      }
    },
    [root, activeFolder, refreshTree],
  );

  const handleImportMarkdown = useCallback(
    async (targetFolder: string) => {
      if (!root || busy) return;
      setCreateOpen(false);
      setBusy(true);
      setError("");
      try {
        const picked = await pickAndroidMarkdownFiles();
        if (picked.length === 0) return;
        let lastCreated: { note: Note; data: Data } | null = null;
        for (const item of picked) {
          const baseName =
            item.name
              .replace(/\.(?:md|markdown|txt)$/i, "")
              .replace(/[\\/:*?"<>|]/g, " ")
              .trim() || "导入笔记";
          const qnContent = encodeMarkdownAsQNoteDocument(item.content);
          const cleanFolder = targetFolder.replace(/^\/+|\/+$/g, "");
          const filePath = cleanFolder
            ? `${cleanFolder}/${baseName}.qn`
            : `${baseName}.qn`;
          const res = await writeAndroidNote(root, filePath, qnContent);
          enqueueNoteSync(true, root, filePath);
          const createdNote: Note = {
            path: filePath,
            name: baseName,
            folder: cleanFolder,
            format: "qingji",
          };
          const createdData: Data = {
            content: qnContent,
            revision: res.revision,
          };
          noteCacheRef.current.set(filePath, createdData);
          lastCreated = { note: createdNote, data: createdData };
        }
        await refreshTree(root, targetFolder);
        setLibraryVersion((v) => v + 1);
        if (lastCreated) {
          setNoteDocBridge(null);
          setOutlineOpen(false);
          setOverlay({
            kind: "note",
            note: lastCreated.note,
            data: lastCreated.data,
          });
        }
      } catch (e) {
        setError(`导入 Markdown 失败：${errorText(e)}`);
      } finally {
        setBusy(false);
      }
    },
    [root, busy, refreshTree],
  );

  const handleCreateFromSheet = async (
    kind: AndroidCreateKind,
    rawName: string,
    folderOverride?: string,
  ): Promise<boolean> => {
    if (!root || busy) return false;
    const cleanName = rawName.trim().replace(/[\\/:*?"<>|]/g, " ").trim();
    if (!cleanName) {
      setCreateError("请输入有效的名称");
      return false;
    }
    const baseFolder =
      folderOverride !== undefined ? folderOverride : activeFolder;
    setBusy(true);
    setCreateError("");
    try {
      if (kind === "folder") {
        const res = await createAndroidDirectory(root, baseFolder, cleanName);
        const createdPath =
          res?.path || (baseFolder ? `${baseFolder}/${cleanName}` : cleanName);
        if (!baseFolder) {
          setFolders((prev) =>
            prev.includes(createdPath) ? prev : [...prev, createdPath],
          );
        } else {
          const nextMap = { ...expandedRef.current, [baseFolder]: true };
          expandedRef.current = nextMap;
          setExpandedFolders(nextMap);
          setFolderChildren((prev) => {
            const cur = prev[baseFolder] || { folders: [], notes: [] };
            if (cur.folders.includes(createdPath)) return prev;
            return {
              ...prev,
              [baseFolder]: {
                ...cur,
                folders: [...cur.folders, createdPath],
              },
            };
          });
        }
        await refreshTree(root, baseFolder);
        setCreateOpen(false);
        return true;
      }

      // 与 Mac 端完全对齐：问答文件夹下只允许新建问答笔记，普通与问答统一使用 .qn QNote 格式
      const effectiveKind =
        kind === "normal" && isDialogPath(baseFolder) ? "qa" : kind;
      const targetFolder =
        effectiveKind === "qa"
          ? isDialogPath(baseFolder)
            ? baseFolder
            : DIALOG_FOLDER_NAME
          : baseFolder;
      const filePath = targetFolder
        ? `${targetFolder}/${cleanName}.qn`
        : `${cleanName}.qn`;
      const content =
        effectiveKind === "qa"
          ? encodeDocument({
              type: "doc",
              content: [
                {
                  type: "qaBlock",
                  attrs: { question: "", collapsed: false },
                  content: [{ type: "paragraph" }],
                },
              ],
            })
          : encodeDocument({
              type: "doc",
              content: [{ type: "paragraph" }],
            });

      const res = await writeAndroidNote(root, filePath, content);
      if (targetFolder) {
        const nextMap = { ...expandedRef.current, [targetFolder]: true };
        expandedRef.current = nextMap;
        setExpandedFolders(nextMap);
      }
      await refreshTree(root, targetFolder);
      setCreateOpen(false);
      const createdNote: Note = {
        path: filePath,
        name: cleanName,
        folder: targetFolder,
        format: "qingji",
      };
      setOverlay({
        kind: "note",
        note: createdNote,
        data: { content, revision: res.revision },
      });
      return true;
    } catch (e) {
      setCreateError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  // 渲染独立浮层视图（叠在主界面之上，绝不卸载底部四个常驻缓存标签页）
  const renderOverlayView = () => {
    if (overlay.kind === "none") return null;

    if (overlay.kind === "recite") {
      return (
        <div className="and-shell and-overlay-layer">
          <div className="and-pane-host">
            <RecitationPane
              root={root}
              folder={overlay.folder}
              folderTitle={overlay.folder.split("/").pop() || "背诵模式"}
              items={overlay.items}
              initialIndex={overlay.startIndex}
              android={true}
              onExit={() =>
                setOverlay({ kind: "directory", folder: overlay.folder })
              }
            />
          </div>
        </div>
      );
    }

    if (overlay.kind === "directory") {
      return (
        <div className="and-shell and-overlay-layer">
          <div className="and-sub-bar">
            <button
              type="button"
              className="and-back-btn"
              onClick={() => setOverlay({ kind: "none" })}
            >
              <ChevronLeft size={18} />
              <span>文件</span>
            </button>
            <span className="and-sub-title and-sub-title-scroll visible">
              {overlay.folder.split("/").pop() || "目录"}
            </span>
            <button
              type="button"
              className="and-dir-new-btn"
              aria-label="在此文件夹新建"
              onClick={() => {
                setActiveFolder(overlay.folder);
                setCreateError("");
                setCreateOpen(true);
              }}
            >
              <Plus size={15} />
              <span>新建</span>
            </button>
          </div>
          <div className="and-pane-host">
            <FolderDirectoryPane
              root={root}
              folder={overlay.folder}
              folders={folders}
              notes={notes}
              android={true}
              onOpenFolder={(sub) =>
                setOverlay({ kind: "directory", folder: sub })
              }
              onOpenNote={(note, heading) => void handleOpenNote(note, heading)}
              onExportDirectory={async () => ""}
              onStartRecitation={(items, startIndex) =>
                setOverlay({
                  kind: "recite",
                  folder: overlay.folder,
                  items,
                  startIndex: startIndex ?? 0,
                })
              }
            />
          </div>
        </div>
      );
    }

    if (overlay.kind === "note") {
      const prevEntry = noteStack[noteStack.length - 1];
      return (
        <div
          className="and-shell and-note-shell and-overlay-layer"
          style={vvStyle}
        >
          <div className="and-sub-bar">
            <button
              type="button"
              className="and-back-btn"
              onClick={() => {
                setOutlineOpen(false);
                setMaskSheetOpen(false);
                setNoteMoreOpen(false);
                setNoteDeleteConfirm(false);
                setMobileLocked(false);
                if (prevEntry) {
                  setNoteStack((s) => s.slice(0, -1));
                  setOverlay({
                    kind: "note",
                    note: prevEntry.note,
                    data: prevEntry.data,
                  });
                } else {
                  setOverlay({ kind: "none" });
                }
              }}
              aria-label="返回"
            >
              <ChevronLeft size={20} />
            </button>
            <span
              className={
                "and-sub-title and-sub-title-scroll " +
                (noteScrolled ? "visible" : "")
              }
              aria-hidden={!noteScrolled}
            >
              {overlay.note.name}
            </span>
            <div className="and-note-top-actions">
              <button
                type="button"
                className={"and-save-btn " + (saveFlash ? "flash" : "")}
                title="立即保存（支持自动保存）"
                aria-label="保存笔记"
                onClick={handleManualSaveTap}
              >
                {saveFlash ? (
                  <>
                    <Check size={13} />
                    <span>已存</span>
                  </>
                ) : (
                  <span>
                    {noteSaveStatus === "正在保存" ? "保存中" : "保存"}
                  </span>
                )}
              </button>
              <button
                type="button"
                className={"and-lock-btn " + (mobileLocked ? "locked" : "")}
                title={
                  mobileLocked
                    ? "已锁定（不可编辑，可划词高亮）"
                    : "锁定编辑（仅允许高亮）"
                }
                aria-label={mobileLocked ? "解锁编辑" : "锁定编辑"}
                onClick={() => setMobileLocked((v) => !v)}
              >
                {mobileLocked ? <Lock size={15} /> : <Unlock size={15} />}
              </button>
              <button
                type="button"
                className={
                  "and-outline-trigger is-icon-only " +
                  (maskSheetOpen ||
                  tapeSettings.highlightMask !== "transparent" ||
                  tapeSettings.underlineMask !== "transparent"
                    ? "active"
                    : "")
                }
                aria-label="复习遮盖设置"
                title="复习遮盖"
                onClick={() => {
                  setOutlineOpen(false);
                  setNoteMoreOpen(false);
                  setMaskSheetOpen((v) => !v);
                }}
              >
                <Layers size={15} />
              </button>
              <button
                type="button"
                className={
                  "and-outline-trigger " + (outlineOpen ? "active" : "")
                }
                aria-label="打开文章目录"
                title="文章目录"
                onClick={() => {
                  setMaskSheetOpen(false);
                  setNoteMoreOpen(false);
                  setOutlineOpen((v) => !v);
                }}
              >
                <ListTree size={15} />
                <span>目录</span>
              </button>
              <button
                type="button"
                className={
                  "and-outline-trigger is-icon-only " +
                  (noteMoreOpen ? "active" : "")
                }
                aria-label="更多设置与操作"
                title="更多设置与操作"
                onClick={() => {
                  setMaskSheetOpen(false);
                  setOutlineOpen(false);
                  setNoteDeleteConfirm(false);
                  setNoteMoreOpen((v) => !v);
                }}
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
          </div>
          {noteDocBridge &&
            (noteDocBridge.highlightCount > 0 ||
              noteDocBridge.underlineCount > 0 ||
              noteDocBridge.highlightOnly ||
              noteDocBridge.underlineOnly ||
              noteDocBridge.isMarkdown) && (
              <div className="and-note-filter-bar" role="toolbar" aria-label="批注视图切换">
                {noteDocBridge.isMarkdown && noteDocBridge.toggleSourceMode && (
                  <button
                    type="button"
                    className={
                      "and-note-filter-pill" +
                      (noteDocBridge.sourceMode ? " is-active" : "")
                    }
                    onClick={() => noteDocBridge.toggleSourceMode?.()}
                  >
                    <Code2 size={12} />
                    <span>{noteDocBridge.sourceMode ? "切回预览" : "MD 源码"}</span>
                  </button>
                )}
                {(noteDocBridge.highlightCount > 0 ||
                  noteDocBridge.highlightOnly) && (
                  <button
                    type="button"
                    className={
                      "and-note-filter-pill" +
                      (noteDocBridge.highlightOnly ? " is-active" : "")
                    }
                    onClick={() => noteDocBridge.toggleHighlightOnly()}
                  >
                    <span>
                      {noteDocBridge.highlightOnly
                        ? "返回全文"
                        : `仅看高亮 (${noteDocBridge.highlightCount})`}
                    </span>
                  </button>
                )}
                {(noteDocBridge.underlineCount > 0 ||
                  noteDocBridge.underlineOnly) && (
                  <button
                    type="button"
                    className={
                      "and-note-filter-pill is-underline" +
                      (noteDocBridge.underlineOnly ? " is-active" : "")
                    }
                    onClick={() => noteDocBridge.toggleUnderlineOnly()}
                  >
                    <span>
                      {noteDocBridge.underlineOnly
                        ? "返回全文"
                        : `仅看划线 (${noteDocBridge.underlineCount})`}
                    </span>
                  </button>
                )}
              </div>
            )}
          <div
            className="and-pane-host and-note-pane-host"
            onScrollCapture={(e) => {
              const target = e.target as HTMLElement | null;
              if (!target || typeof target.scrollTop !== "number") return;
              const scrolled = target.scrollTop > 56;
              if (scrolled !== noteScrolled) setNoteScrolled(scrolled);
            }}
          >
            <Suspense fallback={<p className="hint">正在打开笔记…</p>}>
              <EditorPane
                key={overlay.note.path}
                root={root}
                note={overlay.note}
                initial={overlay.data}
                readOnly={false}
                android={true}
                mobileMode={true}
                externalContentWidth={contentWidth}
                externalEditLocked={mobileLocked}
                saveSignal={saveSignal}
                editorStyle={editorStyle}
                onEditorStyleChange={handleEditorStyleChange}
                qaDefaultCollapsed={qaDefaultCollapsed}
                initialHeading={overlay.heading}
                onStatus={(s) => {
                  noteSaveStatusRef.current = s;
                  setNoteSaveStatus(s);
                  if (s === "已保存") {
                    void readNote(true, root, overlay.note.path)
                      .then((fresh) => {
                        noteCacheRef.current.set(overlay.note.path, fresh);
                      })
                      .catch(() => {});
                  }
                }}
                onImmediateSave={(content) => {
                  const prev = noteCacheRef.current.get(overlay.note.path);
                  noteCacheRef.current.set(overlay.note.path, {
                    content,
                    revision: prev?.revision || overlay.data.revision,
                  });
                }}
                onSaveSettled={handleSaveSettled}
                onDocBridge={setNoteDocBridge}
                onLibraryChanged={() => refreshTree(root)}
                onSavedCopy={() => {}}
                onReload={async () => {
                  const fresh = await readNote(true, root, overlay.note.path);
                  noteCacheRef.current.set(overlay.note.path, fresh);
                  setOverlay({
                    kind: "note",
                    note: overlay.note,
                    data: fresh,
                  });
                  return true;
                }}
                onOpenPage={(filename) => void handleOpenPage(filename)}
                onDeleted={() => {
                  noteCacheRef.current.delete(overlay.note.path);
                  setOverlay({ kind: "none" });
                  void refreshTree(root);
                }}
                onRenamed={(renamed) => {
                  const filename =
                    renamed.path.split("/").pop() || renamed.path;
                  const nextName = filename.replace(/\.(qn|md)$/i, "");
                  const nextData: Data = {
                    content: renamed.content,
                    revision: renamed.revision,
                  };
                  noteCacheRef.current.delete(overlay.note.path);
                  noteCacheRef.current.set(renamed.path, nextData);
                  setOverlay({
                    kind: "note",
                    note: {
                      ...overlay.note,
                      path: renamed.path,
                      name: nextName,
                    },
                    data: nextData,
                  });
                  void refreshTree(root, overlay.note.folder);
                }}
              />
            </Suspense>
          </div>

          {maskSheetOpen && noteDocBridge && (
            <div
              className="and-sheet-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="复习遮盖设置"
              onClick={() => setMaskSheetOpen(false)}
            >
              <div
                className="and-sheet and-mask-sheet"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="and-sheet-handle">
                  <span />
                </div>
                <div className="and-sheet-head">
                  <strong>复习遮盖</strong>
                  <div className="and-mask-quick">
                    {(
                      [
                        ["cover", "全遮", <EyeOff size={13} key="c" />],
                        ["cloze", "部分", <Shuffle size={13} key="z" />],
                        ["transparent", "全透", <Eye size={13} key="t" />],
                      ] as const
                    ).map(([mode, label, icon]) => (
                      <button
                        key={`all-${mode}`}
                        type="button"
                        onClick={() => {
                          if (noteDocBridge.tapeCount > 0) {
                            noteDocBridge.setAllTapesMode(mode);
                          }
                          saveTapeSettings({
                            highlightMask: mode,
                            underlineMask: mode,
                          });
                          noteDocBridge.resetAllPeeks();
                        }}
                      >
                        {icon}
                        <span>{label}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      className="and-sheet-close"
                      aria-label="关闭复习遮盖面板"
                      onClick={() => setMaskSheetOpen(false)}
                    >
                      <X size={18} />
                    </button>
                  </div>
                </div>
                <div className="and-mask-sheet-body">
                  <div className="qj-review-mask-row">
                    <div className="qj-review-mask-label">
                      <Layers size={14} />
                      <span>记忆胶带</span>
                      {noteDocBridge.tapeCount > 0 && (
                        <em>{noteDocBridge.tapeCount}</em>
                      )}
                    </div>
                    {noteDocBridge.tapeCount > 0 ? (
                      <div className="qj-review-mask-seg">
                        {(
                          [
                            ["transparent", "全透明"],
                            ["cloze", "部分遮盖"],
                            ["cover", "全遮"],
                          ] as const
                        ).map(([mode, label]) => (
                          <button
                            key={`m-tape-${mode}`}
                            type="button"
                            onClick={() => noteDocBridge.setAllTapesMode(mode)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="qj-review-mask-dig-btn"
                        onClick={() => noteDocBridge.digHighlightsToTape()}
                      >
                        <Sparkles size={13} />
                        <span>把高亮 / 加粗一键贴上胶带</span>
                      </button>
                    )}
                  </div>

                  <div className="qj-review-mask-row">
                    <div className="qj-review-mask-label">
                      <Highlighter size={14} />
                      <span>高亮文字</span>
                      {noteDocBridge.highlightCount > 0 && (
                        <em>{noteDocBridge.highlightCount}</em>
                      )}
                    </div>
                    <div className="qj-review-mask-seg">
                      {(
                        [
                          ["transparent", "全透明"],
                          ["cloze", "部分遮盖"],
                          ["cover", "全遮"],
                        ] as ReadonlyArray<readonly [ReviewMaskMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={`m-hl-${mode}`}
                          type="button"
                          className={
                            tapeSettings.highlightMask === mode ? "active" : ""
                          }
                          onClick={() => {
                            saveTapeSettings({ highlightMask: mode });
                            noteDocBridge.resetAllPeeks();
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="qj-review-mask-row">
                    <div className="qj-review-mask-label">
                      <UnderlineIcon size={14} />
                      <span>划线文字</span>
                      {noteDocBridge.underlineCount > 0 && (
                        <em>{noteDocBridge.underlineCount}</em>
                      )}
                    </div>
                    <div className="qj-review-mask-seg">
                      {(
                        [
                          ["transparent", "全透明"],
                          ["cloze", "部分遮盖"],
                          ["cover", "全遮"],
                        ] as ReadonlyArray<readonly [ReviewMaskMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={`m-ul-${mode}`}
                          type="button"
                          className={
                            tapeSettings.underlineMask === mode ? "active" : ""
                          }
                          onClick={() => {
                            saveTapeSettings({ underlineMask: mode });
                            noteDocBridge.resetAllPeeks();
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {noteDocBridge.tapeCount > 0 && (
                    <button
                      type="button"
                      className="qj-review-mask-dig-btn"
                      onClick={() => noteDocBridge.digHighlightsToTape()}
                    >
                      <Sparkles size={13} />
                      <span>智能挖空（高亮 / 加粗贴胶带）</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {noteMoreOpen && (
            <div
              className="and-sheet-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="页面设置与操作"
              onClick={() => {
                setNoteMoreOpen(false);
                setNoteDeleteConfirm(false);
              }}
            >
              <div
                className="and-sheet and-note-more-sheet"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="and-sheet-handle">
                  <span />
                </div>
                <div className="and-sheet-head">
                  <strong>
                    <SlidersHorizontal size={15} /> 页面设置与操作
                  </strong>
                  <button
                    type="button"
                    className="and-sheet-close"
                    aria-label="关闭页面设置"
                    onClick={() => {
                      setNoteMoreOpen(false);
                      setNoteDeleteConfirm(false);
                    }}
                  >
                    <X size={18} />
                  </button>
                </div>
                <div className="and-note-more-body">
                  <div className="and-note-more-row">
                    <span className="and-note-more-label">阅读宽度</span>
                    <div
                      className="and-width-pill"
                      role="group"
                      aria-label="阅读宽度"
                    >
                      {(
                        [
                          ["narrow", "窄"],
                          ["standard", "标准"],
                          ["wide", "宽"],
                        ] as const
                      ).map(([w, label]) => (
                        <button
                          key={w}
                          type="button"
                          className={contentWidth === w ? "active" : ""}
                          onClick={() => handleWidthChange(w)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="and-note-more-row">
                    <span className="and-note-more-label">点击遮盖揭晓</span>
                    <div
                      className="and-width-pill"
                      role="group"
                      aria-label="点击遮盖揭晓方式"
                    >
                      {(
                        [
                          ["toggle", "两态"],
                          ["ladder", "三阶"],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className={
                            tapeSettings.click === mode ? "active" : ""
                          }
                          onClick={() => saveTapeSettings({ click: mode })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="and-note-more-divider" />
                  {!noteDeleteConfirm ? (
                    <button
                      type="button"
                      className="and-note-more-danger-btn"
                      onClick={() => setNoteDeleteConfirm(true)}
                    >
                      <Trash2 size={15} />
                      <span>删除当前笔记</span>
                    </button>
                  ) : (
                    <div className="and-note-more-confirm">
                      <span>
                        确认删除「{overlay.note.name}」？此操作不可撤销
                        {isSyncConfigReady(loadWebDavConfig(root))
                          ? "，下次云同步会一并删除云端副本"
                          : ""}
                      </span>
                      <div className="and-note-more-confirm-actions">
                        <button
                          type="button"
                          className="and-note-more-cancel"
                          onClick={() => setNoteDeleteConfirm(false)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="and-note-more-delete-go"
                          onClick={() => {
                            const target = overlay.note;
                            setNoteMoreOpen(false);
                            setNoteDeleteConfirm(false);
                            noteCacheRef.current.delete(target.path);
                            removeRecentFile(root, target.path);
                            setNotes((prev) =>
                              prev.filter((item) => item.path !== target.path),
                            );
                            if (target.folder) {
                              setFolderChildren((prev) => {
                                const entry = prev[target.folder];
                                if (!entry) return prev;
                                return {
                                  ...prev,
                                  [target.folder]: {
                                    ...entry,
                                    notes: entry.notes.filter(
                                      (item) => item.path !== target.path,
                                    ),
                                  },
                                };
                              });
                            }
                            setLibraryVersion((v) => v + 1);
                            if (prevEntry) {
                              setNoteStack((s) => s.slice(0, -1));
                              setOverlay({
                                kind: "note",
                                note: prevEntry.note,
                                data: prevEntry.data,
                              });
                            } else {
                              setOverlay({ kind: "none" });
                            }
                            void deleteAndroidNote(root, target.path).catch(
                              (e) => {
                                setError(errorText(e));
                                void refreshTree(root, target.folder);
                              },
                            );
                          }}
                        >
                          确认删除
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {outlineOpen && (
            <div
              className="and-sheet-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="文档面板"
              onClick={() => setOutlineOpen(false)}
            >
              <div
                className="and-sheet and-doc-sheet"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="and-sheet-handle">
                  <span />
                </div>
                <div className="and-sheet-head">
                  <strong>文档</strong>
                  <button
                    type="button"
                    className="and-sheet-cancel"
                    onClick={() => setOutlineOpen(false)}
                  >
                    关闭
                  </button>
                </div>
                <DocumentPanel
                  embedded
                  noteName={overlay.note.name}
                  outline={noteDocBridge?.outline ?? []}
                  tasks={noteDocBridge?.tasks ?? []}
                  attachments={noteDocBridge?.attachments ?? []}
                  subpages={noteDocBridge?.subpages ?? []}
                  editable={noteDocBridge?.editable ?? false}
                  highlightOnly={noteDocBridge?.highlightOnly ?? false}
                  highlightSections={noteDocBridge?.highlightSections ?? []}
                  onJumpToPos={(pos) => {
                    setOutlineOpen(false);
                    requestAnimationFrame(() => noteDocBridge?.jumpToPos(pos));
                  }}
                  onJumpToHighlightSection={(sectionKey) => {
                    setOutlineOpen(false);
                    requestAnimationFrame(() =>
                      noteDocBridge?.jumpToHighlightSection(sectionKey),
                    );
                  }}
                  onToggleTask={(pos) => noteDocBridge?.toggleTask(pos)}
                  onOpenSubpage={(filename) => {
                    setOutlineOpen(false);
                    void handleOpenPage(filename);
                  }}
                  onSwitchToFiles={() => setOutlineOpen(false)}
                  onCollapse={() => setOutlineOpen(false)}
                />
              </div>
            </div>
          )}
        </div>
      );
    }

    if (overlay.kind === "tags") {
      return (
        <div className="and-shell and-overlay-layer">
          <div className="and-sub-bar">
            <button
              type="button"
              className="and-back-btn"
              aria-label="返回"
              onClick={() => {
                setOverlay({ kind: "none" });
                setTab("files");
              }}
            >
              <ChevronLeft size={20} />
            </button>
            <span className="and-sub-title and-sub-title-scroll visible">
              标签
            </span>
            <div className="and-note-top-actions" />
          </div>
          <div className="and-pane-host">
            <TagViewPane
              root={root}
              android={true}
              poolTags={tagStore.poolTags}
              fileTags={tagStore.fileTags}
              onOpenNote={(note) => void handleOpenNote(note)}
              onCreateTag={(tag) => createFileTag(root, tag)}
              onRemoveTag={(tag) => removeTagFromAllNotes(root, tag)}
            />
          </div>
        </div>
      );
    }

    if (overlay.kind === "search") {
      return (
        <div className="and-shell and-overlay-layer">
          <div className="and-search-bar">
            <div className="and-search-input-wrap">
              <Search size={16} color="var(--faint)" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索笔记标题或文件夹…"
                aria-label="搜索笔记"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setSearchQuery("")}
                >
                  <X size={15} color="var(--faint)" />
                </button>
              )}
            </div>
            <button
              type="button"
              className="and-sheet-cancel"
              onClick={() => setOverlay({ kind: "none" })}
            >
              取消
            </button>
          </div>
          <div className="and-search-results">
            {searchLoading ? (
              <p className="hint">正在搜索笔记库…</p>
            ) : filteredSearchNotes.length === 0 ? (
              <p className="hint">没有找到相关笔记</p>
            ) : (
              filteredSearchNotes.map((n) => (
                <button
                  key={n.path}
                  type="button"
                  className="and-search-item"
                  onClick={() => void handleOpenNote(n)}
                >
                  {isSuijiPath(n.path) ? (
                    <Sparkles size={16} className="tree-suiji-icon" />
                  ) : isDialogPath(n.path) ? (
                    <MessageCircleQuestion size={16} className="tree-dialog-icon" />
                  ) : (
                    <FileText size={16} color="var(--faint)" />
                  )}
                  <span className="and-search-item-info">
                    <strong>{n.name}</strong>
                    <small>{n.folder || "根目录"}</small>
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      );
    }

    if (overlay.kind === "cloudSync") {
      return (
        <div className="and-shell and-overlay-layer">
          <div className="and-sub-bar">
            <button
              type="button"
              className="and-back-btn"
              onClick={() => setOverlay({ kind: "settings" })}
            >
              <ChevronLeft size={18} />
              <span>我</span>
            </button>
            <span className="and-sub-title and-sub-title-scroll visible">
              云同步与备份
            </span>
            <div className="and-note-top-actions" />
          </div>
          <div className="and-settings-scroll">
            <CloudSyncPanel
              root={root}
              android={true}
              onSynced={() => {
                noteCacheRef.current.clear();
                void refreshTree(root);
                setLibraryVersion((v) => v + 1);
              }}
            />
          </div>
        </div>
      );
    }

    if (overlay.kind === "settings") {
      const visibleFolderCount = folders.filter((f) => !isSuijiPath(f)).length;
      const syncCfg = loadWebDavConfig(root);
      const dirtyCount = root ? loadDirtyQueue(root).length : 0;
      const engineLabel =
        syncCfg.backend === "s3"
          ? "S3 对象存储"
          : syncCfg.preset === "jianguoyun"
            ? "坚果云"
            : "WebDAV";
      const syncStatusText = syncCfg.connected
        ? syncStatus.activeTask
          ? `${engineLabel} · 后台同步中…`
          : dirtyCount > 0
            ? `${engineLabel} · ${dirtyCount} 项待同步`
            : `${engineLabel} · 已是最新（${syncCfg.lastSyncAt ? formatSyncClock(syncCfg.lastSyncAt) : "已连接"}）`
        : "接入坚果云、WebDAV 或 S3，与电脑端互通";
      return (
        <div className="and-shell and-overlay-layer">
          <div className="and-sub-bar">
            <button
              type="button"
              className="and-back-btn"
              aria-label="返回"
              onClick={() => {
                setOverlay({ kind: "none" });
                setTab("files");
              }}
            >
              <ChevronLeft size={20} />
            </button>
            <span className="and-sub-title and-sub-title-scroll visible">
              我
            </span>
            <div className="and-note-top-actions" />
          </div>
          <div className="and-settings-scroll">
            <section className="and-me-hero">
              <div className="and-me-avatar">
                <BookOpen size={22} />
              </div>
              <div className="and-me-info">
                <strong>QNote · 本地工作台</strong>
                <small>
                  {root
                    ? `${visibleFolderCount} 个文件夹 · 数据完全保存在本地`
                    : "尚未选择本地笔记文件夹"}
                </small>
              </div>
            </section>

            <section className="and-settings-group">
              <div className="and-settings-group-title">笔记库与工具</div>
              <div className="and-settings-card">
                <button
                  type="button"
                  className="and-settings-row"
                  onClick={() => setOverlay({ kind: "cloudSync" })}
                >
                  <span className="and-settings-row-left">
                    <Cloud size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>云同步与备份</strong>
                      <small>{syncStatusText}</small>
                    </span>
                  </span>
                  <ChevronRight size={16} color="var(--faint)" />
                </button>
                <button
                  type="button"
                  className="and-settings-row"
                  onClick={() => void handlePickLibrary()}
                >
                  <span className="and-settings-row-left">
                    <FolderOpen size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>切换笔记文件夹</strong>
                      <small>{root ? "已连接本地笔记库" : "尚未选择文件夹"}</small>
                    </span>
                  </span>
                  <ChevronRight size={16} color="var(--faint)" />
                </button>
                <button
                  type="button"
                  className="and-settings-row"
                  disabled={!root}
                  onClick={() => void handleOpenSearch()}
                >
                  <span className="and-settings-row-left">
                    <Search size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>搜索笔记</strong>
                      <small>按标题或文件夹快速查找</small>
                    </span>
                  </span>
                  <ChevronRight size={16} color="var(--faint)" />
                </button>
                <button
                  type="button"
                  className="and-settings-row"
                  disabled={!root}
                  onClick={() => setOverlay({ kind: "tags" })}
                >
                  <span className="and-settings-row-left">
                    <Tag size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>文件标签</strong>
                      <small>按标签筛选与管理笔记</small>
                    </span>
                  </span>
                  <ChevronRight size={16} color="var(--faint)" />
                </button>
              </div>
            </section>

            <section className="and-settings-group">
              <div className="and-settings-group-title">外观主题</div>
              <div className="and-settings-card">
                <div className="and-settings-row static and-settings-col">
                  <span className="and-settings-row-copy">
                    <strong>画布与强调色</strong>
                    <small>切换后立即生效，与桌面端共用同一份设置</small>
                  </span>
                  <div
                    className="and-theme-grid"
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
                          className={"and-theme-card" + (active ? " active" : "")}
                          onClick={() => handleAppThemeChange(theme.id)}
                        >
                          <span
                            className="and-theme-preview"
                            style={{ background: theme.preview.canvas }}
                            aria-hidden="true"
                          >
                            <span
                              className="and-theme-preview-side"
                              style={{ background: theme.preview.sidebar }}
                            >
                              <span
                                className="and-theme-preview-dot"
                                style={{ background: theme.preview.accent }}
                              />
                            </span>
                            <span className="and-theme-preview-body">
                              <span
                                className="and-theme-preview-bar"
                                style={{ background: theme.preview.ink }}
                              />
                              <span
                                className="and-theme-preview-bar short"
                                style={{ background: theme.preview.accent }}
                              />
                            </span>
                          </span>
                          <span className="and-theme-name">{theme.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            <section className="and-settings-group">
              <div className="and-settings-group-title">阅读显示</div>
              <div className="and-settings-card">
                <div className="and-settings-row static and-settings-col">
                  <span className="and-settings-row-copy">
                    <strong>排版风格</strong>
                    <small>11 套正文排版风格，切换后立即生效</small>
                  </span>
                  <div
                    className="and-font-pills"
                    role="radiogroup"
                    aria-label="排版风格"
                  >
                    {EDITOR_STYLE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={editorStyle === option.value}
                        className={
                          "and-font-pill" +
                          (editorStyle === option.value ? " active" : "")
                        }
                        title={option.desc}
                        onClick={() => handleEditorStyleChange(option.value)}
                      >
                        <span
                          className="and-style-dot"
                          style={{ background: option.accent }}
                          aria-hidden="true"
                        />
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="and-settings-row static">
                  <span className="and-settings-row-left">
                    <BookOpen size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>正文页宽</strong>
                      <small>阅读与编辑笔记时的左右留白</small>
                    </span>
                  </span>
                  <div
                    className="and-width-pill"
                    role="group"
                    aria-label="正文页宽"
                  >
                    {(
                      [
                        ["narrow", "窄"],
                        ["standard", "标准"],
                        ["wide", "宽"],
                      ] as const
                    ).map(([w, label]) => (
                      <button
                        key={w}
                        type="button"
                        className={contentWidth === w ? "active" : ""}
                        onClick={() => handleWidthChange(w)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="and-settings-row static and-settings-col">
                  <span className="and-settings-row-copy">
                    <strong>默认字体</strong>
                    <small>内容页与问答正文共用，切换后立即生效</small>
                  </span>
                  <div
                    className="and-font-pills"
                    role="radiogroup"
                    aria-label="默认字体"
                  >
                    {EDITOR_FONT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        role="radio"
                        aria-checked={editorTypography.fontPreset === preset.id}
                        className={
                          "and-font-pill" +
                          (editorTypography.fontPreset === preset.id
                            ? " active"
                            : "")
                        }
                        style={{ fontFamily: preset.fontFamily }}
                        onClick={() =>
                          updateEditorTypography({ fontPreset: preset.id })
                        }
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="and-settings-row static">
                  <span className="and-settings-row-copy">
                    <strong>默认字号</strong>
                    <small>调节阅读与问答文字大小</small>
                  </span>
                  <div
                    className="and-width-pill"
                    role="radiogroup"
                    aria-label="默认字号"
                  >
                    {DEFAULT_FONT_SIZE_OPTIONS.map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        role="radio"
                        aria-checked={editorTypography.fontSize === sz}
                        className={
                          editorTypography.fontSize === sz ? "active" : ""
                        }
                        onClick={() => updateEditorTypography({ fontSize: sz })}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="and-settings-row static">
                  <span className="and-settings-row-copy">
                    <strong>默认字色</strong>
                    <small>正文默认文字颜色</small>
                  </span>
                  <div className="and-color-dots">
                    {DEFAULT_TEXT_COLOR_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        aria-label={`默认字色 ${preset.label}`}
                        className={
                          "and-color-dot" +
                          (editorTypography.textColor.toLowerCase() ===
                          preset.value.toLowerCase()
                            ? " active"
                            : "")
                        }
                        style={{ background: preset.swatch }}
                        onClick={() =>
                          updateEditorTypography({ textColor: preset.value })
                        }
                      />
                    ))}
                  </div>
                </div>
                <div className="and-settings-row static">
                  <span className="and-settings-row-copy">
                    <strong>单击胶带</strong>
                    <small>点一下胶带时的显示切换方式</small>
                  </span>
                  <div
                    className="and-width-pill"
                    role="radiogroup"
                    aria-label="单击胶带切换方式"
                  >
                    {TAPE_CLICK_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={tapeSettings.click === opt.value}
                        className={
                          tapeSettings.click === opt.value ? "active" : ""
                        }
                        onClick={() => saveTapeSettings({ click: opt.value })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <label
                  className="and-settings-row static"
                  htmlFor="and-qa-collapse-toggle"
                >
                  <span className="and-settings-row-left">
                    <MessageCircleQuestion size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>问答默认折叠回答</strong>
                      <small>打开问答笔记时先隐藏答案，点击展开背诵</small>
                    </span>
                  </span>
                  <input
                    id="and-qa-collapse-toggle"
                    type="checkbox"
                    className="and-settings-toggle"
                    checked={qaDefaultCollapsed}
                    onChange={(e) =>
                      handleQaDefaultCollapsedChange(e.target.checked)
                    }
                  />
                </label>
                <label
                  className="and-settings-row static"
                  htmlFor="and-show-daily-toggle"
                >
                  <span className="and-settings-row-left">
                    <BookOpen size={17} color="var(--accent)" />
                    <span className="and-settings-row-copy">
                      <strong>在文件树中显示「每日笔记」</strong>
                      <small>默认隐藏，每日笔记统一在「日历」中查看与编辑</small>
                    </span>
                  </span>
                  <input
                    id="and-show-daily-toggle"
                    type="checkbox"
                    className="and-settings-toggle"
                    checked={showDailyNotesInFiles}
                    onChange={(e) =>
                      handleShowDailyNotesInFilesChange(e.target.checked)
                    }
                  />
                </label>
              </div>
            </section>

            <section className="and-settings-group">
              <div className="and-settings-group-title">手势与技巧</div>
              <div className="and-settings-card and-settings-tips">
                <p>· 从右往左滑动闪念或任务卡片，即可快速删除</p>
                <p>· 长按任意闪念卡片，即可进入多选批量管理</p>
              </div>
            </section>
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="and-shell" data-platform="android">
      {error && (
        <div className="and-error-banner" role="alert">
          {error}
        </div>
      )}

      {/* Main Tab Body (常驻缓存已访问的一级页面，切回零重载) */}
      <div className="and-body">
        {!root && tab !== "suiji" ? (
          <div className="and-empty">
            <BookOpen size={32} color="var(--accent)" />
            <h2>给思绪留一点空间</h2>
            <p>
              选择一个安卓本地或同步文件夹（如坚果云 / Syncthing 目录），开始阅读笔记、随手记录与背诵复习。
            </p>
            <button
              type="button"
              className="and-primary-cta"
              onClick={() => void handlePickLibrary()}
            >
              <FolderOpen size={17} />
              <span>选择笔记文件夹</span>
            </button>
          </div>
        ) : (
          <>
            <div
              className={
                "and-tab-pane " + (tab === "files" ? "is-active" : "is-hidden")
              }
            >
              <AndroidFilesView
                root={root}
                folders={folders}
                notes={notes}
                expandedFolders={expandedFolders}
                folderChildren={folderChildren}
                showDailyNotesInFiles={showDailyNotesInFiles}
                onToggleFolder={handleToggleFolder}
                onOpenFolderDirectory={(f) =>
                  setOverlay({ kind: "directory", folder: f })
                }
                onOpenNote={(n) => void handleOpenNote(n)}
                onDeleteNote={(n) => {
                  // 乐观更新：瞬间移除列表项，后台异步删除 SAF 文件，不阻塞全量 refreshTree
                  noteCacheRef.current.delete(n.path);
                  setNotes((prev) => prev.filter((item) => item.path !== n.path));
                  if (n.folder) {
                    setFolderChildren((prev) => {
                      const entry = prev[n.folder];
                      if (!entry) return prev;
                      return {
                        ...prev,
                        [n.folder]: {
                          ...entry,
                          notes: entry.notes.filter((item) => item.path !== n.path),
                        },
                      };
                    });
                  }
                  setLibraryVersion((v) => v + 1);
                  void deleteAndroidNote(root, n.path).catch((e) => {
                    setError(errorText(e));
                    void refreshTree(root, n.folder);
                  });
                }}
                onDeleteFolder={handleDeleteFolder}
                onOpenSearch={() => void handleOpenSearch()}
                onOpenTags={() => setOverlay({ kind: "tags" })}
              />
              {tab === "files" && (
                <button
                  type="button"
                  className="and-fab"
                  aria-label="新建内容"
                  title="新建内容"
                  onClick={() => {
                    setCreateError("");
                    setCreateOpen(true);
                  }}
                >
                  <Plus size={22} />
                </button>
              )}
            </div>

            {visitedTabs.has("suiji") && (
              <div
                className={
                  "and-tab-pane " +
                  (tab === "suiji" ? "is-active" : "is-hidden")
                }
              >
                <div className="and-pane-host">
                  <SuijiPane
                    key={`suiji-${root}-${libraryVersion}`}
                    root={root}
                    android={true}
                    query=""
                    filter={suijiFilter}
                    savedTags={suijiSavedTags}
                    tagLevels={suijiTagLevels}
                    jumpDateSignal={suijiJumpDate}
                    quickComposerSignal={suijiQuickComposer}
                    onDaysLoaded={() => {}}
                    onChangeFilter={setSuijiFilter}
                    onChangeTagLevel={handleChangeSuijiTagLevel}
                    onAddSavedTag={(tag) => {
                      const next = Array.from(new Set([...suijiSavedTags, tag]));
                      setSuijiSavedTags(next);
                      saveSuijiTagCollection(root, next);
                    }}
                    onRemoveSavedTag={(tag) => {
                      const next = suijiSavedTags.filter((t) => t !== tag);
                      setSuijiSavedTags(next);
                      saveSuijiTagCollection(root, next);
                    }}
                  />
                </div>
              </div>
            )}

            {visitedTabs.has("tasks") && (
              <div
                className={
                  "and-tab-pane " +
                  (tab === "tasks" ? "is-active" : "is-hidden")
                }
              >
                <div className="and-pane-host">
                  <TasksAggregatePane
                    key={`tasks-${root}-${libraryVersion}`}
                    root={root}
                    android={true}
                    onOpenNote={(n) => void handleOpenNote(n)}
                  />
                </div>
              </div>
            )}

            {visitedTabs.has("calendar") && (
              <div
                className={
                  "and-tab-pane " +
                  (tab === "calendar" ? "is-active" : "is-hidden")
                }
              >
                <div className="and-pane-host">
                  <CalendarPane
                    key={`cal-${root}-${libraryVersion}`}
                    root={root}
                    android={true}
                    onOpenNote={(n) => void handleOpenNote(n)}
                    onOpenSuijiDate={(dateKey) => {
                      setSuijiQuickComposer(null);
                      setTab("suiji");
                      setSuijiJumpDate((prev) => ({
                        date: dateKey,
                        seq: (prev?.seq || 0) + 1,
                      }));
                    }}
                    onQuickCreateTask={() => {
                      setTab("suiji");
                      setSuijiQuickComposer((prev) => ({
                        seq: (prev?.seq || 0) + 1,
                        initialText: "- [ ] ",
                      }));
                    }}
                    onOpenOrCreateDaily={handleOpenOrCreateDaily}
                  />
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Tab Bar: 文件 · 闪念 · 任务 · 日历 · 我 */}
      <nav className="and-bottom-nav" aria-label="手机主导航">
        <div
          className="and-segmented-nav"
          role="tablist"
          aria-label="手机主导航"
        >
          <button
            type="button"
            role="tab"
            data-tab="files"
            aria-selected={tab === "files"}
            className={tab === "files" ? "active" : ""}
            onClick={() => setTab("files")}
          >
            <Folder size={19} />
            <span>文件</span>
          </button>
          <button
            type="button"
            role="tab"
            data-tab="suiji"
            aria-selected={tab === "suiji"}
            className={tab === "suiji" ? "active" : ""}
            onClick={() => {
              setSuijiQuickComposer(null);
              setTab("suiji");
            }}
          >
            <Sparkles size={19} />
            <span>闪念</span>
          </button>
          <button
            type="button"
            role="tab"
            data-tab="tasks"
            aria-selected={tab === "tasks"}
            className={tab === "tasks" ? "active" : ""}
            onClick={() => setTab("tasks")}
          >
            <CircleCheck size={19} />
            <span>任务</span>
          </button>
          <button
            type="button"
            role="tab"
            data-tab="calendar"
            aria-selected={tab === "calendar"}
            className={tab === "calendar" ? "active" : ""}
            onClick={() => setTab("calendar")}
          >
            <CalendarDays size={19} />
            <span>日历</span>
          </button>
        </div>
        <button
          type="button"
          className={
            "and-nav-settings-btn" +
            (overlay.kind === "settings" ? " active" : "")
          }
          aria-label="我"
          title="我"
          onClick={() => {
            clearSyncUnreadBadge();
            setOverlay({ kind: "settings" });
          }}
        >
          <User size={19} />
          <span>我</span>
          {(() => {
            void syncStatus.dirtyVersion;
            const cfg = root ? loadWebDavConfig(root) : null;
            const hasDirty = root ? loadDirtyQueue(root).length > 0 : false;
            const isSyncing = Boolean(syncStatus.activeTask);
            const isQueued = !isSyncing && syncStatus.scheduledSyncAt !== null;
            const isSynced = Boolean(cfg?.connected && !hasDirty && !isSyncing && !isQueued);
            if (!isSyncing && !syncStatus.unreadBadge && !hasDirty && !isSynced && !isQueued) {
              return null;
            }
            return (
              <span
                className={
                  "and-nav-sync-dot" +
                  (isSyncing
                    ? " is-syncing"
                    : hasDirty
                      ? isQueued
                        ? " is-dirty is-syncing"
                        : " is-dirty"
                      : isQueued
                        ? " is-syncing"
                        : isSynced
                          ? " is-synced"
                          : "")
                }
                title={
                  isSyncing
                    ? "后台同步中"
                    : isQueued
                      ? "已进入防限流队列，即将自动同步"
                      : hasDirty
                        ? "有本地修改待同步"
                        : "云同步已是最新"
                }
                aria-hidden="true"
              />
            );
          })()}
        </button>
      </nav>

      <SyncFloatingToast
        android={true}
        onOpenSync={() => {
          clearSyncUnreadBadge();
          setOverlay({ kind: "cloudSync" });
        }}
      />

      {renderOverlayView()}

      <AndroidCreateSheet
        open={createOpen}
        targetFolder={activeFolder}
        availableFolders={folders.filter((f) => !isSuijiPath(f))}
        busy={busy}
        error={createError}
        onClose={() => setCreateOpen(false)}
        onStartSuiji={() => {
          setCreateOpen(false);
          setOverlay({ kind: "none" });
          setTab("suiji");
        }}
        onImportMarkdown={handleImportMarkdown}
        onCreate={handleCreateFromSheet}
      />

      {backExitHint && (
        <div className="and-back-exit-toast" role="status" aria-live="polite">
          再滑一次退出 QNote
        </div>
      )}
    </div>
  );
}
