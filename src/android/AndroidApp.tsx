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
  CircleCheck,
  FileText,
  Folder,
  FolderOpen,
  ListTree,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Unlock,
  X,
} from "lucide-react";
import type { EditorDocBridge } from "../EditorPane";
import { CalendarPane } from "../components/CalendarPane";
import {
  SuijiPane,
  type SuijiFilterState,
} from "../components/SuijiPane";
import { TasksAggregatePane } from "../components/TasksAggregatePane";
import { FolderDirectoryPane } from "../FolderDirectoryPane";
import { RecitationPane } from "../RecitationPane";
import {
  DIALOG_FOLDER_NAME,
  isDialogPath,
  type QAItem,
} from "../folderDirectory";
import { formatDailyNoteTarget } from "../libraryViews";
import {
  decodeDocument,
  encodeDocument,
  readEditorStyle,
} from "../model";
import {
  chooseLibrary,
  createAndroidDirectory,
  listDirectory,
  listNotes,
  readNote,
  writeAndroidNote,
} from "../storage";
import {
  isSuijiPath,
  loadSuijiTagCollection,
  loadSuijiTagLevels,
  saveSuijiTagCollection,
  saveSuijiTagLevels,
  type SuijiTagLevel,
} from "../suiji";
import { applyAppTheme, loadAppTheme } from "../theme";
import type { Data, Note } from "../types";
import { AndroidCreateSheet, type AndroidCreateKind } from "./AndroidCreateSheet";
import { AndroidFilesView } from "./AndroidFilesView";
import { isAndroidWebPreview, MOCK_ANDROID_ROOT } from "./mockStorage";
import "./android.css";

const EditorPane = lazy(() => import("../EditorPane"));

const ROOT_KEY = "qingji.root";
const EDITOR_STYLE_KEY = "qingji.editor-style";

export type AndroidTab = "files" | "suiji" | "tasks" | "calendar";

type AndroidOverlayView =
  | { kind: "none" }
  | { kind: "note"; note: Note; data: Data; heading?: string }
  | { kind: "directory"; folder: string }
  | { kind: "recite"; folder: string; items: QAItem[]; startIndex: number }
  | { kind: "search" };

const errorText = (e: unknown) =>
  typeof e === "string"
    ? e
    : e instanceof Error
      ? e.message
      : "操作未能完成，请重试。";

export function AndroidApp() {
  const [root, setRoot] = useState(() => {
    if (isAndroidWebPreview()) return MOCK_ANDROID_ROOT;
    return localStorage.getItem(ROOT_KEY) || "";
  });
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [contentWidth, setContentWidth] = useState<"narrow" | "standard" | "wide">(() => {
    try {
      const saved = localStorage.getItem("qingji.content-width");
      if (saved === "narrow" || saved === "wide") return saved;
    } catch {
      /* ignore */
    }
    return "standard";
  });
  const handleWidthChange = (next: "narrow" | "standard" | "wide") => {
    setContentWidth(next);
    try {
      localStorage.setItem("qingji.content-width", next);
    } catch {
      /* ignore */
    }
  };
  const [tab, setTab] = useState<AndroidTab>("files");
  const [overlay, setOverlay] = useState<AndroidOverlayView>({ kind: "none" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
  const [noteScrolled, setNoteScrolled] = useState(false);
  const [mobileLocked, setMobileLocked] = useState(false);
  const [noteSaveStatus, setNoteSaveStatus] = useState("已保存");
  const [saveSignal, setSaveSignal] = useState(0);
  const [saveFlash, setSaveFlash] = useState(false);
  const saveFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; t: number } | null>(null);

  // Note reader back stack
  const [noteStack, setNoteStack] = useState<{ note: Note; data: Data }[]>([]);

  const handleManualSaveTap = useCallback(() => {
    setSaveSignal((s) => s + 1);
    setSaveFlash(true);
    if (saveFlashTimerRef.current) clearTimeout(saveFlashTimerRef.current);
    saveFlashTimerRef.current = setTimeout(() => setSaveFlash(false), 1600);
  }, []);

  const handleGoBackOverlay = useCallback(() => {
    if (outlineOpen) {
      setOutlineOpen(false);
      return true;
    }
    if (createOpen) {
      setCreateOpen(false);
      return true;
    }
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
    if (overlay.kind === "directory" || overlay.kind === "search") {
      setOverlay({ kind: "none" });
      return true;
    }
    if (tab !== "files") {
      setTab("files");
      return true;
    }
    return false;
  }, [outlineOpen, createOpen, overlay, noteStack, tab]);

  // Intercept Android system back / edge-swipe gesture so it navigates back instead of exiting the app
  useEffect(() => {
    const win = window as unknown as {
      __qingjiHandleAndroidBack?: () => "handled" | "exit";
    };
    win.__qingjiHandleAndroidBack = () => {
      return handleGoBackOverlay() ? "handled" : "exit";
    };
    return () => {
      delete win.__qingjiHandleAndroidBack;
    };
  }, [handleGoBackOverlay]);

  const TAB_ORDER: AndroidTab[] = ["files", "suiji", "tasks", "calendar"];

  const handleSubViewTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };

  const handleSubViewTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    // Do not hijack swipe when user is selecting text
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    const dt = Date.now() - start.t;
    if (dt < 500 && Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      handleGoBackOverlay();
    }
  };

  const handleMainBodyTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, [contenteditable='true'], .and-suiji-path-strip")) {
      touchStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };

  const handleMainBodyTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - start.x;
    const dy = end.clientY - start.y;
    const dt = Date.now() - start.t;
    if (dt < 500 && Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      const idx = TAB_ORDER.indexOf(tab);
      if (idx < 0) return;
      // Left-to-right swipe (dx > 0) cycles forward (e.g. 日历 -> 文件 -> 随记 -> 待办)
      const nextIdx =
        dx > 0
          ? (idx + 1) % TAB_ORDER.length
          : (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
      setTab(TAB_ORDER[nextIdx]);
    }
  };

  // Apply persisted Craft theme on mount
  useEffect(() => {
    applyAppTheme(loadAppTheme());
  }, []);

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

  const editorStyle = useMemo(
    () => readEditorStyle(localStorage.getItem(EDITOR_STYLE_KEY)),
    [],
  );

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
      setError("");
      const dirs = new Set(
        Object.entries(expandedRef.current)
          .filter(([, open]) => open)
          .map(([k]) => k),
      );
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
      setError(errorText(e));
    }
  }, []);

  useEffect(() => {
    expandedRef.current = {};
    setExpandedFolders({});
    setFolderChildren({});
    setSuijiSavedTags(loadSuijiTagCollection(root));
    setSuijiTagLevels(loadSuijiTagLevels(root));
    if (root) {
      void refreshTree(root);
    }
  }, [root, refreshTree]);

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
      setBusy(true);
      setError("");
      try {
        const d = await readNote(true, root, note.path);
        if (note.format === "qingji") decodeDocument(d.content);
        if (overlay.kind === "note") {
          setNoteStack((prev) => [
            ...prev,
            { note: overlay.note, data: overlay.data },
          ]);
        }
        setNoteDocBridge(null);
        setOutlineOpen(false);
        setNoteScrolled(false);
        setOverlay({ kind: "note", note, data: d, heading });
      } catch (e) {
        setError(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [root, overlay],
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
    const visible = allNotes.filter((n) => !isSuijiPath(n.path));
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
      const { dateKey } = formatDailyNoteTarget(date);
      const filePath = `${dateKey}.md`;
      try {
        const d = await readNote(true, root, filePath);
        await handleOpenNote({
          path: filePath,
          name: dateKey,
          folder: "",
          format: "md",
        });
        void d;
      } catch {
        const content = `# ${dateKey}\n\n`;
        const res = await writeAndroidNote(root, filePath, content);
        await refreshTree(root);
        setNoteDocBridge(null);
        setOutlineOpen(false);
        setOverlay({
          kind: "note",
          note: {
            path: filePath,
            name: dateKey,
            folder: "",
            format: "md",
          },
          data: { content, revision: res.revision },
        });
      }
    },
    [root, handleOpenNote, refreshTree],
  );

  const handleCreateFromSheet = async (kind: AndroidCreateKind, rawName: string) => {
    if (!root || busy) return;
    const cleanName = rawName.trim();
    if (!cleanName) return;
    setBusy(true);
    setCreateError("");
    try {
      if (kind === "folder") {
        const res = await createAndroidDirectory(root, activeFolder, cleanName);
        const createdPath =
          res?.path || (activeFolder ? `${activeFolder}/${cleanName}` : cleanName);
        if (!activeFolder) {
          setFolders((prev) =>
            prev.includes(createdPath) ? prev : [...prev, createdPath],
          );
        } else {
          const nextMap = { ...expandedRef.current, [activeFolder]: true };
          expandedRef.current = nextMap;
          setExpandedFolders(nextMap);
          setFolderChildren((prev) => {
            const cur = prev[activeFolder] || { folders: [], notes: [] };
            if (cur.folders.includes(createdPath)) return prev;
            return {
              ...prev,
              [activeFolder]: {
                ...cur,
                folders: [...cur.folders, createdPath],
              },
            };
          });
        }
        await refreshTree(root, activeFolder);
        setCreateOpen(false);
        return;
      }

      const targetFolder = kind === "qa" ? DIALOG_FOLDER_NAME : activeFolder;
      const ext = kind === "qa" ? "qingji" : "md";
      const filePath = targetFolder
        ? `${targetFolder}/${cleanName}.${ext}`
        : `${cleanName}.${ext}`;
      const content =
        kind === "qa"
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
          : `# ${cleanName}\n\n`;

      const res = await writeAndroidNote(root, filePath, content);
      await refreshTree(root, targetFolder);
      setCreateOpen(false);
      const createdNote: Note = {
        path: filePath,
        name: cleanName,
        folder: targetFolder,
        format: ext,
      };
      setOverlay({
        kind: "note",
        note: createdNote,
        data: { content, revision: res.revision },
      });
    } catch (e) {
      setCreateError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  // Sub-view: Recitation Mode
  if (overlay.kind === "recite") {
    return (
      <div className="and-shell">
        <div className="and-pane-host">
          <RecitationPane
            root={root}
            folder={overlay.folder}
            folderTitle={overlay.folder.split("/").pop() || "背诵模式"}
            items={overlay.items}
            initialIndex={overlay.startIndex}
            onExit={() =>
              setOverlay({ kind: "directory", folder: overlay.folder })
            }
          />
        </div>
      </div>
    );
  }

  // Sub-view: Folder Auto-Directory
  if (overlay.kind === "directory") {
    return (
      <div className="and-shell">
        <div className="and-sub-bar">
          <button
            type="button"
            className="and-back-btn"
            onClick={() => setOverlay({ kind: "none" })}
          >
            <ChevronLeft size={18} />
            <span>我的笔记</span>
          </button>
          <span className="and-sub-title">
            {overlay.folder.split("/").pop() || "目录"}
          </span>
        </div>
        <div className="and-pane-host">
          <FolderDirectoryPane
            root={root}
            folder={overlay.folder}
            folders={folders}
            notes={notes}
            android={true}
            sidebarCollapsed={true}
            onToggleSidebar={() => {}}
            onOpenFolder={(sub) => setOverlay({ kind: "directory", folder: sub })}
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

  // Sub-view: Note Editor & Reader (Feishu-style mobile editing + on-demand outline)
  if (overlay.kind === "note") {
    const prevEntry = noteStack[noteStack.length - 1];
    const outlineItems = noteDocBridge?.outline || [];
    return (
      <div className="and-shell and-note-shell">
        <div className="and-sub-bar">
          <button
            type="button"
            className="and-back-btn"
            onClick={() => {
              setOutlineOpen(false);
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
          >
            <ChevronLeft size={18} />
            <span>{prevEntry ? prevEntry.note.name : "返回"}</span>
          </button>
          <span
            className={"and-sub-title and-sub-title-scroll " + (noteScrolled ? "visible" : "")}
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
                  <span>已自动保存</span>
                </>
              ) : (
                <span>{noteSaveStatus === "正在保存" ? "保存中" : "保存"}</span>
              )}
            </button>
            <button
              type="button"
              className={"and-lock-btn " + (mobileLocked ? "locked" : "")}
              title={mobileLocked ? "已锁定（不可编辑，可划词高亮）" : "锁定编辑（仅允许高亮）"}
              aria-label={mobileLocked ? "解锁编辑" : "锁定编辑"}
              onClick={() => setMobileLocked((v) => !v)}
            >
              {mobileLocked ? <Lock size={15} /> : <Unlock size={15} />}
            </button>
            <div className="and-width-pill" role="group" aria-label="阅读宽度">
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
            <button
              type="button"
              className={"and-outline-trigger " + (outlineOpen ? "active" : "")}
              aria-label="打开文章目录"
              title="文章目录"
              onClick={() => setOutlineOpen((v) => !v)}
            >
              <ListTree size={16} />
              <span>目录</span>
            </button>
          </div>
        </div>
        <div
          className="and-pane-host and-note-pane-host"
          onTouchStart={handleSubViewTouchStart}
          onTouchEnd={handleSubViewTouchEnd}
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
              defaultFormat="qingji"
              editorStyle={editorStyle}
              initialHeading={overlay.heading}
              onStatus={(s) => setNoteSaveStatus(s)}
              onDocBridge={setNoteDocBridge}
              onLibraryChanged={() => refreshTree(root)}
              onSavedCopy={() => {}}
              onReload={async () => {
                const fresh = await readNote(true, root, overlay.note.path);
                setOverlay({
                  kind: "note",
                  note: overlay.note,
                  data: fresh,
                });
                return true;
              }}
              onOpenPage={() => {}}
              onDeleted={() => setOverlay({ kind: "none" })}
              onRenamed={() => {}}
            />
          </Suspense>
        </div>

        {/* On-demand Mobile Outline Drawer (not loaded until user taps 目录) */}
        {outlineOpen && (
          <div
            className="and-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="文章目录"
            onClick={() => setOutlineOpen(false)}
          >
            <div
              className="and-sheet and-outline-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="and-sheet-handle">
                <span />
              </div>
              <div className="and-sheet-head">
                <strong>文章目录</strong>
                <button
                  type="button"
                  className="and-sheet-cancel"
                  onClick={() => setOutlineOpen(false)}
                >
                  关闭
                </button>
              </div>
              <div className="and-outline-list">
                {outlineItems.length === 0 ? (
                  <p className="and-outline-empty">
                    当前文章还没有标题，使用「标题」即可自动生成目录。
                  </p>
                ) : (
                  outlineItems.map((item, idx) => (
                    <button
                      key={`${item.pos}-${idx}`}
                      type="button"
                      className={`and-outline-item level-${Math.min(4, item.level)}`}
                      onClick={() => {
                        setOutlineOpen(false);
                        requestAnimationFrame(() => {
                          noteDocBridge?.jumpToPos(item.pos);
                        });
                      }}
                    >
                      <span className="and-outline-dot" />
                      <span className="and-outline-text">{item.title}</span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Sub-view: Mobile Global Search
  if (overlay.kind === "search") {
    return (
      <div className="and-shell">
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
                  <MessageSquare size={16} className="tree-dialog-icon" />
                ) : (
                  <FileText size={16} color="var(--faint)" />
                )}
                <span className="and-search-item-info">
                  <strong>{n.name}</strong>
                  <small>
                    {n.folder || "根目录"} ·{" "}
                    {n.format === "md" ? "Markdown" : "轻记"}
                  </small>
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="and-shell" data-platform="android">
      {/* Top Bar */}
      <header className="and-top-bar">
        <span className="and-brand">
          <BookOpen size={17} color="var(--accent)" />
          <span>轻记</span>
        </span>
        <div className="and-top-actions">
          <button
            type="button"
            className="and-icon-btn"
            aria-label="选择笔记文件夹"
            title="选择笔记文件夹"
            onClick={() => void handlePickLibrary()}
          >
            <FolderOpen size={18} />
          </button>
          <button
            type="button"
            className="and-icon-btn"
            aria-label="搜索笔记"
            title="搜索笔记"
            disabled={!root}
            onClick={() => void handleOpenSearch()}
          >
            <Search size={18} />
          </button>
        </div>
      </header>

      {/* 4-Tab Segmented Nav: 文件 · 随记 · 待办 · 日历 */}
      <div className="and-nav-wrap">
        <nav
          className="and-segmented-nav"
          role="tablist"
          aria-label="手机主导航"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "files"}
            className={tab === "files" ? "active" : ""}
            onClick={() => setTab("files")}
          >
            <Folder size={14} />
            <span>文件</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "suiji"}
            className={tab === "suiji" ? "active" : ""}
            onClick={() => setTab("suiji")}
          >
            <Sparkles size={14} />
            <span>随记</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "tasks"}
            className={tab === "tasks" ? "active" : ""}
            onClick={() => setTab("tasks")}
          >
            <CircleCheck size={14} />
            <span>待办</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "calendar"}
            className={tab === "calendar" ? "active" : ""}
            onClick={() => setTab("calendar")}
          >
            <CalendarDays size={14} />
            <span>日历</span>
          </button>
        </nav>
      </div>

      {error && (
        <div className="and-error-banner" role="alert">
          {error}
        </div>
      )}

      {/* Main Tab Body (supports horizontal swipe to switch tabs) */}
      <div
        className="and-body"
        onTouchStart={handleMainBodyTouchStart}
        onTouchEnd={handleMainBodyTouchEnd}
      >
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
        ) : tab === "files" ? (
          <>
            <AndroidFilesView
              folders={folders}
              notes={notes}
              expandedFolders={expandedFolders}
              folderChildren={folderChildren}
              onToggleFolder={handleToggleFolder}
              onOpenFolderDirectory={(f) =>
                setOverlay({ kind: "directory", folder: f })
              }
              onOpenNote={(n) => void handleOpenNote(n)}
            />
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
          </>
        ) : tab === "suiji" ? (
          <div className="and-pane-host">
            <SuijiPane
              key={`suiji-${root}-${libraryVersion}`}
              root={root}
              android={true}
              query=""
              sidebarCollapsed={true}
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
              onToggleSidebar={() => {}}
            />
          </div>
        ) : tab === "tasks" ? (
          <div className="and-pane-host">
            <TasksAggregatePane
              key={`tasks-${root}-${libraryVersion}`}
              root={root}
              android={true}
              sidebarCollapsed={true}
              onToggleSidebar={() => {}}
              onOpenNote={(n) => void handleOpenNote(n)}
            />
          </div>
        ) : (
          <div className="and-pane-host">
            <CalendarPane
              key={`cal-${root}-${libraryVersion}`}
              root={root}
              android={true}
              sidebarCollapsed={true}
              onToggleSidebar={() => {}}
              onOpenNote={(n) => void handleOpenNote(n)}
              onOpenSuijiDate={(dateKey) => {
                setTab("suiji");
                setSuijiJumpDate((prev) => ({
                  date: dateKey,
                  seq: (prev?.seq || 0) + 1,
                }));
                setSuijiQuickComposer((prev) => ({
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
        )}
      </div>

      <AndroidCreateSheet
        open={createOpen}
        targetFolder={activeFolder}
        busy={busy}
        error={createError}
        onClose={() => setCreateOpen(false)}
        onStartSuiji={() => {
          setCreateOpen(false);
          setTab("suiji");
        }}
        onCreate={handleCreateFromSheet}
      />
    </div>
  );
}
