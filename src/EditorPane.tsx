import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { Color, FontFamily, FontSize, TextStyle } from "@tiptap/extension-text-style";
import Code from "@tiptap/extension-code";
import { Markdown } from "@tiptap/markdown";
import { TaskList } from "@tiptap/extension-list";
import { createTable, TableKit } from "@tiptap/extension-table";
import {
  decodeDocument,
  encodeDocument,
  hasUnsupportedSchemaContent,
  isEquivalentDocumentContent,
} from "./model";
import type { Data, Note, SaveState } from "./types";
import { recordDeletedNotes } from "./syncTombstones";
import { noteImage } from "./NoteImage";
import { Callout } from "./Callout";
import { QABlock } from "./QABlock";
import { extractNoteSummary, type QAItem } from "./folderDirectory";
import { countWordsAndReadingTime } from "./fullTextSearch";
import {
  preservedMarkdown,
  restoreTrailingNewlines,
} from "./markdown";
import { pageCards } from "./PageCards";
import { ImageGrid } from "./ImageGrid";
import { insertAfterCurrentBlock } from "./insertBlock";
import { moveBlockToEdge, moveCurrentBlock } from "./moveBlock";
import {
  canMergeBlocks,
  canSplitBlock,
  mergeSelectedBlocks,
  splitCurrentBlock,
} from "./mergeSplitBlock";
import { registerEditorContextActions } from "./contextMenuGuard";
import { decorateMarkdownAlerts } from "./markdownAlerts";
import { encodeAssetPath } from "./imageMarkdown";
import { isExternalLink, resolveNoteLink } from "./links";
import { createSubpage } from "./storage";
import {
  buildSubpageDoc,
  computeRelativeSubpagePath,
  deriveSubpageTitle,
  isSubpagePath,
  upgradeSubpageLinks,
} from "./subpages";
import { DeferredSnapshot } from "./deferredSnapshot";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { CellSelection } from "@tiptap/pm/tables";
import { TextSelection } from "@tiptap/pm/state";
import {
  loadPolishSettings,
  polishDocument,
  savePolishSettings,
  type PolishCounts,
  type PolishRuleId,
} from "./documentPolish";
import { DocumentPolishDialog } from "./components/DocumentPolishDialog";
import { ClipMark } from "./clipMark";
import {
  ClipComposePanel,
  type ClipComposeHandle,
} from "./components/ClipComposePanel";
import {
  getClipLinkRecord,
  removeClipTarget,
  setClipActiveTarget,
} from "./clipLinks";
import {
  isNoteSaveConflict,
  listNoteHistory,
  listNoteSnapshots,
  primeNoteCache,
  readNote,
  readNoteHistoryVersion,
  readNoteSnapshot,
  recordNoteHistoryVersion,
  recordNoteSnapshot,
  writeAndroidNote,
  type NoteHistoryEntry,
  type NoteSnapshot,
} from "./storage";
import {
  computeBlockDiff,
  extractReadableBlocks,
  groupHistoryByDay,
  historyTriggerLabel,
} from "./historyDiff";
import { HistoryVisualPreview } from "./components/HistoryVisualPreview";
import { HistoryDiffView } from "./components/HistoryDiffView";
import { enqueueNoteIo, noteIoKey, pendingNoteIo } from "./noteSaveQueue";
import { enqueueNoteSync } from "./syncStatus";
import { recordRecentFile } from "./recentFiles";
import {
  REVIEW_SCOPE_LABEL,
  buildReviewDigestDoc,
  clearReviewMarksInEditor,
  type ReviewMarkScope,
} from "./reviewDigest";
import {
  clearNoteDraft,
  loadNoteDraft,
  pruneNoteDrafts,
  saveNoteDraft,
  setDraftMaxAgeMs,
  type NoteDraft,
} from "./draftJournal";
import {
  loadEditorSettings,
  subscribeEditorSettings,
  type EditorSettings,
} from "./editorSettings";
import { buildConflictPath } from "./webdavSync";
import { registerOpenNote } from "./openNotesRegistry";
import { SlashTrigger } from "./extensions/SlashTrigger";
import { ConflictMergeDialog } from "./components/ConflictMergeDialog";
import { scrollElementToTop } from "./scrollToTop";
import { invalidateTaskIndex } from "./libraryViews";
import { emitNoteSaved } from "./floatingWindow";
import {
  DocumentSearch,
  documentSearchKey,
  findTextMatches,
} from "./documentSearch";
import { readEditorStyle, type EditorStyle } from "./model";
import { syncTypographyForEditorStyle } from "./typography";
import { saveEditorTypography } from "./typography";
import {
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Code as CodeIcon,
  Code2,
  Columns2,
  Eraser,
  Eye,
  EyeOff,
  Heading2,
  Highlighter,
  Inbox,
  Italic,
  Layers,
  Lightbulb,
  Link2,
  List,
  ListTree,
  Lock,
  MessageCircle,
  Minus,
  MoreHorizontal,
  PictureInPicture2,
  Quote,
  Redo2,
  RefreshCw,
  Scissors,
  Search,
  ShieldAlert,
  Shuffle,
  Sigma,
  SlidersHorizontal,
  Strikethrough,
  Table2,
  Undo2,
  Underline as UnderlineIcon,
  Unlock,
  Wand2,
  MessageSquareText,
  X,
} from "lucide-react";
import { Highlight } from "./extensions/Highlight";
import { Underline, flashUnderlineRange } from "./extensions/Underline";
import { AnnotationMark, BlockAnnotation } from "./extensions/Annotation";
import {
  collectOrderedAnnotationAnchors,
  createAnnotationId,
  formatCircledNumber,
  pickNextAnnotationColor,
  useAnnotationMode,
  type AnnotationColor,
  type NoteAnnotation,
  type OrderedAnnotationAnchor,
} from "./annotations";
import { MarginNotesPane } from "./components/MarginNotesPane";
import { MarginNotesConnectors } from "./components/MarginNotesConnectors";
import {
  MemoryTape,
  convertHighlightsAndBoldToTape,
  countMemoryTapes,
  extractMemoryTapesFromDoc,
  resetAllTapePeeks,
  setAllMemoryTapesMode,
  type TapeExtractionResult,
  type TapeMode,
} from "./extensions/MemoryTape";
import { useTapeSettings } from "./tapeSettings";
import { TapeToolbar } from "./components/TapeToolbar";
import { TapeQuickMenu } from "./components/TapeQuickMenu";
import { MaskedReviewText } from "./components/MaskedReviewText";
import { BlockStyle } from "./extensions/BlockStyle";
import { mathBlock, mathFormula } from "./extensions/MathFormula";
import {
  PASTE_IMAGE_MODE_KEY,
  buildWikiLinkResolver,
  handleAndroidBeforeInputMarkdown,
  handleSmartMarkdownPaste,
  markNextPastePlainText,
  readPasteImageMode,
  replaceImageSrcInEditor,
  type PasteFeedbackPayload,
} from "./markdownPaste";
import {
  QNoteCodeBlock,
  loadPageDefaultCodeLang,
  savePageDefaultCodeLang,
  stripCodeBlockWrapperBrackets,
} from "./extensions/QNoteCodeBlock";
import {
  formatRecentToolbarActionLabel,
  isRecentToolbarActionAllowed,
  loadRecentToolbarAction,
  saveRecentToolbarAction,
  type RecentToolbarAction,
} from "./recentToolbarAction";
import { CodeHighlight } from "./extensions/CodeHighlight";
import { ToggleBlock } from "./extensions/ToggleBlock";
import { TabGroup, TabPanel } from "./extensions/TabGroup";
import { ColumnGroup, ColumnItem } from "./extensions/ColumnLayout";
import { StepsGroup, StepItem } from "./extensions/StepsBlock";
import { LinkBookmark } from "./extensions/LinkBookmark";
import { OutlineItem, OutlineList } from "./extensions/OutlineList";
import { LeadingEmptyBlock } from "./extensions/LeadingEmptyBlock";
import {
  TodoProgressBar,
  buildTaskIndex,
  computeSectionTaskStats,
  countTasksForScope,
  type SectionTaskInfo,
} from "./extensions/TodoProgressBar";
import {
  HIGHLIGHT_TIERS,
  extractHighlightsFromDoc,
  matchHighlightTier,
  type HighlightExtractionResult,
  type HighlightTierId,
} from "./highlights";
import {
  UNDERLINE_TIERS,
  extractUnderlinesFromDoc,
  type UnderlineExtractionResult,
} from "./underlines";
import { FormatPopover } from "./components/FormatPopover";
import {
  loadContentWidth,
  saveContentWidth,
  subscribeContentWidth,
  type ContentWidth,
} from "./contentWidth";
import { ViewFilterPopover } from "./components/ViewFilterPopover";
import {
  VIEW_FILTER_PLUGIN_KEY,
  ViewFilter,
} from "./extensions/ViewFilter";
import {
  countActiveFilters,
  countViewFilterTargets,
  EMPTY_VIEW_FILTER_STATE,
  loadViewFilterState,
  saveViewFilterState,
  useViewFilterPrefs,
  type ViewFilterState,
} from "./viewFilterSettings";
import { TaskDatePopover } from "./components/TaskDatePopover";
import {
  TaskItemDates,
  applyTaskDates,
  type TaskDateEditPayload,
} from "./extensions/TaskItemDates";
import { SelectionToolbar } from "./components/SelectionToolbar";
import { BlockControls } from "./components/BlockMenu";
import { buildSelectionMarkContextActions } from "./editorContextActions";
import { TableCellMenu } from "./components/TableCellMenu";
import {
  QACompareView,
  type QACompareItem,
} from "./components/QACompareView";
import type {
  DocAttachmentItem,
  DocHighlightSection,
  DocOutlineItem,
  DocSubpageItem,
  DocTaskItem,
} from "./components/DocumentPanel";
import { toggleZoomOnDoubleClick } from "./windowZoom";
import { autoFitSingleColumn } from "./tableOperations";
import { POLISH_RULES } from "./documentPolish";
import { fileManagerName, trashCopy } from "./platformTerms";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * 保存失败横幅的分类：后端只回传中文串（错误码只写进 recovery draft 与日志），
 * 这里按文案把 badge 分流，避免只读 / 磁盘满 / 库被锁时一律显示「保存冲突」。
 */
export function classifySaveError(message: string): { badge: string } {
  if (message.includes("VAULT_LOCKED")) return { badge: "笔记库未解锁" };
  if (message.includes("只读")) return { badge: "文件只读" };
  if (message.includes("外部修改") || message.includes("保存期间被修改")) {
    return { badge: "保存冲突" };
  }
  if (
    message.includes("磁盘") ||
    message.includes("空间") ||
    message.includes("No space left")
  ) {
    return { badge: "磁盘空间不足" };
  }
  if (message.includes("保存副本失败")) return { badge: "副本保存失败" };
  return { badge: "保存失败" };
}

/**
 * 编辑器会在文档末尾补一个空段落，保证光标总能落到最后一行。
 * 这个段落不是用户写的内容，比较「原文有没有被破坏」时应当忽略，
 * 否则尚未用当前版本保存过的旧文档会被误判为「包含不支持的内容」。
 */
/** 行内代码允许与划线等 mark 共存，划线经过代码时不会被跳过。 */
const InlineCode = Code.extend({ excludes: "" });

export type EditorDocBridge = {
  outline: DocOutlineItem[];
  tasks: DocTaskItem[];
  sectionTasks: SectionTaskInfo[];
  attachments: DocAttachmentItem[];
  subpages: DocSubpageItem[];
  editable: boolean;
  highlightOnly: boolean;
  underlineOnly: boolean;
  highlightCount: number;
  underlineCount: number;
  tapeCount: number;
  toggleHighlightOnly: () => void;
  toggleUnderlineOnly: () => void;
  setAllTapesMode: (mode: TapeMode) => void;
  digHighlightsToTape: () => void;
  resetAllPeeks: () => void;
  isMarkdown: boolean;
  sourceMode: boolean;
  toggleSourceMode?: () => void;
  highlightSections: DocHighlightSection[];
  jumpToPos: (pos: number) => void;
  jumpToHighlightSection: (sectionKey: string) => void;
  toggleTask: (pos: number) => void;
  // 双栏阅读状态（报纸式 CSS column-count: 2）
  dualColumn: boolean;
  dualColumnSupported: boolean;
  toggleDualColumn: () => void;
  // 滚动位置（用于回到顶部按钮）
  scrollToTop: () => void;
  atTop: boolean;
  /** 右边栏重命名子页后，同步更新父文档内的卡片/链接引用 */
  syncSubpageRef?: (
    oldRelPath: string,
    newRelPath: string,
    newTitle: string,
  ) => boolean;
};

function snapshotPreviewText(content: string, format: string): string {
  if (format !== "qingji") return content.slice(0, 12000);
  const blocks = extractReadableBlocks(content, "qingji");
  if (blocks.length > 0) {
    return blocks.join("\n\n").slice(0, 12000);
  }
  return "（空文档）";
}

export default function EditorPane({
  root,
  note,
  initial,
  onStatus,
  onImmediateSave,
  onSaveSettled,
  onReload,
  readOnly,
  android = false,
  editorStyle: controlledEditorStyle,
  onEditorStyleChange,
  onOpenPage,
  onOpenPageInRight,
  onSubpageCreated,
  breadcrumbs,
  scrollRef,
  initialScrollTop = 0,
  canGoBack = false,
  backDisabled = false,
  onBack,
  originBackLabel,
  onOriginBack,
  onLibraryChanged,
  onDeleted,
  onSavedCopy,
  onRenamed,
  onDocBridge,
  onStartNoteRecitation,
  onHighlightSplitChange,
  initialHeading,
  mobileMode = false,
  writingMode = false,
  onToggleWritingMode,
  presentationMode,
  onTogglePresentationMode,
  externalContentWidth,
  externalEditLocked,
  saveSignal,
  onClosePane,
  onFloatPane,
  docOutlineOpen = false,
  onToggleDocOutline,
  qaDefaultCollapsed = false,
  headerExtra,
  headerLeading,
  libraryNotes,
  onOpenQADropbox,
  onConvertMdToQNote,
}: {
  root: string;
  note: Note;
  initial: Data;
  onStatus: (s: SaveState) => void;
  onImmediateSave?: (content: string) => void;
  /** 一次保存尝试结束（含「无改动」直接返回）时回调；用于滑动触发保存后衔接同步 */
  onSaveSettled?: (saved: boolean, wrote: boolean) => void;
  onReload: () => Promise<boolean>;
  readOnly: boolean;
  android?: boolean;
  editorStyle?: EditorStyle;
  onEditorStyleChange?: (style: EditorStyle) => void;
  onOpenPage: (filename: string) => void;
  onOpenPageInRight?: (filename: string) => void;
  onSubpageCreated?: (parentPath: string) => void;
  breadcrumbs?: { label: string; onClick: () => void }[];
  scrollRef?: RefObject<HTMLElement | null>;
  initialScrollTop?: number;
  canGoBack?: boolean;
  backDisabled?: boolean;
  onBack?: () => void;
  originBackLabel?: string;
  onOriginBack?: () => void;
  onLibraryChanged: () => Promise<void>;
  onDeleted: () => void;
  onSavedCopy: (copy: Data & { path: string }) => void;
  onRenamed: (renamed: Data & { path: string }) => void;
  onDocBridge?: (bridge: EditorDocBridge | null) => void;
  onStartNoteRecitation?: (items: QAItem[]) => void;
  onHighlightSplitChange?: (splitOpen: boolean) => void;
  initialHeading?: string;
  mobileMode?: boolean;
  writingMode?: boolean;
  onToggleWritingMode?: (next: boolean) => void;
  presentationMode?: boolean;
  onTogglePresentationMode?: (next: boolean) => void;
  externalContentWidth?: ContentWidth;
  externalEditLocked?: boolean;
  saveSignal?: number;
  onClosePane?: () => void;
  onFloatPane?: () => void;
  docOutlineOpen?: boolean;
  onToggleDocOutline?: () => void;
  /** 对话方向：提问在右（默认）或提问在左 */
  /** 打开问答笔记时是否默认折叠回答 */
  qaDefaultCollapsed?: boolean;
  /** 标题栏内的附加控件（收藏星标、标签胶囊等） */
  headerExtra?: React.ReactNode;
  /** 标题栏最左侧控件（折叠侧栏后的展开入口） */
  headerLeading?: React.ReactNode;
  /** 当前笔记库的所有笔记，用于粘贴 第三方双链时按需匹配内部链接 */
  libraryNotes?: Note[];
  /** 打开问答投递箱（单条连录 / 批量导入） */
  onOpenQADropbox?: () => void;
  /** 若当前打开的是外部 Markdown 笔记，自动无损升级为 `.qn` QNote 格式 */
  onConvertMdToQNote?: (mdContent: string) => void | Promise<void>;
}) {
  const initialRef = useRef(initial);
  const [originalDocument] = useState(() =>
    note.format === "qingji" ? decodeDocument(initial.content) : undefined,
  );
  const documentRef = useRef(originalDocument);
  const [documentColor, setDocumentColor] = useState(() => {
    const color = originalDocument?.style?.textColor;
    return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)
      ? color
      : "#2B332C";
  });
  const [pageDefaultCodeLang, setPageDefaultCodeLang] = useState(() =>
    loadPageDefaultCodeLang(note.path),
  );
  const viewFilterPrefs = useViewFilterPrefs();
  const [viewFilterOpen, setViewFilterOpen] = useState(false);
  const [viewFilterState, setViewFilterState] = useState<ViewFilterState>(() =>
    loadViewFilterState(note.path, viewFilterPrefs.memoryScope),
  );
  const [viewFilterAllowEdit, setViewFilterAllowEdit] = useState(false);
  const viewFilterActive = countActiveFilters(viewFilterState) > 0;
  const viewFilterLocked = viewFilterActive && !viewFilterAllowEdit;
  const viewFilterLockedRef = useRef(viewFilterLocked);
  viewFilterLockedRef.current = viewFilterLocked;
  const viewFilterWrapRef = useRef<HTMLDivElement>(null);
  const viewFilterPopoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setViewFilterState(
      loadViewFilterState(note.path, viewFilterPrefs.memoryScope),
    );
  }, [note.path, viewFilterPrefs.memoryScope]);
  useEffect(() => {
    if (!viewFilterActive && viewFilterAllowEdit) {
      setViewFilterAllowEdit(false);
    }
  }, [viewFilterActive, viewFilterAllowEdit]);
  useEffect(() => {
    if (!viewFilterOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        viewFilterWrapRef.current &&
        !viewFilterWrapRef.current.contains(target)
      ) {
        setViewFilterOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setViewFilterOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [viewFilterOpen]);
  const [mobileRecentAction, setMobileRecentAction] =
    useState<RecentToolbarAction | null>(() =>
      loadRecentToolbarAction("mobile"),
    );
  const recordMobileRecentAction = useCallback(
    (action: RecentToolbarAction) => {
      saveRecentToolbarAction("mobile", action);
      setMobileRecentAction(action);
    },
    [],
  );
  useEffect(() => {
    setPageDefaultCodeLang(loadPageDefaultCodeLang(note.path));
  }, [note.path]);
  const [contentWidth, setContentWidth] = useState<ContentWidth>(() =>
    loadContentWidth(),
  );
  // 设置面板改动正文页宽时，已打开的编辑器要立刻跟上
  useEffect(
    () => subscribeContentWidth((next) => setContentWidth(next)),
    [],
  );
  const [localEditorStyle, setLocalEditorStyle] = useState<EditorStyle>(() =>
    typeof localStorage !== "undefined" &&
    typeof localStorage.getItem === "function"
      ? readEditorStyle(localStorage.getItem("qingji.editor-style"))
      : "default",
  );
  const activeEditorStyle = controlledEditorStyle ?? localEditorStyle;
  const autoConvertedMdRef = useRef(false);
  useEffect(() => {
    autoConvertedMdRef.current = false;
  }, [note.path]);
  useEffect(() => {
    if (
      autoConvertedMdRef.current ||
      !onConvertMdToQNote ||
      readOnly ||
      note.format !== "md"
    ) {
      return;
    }
    autoConvertedMdRef.current = true;
    void onConvertMdToQNote(initialRef.current.content);
  }, [note.path, note.format, readOnly, onConvertMdToQNote]);
  const handleEditorStyleChange = (next: EditorStyle) => {
    if (onEditorStyleChange) {
      onEditorStyleChange(next);
    } else {
      setLocalEditorStyle(next);
      try {
        localStorage.setItem("qingji.editor-style", next);
      } catch {
        // Ignore storage errors in restricted environments.
      }
      syncTypographyForEditorStyle(next);
    }
  };
  const [editLocked, setEditLocked] = useState(Boolean(externalEditLocked));
  const editLockedRef = useRef(Boolean(externalEditLocked));
  const lastMobileSelectionRef = useRef<{ from: number; to: number } | null>(null);

  // Sync externally controlled width & lock state (used by Android mobile top bar)
  useEffect(() => {
    if (externalContentWidth) {
      setContentWidth(externalContentWidth);
    }
  }, [externalContentWidth]);

  useEffect(() => {
    if (typeof externalEditLocked === "boolean") {
      setEditLocked(externalEditLocked);
      editLockedRef.current = externalEditLocked;
    }
  }, [externalEditLocked]);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [formulaLatex, setFormulaLatex] = useState("");
  const [pasteCapsule, setPasteCapsule] =
    useState<PasteFeedbackPayload | null>(null);
  const pasteCapsuleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const showPasteCapsule = useCallback((payload: PasteFeedbackPayload) => {
    if (pasteCapsuleTimerRef.current) {
      clearTimeout(pasteCapsuleTimerRef.current);
    }
    setPasteCapsule(payload);
    pasteCapsuleTimerRef.current = setTimeout(() => {
      setPasteCapsule(null);
      pasteCapsuleTimerRef.current = null;
    }, 4200);
  }, []);
  const showPasteCapsuleRef = useRef(showPasteCapsule);
  showPasteCapsuleRef.current = showPasteCapsule;
  useEffect(() => {
    return () => {
      if (pasteCapsuleTimerRef.current) {
        clearTimeout(pasteCapsuleTimerRef.current);
      }
    };
  }, []);
  const [formulaEditPos, setFormulaEditPos] = useState<number | null>(null);
  const [tableMenu, setTableMenu] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [polishOpen, setPolishOpen] = useState(false);
  const [polishRules, setPolishRules] = useState<PolishRuleId[]>([]);
  const [polishTableFit, setPolishTableFit] = useState<
    "narrow" | "standard" | "wide"
  >("standard");
  const [polishPreview, setPolishPreview] = useState<{
    doc: ProseMirrorNode;
    counts: PolishCounts;
  } | null>(null);
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [paperWidth, setPaperWidth] = useState(0);
  const formatMenuRef = useRef<HTMLDivElement>(null);
  const formatPopoverRef = useRef<HTMLDivElement>(null);
  const [formatCoords, setFormatCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);
  const expandSingleQARef = useRef<(pos: number) => void>(() => {});
  const stepActiveQARef = useRef<(pos: number, delta: -1 | 1) => void>(() => {});
  const openPageRef = useRef(onOpenPage);
  const openPageInRightRef = useRef(onOpenPageInRight);
  const onSubpageCreatedRef = useRef(onSubpageCreated);
  const convertCardToLinkRef = useRef<
    (pos: number, title: string, filename: string) => void
  >(() => {});
  const localScrollRef = useRef<HTMLDivElement | null>(null);
  /** 真正发生垂直滚动的容器（.paper-workspace），在 JSX 里绑定 ref */
  const scrollHostRef = useRef<HTMLDivElement | null>(null);
  const documentElementRef = (scrollRef ?? localScrollRef) as React.RefObject<HTMLElement>;
  const [scrollAtTop, setScrollAtTop] = useState(true);
  const scrollAtTopRef = useRef(scrollAtTop);
  scrollAtTopRef.current = scrollAtTop;
  const bridgeSnapshotRef = useRef<EditorDocBridge | null>(null);
  const tapeSettings = useTapeSettings();
  const [draftPrompt, setDraftPrompt] = useState<NoteDraft | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<NoteHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyViewMode, setHistoryViewMode] = useState<"diff" | "preview">(
    "diff",
  );
  const [historyCompareTarget, setHistoryCompareTarget] = useState<
    "prev" | "current"
  >("prev");
  const [historyOnlyMilestones, setHistoryOnlyMilestones] = useState(false);
  const [milestoneLabel, setMilestoneLabel] = useState("");
  const [historyPreview, setHistoryPreview] = useState<{
    id: string;
    content: string;
  } | null>(null);
  const [historyPrevPreview, setHistoryPrevPreview] = useState<{
    id: string | null;
    label: string;
    content: string;
  } | null>(null);
  const [tapeCount, setTapeCount] = useState(0);
  const [scrollAtBottom, setScrollAtBottom] = useState(false);
  const [scrollOverflow, setScrollOverflow] = useState(false);
  // 监听文档滚动位置，驱动"回到顶部 / 快速到底部"按钮显隐
  useEffect(() => {
    const el = scrollHostRef.current;
    if (!el) return;
    const onScroll = () => {
      const overflow = el.scrollHeight - el.clientHeight > 48;
      const atTop = el.scrollTop <= 8;
      // 用小数比较避免内容轻微变化造成来回抖动；bottom 阈值留 16px 余量
      const atBottom =
        el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
      setScrollOverflow((prev) => (prev === overflow ? prev : overflow));
      setScrollAtTop((prev) => (prev === atTop ? prev : atTop));
      setScrollAtBottom((prev) => (prev === atBottom ? prev : atBottom));
    };
    onScroll();
    el.addEventListener("scroll", onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onScroll);
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild);
    }
    return () => {
      el.removeEventListener("scroll", onScroll);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.path]);
  openPageRef.current = onOpenPage;
  openPageInRightRef.current = onOpenPageInRight;
  onSubpageCreatedRef.current = onSubpageCreated;
  const onDocBridgeRef = useRef(onDocBridge);
  onDocBridgeRef.current = onDocBridge;
  const latest = useRef(initial.content);
  const saved = useRef(initial.content);
  const revision = useRef(initial.revision);
  const saving = useRef(false);
  const inFlightSaveValue = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // 保存与恢复偏好：设置面板改动后已打开的编辑器立刻跟随。
  // 延迟用 ref 读，避免 queue/save 的 useCallback 闭包捕获旧值。
  const [editorSettings, setEditorSettings] = useState<EditorSettings>(() =>
    loadEditorSettings(),
  );
  const autosaveDelayRef = useRef(editorSettings.autosaveDelayMs);
  const draftDelayRef = useRef(editorSettings.draftDelayMs);
  useEffect(() => {
    autosaveDelayRef.current = editorSettings.autosaveDelayMs;
    draftDelayRef.current = editorSettings.draftDelayMs;
    setDraftMaxAgeMs(editorSettings.draftKeepDays * 24 * 60 * 60 * 1000);
  }, [editorSettings]);
  useEffect(
    () => subscribeEditorSettings((next) => setEditorSettings(next)),
    [],
  );
  const snapshotRef = useRef<DeferredSnapshot<ProseMirrorNode> | null>(null);
  const mountedRef = useRef(true);
  const [text, setText] = useState(initial.content);
  const [status, setStatus] = useState<SaveState>("已保存");
  /** Tiptap 的 view 是 EditorContent 挂载后才可用的；浮层工具栏必须等它就绪再挂载 */
  const [editorReady, setEditorReady] = useState(false);
  const statusRef = useRef<SaveState>("已保存");
  const focusCheck = useRef(0);
  const [externalNotice, setExternalNotice] = useState("");
  const [error, setError] = useState("");
  const [unsupported, setUnsupported] = useState(false);
  const unsupportedRef = useRef(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [renameDialog, setRenameDialog] = useState(false);
  const [renameName, setRenameName] = useState(note.name);
  const [inlineTitle, setInlineTitle] = useState(note.name);
  const [previewMode, setPreviewMode] = useState(false);
  const [saveFlash, setSaveFlash] = useState(false);
  const saveFlashTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [docTaskStats, setDocTaskStats] = useState<{
    done: number;
    total: number;
  }>({ done: 0, total: 0 });
  useEffect(() => {
    setInlineTitle(note.name);
    setRenameName(note.name);
  }, [note.name]);
  useEffect(() => {
    return () => {
      if (saveFlashTimerRef.current) clearTimeout(saveFlashTimerRef.current);
    };
  }, []);
  const [linkDialog, setLinkDialog] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [linkError, setLinkError] = useState("");
  const [reloading, setReloading] = useState(false);
  const reloadingRef = useRef(false);
  const [confirmExport, setConfirmExport] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const [source, setSource] = useState(false);
  const sourceStateRef = useRef(source);
  sourceStateRef.current = source;
  const [markdownSafe, setMarkdownSafe] = useState(false);
  const [taskDateTarget, setTaskDateTarget] =
    useState<TaskDateEditPayload | null>(null);
  useEffect(() => {
    setTaskDateTarget(null);
  }, [note.path]);
  const [insertMenu, setInsertMenu] = useState(false);
  const [insertCoords, setInsertCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const insertMenuRef = useRef<HTMLDivElement>(null);
  const [formatOpen, setFormatOpen] = useState(false);
  const [formatPinned, setFormatPinned] = useState(false);
  const noteBarRef = useRef<HTMLElement>(null);
  const noteBarActionsRef = useRef<HTMLDivElement>(null);
  const [noteBarCompact, setNoteBarCompact] = useState(false);
  const [noteBarTight, setNoteBarTight] = useState(false);
  // 顶栏右侧按钮多、窗口窄时，文字会被挤成一列（格式 / 整理 / 问答对照…）。
  // 这里不再用固定断点，而是量一次「显示文字」时的自然宽度，
  // 只有宽度真的不够才切到纯图标模式。
  useLayoutEffect(() => {
    const bar = noteBarRef.current;
    const actions = noteBarActionsRef.current;
    if (!bar || !actions) return;

    let frame = 0;
    const measure = () => {
      frame = 0;
      const styles = getComputedStyle(bar);
      const padX =
        (parseFloat(styles.paddingLeft) || 0) +
        (parseFloat(styles.paddingRight) || 0);
      const barGap = parseFloat(styles.columnGap || styles.gap || "0") || 0;
      // 位置区（目录按钮 + 面包屑 + 保存状态）至少要给标题留出的宽度
      const locationMin = Math.round(
        Math.min(200, Math.max(150, bar.clientWidth * 0.18)),
      );
      const available = bar.clientWidth - padX - barGap - locationMin;

      // 临时挂上 is-measuring：强制按「显示文字」排布，量完立刻摘掉，
      // 整个过程在同一个 layout 阶段内完成，不会闪烁。
      bar.classList.add("is-measuring");
      const needed = actions.getBoundingClientRect().width;
      bar.classList.remove("is-measuring");

      const shouldCompact = available > 0 && needed > available - 6;
      setNoteBarCompact((prev) => (prev === shouldCompact ? prev : shouldCompact));
      const shouldTight = bar.clientWidth > 0 && bar.clientWidth < 640;
      setNoteBarTight((prev) => (prev === shouldTight ? prev : shouldTight));
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(measure);
    };

    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(schedule);
      ro.observe(bar);
    }
    window.addEventListener("resize", schedule);
    // 按钮会随「是否有胶带 / 问答 / 剪摘模式」增减，增删后重新量一次
    let mo: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined") {
      mo = new MutationObserver(schedule);
      mo.observe(actions, { childList: true, subtree: true });
    }
    return () => {
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [writingMode]);
  const [insertQuery, setInsertQuery] = useState("");
  const [insertIndex, setInsertIndex] = useState(0);
  const [insertSubGroup, setInsertSubGroup] = useState<string | null>(null);
  const [insertSubIndex, setInsertSubIndex] = useState(0);
  const [fileMenuSub, setFileMenuSub] = useState<
    "highlight" | "underline" | "tape" | "view" | null
  >(null);
  useEffect(() => {
    if (!insertMenu) {
      setInsertSubGroup(null);
      setInsertSubIndex(0);
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && insertMenuRef.current?.contains(target)) return;
      setInsertMenu(false);
      setInsertCoords(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [insertMenu]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  useEffect(() => {
    if (!fileMenuOpen) setFileMenuSub(null);
  }, [fileMenuOpen]);
  const outlineMenuRef = useRef<HTMLDivElement>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const [qaStats, setQaStats] = useState<{
    total: number;
    allCollapsed: boolean;
  }>({ total: 0, allCollapsed: false });
  const [highlightViewMode, setHighlightViewMode] = useState<
    "full" | "split" | "only"
  >("full");
  const highlightOnly = highlightViewMode === "only";
  const highlightSplit = highlightViewMode === "split";
  const [underlineViewMode, setUnderlineViewMode] = useState<
    "full" | "split" | "only"
  >("full");
  const underlineOnly = underlineViewMode === "only";
  const underlineSplit = underlineViewMode === "split";
  const underlineOnlyRef = useRef(false);
  underlineOnlyRef.current = underlineOnly;
  const [tapeViewMode, setTapeViewMode] = useState<"full" | "split" | "only">(
    "full",
  );
  const tapeOnly = tapeViewMode === "only";
  const tapeSplit = tapeViewMode === "split";
  const tapeOnlyRef = useRef(false);
  tapeOnlyRef.current = tapeOnly;
  // 进入「仅看高亮 / 仅看划线 / 仅看胶布」时回到顶部，避免沿用正文的滚动位置
  useEffect(() => {
    if (!highlightOnly && !underlineOnly && !tapeOnly) return;
    const el = scrollHostRef.current;
    if (el) el.scrollTop = 0;
  }, [highlightOnly, underlineOnly, tapeOnly]);
  const [clipSession, setClipSession] = useState<{
    sessionId: number;
    targetPath: string;
    targetTitle: string;
    initialRevision: string;
    initialContent: string;
    count: number;
    persisted: boolean;
  } | null>(null);
  const clipSessionRef = useRef(clipSession);
  clipSessionRef.current = clipSession;
  const clipSessionSeqRef = useRef(0);
  const clipMaterializePromiseRef = useRef<Promise<{
    path: string;
    revision: string;
  } | null> | null>(null);
  const [clipStarting, setClipStarting] = useState(false);
  const clipPanelRef = useRef<ClipComposeHandle | null>(null);
  const [clipBlockGrips, setClipBlockGrips] = useState<
    Array<{ pos: number; top: number; left: number; clipped: boolean }>
  >([]);
  const [clippedBlockPositions, setClippedBlockPositions] = useState<
    Set<number>
  >(() => new Set());
  const [clipSelectionBar, setClipSelectionBar] = useState<{
    from: number;
    to: number;
    top: number;
    left: number;
    clipped: boolean;
  } | null>(null);
  const clipMode = clipSession !== null;

  // 切换笔记时退出上一篇的剪摘会话
  useEffect(() => {
    setClipSession(null);
    setClipSelectionBar(null);
    setClippedBlockPositions(new Set());
  }, [root, note.path]);

  // 四种分栏/抽取视图互斥
  const setHighlightViewModeExclusive = useCallback(
    (next: "full" | "split" | "only") => {
      setHighlightViewMode(next);
      if (next !== "full") {
        setUnderlineViewMode("full");
        setTapeViewMode("full");
        setClipSession(null);
      }
    },
    [],
  );
  const setUnderlineViewModeExclusive = useCallback(
    (next: "full" | "split" | "only") => {
      setUnderlineViewMode(next);
      if (next !== "full") {
        setHighlightViewMode("full");
        setTapeViewMode("full");
        setClipSession(null);
      }
    },
    [],
  );
  const setTapeViewModeExclusive = useCallback(
    (next: "full" | "split" | "only") => {
      setTapeViewMode(next);
      if (next !== "full") {
        setHighlightViewMode("full");
        setUnderlineViewMode("full");
        setClipSession(null);
      }
    },
    [],
  );
  const [splitWidth, setSplitWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.split-width"));
      return saved >= 240 && saved <= 640 ? saved : 336;
    } catch {
      return 336;
    }
  });
  const [activeExcerptId, setActiveExcerptId] = useState<string | null>(null);
  const [activeUnderlineExcerptId, setActiveUnderlineExcerptId] = useState<
    string | null
  >(null);
  const jumpFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpFlashElRef = useRef<Element | null>(null);
  const [dualColumn, setDualColumn] = useState<boolean>(() => {
    try {
      return localStorage.getItem("qingji.dual-column") === "1";
    } catch {
      return false;
    }
  });
  const [dualColumnHasOverflow, setDualColumnHasOverflow] = useState(false);
  // 问答笔记（含问答块或位于「问答」目录下）禁止报纸式双栏，避免卡片跨栏劈裂
  const isQaDocument =
    qaStats.total > 0 ||
    note.folder === "问答" ||
    note.folder.startsWith("问答/");
  // 文件不支持预览、属于问答笔记、当前面板放不下双栏、或内容不足以填充两栏时，不提供双栏阅读（杜绝第二栏空白）
  const dualColumnSupported =
    !mobileMode &&
    !unsupported &&
    !source &&
    !isQaDocument &&
    (paperWidth === 0 || paperWidth >= 700) &&
    dualColumnHasOverflow;
  const effectiveDualColumn = dualColumn && dualColumnSupported;
  useEffect(() => {
    const element = paperRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setPaperWidth((prev) => (Math.abs(prev - width) > 4 ? width : prev));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // 动态检测正文内容是否足以填充双栏：按非空块总高度判定（与当前单/双栏无关，彻底避免 ResizeObserver 循环卡死）
  useEffect(() => {
    if (mobileMode || unsupported || source) {
      setDualColumnHasOverflow(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const checkOverflow = () => {
      const host = editorContainerRef.current;
      const scrollEl = scrollHostRef.current;
      if (!host || !scrollEl) {
        setDualColumnHasOverflow(false);
        return;
      }
      const prose = host.querySelector<HTMLElement>(".ProseMirror");
      if (!prose) {
        setDualColumnHasOverflow(false);
        return;
      }
      const children = Array.from(prose.children).filter(
        (el): el is HTMLElement =>
          el instanceof HTMLElement &&
          !(
            el.tagName === "P" &&
            !el.textContent?.trim() &&
            el.children.length === 0
          ),
      );
      if (children.length < 2) {
        setDualColumnHasOverflow(false);
        return;
      }
      const viewportH = Math.max(420, scrollEl.clientHeight || 600);
      // 累加各块自身高度，该值不随 column-count 变化，杜绝布局震荡
      let totalBlocksH = 0;
      for (const el of children) {
        totalBlocksH += el.offsetHeight;
      }
      setDualColumnHasOverflow(totalBlocksH >= viewportH * 1.18);
    };
    const scheduleCheck = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(checkOverflow, 140);
    };
    scheduleCheck();
    const currentEditor = editorInstanceRef.current;
    currentEditor?.on("update", scheduleCheck);
    return () => {
      if (timer) clearTimeout(timer);
      currentEditor?.off("update", scheduleCheck);
    };
  }, [mobileMode, unsupported, source, paperWidth, note.path, initial.revision]);
  const toggleDualColumn = () => {
    setDualColumn((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("qingji.dual-column", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = splitWidth;
    document.body.classList.add("qj-resizing");
    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX;
      const next = Math.max(240, Math.min(640, startW + delta));
      setSplitWidth(next);
    };
    const onUp = (ev: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const delta = startX - ev.clientX;
      const next = Math.max(240, Math.min(640, startW + delta));
      try {
        localStorage.setItem("qingji.split-width", String(next));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  const [highlightTierFilter, setHighlightTierFilter] = useState<
    HighlightTierId | "all"
  >("all");
  const [highlightSummary, setHighlightSummary] =
    useState<HighlightExtractionResult>({
      totalCount: 0,
      hiddenParagraphCount: 0,
      groups: [],
      headingCounts: {},
      headingPosCounts: {},
    });
  const [underlineSummary, setUnderlineSummary] =
    useState<UnderlineExtractionResult>({
      totalCount: 0,
      groups: [],
    });
  const [tapeSummary, setTapeSummary] = useState<TapeExtractionResult>({
    totalCount: 0,
    groups: [],
  });
  const [revealedTapeIds, setRevealedTapeIds] = useState<Record<string, boolean>>({});
  const reviewBlockFlashRef = useRef<{ el: HTMLElement | null; timer: number | null }>({
    el: null,
    timer: null,
  });
  const highlightColorStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of highlightSummary.groups) {
      for (const item of g.items) {
        map.set(item.color, (map.get(item.color) || 0) + 1);
      }
    }
    return Array.from(map.entries()).map(([color, count]) => ({
      color,
      count,
    }));
  }, [highlightSummary]);
  const [qaCompareOpen, setQaCompareOpen] = useState(false);
  const qaCompareOpenRef = useRef(false);
  qaCompareOpenRef.current = qaCompareOpen;
  const [qaCompareJumpTarget, setQaCompareJumpTarget] = useState<{
    pos: number;
    seq: number;
  } | null>(null);
  const [qaCompareVersion, setQaCompareVersion] = useState(0);
  useEffect(() => {
    setQaCompareOpen(false);
    setQaCompareJumpTarget(null);
  }, [note.path]);
  useEffect(() => {
    onHighlightSplitChange?.((highlightSplit || qaCompareOpen || clipMode) && !source);
    return () => {
      onHighlightSplitChange?.(false);
    };
  }, [highlightSplit, qaCompareOpen, clipMode, source, onHighlightSplitChange]);
  const highlightViewRef = useRef<HTMLDivElement>(null);
  const [pageDialog, setPageDialog] = useState(false);
  const [pageItems, setPageItems] = useState([{ name: "", preview: "" }]);
  const [pageColumns, setPageColumns] = useState(2);
  const [creatingPages, setCreatingPages] = useState(false);
  const fileOperationRef = useRef(false);
  const [imageDialog, setImageDialog] = useState(false);
  const [imageImporting, setImageImporting] = useState(false);
  const [imageColumns, setImageColumns] = useState(2);
  type InsertLeafItem = {
    kind: string;
    label: string;
    keywords?: string;
    headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
    calloutColor?: string;
  };
  type InsertMenuEntry =
    | { type: "leaf"; item: InsertLeafItem }
    | { type: "group"; id: string; label: string; items: InsertLeafItem[] };

  const insertMenuEntries: InsertMenuEntry[] = [
    { type: "leaf", item: { kind: "paragraph", label: "正文", keywords: "p text 段落" } },
    {
      type: "group",
      id: "headings",
      label: "标题",
      items: [
        { kind: "heading1", label: "一级标题", keywords: "h1 标题1", headingLevel: 1 },
        { kind: "heading2", label: "二级标题", keywords: "h2 标题2", headingLevel: 2 },
        { kind: "heading3", label: "三级标题", keywords: "h3 标题3", headingLevel: 3 },
        { kind: "heading4", label: "四级标题", keywords: "h4 标题4", headingLevel: 4 },
        { kind: "heading5", label: "五级标题", keywords: "h5 标题5", headingLevel: 5 },
        { kind: "heading6", label: "六级标题", keywords: "h6 标题6", headingLevel: 6 },
      ],
    },
    {
      type: "group",
      id: "lists",
      label: "列表",
      items: [
        { kind: "list", label: "无序列表", keywords: "ul bullet 项目符号" },
        { kind: "ordered-list", label: "编号列表", keywords: "ol ordered 有序列表" },
        { kind: "task-list", label: "任务清单", keywords: "todo checkbox 待办" },
        { kind: "outline-list", label: "大纲笔记", keywords: "outline 思维导图" },
        { kind: "progress-bar", label: "任务进度条", keywords: "progress 进度" },
      ],
    },
    {
      type: "group",
      id: "callouts",
      label: "高亮块",
      items: [
        { kind: "callout:note", label: "说明", keywords: "note 提示块 高亮块", calloutColor: "#2563EB" },
        { kind: "callout:tip", label: "建议", keywords: "tip 提示块 高亮块", calloutColor: "#16A34A" },
        { kind: "callout:important", label: "重点", keywords: "important 提示块 高亮块", calloutColor: "#7C3AED" },
        { kind: "callout:warning", label: "注意", keywords: "warning 提示块 高亮块", calloutColor: "#D97706" },
        { kind: "callout:caution", label: "警告", keywords: "caution 提示块 高亮块", calloutColor: "#DC2626" },
      ],
    },
    {
      type: "group",
      id: "blocks",
      label: "结构块",
      items: [
        { kind: "quote", label: "引用", keywords: "blockquote" },
        { kind: "toggle", label: "折叠块", keywords: "collapse 展开" },
        { kind: "tabs", label: "标签页清单", keywords: "tabs 分组待办 选项卡" },
        { kind: "columns", label: "双栏布局", keywords: "columns 分栏 对比" },
        { kind: "steps", label: "步骤流程", keywords: "steps timeline 时间轴 sop" },
        { kind: "qa", label: "问答块", keywords: "背诵 对话" },
        { kind: "divider", label: "分隔线", keywords: "hr line" },
      ],
    },
    {
      type: "group",
      id: "code-data",
      label: "代码与数据",
      items: [
        { kind: "code", label: "代码块", keywords: "codeblock" },
        { kind: "mermaid", label: "Mermaid 图表", keywords: "flowchart sequence 流程图 时序图" },
        { kind: "table", label: "表格", keywords: "grid" },
        { kind: "formula", label: "公式", keywords: "math latex" },
      ],
    },
    {
      type: "group",
      id: "media",
      label: "媒体",
      items: [
        { kind: "bookmark", label: "网址卡片", keywords: "link url 书签" },
        { kind: "image", label: "单张图片", keywords: "img photo" },
        { kind: "image-grid", label: "图片排列", keywords: "gallery 多图" },
      ],
    },
    {
      type: "leaf",
      item: {
        kind: "subpage",
        label: "子页面",
        keywords: "subpage page 页面 卡片 嵌套",
      },
    },
  ];
  const insertFlatItems: Array<InsertLeafItem & { groupLabel?: string }> =
    insertMenuEntries.flatMap((entry) =>
      entry.type === "leaf"
        ? [entry.item]
        : entry.items.map((item) => ({ ...item, groupLabel: entry.label })),
    );
  const insertTrimmedQuery = insertQuery.trim().toLowerCase();
  const insertFilteredFlat = insertTrimmedQuery
    ? insertFlatItems.filter((item) => {
        const hay = `${item.label} ${item.kind} ${item.keywords || ""} ${item.groupLabel || ""}`.toLowerCase();
        return hay.includes(insertTrimmedQuery);
      })
    : [];
  const markdownSafeRef = useRef(false);
  const markdownSuffixRef = useRef("");
  useEffect(() => {
    if (!outlineOpen && !fileMenuOpen && !formatOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !outlineMenuRef.current?.contains(target) &&
        !fileMenuRef.current?.contains(target) &&
        !formatMenuRef.current?.contains(target) &&
        !formatPopoverRef.current?.contains(target)
      ) {
        setOutlineOpen(false);
        setFileMenuOpen(false);
        if (!formatPinned) setFormatOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOutlineOpen(false);
        setFileMenuOpen(false);
        if (!formatPinned) setFormatOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [outlineOpen, fileMenuOpen, formatOpen, formatPinned]);

  useEffect(() => {
    return () => {
      if (jumpFlashTimerRef.current) clearTimeout(jumpFlashTimerRef.current);
      jumpFlashElRef.current?.classList.remove("qj-jump-flash");
    };
  }, []);
  const setSaveState = useCallback(
    (s: SaveState) => {
      // 状态没变化时不触发 EditorPane / App 两次重渲染；
      // 连续输入时「等待保存」只会被设置一次。
      if (statusRef.current === s) return;
      statusRef.current = s;
      setStatus(s);
      onStatus(s);
    },
    [onStatus],
  );
  const onSaveSettledRef = useRef(onSaveSettled);
  onSaveSettledRef.current = onSaveSettled;
  const save = useCallback(async () => {
    if (reloadingRef.current || fileOperationRef.current) return;
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    if (saving.current) return;
    clearTimeout(timer.current);
    if (latest.current === saved.current) {
      setSaveState("已保存");
      onSaveSettledRef.current?.(true, false);
      return;
    }
    // 编辑器补默认属性、合并相邻文本等序列化噪音不算改动，不重写文件
    if (isEquivalentDocumentContent(latest.current, saved.current)) {
      clearNoteDraft(root, note.path);
      setSaveState("已保存");
      onSaveSettledRef.current?.(true, false);
      return;
    }
    saving.current = true;
    const value = latest.current;
    inFlightSaveValue.current = value;
    setSaveState("正在保存");
    let settledOk = false;
    try {
      await enqueueNoteIo(noteIoKey(root, note.path), async () => {
        if (android) {
          try {
            const res = await writeAndroidNote(
              root,
              note.path,
              value,
              revision.current,
            );
            revision.current = res.revision;
          } catch (err) {
            if (!isNoteSaveConflict(err)) throw err;
            // 文件已被其他端改过：先把对方版本留成冲突副本，再用本地内容覆盖
            const current = await readNote(android, root, note.path);
            if (current.content !== value) {
              const conflictPath = buildConflictPath(note.path);
              await writeAndroidNote(root, conflictPath, current.content);
            }
            const res = await writeAndroidNote(
              root,
              note.path,
              value,
              current.revision,
            );
            revision.current = res.revision;
            setError("检测到其他设备的修改，已将对方版本保存为冲突副本");
          }
        } else {
          try {
            const next = await invoke<string>("save_note", {
              root,
              path: note.path,
              content: value,
              expectedRevision: revision.current,
            });
            revision.current = next;
            primeNoteCache(root, note.path, { content: value, revision: next });
            void emitNoteSaved(root, note.path, next);
          } catch (saveErr) {
            const msg = errorText(saveErr);
            const isExternalConflict =
              msg.includes("外部修改") || msg.includes("保存期间被修改");
            if (!isExternalConflict) throw saveErr;
            let reconciled = false;
            try {
              const disk = await readNote(false, root, note.path);
              if (disk.content === value) {
                // 磁盘内容已与本次待保存内容完全一致（重复落盘 / 无实质改动），静默同步 revision
                revision.current = disk.revision;
                primeNoteCache(root, note.path, {
                  content: value,
                  revision: disk.revision,
                });
                reconciled = true;
              } else if (disk.content === saved.current) {
                // 磁盘正文仍等于上次已保存内容，说明仅 revision/元信息变化，用最新 revision 静默重试
                const next = await invoke<string>("save_note", {
                  root,
                  path: note.path,
                  content: value,
                  expectedRevision: disk.revision,
                });
                revision.current = next;
                primeNoteCache(root, note.path, {
                  content: value,
                  revision: next,
                });
                void emitNoteSaved(root, note.path, next);
                reconciled = true;
              }
            } catch {
              // read_note 不可用或读盘失败时，保留原始冲突错误并交由顶部横幅处理
            }
            if (!reconciled) throw saveErr;
          }
        }
      });
      saved.current = value;
      settledOk = true;
      if (android && latest.current === value) {
        // 桌面端由 Rust 保存链路写快照；Android 走 SAF，需要单独补一份
        void recordNoteSnapshot(root, note.path, value).catch(() => {
          /* 快照失败不影响保存本身 */
        });
      }
      invalidateTaskIndex(root);
      recordRecentFile(root, {
        path: note.path,
        name: note.name,
        folder: note.folder,
        format: note.format,
      });
      enqueueNoteSync(android === true, root, note.path);
      if (latest.current === value) clearNoteDraft(root, note.path);
      setSaveState(
        latest.current === value && !snapshotRef.current?.hasPending()
          ? "已保存"
          : "等待保存",
      );
    } catch (e) {
      if (fileOperationRef.current) return;
      setError(errorText(e));
      setSaveState("保存失败");
      // 落盘失败时兜底：把内容留在本地草稿里，下次打开还能恢复
      saveNoteDraft(root, note.path, value, revision.current);
      // Rust 侧同时写了 recovery draft；通知外层立刻重新拉取，
      // 否则恢复横幅要等下次启动才出现，等于这段时间没有兜底。
      window.dispatchEvent(
        new CustomEvent("qingji:save-failed", { detail: { root } }),
      );
    } finally {
      saving.current = false;
      inFlightSaveValue.current = null;
      if (fileOperationRef.current) return;
      if (
        snapshotRef.current?.hasPending() ||
        (latest.current !== saved.current && value !== latest.current)
      ) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          void save();
        }, autosaveDelayRef.current);
      }
      // 只有把当前最新内容也写完才算「保存完成」，否则等下一次补写
      onSaveSettledRef.current?.(
        settledOk && latest.current === saved.current,
        settledOk,
      );
    }
  }, [root, note.path, android, setSaveState]);
  const queue = useCallback(
    (value: string) => {
      if (reloadingRef.current) return;
      latest.current = value;
      // .qn 的 runtime 文本只用于保存，不必进入 React state 触发整页重渲染
      if (note.format === "md") setText(value);
      setSaveState(
        value === saved.current &&
          !saving.current &&
          !snapshotRef.current?.hasPending()
          ? "已保存"
          : "等待保存",
      );
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void save();
      }, autosaveDelayRef.current);
      if (draftTimer.current) clearTimeout(draftTimer.current);
      draftTimer.current = setTimeout(() => {
        // 打开笔记时编辑器会补默认属性、合并相邻文本节点，这类序列化噪音不该留下草稿
        if (isEquivalentDocumentContent(value, saved.current)) {
          clearNoteDraft(root, note.path);
          return;
        }
        saveNoteDraft(root, note.path, value, revision.current);
      }, draftDelayRef.current);
    },
    [save, setSaveState, note.format, root, note.path],
  );
  const queueRef = useRef(queue);
  queueRef.current = queue;

  // 告诉同步器：这篇笔记正开着，未落盘时不要被自动覆盖；并同步同一应用内其他视图的保存修订号
  useEffect(() => {
    const unregister = registerOpenNote(root, note.path, {
      isDirty: () =>
        Boolean(snapshotRef.current?.hasPending()) ||
        latest.current !== saved.current,
      flush: async () => {
        snapshotRef.current?.flush();
        clearTimeout(timer.current);
        if (draftTimer.current) {
          clearTimeout(draftTimer.current);
          draftTimer.current = undefined;
        }
        await pendingNoteIo(noteIoKey(root, note.path));
        await save();
      },
    });
    if (typeof window === "undefined") return unregister;
    const onLocalNoteSaved = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          root?: string;
          path?: string;
          content?: string;
          revision?: string;
          replaceFromExternal?: boolean;
        }>
      ).detail;
      if (!detail || detail.root !== root || detail.path !== note.path) return;
      if (detail.replaceFromExternal && typeof detail.content === "string") {
        // 外部（如投递问答）已完成读改写落盘：同步本地基准与修订号，并原地刷新当前编辑器内容
        fileOperationRef.current = true;
        snapshotRef.current?.cancel();
        clearTimeout(timer.current);
        if (draftTimer.current) {
          clearTimeout(draftTimer.current);
          draftTimer.current = undefined;
        }
        saved.current = detail.content;
        latest.current = detail.content;
        if (typeof detail.revision === "string" && detail.revision) {
          revision.current = detail.revision;
        }
        if (note.format === "md") {
          setText(detail.content);
        }
        clearNoteDraft(root, note.path);
        setDraftPrompt(null);
        const activeEditor = editorInstanceRef.current;
        if (activeEditor && !activeEditor.isDestroyed) {
          try {
            if (note.format === "qingji") {
              const decoded = decodeDocument(detail.content);
              documentRef.current = decoded;
              activeEditor.commands.setContent(decoded.content, {
                emitUpdate: false,
              });
            } else {
              activeEditor.commands.setContent(detail.content, {
                emitUpdate: false,
              });
            }
          } catch {
            /* ignore parse fallback */
          }
        }
        queueMicrotask(() => {
          fileOperationRef.current = false;
        });
        setSaveState("已保存");
        setError("");
        return;
      }
      if (
        typeof detail.revision === "string" &&
        detail.revision &&
        (detail.content === saved.current || detail.content === latest.current)
      ) {
        revision.current = detail.revision;
        primeNoteCache(root, note.path, {
          content: detail.content,
          revision: detail.revision,
        });
      }
    };
    window.addEventListener("qingji:local-note-saved", onLocalNoteSaved);
    return () => {
      window.removeEventListener("qingji:local-note-saved", onLocalNoteSaved);
      unregister();
    };
  }, [root, note.path, save]);

  const onImmediateSaveRef = useRef(onImmediateSave);
  onImmediateSaveRef.current = onImmediateSave;

  // 页面卸载或切入后台时立即把防抖队列里的改动刷盘（避免安卓端录入对话后立刻点返回丢失数据）
  useEffect(() => {
    const flushPendingOnExit = () => {
      if (reloadingRef.current || fileOperationRef.current) return;
      snapshotRef.current?.flush();
      clearTimeout(timer.current);
      if (latest.current === saved.current) return;
      if (saving.current && inFlightSaveValue.current === latest.current) return;
      // 只有序列化噪音时不必留下草稿，避免下次打开误弹「恢复草稿」
      if (isEquivalentDocumentContent(latest.current, saved.current)) {
        clearNoteDraft(root, note.path);
        return;
      }
      const value = latest.current;
      onImmediateSaveRef.current?.(value);
      // 先把草稿同步落进 localStorage：即使下面的异步写没跑完，下次打开也能恢复
      saveNoteDraft(root, note.path, value, revision.current);
      void enqueueNoteIo(noteIoKey(root, note.path), async () => {
        if (latest.current === saved.current) return;
        try {
          if (android) {
            const res = await writeAndroidNote(
              root,
              note.path,
              value,
              revision.current,
            );
            revision.current = res.revision;
          } else {
            const next = await invoke<string>("save_note", {
              root,
              path: note.path,
              content: value,
              expectedRevision: revision.current,
            });
            revision.current = next;
            primeNoteCache(root, note.path, { content: value, revision: next });
          }
          saved.current = value;
          enqueueNoteSync(android === true, root, note.path);
          if (latest.current === value) clearNoteDraft(root, note.path);
        } catch (e) {
          // 退出时的写入失败不静默：保留草稿，下次打开提示恢复
          saveNoteDraft(root, note.path, value, revision.current);
          setSaveState("保存失败");
          setError(errorText(e));
          window.dispatchEvent(
            new CustomEvent("qingji:save-failed", { detail: { root } }),
          );
        }
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushPendingOnExit();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushPendingOnExit);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushPendingOnExit);
      flushPendingOnExit();
    };
  }, [android, root, note.path]);
  if (!snapshotRef.current) {
    snapshotRef.current = new DeferredSnapshot(
      250,
      (doc: ProseMirrorNode) =>
        encodeDocument(doc.toJSON(), documentRef.current),
      (value) => queueRef.current(value),
      (error) => {
        setError(`无法准备笔记内容：${errorText(error)}`);
        setSaveState("保存失败");
      },
    );
  }
  const upgradedDocument = useMemo(() => {
    if (note.format !== "qingji" || !documentRef.current) return null;
    return upgradeSubpageLinks(documentRef.current.content, note.folder);
  }, [note.path, note.folder, note.format]);

  const renameSubpagePage = useCallback(
    async (filename: string, newTitle: string): Promise<boolean> => {
      if (android) return false;
      const clean = newTitle.trim();
      if (!clean) return false;
      const target = resolveNoteLink(note.folder, filename);
      if (!target || !isSubpagePath(target.path)) return false;
      try {
        const data = await invoke<Data>("read_note", {
          root,
          path: target.path,
        });
        const nextPath = await invoke<string>("rename_note", {
          root,
          path: target.path,
          name: clean,
          expectedRevision: data.revision,
        });
        const newRel = computeRelativeSubpagePath(note.folder, nextPath);
        const synced =
          bridgeSnapshotRef.current?.syncSubpageRef?.(
            filename,
            newRel,
            clean,
          ) ?? false;
        if (!synced) {
          setExportMessage(
            "子页面已重命名，但当前正文未能同步更新，请重新打开笔记。",
          );
        }
        await onLibraryChanged();
        return true;
      } catch (e) {
        setExportMessage(`重命名子页面失败：${errorText(e)}`);
        return false;
      }
    },
    [android, note.folder, root, onLibraryChanged],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      snapshotRef.current?.cancel();
    };
  }, []);
  useEffect(() => {
    if (!saveSignal) return;
    clearTimeout(timer.current);
    void save();
  }, [saveSignal, save]);

  useEffect(() => {
    if (readOnly || android) return;
    let active = true;
    const check = async () => {
      if (
        reloadingRef.current ||
        saving.current ||
        snapshotRef.current?.hasPending() ||
        latest.current !== saved.current ||
        statusRef.current !== "已保存"
      )
        return;
      const baseRevision = revision.current;
      const request = ++focusCheck.current;
      try {
        const next = await readNote(android, root, note.path);
        if (
          !active ||
          request !== focusCheck.current ||
          reloadingRef.current ||
          saving.current ||
          snapshotRef.current?.hasPending() ||
          latest.current !== saved.current ||
          statusRef.current !== "已保存" ||
          revision.current !== baseRevision
        )
          return;
        if (next.revision === baseRevision) {
          setExternalNotice("");
        } else if (next.content === saved.current) {
          revision.current = next.revision;
          primeNoteCache(root, note.path, next);
          setExternalNotice("");
        } else {
          setExternalNotice("此笔记已在外部更新。重新读取后可查看最新内容。");
        }
      } catch {
        if (
          active &&
          request === focusCheck.current &&
          !reloadingRef.current &&
          !saving.current &&
          !snapshotRef.current?.hasPending() &&
          latest.current === saved.current &&
          statusRef.current === "已保存" &&
          revision.current === baseRevision
        ) {
          setExternalNotice("无法读取当前笔记；文件可能已被移动或暂时不可用。");
        }
      }
    };
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [root, note.path, readOnly]);
  useEffect(() => {
    if (status === "等待保存" && !saving.current) {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void save();
      }, autosaveDelayRef.current);
    }
    return () => clearTimeout(timer.current);
  }, [status, save]);
  useEffect(() => {
    if (readOnly || android) return;
    const triggerSaveFlash = () => {
      setSaveFlash(true);
      if (saveFlashTimerRef.current) clearTimeout(saveFlashTimerRef.current);
      saveFlashTimerRef.current = setTimeout(() => {
        setSaveFlash(false);
      }, 1800);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "s"
      ) {
        event.preventDefault();
        clearTimeout(timer.current);
        void save().then(() => {
          triggerSaveFlash();
        });
      }
    };
    const onVisibilityOrBlur = () => {
      if (
        snapshotRef.current?.hasPending() ||
        latest.current !== saved.current
      ) {
        clearTimeout(timer.current);
        void save();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onVisibilityOrBlur);
    document.addEventListener("visibilitychange", onVisibilityOrBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onVisibilityOrBlur);
      document.removeEventListener("visibilitychange", onVisibilityOrBlur);
    };
  }, [readOnly, android, save]);
  const openFormulaEditor = (pos: number, latex: string) => {
    setFormulaEditPos(pos);
    setFormulaLatex(latex);
    setFormulaOpen(true);
  };
  const formulaExtension = mathFormula(openFormulaEditor);
  const formulaBlockExtension = mathBlock(openFormulaEditor);
  const editorInstanceRef = useRef<ReturnType<typeof useEditor>>(null);
  const libraryNotesRef = useRef(libraryNotes);
  libraryNotesRef.current = libraryNotes;
  const hasQANodes = useMemo(
    () => extractNoteSummary(note, initial.content).qaItems.length > 0,
    [note.path, note.format, initial.content],
  );
  const openInsertMenuAtPos = useCallback(
    (view: { coordsAtPos: (pos: number) => { top: number; bottom: number; left: number } }, pos: number) => {
      setFormatOpen(false);
      try {
        const cursor = view.coordsAtPos(pos);
        const menuW = 244;
        const menuH = 380;
        const spaceBelow = window.innerHeight - cursor.bottom;
        const rawTop =
          spaceBelow >= menuH + 16
            ? cursor.bottom + 6
            : Math.max(12, cursor.top - menuH - 6);
        const top = Math.max(
          12,
          Math.min(window.innerHeight - menuH - 12, rawTop),
        );
        const left = Math.max(
          16,
          Math.min(window.innerWidth - menuW - 16, cursor.left),
        );
        setInsertCoords({ top, left });
      } catch {
        setInsertCoords(null);
      }
      setInsertMenu(true);
      setInsertQuery("");
      setInsertIndex(0);
    },
    [],
  );
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          underline: false,
          link: { openOnClick: false },
          codeBlock: false,
          // QNote 笔记用自定义行内代码：允许叠加划线（默认 Code 会排斥所有其它 mark）
          ...(note.format === "qingji" ? { code: false } : {}),
        }),
        QNoteCodeBlock,
        Placeholder.configure({ placeholder: "开始写作…" }),
        ...(note.format === "qingji"
          ? [
              TextStyle,
              Color,
              FontSize,
              FontFamily,
              Highlight,
              Underline,
              MemoryTape,
              AnnotationMark,
              BlockAnnotation,
              InlineCode,
              BlockStyle,
              formulaExtension,
              formulaBlockExtension,
            ]
          : mobileMode
            ? [
                TextStyle,
                Color,
                Highlight,
                Underline,
                MemoryTape,
                AnnotationMark,
                BlockAnnotation,
                InlineCode,
                formulaExtension,
                formulaBlockExtension,
              ]
            : [formulaExtension, formulaBlockExtension]),
        Markdown,
        ClipMark,
        DocumentSearch,
        CodeHighlight,
        ViewFilter,
        TaskList,
        TaskItemDates.configure({
          nested: true,
          onReadOnlyChecked: () =>
            viewFilterLockedRef.current &&
            !editLockedRef.current &&
            !readOnly &&
            !sourceStateRef.current,
          onEditDates: (payload) => setTaskDateTarget(payload),
        }),
        OutlineList,
        OutlineItem,
        TableKit.configure({
          table: { resizable: true, cellMinWidth: 60, handleWidth: 8 },
        }),
        Callout,
        QABlock.configure({
          defaultCollapsed: qaDefaultCollapsed && hasQANodes,
          onExpandQA: (pos: number) => expandSingleQARef.current(pos),
          onStepQA: (pos: number, delta: -1 | 1) =>
            stepActiveQARef.current(pos, delta),
        }),
        ToggleBlock,
        TabGroup,
        TabPanel,
        ColumnGroup,
        ColumnItem,
        StepsGroup,
        StepItem,
        LinkBookmark,
        LeadingEmptyBlock,
        TodoProgressBar,
        ImageGrid,
        SlashTrigger.configure({
          enabled: () =>
            !readOnly && !editLockedRef.current && !sourceStateRef.current,
          onTrigger: (view, pos) => openInsertMenuAtPos(view, pos),
        }),
        noteImage(root, note.path, android || readOnly),
        ...pageCards(
          root,
          note.folder,
          android || readOnly,
          (filename) => openPageRef.current(filename),
          {
            onOpenInRight: (filename) =>
              openPageInRightRef.current?.(filename),
            onConvertToLink: (pos, title, filename) =>
              convertCardToLinkRef.current(pos, title, filename),
            onRenamePage: renameSubpagePage,
          },
        ),
      ],
      content:
        note.format === "qingji"
          ? upgradedDocument?.content ?? documentRef.current!.content
          : initialRef.current.content,
      ...(note.format === "md" ? { contentType: "markdown" as const } : {}),
      editable: note.format === "qingji" && !readOnly,
      enableContentCheck: true,
      onContentError: ({ editor }) => {
        if (note.format === "qingji") {
          unsupportedRef.current = true;
          setUnsupported(true);
          editor.setEditable(false, false);
        }
      },
      onCreate: ({ editor }) => {
        setEditorReady(true);
        const codeStorage = (
          editor.storage as unknown as Record<string, Record<string, unknown>>
        ).codeBlock;
        if (codeStorage) {
          codeStorage.pageKey = note.path;
          codeStorage.defaultLanguage = pageDefaultCodeLang;
          codeStorage.onSetPageDefaultLanguage = (lang: string) => {
            applyPageDefaultCodeLangRef.current(lang, false);
          };
        }
        if (note.format === "qingji" && !readOnly) {
          const bracketFixes: Array<{
            from: number;
            to: number;
            cleaned: string;
          }> = [];
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name === "codeBlock") {
              const raw = node.textContent;
              const lang = String(node.attrs?.language || "");
              const cleaned = stripCodeBlockWrapperBrackets(raw, lang);
              if (cleaned !== raw) {
                bracketFixes.push({
                  from: pos + 1,
                  to: pos + 1 + node.content.size,
                  cleaned,
                });
              }
              return false;
            }
            return true;
          });
          if (bracketFixes.length > 0) {
            const tr = editor.state.tr.setMeta("addToHistory", false);
            for (let i = bracketFixes.length - 1; i >= 0; i -= 1) {
              const { from, to, cleaned } = bracketFixes[i];
              if (cleaned) {
                tr.replaceWith(from, to, editor.state.schema.text(cleaned));
              } else {
                tr.delete(from, to);
              }
            }
            editor.view.dispatch(tr);
          }
        }
        if (note.format === "md") {
          if (/\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(initialRef.current.content)) {
            editor.commands.setContent(decorateMarkdownAlerts(editor.getJSON()), {
              emitUpdate: false,
            });
          }
          if (
            !readOnly &&
            latest.current === initialRef.current.content &&
            !saving.current
          ) {
            const suffix = preservedMarkdown(
              initialRef.current.content,
              editor.getMarkdown(),
            );
            if (suffix !== null || mobileMode) {
              markdownSuffixRef.current = suffix ?? "";
              markdownSafeRef.current = true;
              setMarkdownSafe(true);
              setSource(false);
              editor.setEditable(true, false);
            } else {
              setSource(false);
              editor.setEditable(false, false);
            }
          }
        }
        if (
          originalDocument &&
          hasUnsupportedSchemaContent(originalDocument.content, editor.schema)
        ) {
          unsupportedRef.current = true;
          setUnsupported(true);
          editor.setEditable(false, false);
        }
        if (
          note.format === "qingji" &&
          upgradedDocument?.changed &&
          !readOnly
        ) {
          queueRef.current(
            encodeDocument(editor.getJSON(), documentRef.current),
          );
        }
      },
      onUpdate: ({ editor }) => {
        if (
          note.format === "qingji" &&
          !unsupportedRef.current &&
          !reloadingRef.current
        ) {
          snapshotRef.current?.schedule(editor.state.doc);
          if (statusRef.current !== "等待保存") setSaveState("等待保存");
        } else if (!readOnly && markdownSafeRef.current)
          queue(
            restoreTrailingNewlines(
              editor.getMarkdown(),
              markdownSuffixRef.current,
            ),
          );
      },
      editorProps: {
        // 关闭系统拼写检查：WKWebView 对长文逐次检查会显著拖慢中文输入
        attributes: {
          class: "prose",
          spellcheck: "false",
          autocorrect: "off",
          autocapitalize: "off",
        },
        handleClick(view, _pos, event) {
          const target =
            event.target instanceof Element ? event.target.closest("a") : null;
          if (!target || !view.dom.contains(target)) return false;
          const href = target.getAttribute("href") || "";
          event.preventDefault();
          if (view.editable && !event.metaKey && !event.ctrlKey && !event.altKey)
            return false;
          if (isExternalLink(href)) {
            void invoke("open_external_link", { href }).catch((e) =>
              setExportMessage(errorText(e)),
            );
          } else if (event.altKey && openPageInRightRef.current) {
            openPageInRightRef.current(href);
          } else {
            openPageRef.current(href);
          }
          return true;
        },
        handleDoubleClick(view, pos, event) {
          if (!view.editable || readOnly || editLockedRef.current) return false;
          const target =
            event.target instanceof Element
              ? event.target.closest("mark")
              : null;
          if (!target || !view.dom.contains(target)) return false;
          const markType = view.state.schema.marks.highlight;
          if (!markType) return false;
          const $pos = view.state.doc.resolve(
            Math.max(0, Math.min(pos, view.state.doc.content.size)),
          );
          const parent = $pos.parent;
          const parentStart = $pos.start();
          let targetIdx = -1;
          let offset = 0;
          for (let i = 0; i < parent.childCount; i++) {
            const child = parent.child(i);
            const from = parentStart + offset;
            const to = from + child.nodeSize;
            if (pos >= from && pos <= to && markType.isInSet(child.marks)) {
              targetIdx = i;
              break;
            }
            offset += child.nodeSize;
          }
          if (targetIdx === -1) return false;
          const targetMark = markType.isInSet(parent.child(targetIdx).marks);
          let startIdx = targetIdx;
          while (
            startIdx > 0 &&
            markType.isInSet(parent.child(startIdx - 1).marks)?.attrs.color ===
              targetMark?.attrs.color
          ) {
            startIdx--;
          }
          let endIdx = targetIdx;
          while (
            endIdx + 1 < parent.childCount &&
            markType.isInSet(parent.child(endIdx + 1).marks)?.attrs.color ===
              targetMark?.attrs.color
          ) {
            endIdx++;
          }
          let fromPos = parentStart;
          for (let i = 0; i < startIdx; i++) fromPos += parent.child(i).nodeSize;
          let toPos = fromPos;
          for (let i = startIdx; i <= endIdx; i++)
            toPos += parent.child(i).nodeSize;
          event.preventDefault();
          view.dispatch(view.state.tr.removeMark(fromPos, toPos, markType));
          return true;
        },
        handleDOMEvents: {
          beforeinput(_view, event) {
            if (readOnly || editLockedRef.current || sourceStateRef.current) {
              return false;
            }
            return handleAndroidBeforeInputMarkdown(
              editorInstanceRef.current,
              event as InputEvent,
              {
                resolveWikiLink: buildWikiLinkResolver(
                  note.folder,
                  libraryNotesRef.current,
                ),
              },
            );
          },
        },
        handlePaste(_view, event) {
          if (readOnly || editLockedRef.current || sourceStateRef.current) {
            return false;
          }
          const currentEditor = editorInstanceRef.current;
          if (!currentEditor || !currentEditor.isEditable) {
            return false;
          }
          const clipboard = event.clipboardData;
          if (clipboard && !currentEditor.isActive("codeBlock")) {
            const items = Array.from(clipboard.items || []);
            const imageItem = items.find((item) =>
              item.type.startsWith("image/"),
            );
            const imageFile =
              imageItem?.getAsFile() ||
              Array.from(clipboard.files || []).find((f) =>
                f.type.startsWith("image/"),
              ) ||
              null;
            const plainText = clipboard.getData("text/plain") || "";
            const hasRichNonImageText =
              Boolean(plainText.trim()) &&
              (!imageFile ||
                (plainText.trim() !== imageFile.name &&
                  !/^https?:\/\/\S+$/i.test(plainText.trim())));
            if (imageFile && !hasRichNonImageText) {
              event.preventDefault();
              const mime = (imageFile.type || "image/png").toLowerCase();
              const ext =
                mime === "image/jpeg" || mime === "image/jpg"
                  ? "jpg"
                  : mime === "image/webp"
                    ? "webp"
                    : mime === "image/gif"
                      ? "gif"
                      : mime === "image/svg+xml"
                        ? "svg"
                        : "png";
              const alt =
                imageFile.name && imageFile.name !== "image.png"
                  ? imageFile.name
                  : "粘贴图片";
              const reader = new FileReader();
              reader.onload = () => {
                const dataUrl =
                  typeof reader.result === "string" ? reader.result : "";
                if (!dataUrl) return;
                const ed = editorInstanceRef.current;
                if (!ed || ed.isDestroyed || !mountedRef.current) return;
                if (!android && isTauri()) {
                  const dataB64 = dataUrl.includes(",")
                    ? dataUrl.slice(dataUrl.indexOf(",") + 1)
                    : dataUrl;
                  void invoke<string>("save_pasted_image", {
                    root,
                    path: note.path,
                    dataB64,
                    extension: ext,
                  })
                    .then((savedRelPath) => {
                      const activeEd = editorInstanceRef.current;
                      if (!activeEd || activeEd.isDestroyed || !mountedRef.current)
                        return;
                      activeEd
                        .chain()
                        .focus()
                        .insertContent({
                          type: "image",
                          attrs: { src: encodeAssetPath(savedRelPath), alt },
                        })
                        .run();
                    })
                    .catch((err) => {
                      setExportMessage(errorText(err));
                    });
                } else {
                  ed.chain()
                    .focus()
                    .insertContent({
                      type: "image",
                      attrs: { src: dataUrl, alt },
                    })
                    .run();
                }
              };
              reader.readAsDataURL(imageFile);
              return true;
            }
          }
          return handleSmartMarkdownPaste(currentEditor, event, {
            resolveWikiLink: buildWikiLinkResolver(
              note.folder,
              libraryNotesRef.current,
            ),
            onPasteFeedback: (payload) => showPasteCapsuleRef.current(payload),
            onRemoteImages: (urls) => {
              let mode: "remote" | "local" = "remote";
              try {
                mode = readPasteImageMode(
                  localStorage.getItem(PASTE_IMAGE_MODE_KEY),
                );
              } catch {
                mode = "remote";
              }
              if (mode !== "local" || android || readOnly) return;
              for (const url of urls) {
                void invoke<string>("download_image_asset", {
                  root,
                  path: note.path,
                  url,
                })
                  .then((localAsset) => {
                    if (localAsset && editorInstanceRef.current) {
                      replaceImageSrcInEditor(
                        editorInstanceRef.current,
                        url,
                        localAsset,
                      );
                    }
                  })
                  .catch(() => {
                    // Keep remote URL gracefully if download fails
                  });
              }
            },
          });
        },
        handleTextInput(view, from, _to, text) {
          // 兜底中文输入法：macOS 拼音等 IME 下按 "/" 可能不带标准 keydown.key === "/"，
          // 在文本提交瞬间拦截空行上的 "/" 或 "／" 并唤起插入菜单；前面已有文字时放行。
          if (
            !readOnly &&
            !editLockedRef.current &&
            !sourceStateRef.current &&
            (text === "/" || text === "／")
          ) {
            const $from = view.state.doc.resolve(from);
            const parent = $from.parent;
            const beforeText = parent.textBetween(
              0,
              $from.parentOffset,
              undefined,
              "\ufffc",
            );
            const cleanBefore = beforeText
              .replace(/[\u200b\ufeff]/g, "")
              .trim();
            if (
              (parent.type.name === "paragraph" ||
                parent.type.name === "heading") &&
              cleanBefore === ""
            ) {
              openInsertMenuAtPos(view, from);
              return true;
            }
          }
          return false;
        },
        handleKeyDown(view, event) {
          if (
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === "v"
          ) {
            markNextPastePlainText();
          }
          // 光标在正文最开头时按上键，回到标题输入框
          if (
            event.key === "ArrowUp" &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey
          ) {
            const { selection } = view.state;
            const titleInput = titleInputRef.current;
            if (titleInput && selection.empty && selection.from <= 1) {
              event.preventDefault();
              titleInput.focus();
              const end = titleInput.value.length;
              titleInput.setSelectionRange(end, end);
              return true;
            }
          }
          const isSlashKey =
            event.key === "/" ||
            (event.code === "Slash" &&
              !event.shiftKey &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.altKey);
          const parent = view.state.selection.$from.parent;
          const beforeText = parent.textBetween(
            0,
            view.state.selection.$from.parentOffset,
            undefined,
            "\ufffc",
          );
          const cleanBefore = beforeText.replace(/[\u200b\ufeff]/g, "").trim();
          const atSlashPosition =
            (parent.type.name === "paragraph" ||
              parent.type.name === "heading") &&
            cleanBefore === "";
          if (
            !readOnly &&
            !editLockedRef.current &&
            !sourceStateRef.current &&
            isSlashKey &&
            atSlashPosition
          ) {
            event.preventDefault();
            setFormatOpen(false);
            try {
              const cursor = view.coordsAtPos(view.state.selection.from);
              const menuW = 244;
              const menuH = 380;
              const spaceBelow = window.innerHeight - cursor.bottom;
              const rawTop =
                spaceBelow >= menuH + 16
                  ? cursor.bottom + 6
                  : Math.max(12, cursor.top - menuH - 6);
              const top = Math.max(
                12,
                Math.min(window.innerHeight - menuH - 12, rawTop),
              );
              const left = Math.max(
                16,
                Math.min(window.innerWidth - menuW - 16, cursor.left),
              );
              setInsertCoords({ top, left });
            } catch {
              setInsertCoords(null);
            }
            setInsertMenu(true);
            setInsertQuery("");
            setInsertIndex(0);
            return true;
          }
          return false;
        },
      },
    },
    [note.path],
  );
  editorInstanceRef.current = editor;
  const applyPageDefaultCodeLang = useCallback(
    (lang: string, updateActiveBlock = false) => {
      const nextLang = lang || "plaintext";
      savePageDefaultCodeLang(note.path, nextLang);
      setPageDefaultCodeLang(nextLang);
      if (!editor || editor.isDestroyed) return;
      const storage = (
        editor.storage as unknown as Record<string, Record<string, unknown>>
      ).codeBlock;
      if (storage) {
        storage.defaultLanguage = nextLang;
      }
      if (readOnly || !editor.isEditable) return;
      const tr = editor.state.tr;
      let changed = false;
      const { $from } = editor.state.selection;
      const activeCodePos =
        updateActiveBlock && $from.parent.type.name === "codeBlock"
          ? $from.before()
          : -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "codeBlock") {
          const curLang = String(node.attrs.language || "plaintext");
          if (
            pos === activeCodePos ||
            (nextLang !== "plaintext" && curLang === "plaintext")
          ) {
            if (curLang !== nextLang) {
              tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                language: nextLang,
              });
              changed = true;
            }
          }
          return false;
        }
        return true;
      });
      if (changed) {
        editor.view.dispatch(tr);
      }
    },
    [editor, note.path, readOnly],
  );
  const applyPageDefaultCodeLangRef = useRef(applyPageDefaultCodeLang);
  applyPageDefaultCodeLangRef.current = applyPageDefaultCodeLang;

  useEffect(() => {
    if (!editor) return;
    const storage = (
      editor.storage as unknown as Record<string, Record<string, unknown>>
    ).codeBlock;
    if (storage) {
      storage.pageKey = note.path;
      storage.defaultLanguage = pageDefaultCodeLang;
      storage.onSetPageDefaultLanguage = (lang: string) => {
        applyPageDefaultCodeLangRef.current(lang, false);
      };
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("qingji:page-default-code-lang", {
          detail: { pageKey: note.path, lang: pageDefaultCodeLang },
        }),
      );
    }
  }, [editor, note.path, pageDefaultCodeLang]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const storage = (
      editor.storage as unknown as Record<string, Record<string, unknown>>
    ).viewFilter;
    if (storage) {
      storage.filterState = viewFilterState;
      storage.collapseEmptyBlocks = viewFilterPrefs.hideStyle === "collapse";
      editor.view.dispatch(
        editor.state.tr.setMeta(VIEW_FILTER_PLUGIN_KEY, true),
      );
    }
  }, [editor, viewFilterState, viewFilterPrefs.hideStyle]);
  // 打开笔记时检查上次是否留下未保存草稿（进程被杀、SAF 写入失败等）
  useEffect(() => {
    if (!root || !note.path) return;
    let active = true;
    const inspectDraft = () => {
      if (!active) return;
      pruneNoteDrafts();
      const draft = loadNoteDraft(root, note.path);
      if (!draft) return;
      const sameBase = initial.revision
        ? draft.baseRevision === initial.revision
        : !draft.baseRevision;
      const hasRealChanges = !isEquivalentDocumentContent(
        draft.content,
        initial.content,
      );
      if (sameBase && hasRealChanges) {
        setDraftPrompt(draft);
      } else if (!sameBase || !hasRealChanges) {
        clearNoteDraft(root, note.path);
      }
    };
    const inFlight = pendingNoteIo(noteIoKey(root, note.path));
    if (inFlight) {
      void inFlight.finally(inspectDraft);
    } else {
      inspectDraft();
    }
    return () => {
      active = false;
    };
  }, [root, note.path, initial.revision, initial.content]);

  const restoreDraft = useCallback(() => {
    if (!draftPrompt || !editor) return;
    try {
      const parsed =
        note.format === "qingji"
          ? decodeDocument(draftPrompt.content).content
          : draftPrompt.content;
      editor.commands.setContent(parsed, { emitUpdate: true });
      queueRef.current(draftPrompt.content);
      setDraftPrompt(null);
    } catch {
      setError("草稿无法解析，内容仍保留在本地存储中");
    }
  }, [draftPrompt, editor, note.format]);

  const discardDraft = useCallback(() => {
    clearNoteDraft(root, note.path);
    setDraftPrompt(null);
  }, [root, note.path]);

  const readVersionContent = useCallback(
    async (id: string) =>
      id.startsWith("legacy:")
        ? readNoteSnapshot(root, note.path, id.slice("legacy:".length))
        : readNoteHistoryVersion(root, note.path, id),
    [root, note.path],
  );

  const loadHistoryPair = useCallback(
    async (id: string, list: NoteHistoryEntry[]) => {
      const idx = list.findIndex((it) => it.id === id);
      const prevItem =
        idx >= 0 && idx + 1 < list.length ? list[idx + 1] : null;
      const [content, prevContent] = await Promise.all([
        readVersionContent(id),
        prevItem ? readVersionContent(prevItem.id) : Promise.resolve(""),
      ]);
      setHistoryPreview({ id, content });
      setHistoryPrevPreview(
        prevItem
          ? {
              id: prevItem.id,
              label: new Date(prevItem.createdAtMs).toLocaleTimeString(
                "zh-CN",
                {
                  hour: "2-digit",
                  minute: "2-digit",
                },
              ),
              content: prevContent,
            }
          : { id: null, label: "初始版本", content: "" },
      );
    },
    [readVersionContent],
  );

  const openHistory = useCallback(async () => {
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      let items: NoteHistoryEntry[] = [];
      try {
        items = await listNoteHistory(root, note.path);
      } catch {
        const legacy: NoteSnapshot[] = await listNoteSnapshots(root, note.path);
        items = legacy.map((s) => ({
          id: `legacy:${s.id}`,
          createdAtMs: s.createdAtMs,
          kind: "keyframe",
          trigger: "auto",
          label: "",
          pinned: false,
          sha256: "",
          wordCount: 0,
          deltaChars: 0,
          bytes: s.bytes,
        }));
      }
      setHistoryItems(items);
      if (items.length > 0) {
        await loadHistoryPair(items[0].id, items);
      } else {
        setHistoryPreview(null);
        setHistoryPrevPreview(null);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setHistoryLoading(false);
    }
  }, [root, note.path, loadHistoryPair]);

  const previewSnapshot = useCallback(
    async (id: string) => {
      try {
        await loadHistoryPair(id, historyItems);
      } catch (e) {
        setError(errorText(e));
      }
    },
    [loadHistoryPair, historyItems],
  );

  const saveMilestone = useCallback(async () => {
    if (android) return;
    try {
      const created = await recordNoteHistoryVersion(
        root,
        note.path,
        latest.current,
        "manual",
        milestoneLabel.trim() || "手动里程碑",
      );
      setMilestoneLabel("");
      const refreshed = await listNoteHistory(root, note.path);
      setHistoryItems(refreshed);
      if (created) {
        await loadHistoryPair(created.id, refreshed);
      }
    } catch (e) {
      setError(errorText(e));
    }
  }, [android, root, note.path, milestoneLabel, loadHistoryPair]);

  const restoreHistory = useCallback(async () => {
    if (!historyPreview || !editor) return;
    try {
      // 安全恢复铁律：恢复前先把当前最新内容存成一条「恢复前」版本，绝不丢内容
      if (!android) {
        await recordNoteHistoryVersion(
          root,
          note.path,
          latest.current,
          "pre_restore",
          "恢复前自动备份",
        ).catch(() => {});
      }
      const parsed =
        note.format === "qingji"
          ? decodeDocument(historyPreview.content).content
          : historyPreview.content;
      editor.commands.setContent(parsed, { emitUpdate: true });
      queueRef.current(historyPreview.content);
      clearNoteDraft(root, note.path);
      setDraftPrompt(null);
      setHistoryOpen(false);
    } catch {
      setError("该历史版本无法解析");
    }
  }, [historyPreview, editor, note.format, root, note.path, android]);
  const isInTable = useEditorState({
    editor,
    selector: ({ editor: current }) => current?.isActive("table") ?? false,
  });
  const visualFind = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      const value = current && documentSearchKey.getState(current.state);
      return { count: value?.matches.length ?? 0, active: value?.active ?? 0 };
    },
  });
  const sourceMatches = useMemo(
    () => (findOpen && source ? findTextMatches(text, findQuery) : []),
    [findOpen, source, text, findQuery],
  );
  const findCount = source ? sourceMatches.length : visualFind.count;
  const findActive = source
    ? Math.min(findIndex, Math.max(0, findCount - 1))
    : visualFind.active;
  useEffect(() => {
    if (!editor) return;
    editor.view.dispatch(
      editor.state.tr
        .setMeta(documentSearchKey, {
          query: findOpen && !source ? findQuery : "",
          index: findIndex,
        })
        .setMeta("addToHistory", false),
    );
  }, [editor, findOpen, findQuery, findIndex, source]);
  useEffect(() => {
    if (!editor || !findOpen || source || !findQuery) return;
    const frame = requestAnimationFrame(() =>
      editor.view.dom
        .querySelector(".note-match-active")
        ?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [editor, findOpen, findQuery, findIndex, source]);
  useEffect(() => {
    const onFind = (event: KeyboardEvent) => {
      if (document.querySelector(".overlay")) return;
      if (
        event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => {
          findInputRef.current?.focus();
          findInputRef.current?.select();
        });
      }
    };
    window.addEventListener("keydown", onFind);
    return () => window.removeEventListener("keydown", onFind);
  }, []);
  const moveFind = (direction: number) => {
    if (!findCount) return;
    const next = (findActive + direction + findCount) % findCount;
    setFindIndex(next);
    if (source) {
      const match = sourceMatches[next];
      sourceRef.current?.focus();
      sourceRef.current?.setSelectionRange(match.from, match.to);
    }
  };

  // 高亮摘录跳转：把目标块滚到接近顶部，并用短促的强调动效提示位置
  const flashJumpTarget = (el: Element | null) => {
    if (!(el instanceof HTMLElement)) return;
    if (jumpFlashTimerRef.current) clearTimeout(jumpFlashTimerRef.current);
    const previous = jumpFlashElRef.current;
    if (previous && previous !== el) previous.classList.remove("qj-jump-flash");
    el.classList.remove("qj-jump-flash");
    // 强制 reflow，保证连续点击同一块时动画会重新播放
    void el.offsetWidth;
    el.classList.add("qj-jump-flash");
    jumpFlashElRef.current = el;
    jumpFlashTimerRef.current = setTimeout(() => {
      el.classList.remove("qj-jump-flash");
      if (jumpFlashElRef.current === el) jumpFlashElRef.current = null;
      jumpFlashTimerRef.current = null;
    }, 1600);
  };

  const jumpToHighlightPos = (pos: number) => {
    if (!editor || editor.isDestroyed) return;
    const safe = Math.min(pos + 1, editor.state.doc.content.size);
    if (editor.isEditable && !mobileMode) {
      editor.commands.setTextSelection(safe);
      if (editor.view.dom instanceof HTMLElement) {
        editor.view.dom.focus({ preventScroll: true });
      }
    }
    requestAnimationFrame(() => {
      if (!editor || editor.isDestroyed) return;
      let domNode: Node | null = null;
      try {
        domNode = editor.view.nodeDOM(pos);
      } catch {
        domNode = null;
      }
      const base =
        domNode instanceof Element ? domNode : domNode?.parentElement ?? null;
      const block =
        base?.closest("p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, th") ??
        base;
      if (!block || !editor.view.dom.contains(block)) return;
      scrollElementToTop(block, 28);
      flashJumpTarget(block);
    });
  };

  useLayoutEffect(() => {
    const element = scrollHostRef.current;
    if (!editor || !element) return;
    element.scrollTop = initialScrollTop;
    const frame = requestAnimationFrame(() => {
      element.scrollTop = initialScrollTop;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, initialScrollTop]);
  useEffect(() => {
    if (!editor) {
      onDocBridgeRef.current?.(null);
      return;
    }
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const extractAndPublish = () => {
      const headings: DocOutlineItem[] = [];
      const tasks: DocTaskItem[] = [];
      const attachments: DocAttachmentItem[] = [];
      const subpages: DocSubpageItem[] = [];
      const seenSubpages = new Set<string>();
      const pushSubpage = (filename: string, title: string) => {
        const cleanFilename = filename.trim();
        if (!cleanFilename) return;
        const resolved = resolveNoteLink(note.folder, cleanFilename);
        const dedupeKey = resolved?.path || cleanFilename;
        if (seenSubpages.has(dedupeKey)) return;
        seenSubpages.add(dedupeKey);
        subpages.push({
          title:
            title.trim() ||
            resolved?.name ||
            cleanFilename.split("/").pop()?.replace(/\.(qingji|qn|md)$/i, "") ||
            cleanFilename,
          filename: cleanFilename,
        });
      };
      const collectLinkSubpages = (pmNode: ProseMirrorNode) => {
        if (!pmNode.isText) return;
        const linkMark = pmNode.marks.find((m) => m.type.name === "link");
        const href = String(linkMark?.attrs?.href || "").trim();
        if (!href || isExternalLink(href)) return;
        const target = resolveNoteLink(note.folder, href);
        if (target && isSubpagePath(target.path)) {
          pushSubpage(href, pmNode.text || target.name);
        }
      };
      // 目录、高亮、待办统计共用一份「每篇文档只建一次」的索引，
      // 避免每次统计都重复扫整篇文档。
      const taskIndex = buildTaskIndex(editor.state.doc);
      const sectionTasks = computeSectionTaskStats(editor.state.doc, taskIndex);
      const sectionTaskMap = new Map(
        sectionTasks.map((s) => [s.headingPos, s]),
      );
      const hl = extractHighlightsFromDoc(editor.state.doc);
      setHighlightSummary(hl);
      const ul = extractUnderlinesFromDoc(editor.state.doc);
      setUnderlineSummary(ul);
      const tp = extractMemoryTapesFromDoc(editor.state.doc);
      setTapeSummary(tp);
      setTapeCount(tp.totalCount);
      let qaTotal = 0;
      let qaCollapsedCount = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "qaBlock") {
          qaTotal += 1;
          if (node.attrs.collapsed) qaCollapsedCount += 1;
          let qaTaskDone = 0;
          let qaTaskTotal = 0;
          const qaHeadingIdx = headings.length;
          const rawQuestion =
            String(node.attrs.question || "").trim() || "未命名问答";
          // 目录中剥离问题里的行内 Markdown 符号，保持清爽可读
          const question =
            rawQuestion
              .replace(/\*\*([^*]+)\*\*/g, "$1")
              .replace(/==([^=]+)==/g, "$1")
              .replace(/~~([^~]+)~~/g, "$1")
              .replace(/`([^`]+)`/g, "$1")
              .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
              .trim() || "未命名问答";
          const questionChars = Array.from(question);
          const shortQuestion =
            questionChars.length > 10
              ? `${questionChars.slice(0, 10).join("")}…`
              : question;
          headings.push({
            pos,
            level: 1,
            title: `${qaTotal}-${shortQuestion}`,
            fullTitle: question,
            taskDone: 0,
            taskTotal: 0,
            highlightCount: hl.headingPosCounts[pos] || 0,
          });
          // Single pass: count QA tasks and collect nested outline/tasks/attachments/subpages
          node.descendants((child, childOffset) => {
            const childPos = pos + 1 + childOffset;
            if (child.type.name === "heading") {
              const secStat = sectionTaskMap.get(childPos);
              headings.push({
                pos: childPos,
                level: Math.min(4, (Number(child.attrs.level) || 1) + 1),
                title: child.textContent.trim() || "未命名标题",
                taskDone: secStat?.done || 0,
                taskTotal: secStat?.total || 0,
                highlightCount: hl.headingPosCounts[childPos] || 0,
              });
            } else if (child.type.name === "taskItem") {
              const checked = Boolean(child.attrs.checked);
              qaTaskTotal += 1;
              if (checked) qaTaskDone += 1;
              tasks.push({
                pos: childPos,
                text: child.textContent.trim(),
                checked,
              });
            } else if (child.type.name === "image") {
              attachments.push({
                src: String(child.attrs.src || ""),
                alt: String(child.attrs.alt || ""),
              });
            } else if (child.type.name === "pageCard") {
              pushSubpage(
                String(child.attrs.filename || ""),
                String(child.attrs.title || ""),
              );
            } else if (child.isText) {
              collectLinkSubpages(child);
            }
            return true;
          });
          headings[qaHeadingIdx].taskDone = qaTaskDone;
          headings[qaHeadingIdx].taskTotal = qaTaskTotal;
          return false;
        }
        if (node.type.name === "heading") {
          const secStat = sectionTaskMap.get(pos);
          headings.push({
            pos,
            level: Number(node.attrs.level),
            title: node.textContent.trim() || "未命名标题",
            taskDone: secStat?.done || 0,
            taskTotal: secStat?.total || 0,
            highlightCount: hl.headingPosCounts[pos] || 0,
          });
        } else if (node.type.name === "taskItem") {
          tasks.push({
            pos,
            text: node.textContent.trim(),
            checked: Boolean(node.attrs.checked),
          });
        } else if (node.type.name === "image") {
          attachments.push({
            src: String(node.attrs.src || ""),
            alt: String(node.attrs.alt || ""),
          });
        } else if (node.type.name === "pageCard") {
          pushSubpage(
            String(node.attrs.filename || ""),
            String(node.attrs.title || ""),
          );
        } else if (node.isText) {
          collectLinkSubpages(node);
        }
      });
      setQaStats({
        total: qaTotal,
        allCollapsed: qaTotal > 0 && qaCollapsedCount === qaTotal,
      });
      setDocTaskStats(
        countTasksForScope(editor.state.doc, 0, "document", taskIndex),
      );
      setWordStats(countWordsAndReadingTime(editor.getText()));
      const highlightSections: DocHighlightSection[] = hl.groups.map((g) => ({
        sectionKey: g.sectionKey,
        sectionTitle: g.sectionTitle,
        count: g.items.length,
        level: g.headingLevel,
        pos: g.sectionPos,
      }));
      const scrollEditorPosToTop = (pos: number, shouldFocus = true) => {
        if (editor.isDestroyed) return;
        const safe = Math.min(pos + 1, editor.state.doc.content.size);
        if (shouldFocus && editor.isEditable && !mobileMode) {
          editor.commands.setTextSelection(safe);
          if (editor.view.dom instanceof HTMLElement) {
            editor.view.dom.focus({ preventScroll: true });
          }
        }
        let domNode: Node | null = null;
        try {
          domNode = editor.view.nodeDOM(pos);
        } catch {
          domNode = null;
        }
        if (!domNode) {
          try {
            domNode = editor.view.domAtPos(safe).node;
          } catch {
            domNode = null;
          }
        }
        const targetEl =
          domNode instanceof Element ? domNode : domNode?.parentElement ?? null;
        scrollElementToTop(targetEl, 16);
      };
      const bridge: EditorDocBridge = {
        outline: headings,
        tasks,
        sectionTasks,
        attachments,
        subpages,
        editable: editor.isEditable,
        highlightOnly,
        underlineOnly,
        highlightCount: hl.totalCount,
        underlineCount: ul.totalCount,
        tapeCount: (() => {
          const next = countMemoryTapes(editor);
          setTapeCount(next);
          return next;
        })(),
        toggleHighlightOnly: () =>
          setHighlightViewModeExclusive(highlightOnly ? "full" : "only"),
        toggleUnderlineOnly: () =>
          setUnderlineViewModeExclusive(underlineOnly ? "full" : "only"),
        setAllTapesMode: (mode: TapeMode) => {
          setAllMemoryTapesMode(editor, mode);
          setTapeCount(countMemoryTapes(editor));
        },
        digHighlightsToTape: () => {
          convertHighlightsAndBoldToTape(editor, "cover");
          setTapeCount(countMemoryTapes(editor));
        },
        resetAllPeeks: () => {
          resetAllTapePeeks(editor.view.dom as HTMLElement);
        },
        isMarkdown: note.format === "md",
        sourceMode: source,
        toggleSourceMode:
          note.format === "md"
            ? () => setSource((prev) => !prev)
            : undefined,
        highlightSections,
        jumpToPos: (pos: number) => {
          const wasHighlightOnly = highlightOnly;
          const wasUnderlineOnly = underlineOnlyRef.current;
          const wasTapeOnly = tapeOnlyRef.current;
          setHighlightViewModeExclusive("full");
          if (wasUnderlineOnly) {
            setUnderlineViewMode("full");
          }
          if (wasTapeOnly) {
            setTapeViewMode("full");
          }
          const runJump = () => {
            // 若当前处于「问答对照」视图，点击第一列目录直接联动选中对应问答并置顶
            if (qaCompareOpenRef.current) {
              const targetNode = editor.state.doc.nodeAt(pos);
              if (targetNode?.type.name === "qaBlock") {
                setQaCompareJumpTarget({ pos, seq: Date.now() });
                return;
              }
              const $p = editor.state.doc.resolve(
                Math.min(pos + 1, editor.state.doc.content.size),
              );
              for (let d = $p.depth; d >= 1; d--) {
                if ($p.node(d).type.name === "qaBlock") {
                  setQaCompareJumpTarget({ pos: $p.before(d), seq: Date.now() });
                  return;
                }
              }
              // 点击的是普通非问答标题时退出问答对照并正常跳转
              setQaCompareOpen(false);
            }
            // Auto-expand collapsed qaBlock if jumping to it or a heading inside it
            let expandedQa = false;
            const targetNode = editor.state.doc.nodeAt(pos);
            if (targetNode?.type.name === "qaBlock" && targetNode.attrs.collapsed) {
              editor.view.dispatch(
                editor.state.tr.setNodeMarkup(pos, undefined, {
                  ...targetNode.attrs,
                  collapsed: false,
                }),
              );
              expandedQa = true;
            } else {
              const $p = editor.state.doc.resolve(
                Math.min(pos + 1, editor.state.doc.content.size),
              );
              for (let d = $p.depth; d >= 1; d--) {
                const ancestor = $p.node(d);
                if (ancestor.type.name === "qaBlock" && ancestor.attrs.collapsed) {
                  editor.view.dispatch(
                    editor.state.tr.setNodeMarkup($p.before(d), undefined, {
                      ...ancestor.attrs,
                      collapsed: false,
                    }),
                  );
                  expandedQa = true;
                  break;
                }
              }
            }
            const doScroll = () => scrollEditorPosToTop(pos, true);
            if (expandedQa) {
              requestAnimationFrame(doScroll);
            } else {
              doScroll();
            }
          };
          if (wasHighlightOnly || wasUnderlineOnly || wasTapeOnly) {
            requestAnimationFrame(() => requestAnimationFrame(runJump));
          } else {
            requestAnimationFrame(runJump);
          }
        },
        jumpToHighlightSection: (sectionKey: string) => {
          const el = highlightViewRef.current?.querySelector(
            `[data-section-key="${CSS.escape(sectionKey)}"]`,
          );
          if (el) {
            scrollElementToTop(el, 16);
          }
        },
        toggleTask: (pos: number) => {
          if (!editor.isEditable) return;
          const node = editor.state.doc.nodeAt(pos);
          if (!node || node.type.name !== "taskItem") return;
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              checked: !node.attrs.checked,
            }),
          );
        },
        dualColumn,
        dualColumnSupported,
        toggleDualColumn: toggleDualColumn,
        scrollToTop: () => {
          const el = scrollHostRef.current;
          if (!el) return;
          el.scrollTo({ top: 0, behavior: "smooth" });
        },
        atTop: scrollAtTopRef.current,
        syncSubpageRef: (
          oldRelPath: string,
          newRelPath: string,
          newTitle: string,
        ) => {
          if (editor.isDestroyed || !editor.isEditable) return false;
          const oldDecoded = decodeURIComponent(oldRelPath);
          const oldStem =
            oldDecoded.split("/").pop()?.replace(/\.(qn|md)$/i, "") || "";
          const encodedNew = encodeAssetPath(newRelPath);
          const tr = editor.state.tr;
          let changed = false;
          const textUpdates: {
            from: number;
            to: number;
            text: string;
            marks: readonly import("@tiptap/pm/model").Mark[];
          }[] = [];
          editor.state.doc.descendants((node, pos) => {
            if (node.type.name === "pageCard") {
              const fn = String(node.attrs.filename || "");
              if (fn === oldRelPath || fn === oldDecoded || encodeAssetPath(fn) === encodeAssetPath(oldRelPath)) {
                tr.setNodeMarkup(pos, undefined, {
                  ...node.attrs,
                  filename: newRelPath,
                  title: newTitle,
                });
                changed = true;
              }
            } else if (node.isText && node.marks.length > 0) {
              const linkMark = node.marks.find((m) => m.type.name === "link");
              if (linkMark) {
                const href = String(linkMark.attrs.href || "");
                let hrefDecoded = href;
                try {
                  hrefDecoded = decodeURIComponent(href);
                } catch {
                  /* ignore */
                }
                if (
                  href === oldRelPath ||
                  href === oldDecoded ||
                  hrefDecoded === oldDecoded
                ) {
                  const newLinkMark = linkMark.type.create({
                    ...linkMark.attrs,
                    href: encodedNew,
                  });
                  const nextMarks = node.marks.map((m) =>
                    m.type.name === "link" ? newLinkMark : m,
                  );
                  const shouldRenameText =
                    node.text === oldStem ||
                    node.text === oldDecoded.split("/").pop();
                  textUpdates.push({
                    from: pos,
                    to: pos + node.nodeSize,
                    text: shouldRenameText ? newTitle : node.text || "",
                    marks: nextMarks,
                  });
                  changed = true;
                }
              }
            }
          });
          // Apply text/mark replacements from end to start so positions stay valid
          for (let i = textUpdates.length - 1; i >= 0; i--) {
            const u = textUpdates[i];
            tr.replaceWith(
              u.from,
              u.to,
              editor.state.schema.text(u.text, u.marks),
            );
          }
          if (changed) {
            editor.view.dispatch(tr);
            snapshotRef.current?.flush();
            void save();
          }
          return changed;
        },
      };
      bridgeSnapshotRef.current = bridge;
      onDocBridgeRef.current?.(bridge);
    };
    let markTimerId: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timerId);
      clearTimeout(markTimerId);
      // 胶布/高亮/划线采用 100ms 极速提取，确保右侧对照面板几乎实时同步
      markTimerId = setTimeout(() => {
        if (editor.isDestroyed) return;
        const hl = extractHighlightsFromDoc(editor.state.doc);
        setHighlightSummary(hl);
        const ul = extractUnderlinesFromDoc(editor.state.doc);
        setUnderlineSummary(ul);
        const tp = extractMemoryTapesFromDoc(editor.state.doc);
        setTapeSummary(tp);
        setTapeCount(tp.totalCount);
      }, 100);
      // 目录 / 待办等重计算保持 600ms 防抖
      timerId = setTimeout(extractAndPublish, 600);
    };
    const initRaf = requestAnimationFrame(extractAndPublish);
    editor.on("update", schedule);
    return () => {
      cancelAnimationFrame(initRaf);
      clearTimeout(timerId);
      clearTimeout(markTimerId);
      editor.off("update", schedule);
      onDocBridgeRef.current?.(null);
    };
  }, [editor, editLocked, highlightOnly, underlineOnly, dualColumn]);
  // 滚动只更新「回到顶部」状态，不再重新扫描整篇文档
  useEffect(() => {
    const bridge = bridgeSnapshotRef.current;
    if (bridge) onDocBridgeRef.current?.({ ...bridge, atTop: scrollAtTop });
  }, [scrollAtTop]);
  const importImages = async (files: string[], grouped: boolean) => {
    if (
      !editor ||
      !mountedRef.current ||
      editor.isDestroyed ||
      reloadingRef.current ||
      fileOperationRef.current ||
      (note.format === "md" && !markdownSafeRef.current)
    )
      return;
    if (
      statusRef.current !== "已保存" ||
      saving.current ||
      snapshotRef.current?.hasPending() ||
      latest.current !== saved.current
    ) {
      setExportMessage("请先等待当前笔记保存完成，再插入图片。");
      if (grouped) setImageDialog(false);
      return;
    }
    fileOperationRef.current = true;
    setImageImporting(true);
    setSaveState("正在保存");
    editor.setEditable(false, false);
    const images = [];
    let problem = "";
    try {
      for (const source of files) {
        try {
          const src = await invoke<string>("import_image", {
            root,
            path: note.path,
            source,
          });
          images.push({ type: "image", attrs: { src: encodeAssetPath(src) } });
        } catch (e) {
          problem = errorText(e);
          break;
        }
      }
    } finally {
      fileOperationRef.current = false;
      if (mountedRef.current) setImageImporting(false);
      if (mountedRef.current && !editor.isDestroyed)
        editor.setEditable(
          !readOnly &&
            !unsupportedRef.current &&
            (note.format === "qingji" || (!source && markdownSafeRef.current)),
          false,
        );
    }
    if (!mountedRef.current || editor.isDestroyed || reloadingRef.current)
      return;
    if (images.length) {
      const content = grouped
        ? {
            type: "imageGrid",
            attrs: { columns: imageColumns },
            content: images,
          }
        : images[0];
      if (!insertAfterCurrentBlock(editor, content))
        problem = "图片文件已保存，但无法在当前位置插入。";
    }
    setSaveState(
      latest.current === saved.current &&
        !saving.current &&
        !snapshotRef.current?.hasPending()
        ? "已保存"
        : "等待保存",
    );
    if (problem) setExportMessage(`部分图片未插入：${problem}`);
    if (grouped) setImageDialog(false);
  };
  const insertImage = async () => {
    if (!editor) return;
    try {
      const selected = await open({
        multiple: false,
        filters: [
          { name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp"] },
        ],
      });
      if (typeof selected !== "string") return;
      await importImages([selected], false);
    } catch (e) {
      setExportMessage(errorText(e));
    }
  };
  const insertTable = () => {
    if (!editor) return;
    const table = createTable(editor.schema, 3, 2, true);
    if (!insertAfterCurrentBlock(editor, table.toJSON()))
      setExportMessage("无法在当前位置插入表格。");
  };

  const runPolishPreview = useCallback(
    (ids: PolishRuleId[]) => {
      if (!editor || editor.isDestroyed) return;
      const settings = loadPolishSettings();
      const result = polishDocument(editor.state.doc, editor.schema, {
        rules: ids,
        tableFit: settings.tableFit,
        availableWidth:
          (editor.view.dom as HTMLElement).clientWidth - 8,
      });
      setPolishRules(ids);
      setPolishTableFit(settings.tableFit);
      setPolishPreview(result);
    },
    [editor],
  );

  const openPolish = useCallback(() => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return;
    setFileMenuOpen(false);
    setFormatOpen(false);
    setInsertMenu(false);
    setOutlineOpen(false);
    setPolishOpen(true);
    runPolishPreview(loadPolishSettings().rules);
  }, [editor, runPolishPreview]);

  const openPolishRef = useRef(openPolish);
  openPolishRef.current = openPolish;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || !event.shiftKey) return;
      if (event.key.toLowerCase() !== "l") return;
      event.preventDefault();
      openPolishRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const togglePolishRule = (rule: PolishRuleId) => {
    const next = polishRules.includes(rule)
      ? polishRules.filter((item) => item !== rule)
      : [...polishRules, rule];
    runPolishPreview(next);
  };

  const toggleAllPolishRules = (targetIds?: PolishRuleId[]) => {
    const scope =
      targetIds && targetIds.length > 0
        ? targetIds
        : POLISH_RULES.map((rule) => rule.id);
    const everySelected = scope.every((id) => polishRules.includes(id));
    const next = everySelected
      ? polishRules.filter((id) => !scope.includes(id))
      : Array.from(new Set([...polishRules, ...scope]));
    runPolishPreview(next);
  };

  // 双击表格列分隔线（.column-resize-handle）时自动自适应该列宽度
  useEffect(() => {
    if (!editor || editor.isDestroyed || readOnly || editLocked) return;
    const dom = editor.view.dom;
    const onDblClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const handle = target.closest(".column-resize-handle") as HTMLElement | null;
      if (!handle) return;
      const cellEl = handle.closest("td, th") as HTMLTableCellElement | null;
      const tableEl = cellEl?.closest("table") as HTMLTableElement | null;
      if (!cellEl || !tableEl) return;

      // 计算该单元格在当前行的列索引（考虑前置单元格的 colspan）
      const rowEl = cellEl.parentElement;
      if (!rowEl) return;
      let colIndex = 0;
      for (const sibling of Array.from(rowEl.children)) {
        if (sibling === cellEl) break;
        colIndex += Number(sibling.getAttribute("colspan") || 1);
      }
      const span = Number(cellEl.getAttribute("colspan") || 1);
      const targetCol = colIndex + span - 1;

      try {
        const cellPos = editor.view.posAtDOM(cellEl, 0);
        const $pos = editor.state.doc.resolve(cellPos);
        for (let d = $pos.depth; d >= 1; d--) {
          if ($pos.node(d).type.name === "table") {
            const tablePos = $pos.before(d);
            event.preventDefault();
            event.stopPropagation();
            autoFitSingleColumn(editor, tablePos, targetCol);
            break;
          }
        }
      } catch {
        /* ignore DOM/PM sync race */
      }
    };
    dom.addEventListener("dblclick", onDblClick);
    return () => dom.removeEventListener("dblclick", onDblClick);
  }, [editor, readOnly, editLocked]);

  const applyPolish = () => {
    if (!editor || editor.isDestroyed || !polishPreview) return;
    if (polishRules.length === 0) return;
    const settings = loadPolishSettings();
    savePolishSettings({ ...settings, rules: polishRules });
    const { state, view } = editor;
    const appliedCount = polishRules.reduce(
      (sum, rule) => sum + (polishPreview.counts[rule] || 0),
      0,
    );
    if (polishPreview.doc.eq(state.doc)) {
      setPolishOpen(false);
      setPolishPreview(null);
      setExportMessage("已应用所选整理规则（当前文档暂无需要修改的内容）");
      return;
    }
    const position = state.selection.from;
    const tr = state.tr.replaceWith(
      0,
      state.doc.content.size,
      polishPreview.doc.content,
    );
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(Math.min(position, tr.doc.content.size))),
    );
    view.dispatch(tr);
    setPolishOpen(false);
    setPolishPreview(null);
    setExportMessage(`已完成文档格式整理（共 ${appliedCount} 处）`);
  };
  const convertCardToLink = useCallback(
    (cardPos: number, title: string, filename: string) => {
      if (!editor || editor.isDestroyed || !editor.isEditable) return;
      const $pos = editor.state.doc.resolve(cardPos);
      const cardNode = editor.state.doc.nodeAt(cardPos);
      if (!cardNode || cardNode.type.name !== "pageCard") return;
      const linkText = title || filename;
      const encoded = encodeAssetPath(filename);
      const paraJson: JSONContent = {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: linkText,
            marks: [{ type: "link", attrs: { href: encoded } }],
          },
        ],
      };
      // 如果 pageGrid 里只有这一张卡片，把整个 pageGrid 替换成段落；否则仅替换单卡并在 grid 后插入段落
      if (
        $pos.parent.type.name === "pageGrid" &&
        $pos.parent.childCount === 1
      ) {
        const gridFrom = $pos.before($pos.depth);
        const gridTo = $pos.after($pos.depth);
        editor
          .chain()
          .focus()
          .insertContentAt({ from: gridFrom, to: gridTo }, paraJson)
          .run();
      } else {
        const gridAfter =
          $pos.parent.type.name === "pageGrid"
            ? $pos.after($pos.depth)
            : cardPos + cardNode.nodeSize;
        editor
          .chain()
          .focus()
          .deleteRange({ from: cardPos, to: cardPos + cardNode.nodeSize })
          .insertContentAt(gridAfter - cardNode.nodeSize, paraJson)
          .run();
      }
    },
    [editor],
  );
  convertCardToLinkRef.current = convertCardToLink;

  const convertLinkToCard = useCallback(
    (href: string, label: string) => {
      if (!editor || editor.isDestroyed || !editor.isEditable) return;
      let decoded = href;
      try {
        decoded = decodeURIComponent(href);
      } catch {
        /* ignore */
      }
      const title =
        label.trim() ||
        decoded.split("/").pop()?.replace(/\.(qn|md)$/i, "") ||
        "子页面";
      const cardGrid: JSONContent = {
        type: "pageGrid",
        attrs: { columns: 1 },
        content: [
          {
            type: "pageCard",
            attrs: { title, filename: decoded, preview: "" },
          },
        ],
      };
      const { $from } = editor.state.selection;
      // 如果当前段落只包含这一个链接，整段替换为卡片；否则在当前块后插入卡片
      const blockFrom = $from.before(1);
      const blockTo = $from.after(1);
      const blockNode = editor.state.doc.nodeAt(blockFrom);
      const blockText = blockNode?.textContent.trim() || "";
      if (
        blockNode &&
        blockNode.type.name === "paragraph" &&
        (!label.trim() || blockText === label.trim())
      ) {
        editor
          .chain()
          .focus()
          .insertContentAt({ from: blockFrom, to: blockTo }, cardGrid)
          .run();
      } else {
        insertAfterCurrentBlock(editor, cardGrid);
      }
    },
    [editor],
  );

  const sinkToSubpage = useCallback(
    async (mode: "selection" | "block" | "slash", blockPos?: number) => {
      if (
        !editor ||
        editor.isDestroyed ||
        !editor.isEditable ||
        note.format !== "qingji" ||
        readOnly ||
        android
      ) {
        return;
      }
      let title = "未命名子页";
      let blocksForSubpage: JSONContent[] | null = null;
      let replaceFrom = editor.state.selection.from;
      let replaceTo = editor.state.selection.to;
      let forceInlineLink = false;
      let inlineDisplayText = "";

      if (mode === "slash") {
        title = "未命名子页";
        blocksForSubpage = null;
      } else if (mode === "block" && typeof blockPos === "number") {
        const node = editor.state.doc.nodeAt(blockPos);
        if (!node) return;
        title = deriveSubpageTitle(node.textContent);
        blocksForSubpage = [node.toJSON() as JSONContent];
        replaceFrom = blockPos;
        replaceTo = blockPos + node.nodeSize;
      } else {
        // selection mode
        const { from, to, empty, $from, $to } = editor.state.selection;
        if (empty) {
          const topFrom = $from.before(1);
          const topNode = editor.state.doc.nodeAt(topFrom);
          if (!topNode) return;
          title = deriveSubpageTitle(topNode.textContent);
          blocksForSubpage = [topNode.toJSON() as JSONContent];
          replaceFrom = topFrom;
          replaceTo = topFrom + topNode.nodeSize;
        } else {
          const selectedText = editor.state.doc.textBetween(from, to, "\n");
          title = deriveSubpageTitle(selectedText);
          const sameTextblock =
            $from.sameParent($to) && $from.parent.isTextblock;
          const fullParentText = sameTextblock
            ? $from.parent.textContent.trim()
            : "";
          const isPartialInline =
            sameTextblock &&
            selectedText.trim().length > 0 &&
            selectedText.trim().length < fullParentText.length;

          if (isPartialInline) {
            forceInlineLink = true;
            inlineDisplayText = selectedText;
            blocksForSubpage = null;
            replaceFrom = from;
            replaceTo = to;
          } else {
            // 收集跨越的顶层块
            const startBlockFrom = $from.before(1);
            const endBlockTo = $to.after(1);
            const extracted: JSONContent[] = [];
            editor.state.doc.nodesBetween(
              startBlockFrom,
              endBlockTo,
              (node, pos, parent) => {
                if (parent === editor.state.doc) {
                  extracted.push(node.toJSON() as JSONContent);
                  return false;
                }
                return true;
              },
            );
            blocksForSubpage = extracted.length > 0 ? extracted : null;
            replaceFrom = startBlockFrom;
            replaceTo = endBlockTo;
          }
        }
      }

      try {
        const docJson = buildSubpageDoc(blocksForSubpage);
        const created = await createSubpage(root, note.folder, title, docJson);
        const encoded = encodeAssetPath(created.relative_path);
        const useInlineLink = forceInlineLink;
        const displayTitle = inlineDisplayText || created.name;

        if (mode === "slash") {
          if (useInlineLink) {
            editor
              .chain()
              .focus()
              .insertContent({
                type: "text",
                text: displayTitle,
                marks: [{ type: "link", attrs: { href: encoded } }],
              })
              .run();
          } else {
            insertAfterCurrentBlock(editor, {
              type: "pageGrid",
              attrs: { columns: 1 },
              content: [
                {
                  type: "pageCard",
                  attrs: {
                    title: created.name,
                    filename: created.relative_path,
                    preview: "",
                  },
                },
              ],
            });
          }
        } else if (forceInlineLink) {
          editor
            .chain()
            .focus()
            .insertContentAt(
              { from: replaceFrom, to: replaceTo },
              {
                type: "text",
                text: displayTitle,
                marks: [{ type: "link", attrs: { href: encoded } }],
              },
            )
            .run();
        } else if (useInlineLink) {
          editor
            .chain()
            .focus()
            .insertContentAt(
              { from: replaceFrom, to: replaceTo },
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: created.name,
                    marks: [{ type: "link", attrs: { href: encoded } }],
                  },
                ],
              },
            )
            .run();
        } else {
          editor
            .chain()
            .focus()
            .insertContentAt(
              { from: replaceFrom, to: replaceTo },
              {
                type: "pageGrid",
                attrs: { columns: 1 },
                content: [
                  {
                    type: "pageCard",
                    attrs: {
                      title: created.name,
                      filename: created.relative_path,
                      preview: "",
                    },
                  },
                ],
              },
            )
            .run();
        }

        // 立刻刷新快照并保存父文档，确保小树叶索引与返回栈一致
        snapshotRef.current?.flush();
        await save();
        onSubpageCreatedRef.current?.(note.path);
        // 自动在右侧分栏打开新子页
        openPageInRightRef.current?.(encoded);
      } catch (e) {
        setExportMessage(`创建子页面失败：${errorText(e)}`);
      }
    },
    [editor, note.folder, note.format, note.path, readOnly, android, root, save],
  );

  const insertBlock = (kind: string) => {
    if (!editor) return;
    // 清理输入法或斜杠菜单在光标前残留的 "/"（或 "/关键词"），避免选择正文或块后 "/" 未消失
    {
      const { $from } = editor.state.selection;
      if ($from.parent.isTextblock) {
        const beforeText = $from.parent.textBetween(
          0,
          $from.parentOffset,
          undefined,
          "\ufffc",
        );
        const query = insertQuery.trim();
        let deleteLen = 0;
        if (query) {
          const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const m = beforeText.match(new RegExp(`[/／]${escaped}$`, "i"));
          if (m) deleteLen = m[0].length;
        }
        if (deleteLen === 0) {
          const m = beforeText.match(/[/／]$/);
          if (m) deleteLen = m[0].length;
        }
        if (deleteLen > 0) {
          editor.view.dispatch(
            editor.state.tr.delete($from.pos - deleteLen, $from.pos),
          );
        }
      }
    }
    const chain = editor.chain().focus();
    if (kind === "subpage") {
      setInsertMenu(false);
      setInsertCoords(null);
      setInsertQuery("");
      void sinkToSubpage("slash");
      return;
    }
    if (kind === "image-grid") {
      setInsertMenu(false);
      setImageDialog(true);
      return;
    }
    if (kind === "page") {
      setInsertMenu(false);
      setPageDialog(true);
      return;
    }
    if (kind === "image") {
      setInsertMenu(false);
      void insertImage();
      return;
    }
    if (kind === "formula") {
      setInsertMenu(false);
      setFormulaEditPos(null);
      setFormulaLatex("");
      setFormulaOpen(true);
      return;
    }
    if (kind === "paragraph") chain.setParagraph().run();
    else if (kind === "heading1") chain.setHeading({ level: 1 }).run();
    else if (kind === "heading2") chain.setHeading({ level: 2 }).run();
    else if (kind === "heading3") chain.setHeading({ level: 3 }).run();
    else if (kind === "heading4") chain.setHeading({ level: 4 }).run();
    else if (kind === "heading5") chain.setHeading({ level: 5 }).run();
    else if (kind === "heading6") chain.setHeading({ level: 6 }).run();
    else if (kind === "list") chain.toggleBulletList().run();
    else if (kind === "ordered-list") chain.toggleOrderedList().run();
    else if (kind === "task-list") chain.toggleTaskList().run();
    else if (kind === "outline-list") chain.toggleOutlineList().run();
    else if (kind === "progress-bar")
      insertAfterCurrentBlock(editor, {
        type: "todoProgressBar",
        attrs: { title: `${note.name} · 任务进度`, scope: "document" },
      });
    else if (kind === "quote") chain.toggleBlockquote().run();
    else if (kind === "code")
      chain.toggleCodeBlock({ language: pageDefaultCodeLang }).run();
    else if (kind === "divider") chain.setHorizontalRule().run();
    else if (kind === "table") insertTable();
    else if (kind === "toggle")
      insertAfterCurrentBlock(editor, {
        type: "toggleBlock",
        attrs: { title: "", collapsed: false },
        content: [{ type: "paragraph" }],
      });
    else if (kind === "tabs")
      insertAfterCurrentBlock(editor, {
        type: "tabGroup",
        attrs: { activeIndex: 0 },
        content: [
          {
            type: "tabPanel",
            attrs: { title: "待办一" },
            content: [
              {
                type: "taskList",
                content: [
                  {
                    type: "taskItem",
                    attrs: { checked: false },
                    content: [{ type: "paragraph" }],
                  },
                ],
              },
            ],
          },
          {
            type: "tabPanel",
            attrs: { title: "待办二" },
            content: [
              {
                type: "taskList",
                content: [
                  {
                    type: "taskItem",
                    attrs: { checked: false },
                    content: [{ type: "paragraph" }],
                  },
                ],
              },
            ],
          },
        ],
      });
    else if (kind === "columns")
      insertAfterCurrentBlock(editor, {
        type: "columnGroup",
        attrs: { columns: 2 },
        content: [
          { type: "columnItem", content: [{ type: "paragraph" }] },
          { type: "columnItem", content: [{ type: "paragraph" }] },
        ],
      });
    else if (kind === "steps")
      insertAfterCurrentBlock(editor, {
        type: "stepsGroup",
        content: [
          {
            type: "stepItem",
            attrs: { title: "第一步" },
            content: [{ type: "paragraph" }],
          },
          {
            type: "stepItem",
            attrs: { title: "第二步" },
            content: [{ type: "paragraph" }],
          },
        ],
      });
    else if (kind === "bookmark")
      insertAfterCurrentBlock(editor, {
        type: "linkBookmark",
        attrs: { url: "", title: "", description: "" },
      });
    else if (kind === "mermaid")
      insertAfterCurrentBlock(editor, {
        type: "codeBlock",
        attrs: { language: "mermaid" },
        content: [
          {
            type: "text",
            text: "flowchart LR\n  A[开始] --> B{判断}\n  B -->|是| C[执行方案]\n  B -->|否| D[调整思路]",
          },
        ],
      });
    else if (kind === "qa") {
      // If cursor is already inside a qaBlock, insert the new qaBlock after the outer qaBlock (avoid nesting)
      const { $from } = editor.state.selection;
      let outerQAPos: number | null = null;
      for (let d = $from.depth; d >= 1; d--) {
        if ($from.node(d).type.name === "qaBlock") {
          outerQAPos = $from.after(d);
          break;
        }
      }
      if (outerQAPos !== null) {
        editor
          .chain()
          .focus()
          .insertContentAt(outerQAPos, {
            type: "qaBlock",
            attrs: { question: "", collapsed: false },
            content: [{ type: "paragraph" }],
          })
          .run();
      } else {
        insertAfterCurrentBlock(editor, {
          type: "qaBlock",
          attrs: { question: "", collapsed: false },
          content: [{ type: "paragraph" }],
        });
      }
    }
    else if (kind.startsWith("callout:"))
      insertAfterCurrentBlock(editor, {
        type: "callout",
        attrs: { kind: kind.slice("callout:".length) },
        content: [{ type: "paragraph" }],
      });
    else chain.setParagraph().run();
    setInsertMenu(false);
    setInsertCoords(null);
    setInsertQuery("");
  };
  // 方案 B：逐题展开（自动收起其他题 + 吸顶定位）与触底继续下滑自动切下一题
  const syncReviewSummariesNow = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    const hl = extractHighlightsFromDoc(editor.state.doc);
    setHighlightSummary(hl);
    const ul = extractUnderlinesFromDoc(editor.state.doc);
    setUnderlineSummary(ul);
    const tp = extractMemoryTapesFromDoc(editor.state.doc);
    setTapeSummary(tp);
    setTapeCount(tp.totalCount);
  }, [editor]);

  const exportReviewDigestNote = useCallback(
    async (scope: ReviewMarkScope) => {
      if (!editor || editor.isDestroyed) return;
      const { doc: digestDoc, count } = buildReviewDigestDoc(
        editor.state.doc,
        note.name,
        scope,
      );
      if (count === 0) {
        setExportMessage("当前笔记没有可提炼的对应标记内容。");
        return;
      }
      const label = REVIEW_SCOPE_LABEL[scope];
      const baseTitle = `${note.name} - ${label}`;
      const encoded = encodeDocument(digestDoc);
      for (let i = 0; i <= 50; i++) {
        const candidateName = i === 0 ? baseTitle : `${baseTitle} ${i + 1}`;
        try {
          let createdPath = "";
          if (android) {
            const rel = note.folder
              ? `${note.folder}/${candidateName}.qn`
              : `${candidateName}.qn`;
            await writeAndroidNote(root, rel, encoded);
            createdPath = rel;
          } else {
            createdPath = await invoke<string>("create_note", {
              root,
              folder: note.folder,
              name: candidateName,
              format: "qingji",
            });
            const created = await readNote(false, root, createdPath);
            await invoke<string>("save_note", {
              root,
              path: createdPath,
              content: encoded,
              expectedRevision: created.revision,
            });
            enqueueNoteSync(false, root, createdPath);
          }
          await onLibraryChanged();
          setExportMessage(`已生成《${candidateName}》（共 ${count} 处）`);
          const filename = createdPath.split("/").pop() || `${candidateName}.qn`;
          openPageRef.current(filename);
          return;
        } catch (err) {
          const msg = String(err);
          if (msg.includes("已存在") || msg.includes("AlreadyExists")) {
            continue;
          }
          setExportMessage(`提炼成文失败：${errorText(err)}`);
          return;
        }
      }
    },
    [editor, note.name, note.folder, android, root, onLibraryChanged],
  );

  const clipTitleFromPath = useCallback((p: string): string => {
    const file = p.split("/").pop() || p;
    return file.replace(/\.(qn|md)$/i, "");
  }, []);

  const ensureClipNotePersisted = useCallback(async (): Promise<{
    path: string;
    revision: string;
  } | null> => {
    const cur = clipSessionRef.current;
    if (cur?.persisted) {
      return { path: cur.targetPath, revision: cur.initialRevision };
    }
    if (clipMaterializePromiseRef.current) {
      return clipMaterializePromiseRef.current;
    }
    const task = (async () => {
      try {
        const baseTitle = `${note.name} - 剪摘`;
        const initialEncoded = encodeDocument({
          type: "doc",
          content: [{ type: "paragraph" }],
        });
        for (let i = 0; i <= 50; i++) {
          const candidateName = i === 0 ? baseTitle : `${baseTitle} ${i + 1}`;
          try {
            let createdPath = "";
            let createdRevision = "";
            if (android) {
              const rel = note.folder
                ? `${note.folder}/${candidateName}.qn`
                : `${candidateName}.qn`;
              await writeAndroidNote(root, rel, initialEncoded);
              createdPath = rel;
            } else {
              createdPath = await invoke<string>("create_note", {
                root,
                folder: note.folder,
                name: candidateName,
                format: "qingji",
              });
              const created = await readNote(false, root, createdPath);
              createdRevision = await invoke<string>("save_note", {
                root,
                path: createdPath,
                content: initialEncoded,
                expectedRevision: created.revision,
              });
              primeNoteCache(root, createdPath, {
                content: initialEncoded,
                revision: createdRevision,
              });
              enqueueNoteSync(false, root, createdPath);
            }
            await onLibraryChanged();
            setClipActiveTarget(root, note.path, createdPath);
            setClipSession((prev) =>
              prev
                ? {
                    ...prev,
                    targetPath: createdPath,
                    targetTitle: candidateName,
                    initialRevision: createdRevision,
                    persisted: true,
                  }
                : prev,
            );
            return { path: createdPath, revision: createdRevision };
          } catch (err) {
            const msg = String(err);
            if (msg.includes("已存在") || msg.includes("AlreadyExists")) {
              continue;
            }
            setExportMessage(`生成剪摘笔记失败：${errorText(err)}`);
            return null;
          }
        }
        return null;
      } finally {
        clipMaterializePromiseRef.current = null;
      }
    })();
    clipMaterializePromiseRef.current = task;
    return task;
  }, [note.name, note.folder, note.path, android, root, onLibraryChanged]);

  const handleSaveClipAsFormalNote = useCallback(
    async (encodedContent: string) => {
      const baseTitle = `${note.name} - 成文`;
      for (let i = 0; i <= 50; i++) {
        const candidateName = i === 0 ? baseTitle : `${baseTitle} ${i + 1}`;
        try {
          let createdPath = "";
          if (android) {
            const rel = note.folder
              ? `${note.folder}/${candidateName}.qn`
              : `${candidateName}.qn`;
            await writeAndroidNote(root, rel, encodedContent);
            createdPath = rel;
          } else {
            createdPath = await invoke<string>("create_note", {
              root,
              folder: note.folder,
              name: candidateName,
              format: "qingji",
            });
            const created = await readNote(false, root, createdPath);
            const nextRev = await invoke<string>("save_note", {
              root,
              path: createdPath,
              content: encodedContent,
              expectedRevision: created.revision,
            });
            primeNoteCache(root, createdPath, {
              content: encodedContent,
              revision: nextRev,
            });
            enqueueNoteSync(false, root, createdPath);
          }
          await onLibraryChanged();
          setExportMessage(`已另存为正式笔记「${candidateName}」`);
          return;
        } catch (err) {
          const msg = String(err);
          if (msg.includes("已存在") || msg.includes("AlreadyExists")) {
            continue;
          }
          setExportMessage(`另存为正式笔记失败：${errorText(err)}`);
          return;
        }
      }
    },
    [note.name, note.folder, android, root, onLibraryChanged],
  );

  const handleClearAllClipsFromSource = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    const clipMarkType = editor.schema.marks.clipMark;
    if (!clipMarkType) return;
    const wasEditable = editor.isEditable;
    if (!wasEditable) editor.setEditable(true, false);
    try {
      const tr = editor.state.tr;
      let changed = false;
      editor.state.doc.descendants((node, pos) => {
        if (!node.isText) return;
        if (node.marks.some((m) => m.type === clipMarkType)) {
          tr.removeMark(pos, pos + node.nodeSize, clipMarkType);
          changed = true;
        }
      });
      if (changed) {
        editor.view.dispatch(tr);
      }
      setClipSession((prev) => (prev ? { ...prev, count: 0 } : prev));
    } finally {
      if (!wasEditable) editor.setEditable(false, false);
    }
  }, [editor]);

  const toggleClipComposeMode = useCallback(async () => {
    if (clipSession) {
      await clipPanelRef.current?.flushSave();
      setClipSession(null);
      return;
    }
    if (clipStarting) return;
    setClipStarting(true);
    try {
      setHighlightViewMode("full");
      setUnderlineViewMode("full");
      setTapeViewMode("full");
      setQaCompareOpen(false);
      const baseTitle = `${note.name} - 剪摘`;
      const primaryPath = note.folder
        ? `${note.folder}/${baseTitle}.qn`
        : `${baseTitle}.qn`;
      const rec = getClipLinkRecord(root, note.path);
      const candidates = Array.from(
        new Set(
          [rec.activeTarget, ...rec.targets, primaryPath].filter(
            (p): p is string => Boolean(p),
          ),
        ),
      );
      for (const candidate of candidates) {
        try {
          const existing = await readNote(android, root, candidate);
          setClipActiveTarget(root, note.path, candidate);
          setClipSession({
            sessionId: ++clipSessionSeqRef.current,
            targetPath: candidate,
            targetTitle: clipTitleFromPath(candidate),
            initialRevision: existing.revision,
            initialContent: existing.content,
            count: 0,
            persisted: true,
          });
          return;
        } catch {
          removeClipTarget(root, note.path, candidate);
        }
      }
      // 尚未存在剪摘文件时先以“待剪摘草稿态”打开面板：未选文字/未输入内容直接退出，绝不生成空文件
      setClipSession({
        sessionId: ++clipSessionSeqRef.current,
        targetPath: primaryPath,
        targetTitle: baseTitle,
        initialRevision: "",
        initialContent: encodeDocument({
          type: "doc",
          content: [{ type: "paragraph" }],
        }),
        count: 0,
        persisted: false,
      });
    } finally {
      setClipStarting(false);
    }
  }, [
    clipSession,
    clipStarting,
    note.name,
    note.folder,
    note.path,
    android,
    root,
    clipTitleFromPath,
  ]);

  const applyClipMarkToRange = useCallback(
    (from: number, to: number, remove = false) => {
      if (!editor || editor.isDestroyed || from >= to) return;
      const wasEditable = editor.isEditable;
      if (!wasEditable) {
        editor.setEditable(true, false);
      }
      try {
        const chain = editor.chain().setTextSelection({ from, to });
        if (remove) {
          chain.unsetMark("clipMark");
        } else {
          chain.setMark("clipMark", { clipped: true });
        }
        chain.setTextSelection(to).run();
      } finally {
        if (!wasEditable) {
          editor.setEditable(false, false);
        }
      }
    },
    [editor],
  );

  const rangeIsClipped = useCallback(
    (from: number, to: number): boolean => {
      if (!editor || editor.isDestroyed || from >= to) return false;
      let hasText = false;
      let allClipped = true;
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (!node.isText || !node.text?.trim()) return true;
        hasText = true;
        if (!node.marks.some((m) => m.type.name === "clipMark")) {
          allClipped = false;
          return false;
        }
        return true;
      });
      return hasText && allClipped;
    },
    [editor],
  );

  // 进入剪摘成文模式后，在左侧所有顶层块旁默认显示 9 点图标，方便一键点击选中/二次点击取消
  const refreshClipBlockGrips = useCallback(() => {
    if (
      !clipMode ||
      !editor ||
      editor.isDestroyed ||
      !editorContainerRef.current
    ) {
      setClipBlockGrips([]);
      return;
    }
    const hostEl = editorContainerRef.current;
    const pmEl = hostEl.querySelector(".ProseMirror");
    if (!pmEl) {
      setClipBlockGrips([]);
      return;
    }
    const hostRect = hostEl.getBoundingClientRect();
    const pmRect = pmEl.getBoundingClientRect();
    const gripLeft = Math.round(pmRect.left - hostRect.left - 28);
    const grips: Array<{
      pos: number;
      top: number;
      left: number;
      clipped: boolean;
    }> = [];

    editor.state.doc.forEach((node, offset) => {
      if (
        node.type.name === "paragraph" &&
        node.content.size === 0 &&
        editor.state.doc.childCount > 1
      ) {
        return;
      }
      const dom = editor.view.nodeDOM(offset);
      if (!(dom instanceof HTMLElement)) return;
      let hasClipMark = clippedBlockPositions.has(offset);
      if (!hasClipMark) {
        node.descendants((desc) => {
          if (desc.marks.some((m) => m.type.name === "clipMark")) {
            hasClipMark = true;
            return false;
          }
          return true;
        });
      }
      const rect = dom.getBoundingClientRect();
      grips.push({
        pos: offset,
        top: Math.round(rect.top - hostRect.top + 3),
        left: gripLeft,
        clipped: hasClipMark,
      });
    });

    setClipBlockGrips(grips);
  }, [clipMode, editor, clippedBlockPositions]);

  useEffect(() => {
    if (!clipMode || !editor || editor.isDestroyed) {
      setClipBlockGrips([]);
      setClipSelectionBar(null);
      return;
    }
    const raf = requestAnimationFrame(refreshClipBlockGrips);
    const settleTimer1 = window.setTimeout(refreshClipBlockGrips, 60);
    const settleTimer2 = window.setTimeout(refreshClipBlockGrips, 220);
    const pmEl = editorContainerRef.current?.querySelector(".ProseMirror");
    const ro =
      typeof ResizeObserver !== "undefined" && pmEl
        ? new ResizeObserver(refreshClipBlockGrips)
        : null;
    if (ro && pmEl) ro.observe(pmEl);
    const onResize = () => refreshClipBlockGrips();
    editor.on("update", refreshClipBlockGrips);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer1);
      window.clearTimeout(settleTimer2);
      ro?.disconnect();
      editor.off("update", refreshClipBlockGrips);
      window.removeEventListener("resize", onResize);
    };
  }, [clipMode, editor, refreshClipBlockGrips]);

  const extractSelectionClipNodes = useCallback(
    (from: number, to: number): JSONContent[] => {
      if (!editor || editor.isDestroyed || from >= to) return [];
      const slice = editor.state.doc.slice(from, to);
      const blocks: JSONContent[] = [];
      let inlineAcc: JSONContent[] = [];
      const flushInline = () => {
        if (inlineAcc.length > 0) {
          blocks.push({ type: "paragraph", content: inlineAcc });
          inlineAcc = [];
        }
      };
      slice.content.forEach((child) => {
        if (child.isInline) {
          inlineAcc.push(child.toJSON());
        } else {
          flushInline();
          blocks.push(child.toJSON());
        }
      });
      flushInline();
      return blocks;
    },
    [editor],
  );

  const collectClipNeighborAnchors = useCallback(
    (anchorPos: number): { beforeTexts: string[]; afterTexts: string[] } => {
      if (!editor || editor.isDestroyed) {
        return { beforeTexts: [], afterTexts: [] };
      }
      const beforeTexts: string[] = [];
      const afterTexts: string[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (!node.isTextblock) return true;
        if (pos === anchorPos) return false;
        let clipped = "";
        node.content.forEach((child) => {
          if (
            child.isText &&
            child.marks.some((m) => m.type.name === "clipMark")
          ) {
            clipped += child.text || "";
          }
        });
        const clean = clipped.trim();
        if (clean) {
          if (pos < anchorPos) beforeTexts.push(clean);
          else afterTexts.push(clean);
        }
        return false;
      });
      beforeTexts.reverse();
      return { beforeTexts, afterTexts };
    },
    [editor],
  );

  const performClipOnRange = useCallback(
    (from: number, to: number, action: "clip" | "unclip") => {
      if (!clipMode || !editor || editor.isDestroyed || from >= to) return;
      const $from = editor.state.doc.resolve(from);
      const $to = editor.state.doc.resolve(to);
      const sameTextblock =
        $from.sameParent($to) && $from.parent.isTextblock && $from.depth >= 1;
      const blockPos = sameTextblock ? $from.before($from.depth) : null;

      if (action === "unclip") {
        applyClipMarkToRange(from, to, true);
        if (blockPos !== null) {
          const updatedBlock = editor.state.doc.nodeAt(blockPos);
          const clippedInline: JSONContent[] = [];
          if (updatedBlock) {
            updatedBlock.content.forEach((child) => {
              if (!child.isInline) return;
              if (!child.marks.some((m) => m.type.name === "clipMark")) return;
              const json = child.toJSON();
              if (Array.isArray(json.marks)) {
                json.marks = json.marks.filter(
                  (m: { type?: string }) => m.type !== "clipMark",
                );
                if (json.marks.length === 0) delete json.marks;
              }
              clippedInline.push(json);
            });
          }
          if (clippedInline.length > 0) {
            clipPanelRef.current?.appendNodes(
              [{ type: "paragraph", content: clippedInline }],
              { sourceBlockId: `block:${blockPos}` },
            );
          } else {
            const removed = clipPanelRef.current?.removeBySourceBlockId(
              `block:${blockPos}`,
            );
            if (removed) {
              setClipSession((prev) =>
                prev ? { ...prev, count: Math.max(0, prev.count - 1) } : prev,
              );
            }
          }
          setClippedBlockPositions((prev) => {
            const next = new Set(prev);
            next.delete(blockPos);
            return next;
          });
        }
        return;
      }

      if (sameTextblock && blockPos !== null) {
        applyClipMarkToRange(from, to, false);
        const updatedBlock = editor.state.doc.nodeAt(blockPos);
        const clippedInline: JSONContent[] = [];
        if (updatedBlock) {
          updatedBlock.content.forEach((child) => {
            if (!child.isInline) return;
            const hasClip = child.marks.some(
              (m) => m.type.name === "clipMark",
            );
            if (!hasClip) return;
            const json = child.toJSON();
            if (Array.isArray(json.marks)) {
              json.marks = json.marks.filter(
                (m: { type?: string }) => m.type !== "clipMark",
              );
              if (json.marks.length === 0) delete json.marks;
            }
            clippedInline.push(json);
          });
        }
        const nodes: JSONContent[] =
          clippedInline.length > 0
            ? [{ type: "paragraph", content: clippedInline }]
            : extractSelectionClipNodes(from, to);
        const neighbors = collectClipNeighborAnchors(blockPos);
        clipPanelRef.current?.appendNodes(nodes, {
          sourceBlockId: `block:${blockPos}`,
          beforeTexts: neighbors.beforeTexts,
          afterTexts: neighbors.afterTexts,
        });
      } else {
        const nodes = extractSelectionClipNodes(from, to);
        if (nodes.length === 0) return;
        const neighbors = collectClipNeighborAnchors(from);
        clipPanelRef.current?.appendNodes(nodes, {
          beforeTexts: neighbors.beforeTexts,
          afterTexts: neighbors.afterTexts,
        });
        applyClipMarkToRange(from, to, false);
      }
      setClipSession((prev) =>
        prev ? { ...prev, count: prev.count + 1 } : prev,
      );
    },
    [
      clipMode,
      editor,
      applyClipMarkToRange,
      extractSelectionClipNodes,
      collectClipNeighborAnchors,
    ],
  );

  const handleClipSelectionMouseUp = useCallback(
    (e: React.MouseEvent) => {
      if (!clipMode || !editor || editor.isDestroyed || e.altKey) return;
      requestAnimationFrame(() => {
        if (!editor || editor.isDestroyed) return;
        const { from, to } = editor.state.selection;
        if (from === to) {
          setClipSelectionBar(null);
          return;
        }
        const text = editor.state.doc.textBetween(from, to, "\n").trim();
        if (!text) {
          setClipSelectionBar(null);
          return;
        }
        const alreadyClipped = rangeIsClipped(from, to);
        // 首次划选直接剪摘，二次划选同一段已剪摘文字直接取消剪摘；同时弹出快捷浮条可随时切换
        performClipOnRange(from, to, alreadyClipped ? "unclip" : "clip");
        try {
          if (editorContainerRef.current) {
            const hostRect = editorContainerRef.current.getBoundingClientRect();
            const startCoord = editor.view.coordsAtPos(from);
            const endCoord = editor.view.coordsAtPos(to);
            const top = Math.max(-36, startCoord.top - hostRect.top - 38);
            const midX = (startCoord.left + endCoord.right) / 2 - hostRect.left;
            const left = Math.max(
              0,
              Math.min(Math.max(64, hostRect.width - 68), midX - 30),
            );
            setClipSelectionBar({
              from,
              to,
              top,
              left,
              clipped: !alreadyClipped,
            });
          }
        } catch {
          setClipSelectionBar(null);
        }
      });
    },
    [clipMode, editor, rangeIsClipped, performClipOnRange],
  );

  const toggleClipBlockAtPos = useCallback(
    async (pos: number) => {
      if (!clipMode || !editor || editor.isDestroyed) return;
      const node = editor.state.doc.nodeAt(pos);
      if (!node) return;
      const sourceBlockId = `block:${pos}`;
      let isAlreadyClipped = clippedBlockPositions.has(pos);
      if (!isAlreadyClipped) {
        node.descendants((desc) => {
          if (desc.marks.some((m) => m.type.name === "clipMark")) {
            isAlreadyClipped = true;
            return false;
          }
          return true;
        });
      }

      if (isAlreadyClipped) {
        if (node.isTextblock || node.content.size > 0) {
          applyClipMarkToRange(pos, pos + node.nodeSize, true);
        }
        clipPanelRef.current?.removeBySourceBlockId(sourceBlockId);
        setClippedBlockPositions((prev) => {
          const next = new Set(prev);
          next.delete(pos);
          return next;
        });
        setClipSession((prev) =>
          prev ? { ...prev, count: Math.max(0, prev.count - 1) } : prev,
        );
        return;
      }

      const nodesToAppend: JSONContent[] = [];
      if (node.type.name === "pageCard") {
        const filename = String(node.attrs?.filename || "");
        const title = String(node.attrs?.title || filename || "子页面");
        const subNote = filename
          ? resolveNoteLink(note.folder, filename)
          : null;
        const subPath = subNote?.path || "";
        if (subPath) {
          try {
            const subData = await readNote(android, root, subPath);
            nodesToAppend.push({
              type: "heading",
              attrs: { level: 3 },
              content: [{ type: "text", text: title }],
            });
            if (subPath.endsWith(".qn")) {
              const decoded = decodeDocument(subData.content);
              const subChildren =
                (decoded.doc as JSONContent | undefined)?.content ?? [];
              for (const c of subChildren) {
                if (c) nodesToAppend.push(c);
              }
            } else {
              for (const line of subData.content.split(/\r?\n/)) {
                if (line.trim()) {
                  nodesToAppend.push({
                    type: "paragraph",
                    content: [{ type: "text", text: line }],
                  });
                }
              }
            }
          } catch {
            nodesToAppend.push(node.toJSON());
          }
        } else {
          nodesToAppend.push(node.toJSON());
        }
      } else {
        nodesToAppend.push(node.toJSON());
      }
      if (nodesToAppend.length > 0) {
        const neighbors = collectClipNeighborAnchors(pos);
        clipPanelRef.current?.appendNodes(nodesToAppend, {
          sourceBlockId,
          beforeTexts: neighbors.beforeTexts,
          afterTexts: neighbors.afterTexts,
        });
        if (node.isTextblock || node.content.size > 0) {
          applyClipMarkToRange(pos, pos + node.nodeSize, false);
        }
        setClippedBlockPositions((prev) => new Set(prev).add(pos));
        setClipSession((prev) =>
          prev ? { ...prev, count: prev.count + 1 } : prev,
        );
      }
    },
    [
      clipMode,
      editor,
      clippedBlockPositions,
      note.folder,
      android,
      root,
      applyClipMarkToRange,
    ],
  );

  const handleClearReviewMarks = useCallback(
    (scope: ReviewMarkScope) => {
      if (!editor || editor.isDestroyed) return;
      const cleared = clearReviewMarksInEditor(editor, scope);
      syncReviewSummariesNow();
      if (cleared > 0) {
        setExportMessage(`已清除 ${cleared} 处标记（按 ⌘Z 可立即撤回）`);
      } else {
        setExportMessage("当前笔记没有可清除的对应标记。");
      }
    },
    [editor, syncReviewSummariesNow],
  );

  const locateAndFlashReviewBlock = useCallback(
    (from: number, to?: number) => {
      if (!editor || editor.isDestroyed) return;
      const docSize = editor.state.doc.content.size;
      const clamped = Math.max(0, Math.min(from, docSize));
      const $pos = editor.state.doc.resolve(clamped);
      let expandedQa = false;
      for (let d = $pos.depth; d >= 1; d--) {
        const anc = $pos.node(d);
        if (anc.type.name === "qaBlock" && anc.attrs.collapsed) {
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup($pos.before(d), undefined, {
              ...anc.attrs,
              collapsed: false,
            }),
          );
          expandedQa = true;
          break;
        }
      }

      const run = () => {
        if (editor.isDestroyed) return;
        let domNode: Node | null = null;
        try {
          domNode = editor.view.nodeDOM(clamped);
        } catch {
          domNode = null;
        }
        if (!domNode) {
          try {
            domNode = editor.view.domAtPos(
              Math.min(clamped + 1, editor.state.doc.content.size),
            ).node;
          } catch {
            domNode = null;
          }
        }
        const base =
          domNode instanceof Element
            ? domNode
            : domNode?.parentElement ?? null;
        const block = (base?.closest(
          "p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, tr, .qa-block",
        ) ?? base) as HTMLElement | null;

        if (block && editor.view.dom.contains(block)) {
          block.scrollIntoView({ behavior: "smooth", block: "center" });
          if (reviewBlockFlashRef.current.timer !== null) {
            window.clearTimeout(reviewBlockFlashRef.current.timer);
          }
          if (
            reviewBlockFlashRef.current.el &&
            reviewBlockFlashRef.current.el !== block
          ) {
            reviewBlockFlashRef.current.el.classList.remove(
              "qj-review-block-flash",
            );
          }
          block.classList.remove("qj-review-block-flash");
          void block.offsetWidth;
          block.classList.add("qj-review-block-flash");
          reviewBlockFlashRef.current.el = block;
          reviewBlockFlashRef.current.timer = window.setTimeout(() => {
            block.classList.remove("qj-review-block-flash");
            if (reviewBlockFlashRef.current.el === block) {
              reviewBlockFlashRef.current.el = null;
              reviewBlockFlashRef.current.timer = null;
            }
          }, 5000);
        }

        if (typeof to === "number" && to > clamped) {
          flashUnderlineRange(editor, clamped, to, 5000);
        }
      };

      if (expandedQa) {
        requestAnimationFrame(() => requestAnimationFrame(run));
      } else {
        requestAnimationFrame(run);
      }
    },
    [editor],
  );

  const expandSingleQAAndPin = useCallback(
    (targetPos: number) => {
      if (!editor || editor.isDestroyed) return;
      const tr = editor.state.tr;
      let changed = false;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "qaBlock") {
          const shouldCollapse = pos !== targetPos;
          if (Boolean(node.attrs.collapsed) !== shouldCollapse) {
            tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              collapsed: shouldCollapse,
            });
            changed = true;
          }
          return false;
        }
        return true;
      });
      if (changed) {
        editor.view.dispatch(tr);
      }
      // 等其他题收起布局稳定后再将当前题缓和吸顶（540ms 柔和缓动，用户一碰即交还控制权）
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (editor.isDestroyed) return;
          try {
            const dom = editor.view.nodeDOM(targetPos);
            const el = dom instanceof Element ? dom : dom?.parentElement ?? null;
            scrollElementToTop(el, 16, 540);
          } catch {
            /* ignore stale pos */
          }
        });
      });
    },
    [editor, scrollElementToTop],
  );

  const stepActiveQA = useCallback(
    (fromPos: number, delta: -1 | 1) => {
      if (!editor || editor.isDestroyed) return;
      const positions: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "qaBlock") {
          positions.push(pos);
          return false;
        }
        return true;
      });
      const idx = positions.indexOf(fromPos);
      if (idx < 0) return;
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= positions.length) return;
      expandSingleQAAndPin(positions[nextIdx]);
    },
    [editor, expandSingleQAAndPin],
  );

  expandSingleQARef.current = expandSingleQAAndPin;
  stepActiveQARef.current = stepActiveQA;

  useEffect(() => {
    const host = scrollHostRef.current;
    if (!host || !editor || qaStats.total <= 1) return;

    let overscrollAccum = 0;
    let accumResetTimer: number | null = null;
    let lastSwitchAt = 0;
    let touchStartY: number | null = null;
    let touchStartX: number | null = null;
    let touchStartedReady = false;

    const findActiveExpandedQA = (): { pos: number; el: Element; hasNext: boolean } | null => {
      if (editor.isDestroyed) return null;
      const positions: { pos: number; collapsed: boolean }[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "qaBlock") {
          positions.push({ pos, collapsed: Boolean(node.attrs.collapsed) });
          return false;
        }
        return true;
      });
      const expandedIdx = positions.findIndex((p) => !p.collapsed);
      if (expandedIdx < 0) return null;
      try {
        const dom = editor.view.nodeDOM(positions[expandedIdx].pos);
        const el = dom instanceof Element ? dom : dom?.parentElement ?? null;
        if (!el) return null;
        return {
          pos: positions[expandedIdx].pos,
          el,
          hasNext: expandedIdx < positions.length - 1,
        };
      } catch {
        return null;
      }
    };

    /**
     * 只有当用户把当前问答明显往上滑到页面较上方（底部已滑过视口上方 38% 区域），
     * 或整个文档已滑到最底且当前问答底部已有明显留白时，才允许触发下一题吸顶切换；
     * 正在看题目底部时绝不误触切题。
     */
    const isReadyToSwitchNextQA = (el: Element): boolean => {
      const hostRect = host.getBoundingClientRect();
      const qaRect = el.getBoundingClientRect();
      const viewportH = Math.max(1, hostRect.height);
      const qaBottomRatio = (qaRect.bottom - hostRect.top) / viewportH;
      const pushedHighEnough = qaBottomRatio <= 0.38;
      const atHostBottom =
        host.scrollTop + host.clientHeight >= host.scrollHeight - 4;
      const bottomClearedEnough = qaRect.bottom <= hostRect.bottom - 28;
      return pushedHighEnough || (atHostBottom && bottomClearedEnough);
    };

    const hasActiveSelection = (): boolean => {
      const sel = window.getSelection();
      return Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const now = Date.now();
      if (now - lastSwitchAt < 1100) return;
      if (e.deltaY <= 0 || hasActiveSelection()) {
        overscrollAccum = 0;
        return;
      }
      const active = findActiveExpandedQA();
      if (!active || !active.hasNext || !isReadyToSwitchNextQA(active.el)) {
        overscrollAccum = 0;
        return;
      }
      overscrollAccum += e.deltaY;
      if (accumResetTimer !== null) window.clearTimeout(accumResetTimer);
      accumResetTimer = window.setTimeout(() => {
        overscrollAccum = 0;
      }, 320);
      if (overscrollAccum >= 420) {
        overscrollAccum = 0;
        lastSwitchAt = now;
        stepActiveQARef.current(active.pos, 1);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const active = findActiveExpandedQA();
      if (active && active.hasNext && isReadyToSwitchNextQA(active.el)) {
        touchStartY = e.touches[0].clientY;
        touchStartX = e.touches[0].clientX;
        touchStartedReady = true;
      } else {
        touchStartY = null;
        touchStartX = null;
        touchStartedReady = false;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (
        !touchStartedReady ||
        touchStartY === null ||
        touchStartX === null ||
        e.changedTouches.length !== 1
      ) {
        touchStartY = null;
        touchStartX = null;
        touchStartedReady = false;
        return;
      }
      const dy = touchStartY - e.changedTouches[0].clientY;
      const dx = Math.abs(touchStartX - e.changedTouches[0].clientX);
      touchStartY = null;
      touchStartX = null;
      touchStartedReady = false;
      const now = Date.now();
      if (
        dy >= 135 &&
        dy > dx * 1.5 &&
        !hasActiveSelection() &&
        now - lastSwitchAt >= 1100
      ) {
        const active = findActiveExpandedQA();
        if (active && active.hasNext && isReadyToSwitchNextQA(active.el)) {
          lastSwitchAt = now;
          stepActiveQARef.current(active.pos, 1);
        }
      }
    };

    host.addEventListener("wheel", onWheel, { passive: true });
    host.addEventListener("touchstart", onTouchStart, { passive: true });
    host.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      if (accumResetTimer !== null) window.clearTimeout(accumResetTimer);
      host.removeEventListener("wheel", onWheel);
      host.removeEventListener("touchstart", onTouchStart);
      host.removeEventListener("touchend", onTouchEnd);
    };
  }, [editor, qaStats.total]);

  const qaCompareItems = useMemo<QACompareItem[]>(() => {
    if (!qaCompareOpen || !editor || editor.isDestroyed) return [];
    const list: QACompareItem[] = [];
    let ord = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "qaBlock") {
        ord += 1;
        const json = node.toJSON() as JSONContent;
        list.push({
          pos,
          ordinal: ord,
          question: String(node.attrs.question || ""),
          answerBlocks: Array.isArray(json.content)
            ? json.content
            : [{ type: "paragraph" }],
        });
        return false;
      }
      return true;
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qaCompareOpen, editor, qaStats.total, qaCompareVersion]);

  const handleUpdateQACompareAnswer = useCallback(
    (targetPos: number, nextBlocks: JSONContent[]) => {
      if (!editor || editor.isDestroyed || readOnly) return;
      const existing = editor.state.doc.nodeAt(targetPos);
      if (!existing || existing.type.name !== "qaBlock") return;
      try {
        const replacement = editor.state.schema.nodeFromJSON({
          type: "qaBlock",
          attrs: existing.attrs,
          content:
            nextBlocks.length > 0 ? nextBlocks : [{ type: "paragraph" }],
        });
        const tr = editor.state.tr.replaceWith(
          targetPos,
          targetPos + existing.nodeSize,
          replacement,
        );
        editor.view.dispatch(tr);
        setQaCompareVersion((v) => v + 1);
      } catch {
        /* ignore malformed content */
      }
    },
    [editor, readOnly],
  );

  const handleUpdateQACompareQuestion = useCallback(
    (targetPos: number, nextQuestion: string) => {
      if (!editor || editor.isDestroyed || readOnly) return;
      const existing = editor.state.doc.nodeAt(targetPos);
      if (!existing || existing.type.name !== "qaBlock") return;
      if (String(existing.attrs.question || "") === nextQuestion) return;
      const tr = editor.state.tr.setNodeMarkup(targetPos, undefined, {
        ...existing.attrs,
        question: nextQuestion,
      });
      editor.view.dispatch(tr);
      setQaCompareVersion((v) => v + 1);
    },
    [editor, readOnly],
  );

  const handleContentWidthChange = (width: ContentWidth) => {
    setContentWidth(width);
    saveContentWidth(width);
  };
  const handleDocumentColorChange = (color: string) => {
    setDocumentColor(color);
    if (!documentRef.current || !editor) return;
    documentRef.current = {
      ...documentRef.current,
      style: {
        ...documentRef.current.style,
        textColor: color,
      },
    };
    const value = encodeDocument(editor.getJSON(), documentRef.current);
    snapshotRef.current?.cancel();
    queue(value);
  };
  const toggleEditLock = () => {
    if (!editor || readOnly || unsupportedRef.current || reloadingRef.current)
      return;
    const next = !editLocked;
    editLockedRef.current = next;
    setEditLocked(next);
    if (next) {
      setFormatOpen(false);
      setInsertMenu(false);
      setFormulaOpen(false);
    }
    editor.setEditable(
      !next &&
        !readOnly &&
        !unsupportedRef.current &&
        (note.format === "qingji" || (!source && markdownSafeRef.current)),
      false,
    );
  };
  const openFormula = () => {
    if (!editor) return;
    const { from, to, empty } = editor.state.selection;
    const selectedText = empty
      ? ""
      : editor.state.doc.textBetween(from, to, " ");
    setFormulaEditPos(null);
    setFormulaLatex(selectedText);
    setFormulaOpen(true);
  };
  const applyFormula = () => {
    if (!editor || !formulaLatex.trim()) return;
    const latex = formulaLatex.trim();
    if (formulaEditPos !== null) {
      const node = editor.state.doc.nodeAt(formulaEditPos);
      if (
        node &&
        (node.type.name === "mathFormula" || node.type.name === "mathBlock")
      ) {
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(formulaEditPos, undefined, {
            ...node.attrs,
            latex,
          }),
        );
      }
    } else {
      editor
        .chain()
        .focus()
        .insertContent({ type: "mathFormula", attrs: { latex } })
        .run();
    }
    setFormulaOpen(false);
    setFormulaEditPos(null);
    setFormulaLatex("");
  };
  const applyLink = () => {
    if (!editor) return;
    const value = linkValue.trim();
    if (!isExternalLink(value) && !resolveNoteLink(note.folder, value)) {
      setLinkError("请输入网页地址，或选择笔记库里的一个笔记文件。");
      return;
    }
    const href = isExternalLink(value)
      ? new URL(value).href
      : value.replace(/[\s()<>]/g, (c) =>
          encodeURIComponent(c).replace(
            /[()]/g,
            (v) => `%${v.charCodeAt(0).toString(16).toUpperCase()}`,
          ),
        );
    if (
      !editor.chain().focus().extendMarkRange("link").setLink({ href }).run()
    ) {
      setLinkError("无法设置此链接，请检查地址。");
      return;
    }
    setLinkDialog(false);
  };
  const insertImages = async () => {
    if (!editor) return;
    try {
      const selected = await open({
        multiple: true,
        filters: [
          { name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp"] },
        ],
      });
      const files = Array.isArray(selected)
        ? selected
        : selected
          ? [selected]
          : [];
      if (!files.length) return;
      if (files.length > 4) {
        setExportMessage("每组最多选择 4 张图片。");
        return;
      }
      await importImages(files, true);
    } catch (e) {
      setExportMessage(errorText(e));
    }
  };
  const createPages = async () => {
    if (!editor || fileOperationRef.current) return;
    if (
      status !== "已保存" ||
      snapshotRef.current?.hasPending() ||
      saving.current ||
      latest.current !== saved.current
    ) {
      setExportMessage("请先等待当前笔记保存完成，再创建页面。");
      return;
    }
    const pages = pageItems
      .map((item) => ({ name: item.name.trim(), preview: item.preview.trim() }))
      .filter((item) => item.name);
    if (!pages.length || pages.length !== pageItems.length) {
      setExportMessage("请填写每个页面的名称。");
      return;
    }
    fileOperationRef.current = true;
    setCreatingPages(true);
    setSaveState("正在保存");
    editor.setEditable(false, false);
    const cards = [];
    let problem = "";
    for (const { name, preview } of pages) {
      try {
        const created = await invoke<string>("create_note", {
          root,
          folder: note.folder,
          name,
          format: "qingji",
        });
        const filename = created.split("/").pop() || created;
        cards.push({
          type: "pageCard",
          attrs: { title: name, filename, preview },
        });
      } catch (e) {
        problem = errorText(e);
        break;
      }
    }
    fileOperationRef.current = false;
    editor.setEditable(!readOnly && !unsupportedRef.current, false);
    if (cards.length) {
      const inserted = insertAfterCurrentBlock(editor, {
        type: "pageGrid",
        attrs: { columns: pageColumns },
        content: cards,
      });
      if (!inserted) {
        setSaveState(
          latest.current === saved.current &&
            !saving.current &&
            !snapshotRef.current?.hasPending()
            ? "已保存"
            : "等待保存",
        );
        problem = "页面文件已创建，但无法在此位置插入卡片。";
      }
    } else
      setSaveState(
        latest.current === saved.current &&
          !saving.current &&
          !snapshotRef.current?.hasPending()
          ? "已保存"
          : "等待保存",
      );
    if (cards.length) await onLibraryChanged();
    setCreatingPages(false);
    setPageDialog(false);
    setPageItems([{ name: "", preview: "" }]);
    if (problem) setExportMessage(`部分页面未创建：${problem}`);
  };
  const exportMarkdown = async () => {
    if (!editor) return;
    if (
      snapshotRef.current?.hasPending() ||
      saving.current ||
      latest.current !== saved.current ||
      status !== "已保存"
    ) {
      setConfirmExport(false);
      setExportMessage("请先等待笔记保存完成，再导出。");
      return;
    }
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    setReloading(true);
    setSaveState("正在导出");
    editor.setEditable(false, false);
    try {
      const target = await invoke<string>("export_markdown", {
        root,
        path: note.path,
        content: editor.getMarkdown(),
      });
      setExportMessage(`已导出到 ${target}`);
      setConfirmExport(false);
    } catch (e) {
      setExportMessage(errorText(e));
      setConfirmExport(false);
    } finally {
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("已保存");
      editor.setEditable(!readOnly && !unsupportedRef.current, false);
    }
  };
  const reloadAfterConfirmation = async () => {
    if (reloadingRef.current || saving.current || fileOperationRef.current)
      return;
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    reloadingRef.current = true;
    setReloading(true);
    clearTimeout(timer.current);
    setInsertMenu(false);
    setLinkDialog(false);
    setPageDialog(false);
    setImageDialog(false);
    editor?.setEditable(false, false);
    const succeeded = await onReload();
    if (!succeeded) {
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("保存失败");
      editor?.setEditable(
        !readOnly &&
          !unsupportedRef.current &&
          (note.format === "qingji" || (!source && markdownSafeRef.current)),
        false,
      );
    }
  };
  const reloadExternal = async () => {
    if (
      reloadingRef.current ||
      saving.current ||
      snapshotRef.current?.hasPending() ||
      latest.current !== saved.current ||
      statusRef.current !== "已保存"
    )
      return;
    reloadingRef.current = true;
    setReloading(true);
    setSaveState("正在保存");
    editor?.setEditable(false, false);
    const succeeded = await onReload();
    if (!succeeded) {
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("已保存");
      editor?.setEditable(
        !readOnly &&
          !unsupportedRef.current &&
          (note.format === "qingji" || (!source && markdownSafeRef.current)),
        false,
      );
    }
  };
  const moveToTrash = async () => {
    if (
      reloadingRef.current ||
      saving.current ||
      snapshotRef.current?.hasPending() ||
      latest.current !== saved.current ||
      status !== "已保存"
    )
      return;
    reloadingRef.current = true;
    setReloading(true);
    setSaveState("正在保存");
    clearTimeout(timer.current);
    editor?.setEditable(false, false);
    try {
      const trashedAssets = await invoke<string[]>("trash_note", {
        root,
        path: note.path,
        expectedRevision: revision.current,
      });
      recordDeletedNotes(
        root,
        Array.isArray(trashedAssets)
          ? [note.path, ...trashedAssets]
          : [note.path],
      );
      onDeleted();
    } catch (e) {
      setExportMessage(errorText(e));
      setConfirmTrash(false);
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("已保存");
      editor?.setEditable(
        !readOnly &&
          !unsupportedRef.current &&
          (note.format === "qingji" || (!source && markdownSafeRef.current)),
        false,
      );
    }
  };
  const saveAsCopy = async () => {
    // 保存失败时这就是唯一的逃生出口：只读、磁盘满、库被锁都必须能点，
    // 所以这里只挡「正在重载 / 正在写另一个文件」，不再要求「必须先保存成功」。
    if (reloadingRef.current || fileOperationRef.current) return;
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    // 内容与已落盘一致时没有可救的东西；保存失败态下 latest≠saved，照常放行
    if (latest.current === saved.current && statusRef.current !== "保存失败")
      return;
    reloadingRef.current = true;
    setReloading(true);
    clearTimeout(timer.current);
    setSaveState("正在保存");
    editor?.setEditable(false, false);
    try {
      let copy: Data & { path: string };
      if (android) {
        // Android SAF 插件没有 save_copy：换一个不冲突的新路径直接写入
        const copyPath = buildConflictPath(note.path);
        const res = await writeAndroidNote(root, copyPath, latest.current);
        copy = {
          path: copyPath,
          content: latest.current,
          revision: res.revision,
        };
      } else {
        copy = await invoke<Data & { path: string }>("save_copy", {
          root,
          path: note.path,
          content: latest.current,
        });
      }
      onSavedCopy(copy);
    } catch (e) {
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("保存失败");
      setError(`保存副本失败：${errorText(e)}`);
      // 副本也写不进去（磁盘满 / 库被锁）时，内容只剩内存里这一份，
      // 必须落一份本地草稿，否则关掉窗口就彻底丢了。
      saveNoteDraft(root, note.path, latest.current, revision.current);
      editor?.setEditable(
        !readOnly &&
          !unsupportedRef.current &&
          (note.format === "qingji" || (!source && markdownSafeRef.current)),
        false,
      );
    }
  };
  /**
   * 最后一道出口：保存与另存为副本都失败（磁盘满、库被锁）时，
   * 至少让用户把全文复制走。剪贴板不依赖磁盘，永远可用。
   */
  const copyContentToClipboard = async () => {
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    const text =
      editor?.getMarkdown() || editor?.getText() || latest.current;
    try {
      await navigator.clipboard.writeText(text);
      setExportMessage("已把全文复制到剪贴板，可粘贴到任意编辑器保存。");
    } catch (e) {
      setError(`复制失败：${errorText(e)}`);
    }
  };
  /**
   * 最后一道落盘出路：连同目录副本都写不进去（磁盘满 / 库被锁）时，
   * 允许把内容存到笔记库以外的位置。库外文件没有 vault_meta，
   * 所以 .qn 会写成明文，UI 上必须说清楚。
   */
  const saveOutsideLibrary = async () => {
    if (android || reloadingRef.current || fileOperationRef.current) return;
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    const ext = note.path.toLowerCase().endsWith(".md") ? "md" : "qn";
    const baseName = note.name || "未命名笔记";
    try {
      const target = await saveDialog({
        defaultPath: `${baseName}.${ext}`,
        filters: [
          ext === "md"
            ? { name: "Markdown", extensions: ["md"] }
            : { name: "QNote 笔记", extensions: ["qn"] },
        ],
      });
      if (!target) return;
      const copy = await invoke<Data & { path: string }>("save_note_outside", {
        target,
        content: latest.current,
      });
      setExportMessage(
        `已另存到库外：${copy.path}${ext === "qn" ? "（库外副本未加密）" : ""}`,
      );
    } catch (e) {
      setError(`另存到库外失败：${errorText(e)}`);
    }
  };
  const renameCurrentNote = async (explicitName?: string) => {
    const targetName = (explicitName ?? renameName).trim();
    if (reloadingRef.current || !targetName) return;
    if (targetName === note.name) {
      setRenameDialog(false);
      setInlineTitle(note.name);
      return;
    }
    // Auto-save pending edits first so renaming a newly created or just-edited note always works
    if (
      snapshotRef.current?.hasPending() ||
      latest.current !== saved.current ||
      statusRef.current !== "已保存"
    ) {
      await save();
    }
    if (saving.current || statusRef.current !== "已保存") {
      setExportMessage("请等待保存完成后再重命名。");
      setInlineTitle(note.name);
      return;
    }
    reloadingRef.current = true;
    setReloading(true);
    setSaveState("正在保存");
    clearTimeout(timer.current);
    editor?.setEditable(false, false);
    try {
      const path = await invoke<string>("rename_note", {
        root,
        path: note.path,
        name: targetName,
        expectedRevision: revision.current,
      });
      onRenamed({ path, content: latest.current, revision: revision.current });
    } catch (e) {
      setExportMessage(errorText(e));
      setRenameDialog(false);
      setInlineTitle(note.name);
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("已保存");
      editor?.setEditable(
        !readOnly &&
          !unsupportedRef.current &&
          (note.format === "qingji" || (!source && markdownSafeRef.current)),
        false,
      );
    }
  };
  const duplicateCurrentNote = async () => {
    if (reloadingRef.current || fileOperationRef.current || readOnly) return;
    if (
      snapshotRef.current?.hasPending() ||
      latest.current !== saved.current ||
      statusRef.current !== "已保存"
    ) {
      await save();
    }
    if (saving.current) return;
    fileOperationRef.current = true;
    try {
      const content =
        note.format === "qingji" && editor
          ? encodeDocument(editor.getJSON(), documentRef.current)
          : latest.current;
      const copy = await invoke<Data & { path: string }>("save_copy", {
        root,
        path: note.path,
        content,
      });
      onSavedCopy(copy);
    } catch (e) {
      setExportMessage(`创建副本失败：${errorText(e)}`);
    } finally {
      fileOperationRef.current = false;
    }
  };
  const isPresentation = presentationMode ?? previewMode;
  const setPresentation = (next: boolean) => {
    if (onTogglePresentationMode) {
      onTogglePresentationMode(next);
    } else {
      setPreviewMode(next);
    }
  };
  useEffect(() => {
    if (!editor) return;
    const allowEdit =
      !readOnly &&
      !isPresentation &&
      !editLocked &&
      !viewFilterLocked &&
      !reloading &&
      !unsupported &&
      (note.format === "qingji" || (!source && markdownSafe));
    editor.setEditable(allowEdit, false);
  }, [editor, readOnly, isPresentation, editLocked, viewFilterLocked, reloading, unsupported, note.format, source, markdownSafe]);
  const canVisualEdit =
    !readOnly &&
    !isPresentation &&
    !editLocked &&
    !viewFilterLocked &&
    !reloading &&
    !imageImporting &&
    !creatingPages &&
    !unsupported &&
    Boolean(editor) &&
    (note.format === "qingji" || (!source && markdownSafe));

  // 锁定阅读时仍允许划词标记高亮 / 划线 / 记忆胶带（只改标记，不改正文）
  const highlightWhileLocked =
    editLocked &&
    !readOnly &&
    !isPresentation &&
    !reloading &&
    !imageImporting &&
    !creatingPages &&
    !unsupported &&
    Boolean(editor) &&
    note.format === "qingji" &&
    !source;

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const storage = editor.storage as {
      qaBlock?: { allowHighlightOnly?: boolean };
    };
    const prev = Boolean(storage.qaBlock?.allowHighlightOnly);
    storage.qaBlock = { ...(storage.qaBlock || {}), allowHighlightOnly: highlightWhileLocked };
    if (prev !== highlightWhileLocked) {
      editor.view.dispatch(editor.state.tr);
    }
  }, [editor, highlightWhileLocked]);

  // 在编辑器右键菜单中挂载选区标注（胶带 / 高亮 / 下划线）与 现代风格「合并块 / 拆开块」入口
  const [annotationMode, setAnnotationMode] = useAnnotationMode();
  const [annotations, setAnnotations] = useState<
    Record<string, NoteAnnotation>
  >(() =>
    documentRef.current?.annotations &&
    typeof documentRef.current.annotations === "object"
      ? { ...documentRef.current.annotations }
      : {},
  );
  const [annotationAnchors, setAnnotationAnchors] = useState<
    OrderedAnnotationAnchor[]
  >([]);
  const [annotationsOpen, setAnnotationsOpen] = useState(false);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(
    null,
  );
  const [hoveredAnnotationId, setHoveredAnnotationId] = useState<string | null>(
    null,
  );
  const [autoFocusAnnotationId, setAutoFocusAnnotationId] = useState<
    string | null
  >(null);
  const [flashAnnotation, setFlashAnnotation] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  const [compactAnnoHover, setCompactAnnoHover] = useState<{
    id: string;
    index: number;
    text: string;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    const rawMap =
      documentRef.current?.annotations &&
      typeof documentRef.current.annotations === "object"
        ? { ...documentRef.current.annotations }
        : {};
    setAnnotations(rawMap);
    setActiveAnnotationId(null);
    setHoveredAnnotationId(null);
    setAutoFocusAnnotationId(null);
    setCompactAnnoHover(null);
  }, [note.path]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || note.format !== "qingji") {
      setAnnotationAnchors([]);
      return;
    }
    const storage = (
      editor.storage as unknown as Record<
        string,
        { annotations?: Record<string, NoteAnnotation> }
      >
    ).blockAnnotation;
    if (storage) {
      storage.annotations = annotations;
    }
    const refreshAnchors = () => {
      if (editor.isDestroyed) return;
      const latestMap = storage?.annotations ?? annotations;
      setAnnotationAnchors(
        collectOrderedAnnotationAnchors(editor.state.doc, latestMap),
      );
    };
    refreshAnchors();
    // 通知 ProseMirror 装饰器按最新 createdAt 顺序与颜色重绘 ①②③ 角标
    editor.view.dispatch(
      editor.state.tr.setMeta("annotationMetaUpdated", true),
    );
    editor.on("update", refreshAnchors);
    return () => {
      editor.off("update", refreshAnchors);
    };
  }, [annotations, editor, note.format]);

  useEffect(() => {
    if (
      !mobileMode &&
      annotationMode === "standard" &&
      annotationAnchors.length > 0
    ) {
      setAnnotationsOpen(true);
    }
  }, [annotationMode, annotationAnchors.length, mobileMode]);

  const persistAnnotations = useCallback(
    (nextMap: Record<string, NoteAnnotation>) => {
      setAnnotations(nextMap);
      if (documentRef.current) {
        documentRef.current = {
          ...documentRef.current,
          annotations:
            Object.keys(nextMap).length > 0 ? nextMap : undefined,
        };
      }
      if (editor && !editor.isDestroyed && note.format === "qingji") {
        queueRef.current(
          encodeDocument(editor.getJSON(), documentRef.current),
        );
      }
    },
    [editor, note.format],
  );

  const handleAddInlineAnnotation = useCallback(() => {
    if (!editor || editor.isDestroyed || note.format !== "qingji") return;
    const { from, to } = editor.state.selection;
    if (to <= from) return;
    const quote = editor.state.doc.textBetween(from, to, " ").trim().slice(0, 60);
    const id = createAnnotationId();
    const now = Date.now();
    const color = pickNextAnnotationColor(annotationAnchors.length);
    editor.chain().focus().setAnnotation(id, color).run();
    const nextMap: Record<string, NoteAnnotation> = {
      ...annotations,
      [id]: {
        id,
        text: "",
        quote,
        targetKind: "inline",
        color,
        createdAt: now,
        updatedAt: now,
      },
    };
    persistAnnotations(nextMap);
    setAnnotationsOpen(true);
    setActiveAnnotationId(id);
    setAutoFocusAnnotationId(id);
  }, [annotationAnchors.length, annotations, editor, note.format, persistAnnotations]);

  const handleAddBlockAnnotation = useCallback(
    (pos: number) => {
      if (!editor || editor.isDestroyed || note.format !== "qingji") return;
      const targetNode = editor.state.doc.nodeAt(pos);
      if (!targetNode) return;
      const existingId =
        typeof targetNode.attrs?.annotationId === "string"
          ? targetNode.attrs.annotationId.trim()
          : "";
      if (existingId) {
        setAnnotationsOpen(true);
        setActiveAnnotationId(existingId);
        setAutoFocusAnnotationId(existingId);
        return;
      }
      const isImage =
        targetNode.type.name === "image" ||
        targetNode.type.name === "imageGrid";
      const quote = isImage
        ? String(targetNode.attrs?.alt || "").trim() || "图片"
        : targetNode.textContent.trim().slice(0, 60);
      const id = createAnnotationId();
      const now = Date.now();
      const color = pickNextAnnotationColor(annotationAnchors.length);
      const applied = editor.commands.setBlockAnnotation(pos, id, color);
      if (!applied) return;
      const nextMap: Record<string, NoteAnnotation> = {
        ...annotations,
        [id]: {
          id,
          text: "",
          quote,
          targetKind: isImage ? "image" : "block",
          color,
          createdAt: now,
          updatedAt: now,
        },
      };
      persistAnnotations(nextMap);
      setAnnotationsOpen(true);
      setActiveAnnotationId(id);
      setAutoFocusAnnotationId(id);
    },
    [annotationAnchors.length, annotations, editor, note.format, persistAnnotations],
  );

  const handleUpdateAnnotationText = useCallback(
    (id: string, text: string) => {
      const now = Date.now();
      const existing = annotations[id];
      const nextMap: Record<string, NoteAnnotation> = {
        ...annotations,
        [id]: {
          id,
          text,
          quote: existing?.quote,
          images: existing?.images,
          targetKind: existing?.targetKind ?? "inline",
          color: existing?.color ?? "crimson",
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        },
      };
      persistAnnotations(nextMap);
    },
    [annotations, persistAnnotations],
  );

  const handleChangeAnnotationColor = useCallback(
    (id: string, color: AnnotationColor) => {
      if (editor && !editor.isDestroyed) {
        editor.commands.updateAnnotationColor(id, color);
      }
      const now = Date.now();
      const existing = annotations[id];
      const nextMap: Record<string, NoteAnnotation> = {
        ...annotations,
        [id]: {
          id,
          text: existing?.text ?? "",
          quote: existing?.quote,
          images: existing?.images,
          targetKind: existing?.targetKind ?? "inline",
          color,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        },
      };
      persistAnnotations(nextMap);
    },
    [annotations, editor, persistAnnotations],
  );

  const handlePickAnnotationImages = useCallback(
    async (id: string) => {
      if (!canVisualEdit || note.format !== "qingji") return;
      try {
        const selected = await open({
          multiple: true,
          filters: [
            { name: "图片", extensions: ["png", "jpg", "jpeg", "gif", "webp"] },
          ],
        });
        const files = Array.isArray(selected)
          ? selected
          : selected
            ? [selected]
            : [];
        if (files.length === 0) return;
        const imported: string[] = [];
        for (const sourceFile of files) {
          try {
            const rel = await invoke<string>("import_image", {
              root,
              path: note.path,
              source: sourceFile,
            });
            imported.push(encodeAssetPath(rel));
          } catch (err) {
            setExportMessage(`备注插入图片失败：${errorText(err)}`);
            break;
          }
        }
        if (imported.length === 0) return;
        const now = Date.now();
        const existing = annotations[id];
        const prevImages = Array.isArray(existing?.images) ? existing.images : [];
        const nextMap: Record<string, NoteAnnotation> = {
          ...annotations,
          [id]: {
            id,
            text: existing?.text ?? "",
            quote: existing?.quote,
            images: [...prevImages, ...imported],
            targetKind: existing?.targetKind ?? "inline",
            color: existing?.color ?? "crimson",
            createdAt: existing?.createdAt ?? now,
            updatedAt: now,
          },
        };
        persistAnnotations(nextMap);
      } catch (err) {
        setExportMessage(errorText(err));
      }
    },
    [annotations, canVisualEdit, note.format, note.path, persistAnnotations, root],
  );

  const handleAppendAnnotationImages = useCallback(
    (id: string, newImages: string[]) => {
      if (newImages.length === 0) return;
      const now = Date.now();
      const existing = annotations[id];
      const prevImages = Array.isArray(existing?.images) ? existing.images : [];
      const nextMap: Record<string, NoteAnnotation> = {
        ...annotations,
        [id]: {
          id,
          text: existing?.text ?? "",
          quote: existing?.quote,
          images: [...prevImages, ...newImages],
          targetKind: existing?.targetKind ?? "inline",
          color: existing?.color ?? "crimson",
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        },
      };
      persistAnnotations(nextMap);
    },
    [annotations, persistAnnotations],
  );

  const handleRemoveAnnotationImage = useCallback(
    (id: string, index: number) => {
      const existing = annotations[id];
      if (!existing || !Array.isArray(existing.images)) return;
      const nextImages = existing.images.filter((_, i) => i !== index);
      const nextMap: Record<string, NoteAnnotation> = {
        ...annotations,
        [id]: {
          ...existing,
          images: nextImages.length > 0 ? nextImages : undefined,
          updatedAt: Date.now(),
        },
      };
      persistAnnotations(nextMap);
    },
    [annotations, persistAnnotations],
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      if (editor && !editor.isDestroyed) {
        editor.commands.unsetAnnotationById(id);
      }
      const nextMap = { ...annotations };
      delete nextMap[id];
      persistAnnotations(nextMap);
      setActiveAnnotationId((cur) => (cur === id ? null : cur));
      setHoveredAnnotationId((cur) => (cur === id ? null : cur));
      setAutoFocusAnnotationId((cur) => (cur === id ? null : cur));
      setCompactAnnoHover((cur) => (cur?.id === id ? null : cur));
    },
    [annotations, editor, persistAnnotations],
  );

  const annoTargetFlashTimerRef = useRef<number | null>(null);
  const flashTargetInEditor = useCallback((id: string) => {
    const host = scrollHostRef.current;
    if (!host) return;
    if (annoTargetFlashTimerRef.current !== null) {
      window.clearTimeout(annoTargetFlashTimerRef.current);
      annoTargetFlashTimerRef.current = null;
    }
    host
      .querySelectorAll(".qj-anno-flash-overlay-layer")
      .forEach((n) => n.remove());
    const selector = `[data-annotation-id="${id}"], [data-block-annotation-id="${id}"]`;
    requestAnimationFrame(() => {
      const liveHost = scrollHostRef.current;
      if (!liveHost) return;
      liveHost
        .querySelectorAll(".qj-anno-flash-overlay-layer")
        .forEach((n) => n.remove());
      const targets = liveHost.querySelectorAll<HTMLElement>(selector);
      if (targets.length === 0) return;
      const hostRect = liveHost.getBoundingClientRect();
      const layer = document.createElement("div");
      layer.className = "qj-anno-flash-overlay-layer";
      layer.setAttribute("aria-hidden", "true");
      let rectCount = 0;
      targets.forEach((el) => {
        const rgb =
          window
            .getComputedStyle(el)
            .getPropertyValue("--qj-anno-rgb")
            .trim() || "220, 76, 76";
        const rects = el.getClientRects();
        for (const r of Array.from(rects)) {
          if (r.width <= 0 || r.height <= 0) continue;
          const box = document.createElement("div");
          box.className = "qj-anno-flash-rect";
          box.style.top = `${r.top - hostRect.top + liveHost.scrollTop}px`;
          box.style.left = `${r.left - hostRect.left + liveHost.scrollLeft}px`;
          box.style.width = `${r.width}px`;
          box.style.height = `${r.height}px`;
          box.style.setProperty("--qj-anno-rgb", rgb);
          layer.appendChild(box);
          rectCount++;
        }
      });
      if (rectCount === 0) return;
      liveHost.appendChild(layer);
      annoTargetFlashTimerRef.current = window.setTimeout(() => {
        layer.remove();
        annoTargetFlashTimerRef.current = null;
      }, 1450);
    });
  }, []);

  const handleSelectAnnotation = useCallback(
    (id: string) => {
      setActiveAnnotationId(id);
      setAutoFocusAnnotationId(null);
      const host = scrollHostRef.current;
      if (!host) return;
      const target =
        host.querySelector<HTMLElement>(`[data-block-annotation-id="${id}"]`) ||
        host.querySelector<HTMLElement>(`[data-annotation-id="${id}"]`);
      if (target) {
        target.scrollIntoView?.({ behavior: "smooth", block: "center" });
      }
      flashTargetInEditor(id);
    },
    [flashTargetInEditor],
  );

  useEffect(() => {
    const dom = editor?.view?.dom;
    if (!(dom instanceof HTMLElement) || note.format !== "qingji") return;
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const sup = target.closest<HTMLElement>("[data-annotation-sup]");
      const markEl = target.closest<HTMLElement>(
        "[data-annotation-id], [data-block-annotation-id]",
      );
      const id =
        sup?.getAttribute("data-annotation-sup") ||
        markEl?.getAttribute("data-annotation-id") ||
        markEl?.getAttribute("data-block-annotation-id") ||
        "";
      if (!id) return;
      if (sup) {
        e.preventDefault();
        e.stopPropagation();
      }
      setCompactAnnoHover(null);
      setAnnotationsOpen(true);
      setActiveAnnotationId(id);
      setFlashAnnotation((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
      flashTargetInEditor(id);
      requestAnimationFrame(() => {
        const card = scrollHostRef.current?.querySelector<HTMLElement>(
          `[data-annotation-card-id="${id}"]`,
        );
        card?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
      });
    };
    const onMouseOver = (e: MouseEvent) => {
      if (annotationAnchors.length === 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const sup = target.closest<HTMLElement>("[data-annotation-sup]");
      const markEl =
        sup ||
        target.closest<HTMLElement>(
          "[data-annotation-id], [data-block-annotation-id]",
        );
      const id =
        sup?.getAttribute("data-annotation-sup") ||
        markEl?.getAttribute("data-annotation-id") ||
        markEl?.getAttribute("data-block-annotation-id") ||
        "";
      if (!id) return;
      setHoveredAnnotationId(id);
      if (sup && annotationMode === "compact" && !annotationsOpen && !mobileMode) {
        const rect = sup.getBoundingClientRect();
        const anchor = annotationAnchors.find((a) => a.id === id);
        const body = annotations[id]?.text?.trim() || "（点击编辑备注）";
        setCompactAnnoHover({
          id,
          index: anchor?.index ?? 1,
          text: body,
          top: Math.max(12, rect.top - 10),
          left: Math.min(window.innerWidth - 260, Math.max(16, rect.left)),
        });
      }
    };
    const onMouseOut = (e: MouseEvent) => {
      if (annotationAnchors.length === 0) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const fromEl = target.closest<HTMLElement>(
        "[data-annotation-sup], [data-annotation-id], [data-block-annotation-id]",
      );
      if (!fromEl) return;
      const fromId =
        fromEl.getAttribute("data-annotation-sup") ||
        fromEl.getAttribute("data-annotation-id") ||
        fromEl.getAttribute("data-block-annotation-id") ||
        "";
      const related = e.relatedTarget as HTMLElement | null;
      const toEl = related?.closest<HTMLElement>(
        "[data-annotation-sup], [data-annotation-id], [data-block-annotation-id]",
      );
      const toId =
        toEl?.getAttribute("data-annotation-sup") ||
        toEl?.getAttribute("data-annotation-id") ||
        toEl?.getAttribute("data-block-annotation-id") ||
        "";
      if (fromId && toId === fromId) return;
      setHoveredAnnotationId(null);
      setCompactAnnoHover(null);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("[data-annotation-sup]")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    dom.addEventListener("mousedown", onMouseDown);
    dom.addEventListener("click", onClick);
    dom.addEventListener("mouseover", onMouseOver);
    dom.addEventListener("mouseout", onMouseOut);
    return () => {
      dom.removeEventListener("mousedown", onMouseDown);
      dom.removeEventListener("click", onClick);
      dom.removeEventListener("mouseover", onMouseOver);
      dom.removeEventListener("mouseout", onMouseOut);
    };
  }, [
    annotationAnchors,
    annotationMode,
    annotations,
    annotationsOpen,
    editor,
    mobileMode,
    note.format,
  ]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || (!canVisualEdit && !highlightWhileLocked)) {
      return;
    }
    const dom = editor.view?.dom;
    if (!(dom instanceof HTMLElement)) return;
    return registerEditorContextActions(dom, () => {
      if (clipMode) {
        const { from, to } = editor.state.selection;
        if (from >= to) return [];
        return [
          {
            id: "clip-apply",
            label: "剪摘成文",
            iconSvg:
              '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y2="12" x2="12" y1="8.12"/>',
            onSelect: () => performClipOnRange(from, to, "clip"),
          },
          {
            id: "clip-remove",
            label: "取消剪摘",
            iconSvg:
              '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/>',
            onSelect: () => performClipOnRange(from, to, "unclip"),
          },
        ];
      }
      const markActions = buildSelectionMarkContextActions(editor, {
        canHighlight: canVisualEdit || highlightWhileLocked,
        onAddAnnotation:
          note.format === "qingji" && canVisualEdit
            ? handleAddInlineAnnotation
            : undefined,
      });
      if (!canVisualEdit) return markActions;
      return [
        ...markActions,
        {
          id: "turnInto",
          label: "转换为",
          iconSvg:
            '<path d="M4 7h11M4 12h8M4 17h11M17 10l3 2-3 2"/>',
          children: [
            {
              id: "turn-paragraph",
              label: "正文",
              iconSvg: '<path d="M4 7h16M4 12h12M4 17h14"/>',
              onSelect: () => editor.chain().focus().setParagraph().run(),
            },
            {
              id: "turn-h1",
              label: "一级标题",
              iconSvg: '<path d="M4 6v12M12 6v12M4 12h8M17 10l2-2v10"/>',
              onSelect: () =>
                editor.chain().focus().setHeading({ level: 1 }).run(),
            },
            {
              id: "turn-h2",
              label: "二级标题",
              iconSvg: '<path d="M4 6v12M11 6v12M4 12h7M15 10a2 2 0 1 1 4 0c0 2-4 3-4 6h4"/>',
              onSelect: () =>
                editor.chain().focus().setHeading({ level: 2 }).run(),
            },
            {
              id: "turn-h3",
              label: "三级标题",
              iconSvg: '<path d="M4 6v12M11 6v12M4 12h7M15 9h4l-2 3a2 2 0 1 1-2 3"/>',
              onSelect: () =>
                editor.chain().focus().setHeading({ level: 3 }).run(),
            },
            {
              id: "turn-bullet",
              label: "无序列表",
              iconSvg: '<circle cx="5" cy="7" r="1.2"/><path d="M9 7h11"/><circle cx="5" cy="12" r="1.2"/><path d="M9 12h11"/><circle cx="5" cy="17" r="1.2"/><path d="M9 17h11"/>',
              onSelect: () => editor.chain().focus().toggleBulletList().run(),
            },
            {
              id: "turn-ordered",
              label: "有序列表",
              iconSvg: '<path d="M9 7h11M9 12h11M9 17h11M4 7h1v3M4 14h2l-2 3h2"/>',
              onSelect: () => editor.chain().focus().toggleOrderedList().run(),
            },
            {
              id: "turn-task",
              label: "待办列表",
              iconSvg: '<rect x="3.5" y="5" width="5" height="5" rx="1"/><path d="M11 7.5h9M11 16.5h9"/><rect x="3.5" y="14" width="5" height="5" rx="1"/>',
              onSelect: () => editor.chain().focus().toggleTaskList().run(),
            },
            {
              id: "turn-toggle",
              label: "折叠块",
              iconSvg: '<path d="M8 7l5 5-5 5zM15 12h5"/>',
              onSelect: () => {
                const { $from } = editor.state.selection;
                if ($from.depth >= 1) {
                  const topNode = $from.node(1);
                  const fromPos = $from.before(1);
                  const toPos = $from.after(1);
                  if (topNode.type.name === "toggleBlock") {
                    const firstText = topNode.firstChild?.textContent || "";
                    editor
                      .chain()
                      .focus()
                      .insertContentAt(
                        { from: fromPos, to: toPos },
                        {
                          type: "paragraph",
                          content: firstText
                            ? [{ type: "text", text: firstText }]
                            : undefined,
                        },
                      )
                      .run();
                    return;
                  }
                  const text = topNode.textContent;
                  editor
                    .chain()
                    .focus()
                    .insertContentAt(
                      { from: fromPos, to: toPos },
                      {
                        type: "toggleBlock",
                        attrs: { collapsed: false },
                        content: [
                          {
                            type: "paragraph",
                            content: text
                              ? [{ type: "text", text }]
                              : undefined,
                          },
                        ],
                      },
                    )
                    .run();
                }
              },
            },
            {
              id: "turn-quote",
              label: "引用",
              iconSvg: '<path d="M5 6v12M10 8h9M10 12h9M10 16h6"/>',
              onSelect: () => editor.chain().focus().toggleBlockquote().run(),
            },
            {
              id: "turn-code",
              label: "代码块",
              iconSvg: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13 6l-2 12"/>',
              onSelect: () =>
                editor
                  .chain()
                  .focus()
                  .toggleCodeBlock({ language: pageDefaultCodeLang })
                  .run(),
            },
            {
              id: "turn-callout",
              label: "高亮块",
              iconSvg: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 10h8M8 14h5"/>',
              onSelect: () => {
                const { $from } = editor.state.selection;
                if ($from.depth >= 1) {
                  const topNode = $from.node(1);
                  const fromPos = $from.before(1);
                  const toPos = $from.after(1);
                  const text = topNode.textContent;
                  editor
                    .chain()
                    .focus()
                    .insertContentAt(
                      { from: fromPos, to: toPos },
                      {
                        type: "callout",
                        attrs: { kind: "note" },
                        content: [
                          {
                            type: "paragraph",
                            content: text
                              ? [{ type: "text", text }]
                              : undefined,
                          },
                        ],
                      },
                    )
                    .run();
                }
              },
            },
          ],
        },
        {
          id: "mergeBlocks",
          label: "合并块",
          disabled: !canMergeBlocks(editor),
          iconSvg:
            '<path d="M8 6h8M8 18h8M12 6v12M9 10l3 3 3-3"/>',
          onSelect: () => {
            if (!mergeSelectedBlocks(editor)) {
              setExportMessage("请选中多个文本块，或将光标置于可与下一块合并的段落中。");
            }
          },
        },
        {
          id: "splitBlock",
          label: "拆开块",
          disabled: !canSplitBlock(editor),
          iconSvg:
            '<path d="M4 12h16M8 6l4-3 4 3M8 18l4 3 4-3"/>',
          onSelect: () => {
            if (!splitCurrentBlock(editor)) {
              setExportMessage("当前块无可拆分的换行，可将光标置于文字中间再拆分。");
            }
          },
        },
      ];
    });
  }, [editor, canVisualEdit, highlightWhileLocked, clipMode, performClipOnRange]);

  const openLinkDialog = () => {
    if (!editor) return;
    if (editor.state.selection.empty && !editor.isActive("link")) {
      setExportMessage("请先选中要添加链接的文字。");
      return;
    }
    setLinkValue(String(editor.getAttributes("link").href || ""));
    setLinkError("");
    setLinkDialog(true);
  };

  useEffect(() => {
    if (!initialHeading || !editor || source) return;
    const target = initialHeading.trim();
    const timer = setTimeout(() => {
      const headings = editor.view.dom.querySelectorAll("h1, h2, h3, h4");
      for (const el of Array.from(headings)) {
        if ((el.textContent || "").trim() === target) {
          scrollElementToTop(el, 16);
          return;
        }
      }
      // 同步支持从文件夹目录点击问答问题直达对应问答块
      let matchedQaPos: number | null = null;
      let matchedQaCollapsed = false;
      let qaOrder = 0;
      editor.state.doc.descendants((node, pos) => {
        if (matchedQaPos !== null) return false;
        if (node.type.name === "qaBlock") {
          qaOrder += 1;
          const q = String(node.attrs.question || "").trim();
          if (q === target || `${qaOrder}-${q}` === target) {
            matchedQaPos = pos;
            matchedQaCollapsed = Boolean(node.attrs.collapsed);
            return false;
          }
        }
        return true;
      });
      if (matchedQaPos !== null) {
        if (matchedQaCollapsed) {
          const live = editor.state.doc.nodeAt(matchedQaPos);
          if (live && live.type.name === "qaBlock") {
            editor.view.dispatch(
              editor.state.tr.setNodeMarkup(matchedQaPos, undefined, {
                ...live.attrs,
                collapsed: false,
              }),
            );
          }
        }
        const dom = editor.view.nodeDOM(matchedQaPos);
        if (dom instanceof HTMLElement) {
          scrollElementToTop(dom, 16);
        }
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [editor, initialHeading, source]);

  const [wordStats, setWordStats] = useState(() =>
    countWordsAndReadingTime(note.format === "md" ? initial.content : ""),
  );
  const hasMdQa = useMemo(
    () =>
      note.format === "md" &&
      /(?:^|\n)\s*(?:Q|问)\s*[:：]/.test(text),
    [note.format, text],
  );

  const dockedFormatPopover =
    formatOpen && !mobileMode && !source && canVisualEdit && editor ? (
      <FormatPopover
        popoverRef={formatPopoverRef}
        docked
        pinned={formatPinned}
        onTogglePin={() => setFormatPinned((prev) => !prev)}
        onClose={() => setFormatOpen(false)}
        onActionComplete={() => {
          if (!formatPinned) setFormatOpen(false);
        }}
        editor={editor}
        isQNote={note.format === "qingji"}
        isInTable={isInTable}
        contentWidth={contentWidth}
        onContentWidthChange={handleContentWidthChange}
        editorStyle={activeEditorStyle}
        onEditorStyleChange={handleEditorStyleChange}
        documentColor={documentColor}
        onDocumentColorChange={handleDocumentColorChange}
        defaultCodeLang={pageDefaultCodeLang}
        onDefaultCodeLangChange={(lang) => {
          applyPageDefaultCodeLang(lang, true);
        }}
        onInsertImage={() => {
          if (!formatPinned) setFormatOpen(false);
          void insertImage();
        }}
        onInsertTable={() => {
          if (!formatPinned) setFormatOpen(false);
          insertTable();
        }}
        onInsertCode={() => {
          if (!formatPinned) setFormatOpen(false);
          insertBlock("code");
        }}
        onInsertFormula={() => {
          if (!formatPinned) setFormatOpen(false);
          insertBlock("formula");
        }}
        onInsertCallout={() => {
          if (!formatPinned) setFormatOpen(false);
          insertBlock("callout:note");
        }}
        onInsertQA={() => {
          if (!formatPinned) setFormatOpen(false);
          insertBlock("qa");
        }}
        onInsertToggle={() => {
          if (!formatPinned) setFormatOpen(false);
          insertBlock("toggle");
        }}
        onInsertProgressBar={() => {
          if (!formatPinned) setFormatOpen(false);
          insertBlock("progress-bar");
        }}
        onMoveBlock={(dir) => {
          if (!moveCurrentBlock(editor, dir))
            setExportMessage(
              dir === -1 ? "当前内容块无法上移。" : "当前内容块无法下移。",
            );
        }}
        onMoveBlockToEdge={(edge) => {
          if (!moveBlockToEdge(editor, edge))
            setExportMessage(
              edge === "top" ? "当前内容块已在顶部。" : "当前内容块已在底部。",
            );
        }}
        onMergeBlocks={() => {
          if (!formatPinned) setFormatOpen(false);
          if (!mergeSelectedBlocks(editor)) {
            setExportMessage(
              "请选中多个文本块，或将光标置于可与下一块合并的段落中。",
            );
          }
        }}
        onSplitBlock={() => {
          if (!formatPinned) setFormatOpen(false);
          if (!splitCurrentBlock(editor)) {
            setExportMessage(
              "当前块无可拆分的换行，可将光标置于文字中间再拆分。",
            );
          }
        }}
        onOpenLink={() => {
          if (!formatPinned) setFormatOpen(false);
          openLinkDialog();
        }}
      />
    ) : null;

  return (
    <main
      className={
        "document qj-note-doc " +
        (writingMode ? "is-writing-mode " : "") +
        (isPresentation ? "is-presentation-mode" : "")
      }
      ref={documentElementRef}
      data-tauri-drag-region="false"
    >
      {writingMode && onToggleWritingMode && (
        <div className="qj-writing-exit-zone">
          <button
            type="button"
            className="qj-writing-exit-btn"
            onClick={() => onToggleWritingMode(false)}
          >
            退出写作模式 · Esc
          </button>
        </div>
      )}
      {isPresentation && (
        <div className="qj-writing-exit-zone">
          <button
            type="button"
            className="qj-writing-exit-btn"
            onClick={() => setPresentation(false)}
          >
            退出展示模式 · Esc
          </button>
        </div>
      )}
      {!(writingMode || isPresentation) && (
      <header
        ref={noteBarRef}
        className={
          "document-bar qj-note-bar" +
          (noteBarCompact ? " is-compact" : "") +
          (noteBarTight ? " is-tight" : "")
        }
        data-tauri-drag-region="deep"
        onDoubleClick={toggleZoomOnDoubleClick}
      >
        <div className="document-location" data-tauri-drag-region>
          {onToggleDocOutline && (
            <button
              type="button"
              className={
                "qj-icon-btn qj-outline-toggle-btn" +
                (docOutlineOpen ? " active" : "")
              }
              aria-label={docOutlineOpen ? "隐藏目录" : "显示目录"}
              aria-pressed={docOutlineOpen}
              title={
                docOutlineOpen
                  ? "隐藏目录：收起文档章节大纲与问答导航"
                  : "显示目录：展开章节大纲，点击条目可快速跳转"
              }
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setFileMenuOpen(false);
                if (!formatPinned) setFormatOpen(false);
                onToggleDocOutline();
              }}
            >
              <ListTree size={16} />
            </button>
          )}
          {headerLeading}
          {onOriginBack && (
            <button
              type="button"
              className="qj-origin-back"
              aria-label={`返回${originBackLabel || "上一页"}`}
              title={`返回${originBackLabel || "上一页"}：回到跳转前的来源位置`}
              disabled={backDisabled}
              onClick={onOriginBack}
            >
              <ChevronLeft size={14} />
              <span>{originBackLabel || "返回"}</span>
            </button>
          )}
          {canGoBack && (
            <button
              className="back-page"
              aria-label="返回上一页"
              title="返回上一页：回到上一次打开浏览的笔记"
              disabled={backDisabled}
              onClick={onBack}
            >
              <ChevronLeft size={17} />
            </button>
          )}
          {breadcrumbs && breadcrumbs.length > 0 ? (
            <span className="qj-subpage-breadcrumbs">
              {breadcrumbs.map((crumb, idx) => (
                <span key={`${crumb.label}-${idx}`} className="qj-crumb-seg">
                  <button
                    type="button"
                    className="qj-crumb-btn"
                    disabled={backDisabled}
                    onClick={crumb.onClick}
                  >
                    {crumb.label}
                  </button>
                  <span className="qj-crumb-sep">/</span>
                </span>
              ))}
              <span className="qj-crumb-current">{note.name}</span>
            </span>
          ) : (
            <span>
              {note.folder || "我的笔记"} / {note.name}
            </span>
          )}
          {headerExtra}
          <span
            title={
              readOnly
                ? "只读模式"
                : editLocked
                  ? "已锁定编辑"
                  : status === "已保存"
                    ? "已自动保存（⌘S）"
                    : status
            }
            aria-label={readOnly ? "只读" : editLocked ? "已锁定" : status}
            className={
              "qj-save-indicator " +
              (status === "保存失败"
                ? "failure"
                : status === "已保存"
                  ? "saved"
                  : "pending") +
              (saveFlash ? " is-flashing" : "")
            }
          >
            {readOnly ? (
              <span className="save-pill">只读</span>
            ) : editLocked ? (
              <span className="save-pill">已锁定</span>
            ) : (
              <>
                <span className="qj-save-dot" aria-hidden="true" />
                {status === "保存失败" && (
                  <span className="qj-save-error-text">保存失败</span>
                )}
                {saveFlash && status === "已保存" && (
                  <span className="qj-save-flash-text">已自动保存</span>
                )}
              </>
            )}
          </span>
        </div>
        <div className="actions" ref={noteBarActionsRef}>
          {canVisualEdit && editor && (
            <div className="outline-menu" ref={formatMenuRef}>
              <button
                className={
                  "qj-format-btn " + (formatOpen ? "active" : "")
                }
                aria-expanded={formatOpen}
                title="格式与排版：调整标题层级、字体字号、颜色对齐或插入块与表格"
                aria-label="打开格式与排版面板"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setInsertMenu(false);
                  setOutlineOpen(false);
                  setFileMenuOpen(false);
                  const nextOpen = !formatOpen;
                  if (nextOpen) {
                    setAnnotationsOpen(false);
                    if (mobileMode) {
                      const rect = formatMenuRef.current?.getBoundingClientRect();
                      if (rect) {
                        const vw = window.innerWidth || 1024;
                        const vh = window.innerHeight || 768;
                        const popW = Math.min(345, Math.max(260, vw - 24));
                        const preferredLeft = rect.right - popW;
                        const rawLeft = preferredLeft < 12 ? rect.left : preferredLeft;
                        const left = Math.max(12, Math.min(rawLeft, vw - popW - 12));
                        const top = Math.max(12, Math.min(rect.bottom + 8, vh - 180));
                        const maxHeight = Math.max(220, vh - top - 14);
                        setFormatCoords({ top, left, maxHeight });
                      } else {
                        setFormatCoords(null);
                      }
                    } else {
                      setFormatCoords(null);
                    }
                  }
                  setFormatOpen(nextOpen);
                }}
              >
                <SlidersHorizontal size={15} />
                <span>格式</span>
              </button>
              {formatOpen &&
                mobileMode &&
                createPortal(
                  <FormatPopover
                    popoverRef={formatPopoverRef}
                    floatingStyle={
                      formatCoords
                        ? {
                            position: "fixed",
                            top: formatCoords.top,
                            left: formatCoords.left,
                            right: "auto",
                            maxHeight: formatCoords.maxHeight,
                            overflowY: "auto",
                            zIndex: 1350,
                          }
                        : undefined
                    }
                    editor={editor}
                    isQNote={note.format === "qingji"}
                    isInTable={isInTable}
                    contentWidth={contentWidth}
                    onContentWidthChange={handleContentWidthChange}
                    editorStyle={activeEditorStyle}
                    onEditorStyleChange={handleEditorStyleChange}
                    documentColor={documentColor}
                    onDocumentColorChange={handleDocumentColorChange}
                    defaultCodeLang={pageDefaultCodeLang}
                    onDefaultCodeLangChange={(lang) => {
                      applyPageDefaultCodeLang(lang, true);
                    }}
                    onInsertImage={() => {
                      setFormatOpen(false);
                      void insertImage();
                    }}
                    onInsertTable={() => {
                      setFormatOpen(false);
                      insertTable();
                    }}
                    onInsertCode={() => {
                      setFormatOpen(false);
                      insertBlock("code");
                    }}
                    onInsertFormula={() => {
                      setFormatOpen(false);
                      insertBlock("formula");
                    }}
                    onInsertCallout={() => {
                      setFormatOpen(false);
                      insertBlock("callout:note");
                    }}
                    onInsertQA={() => {
                      setFormatOpen(false);
                      insertBlock("qa");
                    }}
                    onInsertToggle={() => {
                      setFormatOpen(false);
                      insertBlock("toggle");
                    }}
                    onInsertProgressBar={() => {
                      setFormatOpen(false);
                      insertBlock("progress-bar");
                    }}
                    onMoveBlock={(dir) => {
                      if (!moveCurrentBlock(editor, dir))
                        setExportMessage(
                          dir === -1
                            ? "当前内容块无法上移。"
                            : "当前内容块无法下移。",
                        );
                    }}
                    onMoveBlockToEdge={(edge) => {
                      if (!moveBlockToEdge(editor, edge))
                        setExportMessage(
                          edge === "top"
                            ? "当前内容块已在顶部。"
                            : "当前内容块已在底部。",
                        );
                    }}
                    onMergeBlocks={() => {
                      setFormatOpen(false);
                      if (!mergeSelectedBlocks(editor)) {
                        setExportMessage(
                          "请选中多个文本块，或将光标置于可与下一块合并的段落中。",
                        );
                      }
                    }}
                    onSplitBlock={() => {
                      setFormatOpen(false);
                      if (!splitCurrentBlock(editor)) {
                        setExportMessage(
                          "当前块无可拆分的换行，可将光标置于文字中间再拆分。",
                        );
                      }
                    }}
                    onOpenLink={() => {
                      setFormatOpen(false);
                      openLinkDialog();
                    }}
                  />,
                  document.body,
                )}
            </div>
          )}
          {(canVisualEdit || viewFilterActive) &&
            editor &&
            !mobileMode &&
            !readOnly &&
            !isPresentation &&
            !editLocked &&
            !source && (
            <div ref={viewFilterWrapRef} className="qj-vf-anchor">
              <button
                type="button"
                className={
                  "qj-format-btn qj-vf-trigger" +
                  (viewFilterOpen || countActiveFilters(viewFilterState) > 0
                    ? " is-active"
                    : "")
                }
                title="隐藏或只显示高亮 / 划线 / 胶布 / 中划线 / 已完成待办"
                aria-label="内容显示过滤"
                aria-expanded={viewFilterOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setViewFilterOpen((v) => !v)}
              >
                {viewFilterState.mode === "only" &&
                countActiveFilters(viewFilterState) > 0 ? (
                  <Eye size={15} />
                ) : (
                  <EyeOff size={15} />
                )}
                <span>
                  {viewFilterState.mode === "only" &&
                  countActiveFilters(viewFilterState) > 0
                    ? "只显示"
                    : "隐藏"}
                </span>
                {countActiveFilters(viewFilterState) > 0 && (
                  <span className="qj-vf-badge">
                    {countActiveFilters(viewFilterState)}
                  </span>
                )}
              </button>
              {viewFilterOpen && (
                <ViewFilterPopover
                  popoverRef={viewFilterPopoverRef}
                  state={viewFilterState}
                  prefs={viewFilterPrefs}
                  counts={countViewFilterTargets(editor)}
                  onChangeState={(next) => {
                    const saved = saveViewFilterState(
                      note.path,
                      viewFilterPrefs.memoryScope,
                      next,
                    );
                    setViewFilterState(saved);
                  }}
                />
              )}
            </div>
          )}
          {canVisualEdit && editor && !mobileMode && (
            <button
              type="button"
              className="qj-format-btn qj-polish-btn"
              title="整理文档格式（⌘⇧L）：一键规范空行、多余空格、标点与表格列宽"
              aria-label="整理文档格式"
              onMouseDown={(event) => event.preventDefault()}
              onClick={openPolish}
            >
              <Wand2 size={15} />
              <span>整理</span>
            </button>
          )}
          {!source && !readOnly && note.format === "qingji" && onOpenQADropbox && (
            <button
              type="button"
              className="qj-qa-collapse-all-btn"
              title="投递问答（⌘⇧Q）：连续录入或批量导入问答块到笔记末尾"
              onClick={onOpenQADropbox}
            >
              <Inbox size={13} />
              <span>投递问答</span>
            </button>
          )}
          {!source && editor && qaStats.total > 0 && !mobileMode && (
            <button
              type="button"
              className={
                "qj-qa-collapse-all-btn" + (qaCompareOpen ? " active" : "")
              }
              title={
                qaCompareOpen
                  ? "退出问答对照：回到正常全文编辑模式"
                  : "问答对照：左侧查看问题列表，右侧对照答案与答案目录"
              }
              onClick={() => {
                setQaCompareOpen((v) => {
                  const next = !v;
                  if (next) {
                    setHighlightViewMode("full");
                    setUnderlineViewMode("full");
                  }
                  return next;
                });
              }}
            >
              <Columns2 size={13} />
              <span>{qaCompareOpen ? "退出问答对照" : "问答对照"}</span>
            </button>
          )}
          {!source && editor && qaStats.total > 0 && !qaStats.allCollapsed && !qaCompareOpen && (
            <button
              type="button"
              className="qj-qa-collapse-all-btn"
              title="收起全部答案：隐藏全文所有问答块的答案，只保留问题列表"
              onClick={() => {
                const tr = editor.state.tr;
                let changed = false;
                editor.state.doc.descendants((node, pos) => {
                  if (node.type.name === "qaBlock" && !node.attrs.collapsed) {
                    tr.setNodeMarkup(pos, undefined, {
                      ...node.attrs,
                      collapsed: true,
                    });
                    changed = true;
                  }
                  return true;
                });
                if (changed) {
                  editor.view.dispatch(tr);
                }
              }}
            >
              <ChevronsDownUp size={13} />
              <span>收起全部答案</span>
            </button>
          )}
          {!readOnly &&
            !unsupported &&
            !qaCompareOpen &&
            editorReady &&
            (tapeCount > 0 ||
              highlightSummary.totalCount > 0 ||
              underlineSummary.totalCount > 0) && (
              <TapeToolbar
                editor={editor}
                count={tapeCount}
                highlightCount={highlightSummary.totalCount}
                underlineCount={underlineSummary.totalCount}
                onChanged={setTapeCount}
                onDigest={(scope) => void exportReviewDigestNote(scope)}
                onClearMarks={handleClearReviewMarks}
              />
            )}
          {!readOnly && !unsupported && !(note.format === "md" && source) && !mobileMode && (
            <button
              type="button"
              className={"qj-clip-entry-btn" + (clipMode ? " active" : "")}
              disabled={clipStarting || reloading || imageImporting || creatingPages}
              title={
                clipMode
                  ? "退出剪摘成文：关闭分栏对比，右侧已剪摘内容自动保存"
                  : "剪摘成文：划选或点选左侧段落与图片，自动采集生成一篇新笔记"
              }
              onClick={() => void toggleClipComposeMode()}
            >
              <Scissors size={13} />
              <span>{clipMode ? "退出剪摘" : "剪摘成文"}</span>
            </button>
          )}
          {!readOnly && !unsupported && !(note.format === "md" && source) && (
            <button
              className={"qj-icon-btn " + (editLocked ? "locked" : "")}
              aria-label={editLocked ? "解锁编辑" : "锁定阅读"}
              title={
                editLocked
                  ? "已锁定阅读：防止误触修改正文，点击可解锁编辑"
                  : "锁定阅读：锁定后可安心浏览或划词标注，避免误改正文"
              }
              disabled={reloading || imageImporting || creatingPages}
              onClick={toggleEditLock}
            >
              {editLocked ? <Lock size={16} /> : <Unlock size={16} />}
            </button>
          )}
          {note.format === "qingji" && !unsupported && !source && (
            <button
              type="button"
              className={
                "qj-icon-btn qj-anno-toggle-btn" +
                (annotationsOpen ? " active" : "")
              }
              aria-label={annotationsOpen ? "隐藏备注" : "显示备注"}
              aria-pressed={annotationsOpen}
              title={
                annotationAnchors.length > 0
                  ? `备注栏（${annotationAnchors.length} 条）：查看段落旁注或点击原文序号定位`
                  : "备注栏：展开右侧批注列，可对选中的文字或段落写备注"
              }
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setFileMenuOpen(false);
                if (!formatPinned) setFormatOpen(false);
                setAnnotationsOpen((prev) => {
                  const next = !prev;
                  if (next) setFormatOpen(false);
                  return next;
                });
              }}
            >
              <MessageSquareText size={16} />
              {annotationAnchors.length > 0 && (
                <span className="qj-anno-btn-badge">
                  {annotationAnchors.length}
                </span>
              )}
            </button>
          )}
          <span className="qj-toolbar-sep" aria-hidden="true" />
          <div className="outline-menu" ref={fileMenuRef}>
            <button
              type="button"
              className="qj-more-btn"
              aria-label="更多操作"
              aria-expanded={fileMenuOpen}
              title="更多操作：页内查找、历史版本、冲突合并、导出及标注视图"
              onClick={() => {
                setOutlineOpen(false);
                setFormatOpen(false);
                setFileMenuOpen(!fileMenuOpen);
              }}
            >
              <MoreHorizontal size={17} />
            </button>
            {fileMenuOpen && (
              <div className="outline-list qj-file-menu">
                <button
                  type="button"
                  onMouseEnter={() => setFileMenuSub(null)}
                  onClick={() => {
                    setFileMenuOpen(false);
                    setFindOpen(true);
                    requestAnimationFrame(() => {
                      findInputRef.current?.focus();
                      findInputRef.current?.select();
                    });
                  }}
                >
                  查找当前笔记（⌘F）
                </button>
                <button
                  type="button"
                  onMouseEnter={() => setFileMenuSub(null)}
                  onClick={() => {
                    setFileMenuOpen(false);
                    void openHistory();
                  }}
                >
                  历史版本…
                </button>
                <button
                  type="button"
                  onMouseEnter={() => setFileMenuSub(null)}
                  onClick={() => {
                    setFileMenuOpen(false);
                    setConflictOpen(true);
                  }}
                >
                  冲突副本与合并…
                </button>
                {canVisualEdit && editor && !editLocked && (
                  <button
                    type="button"
                    onMouseEnter={() => setFileMenuSub(null)}
                    onClick={() => {
                      setFileMenuOpen(false);
                      openPolish();
                    }}
                  >
                    整理文档格式（⌘⇧L）
                  </button>
                )}

                {(!source &&
                  editor &&
                  (highlightSummary.totalCount > 0 ||
                    highlightViewMode !== "full" ||
                    underlineSummary.totalCount > 0 ||
                    underlineViewMode !== "full")) ||
                onToggleDocOutline ||
                (!source && editor) ? (
                  <div className="qj-menu-divider" />
                ) : null}

                {!source &&
                  editor &&
                  (highlightSummary.totalCount > 0 ||
                    highlightViewMode !== "full") && (
                    <div
                      className={
                        "qj-submenu-anchor" +
                        (fileMenuSub === "highlight" ? " is-open" : "")
                      }
                      onMouseEnter={() => setFileMenuSub("highlight")}
                    >
                      <button
                        type="button"
                        className={
                          "qj-submenu-trigger" +
                          (highlightOnly || highlightSplit ? " active" : "")
                        }
                        aria-expanded={fileMenuSub === "highlight"}
                        onClick={() =>
                          setFileMenuSub((prev) =>
                            prev === "highlight" ? null : "highlight",
                          )
                        }
                      >
                        <ChevronLeft size={13} className="qj-submenu-arrow" />
                        <span className="qj-submenu-label">高亮</span>
                        <em className="qj-submenu-badge">
                          {highlightSummary.totalCount}
                        </em>
                      </button>
                      {fileMenuSub === "highlight" && (
                        <div className="qj-submenu-panel is-left">
                          <button
                            type="button"
                            className={highlightOnly ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setHighlightViewModeExclusive(
                                highlightOnly ? "full" : "only",
                              );
                            }}
                          >
                            {highlightOnly
                              ? "返回全文"
                              : `仅看高亮（${highlightSummary.totalCount}）`}
                          </button>
                          <button
                            type="button"
                            className={highlightSplit ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setHighlightViewModeExclusive(
                                highlightSplit ? "full" : "split",
                              );
                            }}
                          >
                            {highlightSplit ? "退出高亮对照" : "高亮对照"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                {!source &&
                  editor &&
                  (underlineSummary.totalCount > 0 ||
                    underlineViewMode !== "full") && (
                    <div
                      className={
                        "qj-submenu-anchor" +
                        (fileMenuSub === "underline" ? " is-open" : "")
                      }
                      onMouseEnter={() => setFileMenuSub("underline")}
                    >
                      <button
                        type="button"
                        className={
                          "qj-submenu-trigger" +
                          (underlineOnly || underlineSplit ? " active" : "")
                        }
                        aria-expanded={fileMenuSub === "underline"}
                        onClick={() =>
                          setFileMenuSub((prev) =>
                            prev === "underline" ? null : "underline",
                          )
                        }
                      >
                        <ChevronLeft size={13} className="qj-submenu-arrow" />
                        <span className="qj-submenu-label">划线</span>
                        <em className="qj-submenu-badge">
                          {underlineSummary.totalCount}
                        </em>
                      </button>
                      {fileMenuSub === "underline" && (
                        <div className="qj-submenu-panel is-left">
                          <button
                            type="button"
                            className={underlineOnly ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setUnderlineViewModeExclusive(
                                underlineOnly ? "full" : "only",
                              );
                            }}
                          >
                            {underlineOnly
                              ? "返回全文"
                              : `仅看划线（${underlineSummary.totalCount}）`}
                          </button>
                          <button
                            type="button"
                            className={underlineSplit ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setUnderlineViewModeExclusive(
                                underlineSplit ? "full" : "split",
                              );
                            }}
                          >
                            {underlineSplit ? "退出划线对照" : "划线对照"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                {!source &&
                  editor &&
                  (tapeCount > 0 || tapeViewMode !== "full") && (
                    <div
                      className={
                        "qj-submenu-anchor" +
                        (fileMenuSub === "tape" ? " is-open" : "")
                      }
                      onMouseEnter={() => setFileMenuSub("tape")}
                    >
                      <button
                        type="button"
                        className={
                          "qj-submenu-trigger" +
                          (tapeOnly || tapeSplit ? " active" : "")
                        }
                        aria-expanded={fileMenuSub === "tape"}
                        onClick={() =>
                          setFileMenuSub((prev) =>
                            prev === "tape" ? null : "tape",
                          )
                        }
                      >
                        <ChevronLeft size={13} className="qj-submenu-arrow" />
                        <span className="qj-submenu-label">胶布</span>
                        <em className="qj-submenu-badge">{tapeCount}</em>
                      </button>
                      {fileMenuSub === "tape" && (
                        <div className="qj-submenu-panel is-left">
                          <button
                            type="button"
                            className={tapeOnly ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setTapeViewModeExclusive(
                                tapeOnly ? "full" : "only",
                              );
                            }}
                          >
                            {tapeOnly
                              ? "返回全文"
                              : `仅看胶布（${tapeCount}）`}
                          </button>
                          <button
                            type="button"
                            className={tapeSplit ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setTapeViewModeExclusive(
                                tapeSplit ? "full" : "split",
                              );
                            }}
                          >
                            {tapeSplit ? "退出胶布对照" : "胶布对照"}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                {(onToggleDocOutline ||
                  (onToggleWritingMode && !mobileMode && !editLocked) ||
                  (!source && editor)) && (
                  <div
                    className={
                      "qj-submenu-anchor" +
                      (fileMenuSub === "view" ? " is-open" : "")
                    }
                    onMouseEnter={() => setFileMenuSub("view")}
                  >
                    <button
                      type="button"
                      className={
                        "qj-submenu-trigger" +
                        (writingMode || isPresentation || dualColumn
                          ? " active"
                          : "")
                      }
                      aria-expanded={fileMenuSub === "view"}
                      onClick={() =>
                        setFileMenuSub((prev) =>
                          prev === "view" ? null : "view",
                        )
                      }
                    >
                      <ChevronLeft size={13} className="qj-submenu-arrow" />
                      <span className="qj-submenu-label">视图与模式</span>
                    </button>
                    {fileMenuSub === "view" && (
                      <div className="qj-submenu-panel is-left">
                        {note.format === "qingji" && !unsupported && !source && (
                          <button
                            type="button"
                            className={annotationsOpen ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setAnnotationsOpen((prev) => !prev);
                            }}
                          >
                            {annotationsOpen
                              ? "隐藏备注栏"
                              : annotationAnchors.length > 0
                                ? `显示备注（${annotationAnchors.length}）`
                                : "显示备注栏"}
                          </button>
                        )}
          {onToggleDocOutline && (
                          <button
                            type="button"
                            className={docOutlineOpen ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              onToggleDocOutline();
                            }}
                          >
                            {docOutlineOpen ? "隐藏目录" : "显示目录"}
                          </button>
                        )}
                        {!source && editor && dualColumnSupported && (
                          <button
                            type="button"
                            className={
                              "qj-fm-dual-column" +
                              (dualColumn ? " is-active" : "")
                            }
                            onClick={() => {
                              setFileMenuOpen(false);
                              toggleDualColumn();
                            }}
                          >
                            {dualColumn ? "切换为单栏阅读" : "双栏阅读"}
                          </button>
                        )}
                        {onToggleWritingMode && !mobileMode && !editLocked && (
                          <button
                            type="button"
                            className={writingMode ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              onToggleWritingMode(!writingMode);
                            }}
                          >
                            {writingMode ? "退出写作模式" : "写作模式（全屏专注）"}
                          </button>
                        )}
                        {!source && editor && (
                          <button
                            type="button"
                            className={isPresentation ? "active" : ""}
                            onClick={() => {
                              setFileMenuOpen(false);
                              setPresentation(!isPresentation);
                            }}
                          >
                            {isPresentation
                              ? "退出展示模式"
                              : "展示模式（全屏预览）"}
                          </button>
                        )}
                        {onStartNoteRecitation &&
                          editor &&
                          (qaStats.total > 0 || hasMdQa) && (
                            <button
                              type="button"
                              onClick={() => {
                                setFileMenuOpen(false);
                                const raw =
                                  note.format === "qingji"
                                    ? encodeDocument(
                                        editor.getJSON(),
                                        documentRef.current,
                                      )
                                    : source
                                      ? text
                                      : editor.getMarkdown();
                                const { qaItems } = extractNoteSummary(
                                  note,
                                  raw,
                                );
                                if (qaItems.length === 0) {
                                  setExportMessage(
                                    "当前笔记暂无问答块。可输入 / 插入「问答块」，或在 Markdown 中使用 问：/答： 格式。",
                                  );
                                  return;
                                }
                                onStartNoteRecitation(qaItems);
                              }}
                            >
                              背诵模式
                            </button>
                          )}
                      </div>
                    )}
                  </div>
                )}

                {!readOnly && !editLocked && (
                  <>
                    <div className="qj-menu-divider" />
                    <button
                      onMouseEnter={() => setFileMenuSub(null)}
                      onClick={() => {
                        setFileMenuOpen(false);
                        void invoke("reveal_in_finder", {
                          root,
                          path: note.path,
                        }).catch((e) => setExportMessage(errorText(e)));
                      }}
                    >
                      在{fileManagerName()}中显示
                    </button>
                    <button
                      onMouseEnter={() => setFileMenuSub(null)}
                      disabled={status !== "已保存" || reloading}
                      onClick={() => {
                        setFileMenuOpen(false);
                        setRenameName(note.name);
                        setRenameDialog(true);
                      }}
                    >
                      重命名
                    </button>
                    <button
                      onMouseEnter={() => setFileMenuSub(null)}
                      disabled={reloading}
                      onClick={() => {
                        setFileMenuOpen(false);
                        void duplicateCurrentNote();
                      }}
                    >
                      创建副本
                    </button>
                    {note.format === "qingji" && (
                      <button
                        onMouseEnter={() => setFileMenuSub(null)}
                        disabled={status !== "已保存" || unsupported}
                        onClick={() => {
                          setFileMenuOpen(false);
                          setConfirmExport(true);
                        }}
                      >
                        导出 Markdown
                      </button>
                    )}
                    <div className="qj-menu-divider" />
                    <button
                      onMouseEnter={() => setFileMenuSub(null)}
                      disabled={status !== "已保存" || reloading}
                      onClick={() => {
                        setFileMenuOpen(false);
                        setConfirmTrash(true);
                      }}
                    >
                      {trashCopy().menu}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {note.format === "md" && !readOnly && (
            <button
              disabled={reloading || imageImporting || creatingPages}
              title={
                source
                  ? "可视化编辑：切换回所见即所得排版视图"
                  : "Markdown 源码：查看并直接编辑纯文本 Markdown"
              }
              aria-label={source ? "切换到可视化编辑" : "切换到源码编辑"}
              onClick={() => {
                if (!editor) return;
                setOutlineOpen(false);
                setFormatOpen(false);
                if (source) {
                  editor.commands.setContent(text, {
                    contentType: "markdown",
                    emitUpdate: false,
                  });
                  editor.commands.setContent(
                    decorateMarkdownAlerts(editor.getJSON()),
                    { emitUpdate: false },
                  );
                  const suffix = preservedMarkdown(
                    text,
                    editor.getMarkdown(),
                  );
                  const safe = suffix !== null;
                  markdownSuffixRef.current = suffix || "";
                  markdownSafeRef.current = safe;
                  setMarkdownSafe(safe);
                  editor.setEditable(safe && !editLockedRef.current, false);
                } else {
                  editor.setEditable(false, false);
                  markdownSafeRef.current = false;
                  setMarkdownSafe(false);
                }
                setSource(!source);
              }}
            >
              {source ? "可视化编辑" : "Markdown 源码"}
            </button>
          )}
          {onFloatPane && (
            <button
              type="button"
              className="qj-icon-btn"
              title="弹出独立悬浮窗：将当前笔记在置顶小窗中对照阅读或编辑"
              aria-label="弹出为独立悬浮窗"
              onClick={onFloatPane}
            >
              <PictureInPicture2 size={15} />
            </button>
          )}
          {onClosePane && (
            <button
              type="button"
              className="qj-icon-btn"
              title="关闭右侧编辑区：收起当前分栏回到单栏视图"
              aria-label="关闭右侧编辑区"
              onClick={onClosePane}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </header>
      )}
      {findOpen && (
        <div className="note-search" role="search">
          <Search size={16} className="note-search-icon" />
          <input
            ref={findInputRef}
            aria-label="查找笔记内容"
            placeholder="查找正文"
            value={findQuery}
            maxLength={256}
            onChange={(event) => {
              setFindQuery(event.target.value);
              setFindIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                moveFind(event.shiftKey ? -1 : 1);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setFindOpen(false);
              }
            }}
          />
          <span aria-live="polite">
            {findQuery
              ? findCount
                ? `${findActive + 1} / ${findCount === 1000 ? "前 1000 个" : findCount}`
                : "无结果"
              : ""}
          </span>
          <button
            title="上一个结果（Shift+Enter）：跳转到上一处匹配文本"
            aria-label="上一个结果"
            disabled={!findCount}
            onClick={() => moveFind(-1)}
          >
            <ChevronUp size={16} />
          </button>
          <button
            title="下一个结果（Enter）：跳转到下一处匹配文本"
            aria-label="下一个结果"
            disabled={!findCount}
            onClick={() => moveFind(1)}
          >
            <ChevronDown size={16} />
          </button>
          <button
            title="关闭查找栏（Esc）：退出页内文字查找"
            aria-label="关闭查找"
            onClick={() => setFindOpen(false)}
          >
            <X size={16} />
          </button>
        </div>
      )}
      {exportMessage && (
        <div className="hint export-message">
          {exportMessage}{" "}
          <button onClick={() => setExportMessage("")}>关闭</button>
        </div>
      )}
      {externalNotice && !error && (
        <div className="hint export-message" role="status">
          {externalNotice}{" "}
          <button
            disabled={status !== "已保存" || reloading}
            onClick={() => void reloadExternal()}
          >
            重新读取
          </button>
        </div>
      )}
      {imageDialog && (
        <div
          className="overlay"
          onMouseDown={() => !imageImporting && setImageDialog(false)}
        >
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>图片排列</h2>
            <label htmlFor="image-cols">每行显示</label>
            <p>最多选择 4 张图片，自动保存到当前文件夹的 assets。</p>
            <select
              id="image-cols"
              value={imageColumns}
              disabled={imageImporting}
              onChange={(e) => setImageColumns(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} 张图片
                </option>
              ))}
            </select>
            <div className="dialog-actions">
              <button
                disabled={imageImporting}
                onClick={() => setImageDialog(false)}
              >
                取消
              </button>
              <button
                disabled={imageImporting}
                onClick={() => void insertImages()}
              >
                {imageImporting ? "正在导入…" : "选择图片"}
              </button>
            </div>
          </section>
        </div>
      )}
      {pageDialog && (
        <div
          className="overlay"
          onMouseDown={() => !creatingPages && setPageDialog(false)}
        >
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void createPages();
            }}
          >
            <h2>新建页面</h2>
            <p>新页面保存在当前文件夹；不填预览时自动截取正文。</p>
            <div className="page-fields">
              {pageItems.map((item, index) => (
                <div className="page-field" key={index}>
                  <label htmlFor={`page-name-${index}`}>页面 {index + 1}</label>
                  <input
                    id={`page-name-${index}`}
                    className="new-name"
                    value={item.name}
                    onChange={(e) =>
                      setPageItems((items) =>
                        items.map((v, i) =>
                          i === index ? { ...v, name: e.target.value } : v,
                        ),
                      )
                    }
                    placeholder="页面名称"
                  />
                  <input
                    className="new-name"
                    aria-label={`页面 ${index + 1} 预览`}
                    value={item.preview}
                    onChange={(e) =>
                      setPageItems((items) =>
                        items.map((v, i) =>
                          i === index ? { ...v, preview: e.target.value } : v,
                        ),
                      )
                    }
                    placeholder="自定义预览（可选）"
                  />
                  {pageItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setPageItems((items) =>
                          items.filter((_, i) => i !== index),
                        )
                      }
                    >
                      移除
                    </button>
                  )}
                </div>
              ))}
            </div>
            {pageItems.length < 4 && (
              <button
                type="button"
                onClick={() =>
                  setPageItems((items) => [...items, { name: "", preview: "" }])
                }
              >
                添加页面
              </button>
            )}
            <label htmlFor="page-cols">每行显示</label>
            <select
              id="page-cols"
              value={pageColumns}
              onChange={(e) => setPageColumns(Number(e.target.value))}
            >
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n} 个页面
                </option>
              ))}
            </select>
            <div className="dialog-actions">
              <button
                type="button"
                disabled={creatingPages}
                onClick={() => setPageDialog(false)}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={
                  creatingPages || pageItems.some((item) => !item.name.trim())
                }
              >
                创建页面
              </button>
            </div>
          </form>
        </div>
      )}
      {confirmExport && (
        <div
          className="overlay"
          onMouseDown={() => !reloading && setConfirmExport(false)}
        >
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>导出 Markdown</h2>
            <p>
              导出为同目录下的 .md
              文件。文字颜色等增强样式可能无法保留；复杂表格中的文字或排版也可能无法完整导出。页面链接保留原文件格式。原笔记不会改变，如果目标文件已存在，不会覆盖。
            </p>
            <div className="dialog-actions">
              <button
                disabled={reloading}
                onClick={() => setConfirmExport(false)}
              >
                取消
              </button>
              <button
                disabled={reloading}
                onClick={() => void exportMarkdown()}
              >
                {reloading ? "正在导出…" : "确认导出"}
              </button>
            </div>
          </section>
        </div>
      )}
      {confirmTrash && (
        <div
          className="overlay"
          onMouseDown={() => !reloading && setConfirmTrash(false)}
        >
          <section
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2>{trashCopy().title}</h2>
            <p>
              {`“${note.name}”将${trashCopy().destination}，${trashCopy().recovery}。附件会保留；指向此笔记的链接可能失效。`}
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="qj-dialog-btn is-ghost"
                disabled={reloading}
                onClick={() => setConfirmTrash(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="qj-dialog-btn is-danger"
                disabled={reloading}
                onClick={() => void moveToTrash()}
              >
                {reloading ? trashCopy().busy : trashCopy().menu}
              </button>
            </div>
          </section>
        </div>
      )}
      {renameDialog && (
        <div
          className="overlay"
          onMouseDown={() => !reloading && setRenameDialog(false)}
        >
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              void renameCurrentNote();
            }}
          >
            <h2>重命名笔记</h2>
            <label htmlFor="rename-note">笔记名称</label>
            <p>文件仍在原文件夹中。指向此笔记的链接不会自动更新。</p>
            <input
              id="rename-note"
              className="new-name"
              autoFocus
              value={renameName}
              onChange={(e) => setRenameName(e.target.value)}
              disabled={reloading}
            />
            <div className="dialog-actions">
              <button
                type="button"
                disabled={reloading}
                onClick={() => setRenameDialog(false)}
              >
                取消
              </button>
              <button type="submit" disabled={reloading || !renameName.trim()}>
                {reloading ? "正在重命名…" : "重命名"}
              </button>
            </div>
          </form>
        </div>
      )}
      {linkDialog && (
        <div className="overlay" onMouseDown={() => setLinkDialog(false)}>
          <form
            className="settings"
            onMouseDown={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              applyLink();
            }}
          >
            <h2>添加链接</h2>
            <label htmlFor="link-url">链接地址</label>
            <p>
              支持网页地址和相对于当前笔记的文件路径。编辑时按住 ⌘
              点击链接即可打开。
            </p>
            <input
              id="link-url"
              className="new-name"
              autoFocus
              value={linkValue}
              onChange={(e) => {
                setLinkValue(e.target.value);
                setLinkError("");
              }}
              placeholder="https:// 或 其他笔记.md"
            />
            {linkError && <p role="alert">{linkError}</p>}
            <div className="dialog-actions">
              {editor?.isActive("link") && (
                <button
                  type="button"
                  onClick={() => {
                    editor
                      .chain()
                      .focus()
                      .extendMarkRange("link")
                      .unsetLink()
                      .run();
                    setLinkDialog(false);
                  }}
                >
                  移除链接
                </button>
              )}
              <button type="button" onClick={() => setLinkDialog(false)}>
                取消
              </button>
              <button type="submit" disabled={!linkValue.trim()}>
                完成
              </button>
            </div>
          </form>
        </div>
      )}
      {unsupported && (
        <div className="error" role="alert">
          <span>此笔记包含当前版本不支持的内容，已暂停编辑以保护原文件。</span>{" "}
          {!readOnly && editor && (
            <button
              type="button"
              onClick={() => {
                unsupportedRef.current = false;
                setUnsupported(false);
                editor.setEditable(true, false);
              }}
            >
              仍然编辑
            </button>
          )}
        </div>
      )}
      {error && (
        <div className="error qj-conflict-banner" role="alert">
          <div className="qj-conflict-banner-msg">
            <span className="qj-conflict-banner-badge">
              {classifySaveError(error).badge}
            </span>
            <span className="qj-conflict-banner-text">{error}</span>
          </div>
          <div className="qj-conflict-banner-actions">
            <button
              type="button"
              className="qj-conflict-btn is-primary"
              disabled={reloading || imageImporting || creatingPages}
              onClick={() => void save()}
            >
              重试保存
            </button>
            <button
              type="button"
              className="qj-conflict-btn is-secondary"
              title="把当前内容另存成一篇新笔记，原文件保持不动"
              disabled={reloading || imageImporting || creatingPages}
              onClick={() => void saveAsCopy()}
            >
              另存为副本
            </button>
            <button
              type="button"
              className="qj-conflict-btn is-ghost"
              title="连副本都写不进去（磁盘满 / 库被锁）时，把全文复制到剪贴板"
              disabled={reloading || imageImporting || creatingPages}
              onClick={() => void copyContentToClipboard()}
            >
              复制全文
            </button>
            {!android && (
              <button
                type="button"
                className="qj-conflict-btn is-ghost"
                title="把内容存到笔记库以外的位置（磁盘满时也能成功）"
                disabled={reloading || imageImporting || creatingPages}
                onClick={() => void saveOutsideLibrary()}
              >
                存到库外…
              </button>
            )}
            {confirmReload ? (
              <>
                <span className="qj-conflict-confirm-note">
                  确认放弃当前未保存内容？
                </span>
                <button
                  type="button"
                  className="qj-conflict-btn is-danger"
                  disabled={reloading || imageImporting || creatingPages}
                  onClick={() => void reloadAfterConfirmation()}
                >
                  {reloading ? "正在读取…" : "确认放弃并重新读取"}
                </button>
                <button
                  type="button"
                  className="qj-conflict-btn is-ghost"
                  disabled={reloading || imageImporting || creatingPages}
                  onClick={() => setConfirmReload(false)}
                >
                  取消
                </button>
              </>
            ) : (
              <button
                type="button"
                className="qj-conflict-btn is-ghost"
                disabled={imageImporting || creatingPages}
                onClick={() => setConfirmReload(true)}
              >
                重新读取文件
              </button>
            )}
          </div>
        </div>
      )}
      <div
        className={
          "qj-editor-split-wrap" +
          ((highlightSplit || underlineSplit || tapeSplit || clipMode) &&
          !source &&
          editor &&
          !qaCompareOpen
            ? " is-split"
            : "")
        }
      >
        {qaCompareOpen && !source && editor && qaStats.total > 0 && (
          <>
            <QACompareView
              root={root}
              notePath={note.path}
              android={android}
              readOnly={readOnly}
              contentWidth={contentWidth}
              items={qaCompareItems}
              jumpTarget={qaCompareJumpTarget}
              onUpdateQuestion={handleUpdateQACompareQuestion}
              onUpdateAnswer={handleUpdateQACompareAnswer}
              onExit={() => setQaCompareOpen(false)}
            />
            {dockedFormatPopover && (
              <div className="qj-qa-compare-format-dock">
                {dockedFormatPopover}
              </div>
            )}
          </>
        )}
        <div
          ref={scrollHostRef}
          className={
            "paper-workspace" +
            ((annotationsOpen && !mobileMode && !source && note.format === "qingji") ||
            (formatOpen && !mobileMode && !source && canVisualEdit && editor)
              ? " has-margin-notes"
              : "")
          }
          data-annotation-mode={mobileMode ? "compact" : annotationMode}
          data-active-annotation={hoveredAnnotationId || activeAnnotationId || ""}
          style={qaCompareOpen && !source ? { display: "none" } : undefined}
        >
        <article className="paper-sheet">
          <div
            ref={paperRef}
            onMouseUp={handleClipSelectionMouseUp}
            data-hide-style={viewFilterPrefs.hideStyle}
            data-filter-mode={
              viewFilterState.mode === "only" &&
              countActiveFilters(viewFilterState) > 0
                ? "only"
                : "hide"
            }
            data-hide-highlight={
              viewFilterState.mode !== "only" && viewFilterState.hideHighlight
                ? "true"
                : undefined
            }
            data-hide-underline={
              viewFilterState.mode !== "only" && viewFilterState.hideUnderline
                ? "true"
                : undefined
            }
            data-hide-tape={
              viewFilterState.mode !== "only" && viewFilterState.hideTape
                ? "true"
                : undefined
            }
            data-hide-strike={
              viewFilterState.mode !== "only" && viewFilterState.hideStrike
                ? "true"
                : undefined
            }
            data-hide-done-tasks={
              viewFilterState.mode !== "only" && viewFilterState.hideDoneTasks
                ? "true"
                : undefined
            }
            className={
              "paper paper-" +
              contentWidth +
              (clipMode ? " is-clip-mode" : "") +
              (effectiveDualColumn ? " paper-dual-column" : "") +
              (activeEditorStyle === "compact" ? " paper-style-compact" : "") +
              (mobileMode &&
              editor?.state.doc.firstChild?.type.name === "heading" &&
              editor.state.doc.firstChild.attrs?.level === 1 &&
              editor.state.doc.firstChild.textContent.trim() === note.name.trim()
                ? " mobile-dedup-h1"
                : "")
            }
            data-editor-style={activeEditorStyle}
          >
            {viewFilterActive &&
              !readOnly &&
              !isPresentation &&
              !editLocked &&
              !source && (
                <div
                  className={
                    "qj-vf-lock-banner" +
                    (viewFilterAllowEdit ? " is-unlocked" : "")
                  }
                  role="status"
                >
                  <span className="qj-vf-lock-text">
                    {viewFilterLocked ? (
                      <Lock size={13} />
                    ) : (
                      <ShieldAlert size={13} />
                    )}
                    <span>
                      {viewFilterLocked
                        ? `当前处于${viewFilterState.mode === "only" ? "只显示" : "隐藏"}过滤视图，已开启防误改保护`
                        : "已临时允许编辑：修改可能影响被隐藏的内容"}
                    </span>
                  </span>
                  <span className="qj-vf-lock-actions">
                    <button
                      type="button"
                      className="qj-vf-lock-link"
                      onClick={() => setViewFilterAllowEdit((v) => !v)}
                    >
                      {viewFilterLocked ? "临时允许修改" : "恢复保护"}
                    </button>
                    <button
                      type="button"
                      className="qj-vf-lock-exit"
                      onClick={() => {
                        const saved = saveViewFilterState(
                          note.path,
                          viewFilterPrefs.memoryScope,
                          { ...EMPTY_VIEW_FILTER_STATE },
                        );
                        setViewFilterState(saved);
                        setViewFilterAllowEdit(false);
                        requestAnimationFrame(() => editor?.commands.focus());
                      }}
                    >
                      退出过滤并编辑
                    </button>
                  </span>
                </div>
              )}
            {!readOnly && !editLocked ? (
              <input
                type="text"
                ref={titleInputRef}
                className="paper-title paper-title-input"
                aria-label="笔记标题"
                value={inlineTitle}
                onChange={(e) => setInlineTitle(e.target.value)}
                onBlur={() => {
                  if (inlineTitle.trim() && inlineTitle.trim() !== note.name) {
                    void renameCurrentNote(inlineTitle);
                  } else {
                    setInlineTitle(note.name);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.currentTarget.blur();
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    if (source) {
                      sourceRef.current?.focus();
                      sourceRef.current?.setSelectionRange(0, 0);
                    } else if (editor && !editor.isDestroyed) {
                      editor.chain().focus("start").run();
                    }
                  } else if (e.key === "Escape") {
                    setInlineTitle(note.name);
                    e.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <h1 className="paper-title">{note.name}</h1>
            )}
            <div className="paper-divider" />
            {!source && docTaskStats.total > 0 && (() => {
              const pct = Math.round(
                (docTaskStats.done / docTaskStats.total) * 100,
              );
              const allDone = docTaskStats.done >= docTaskStats.total;
              return (
                <div
                  className={
                    "qj-doc-todo-indicator " + (allDone ? "complete" : "")
                  }
                  aria-label={`本文任务进度 ${pct}%（${docTaskStats.done}/${docTaskStats.total}）`}
                >
                  <span
                    className={
                      "qj-doc-todo-dot " + (allDone ? "complete" : "")
                    }
                    style={
                      allDone
                        ? undefined
                        : {
                            background: `conic-gradient(var(--accent) ${pct}%, var(--border-strong) 0)`,
                          }
                    }
                    aria-hidden="true"
                  />
                  <span className="qj-doc-todo-pct">{pct}%</span>
                  <span className="qj-doc-todo-frac">
                    {docTaskStats.done} / {docTaskStats.total}
                  </span>
                </div>
              );
            })()}
            {note.format === "md" && source ? (
              <>
                <p className="hint">Markdown 源码编辑；原文直接保存。</p>
                <textarea
                  ref={sourceRef}
                  className="source"
                  aria-label="Markdown 源码"
                  value={text}
                  readOnly={reloading || imageImporting || creatingPages}
                  onChange={(e) => queue(e.target.value)}
                  spellCheck={false}
                />
              </>
            ) : (
              <>
                {note.format === "md" && !readOnly && !markdownSafe && (
                  <p className="hint">
                    当前不能确认转换后原文完全一致，暂以只读预览显示；请切换源码编辑。
                  </p>
                )}
                {editor && editorReady && !clipMode && (
                  <SelectionToolbar
                    editor={editor}
                    isQNote={note.format === "qingji"}
                    editable={canVisualEdit || highlightWhileLocked}
                    highlightOnly={highlightWhileLocked}
                    onOpenLink={openLinkDialog}
                    onAddAnnotation={
                      note.format === "qingji" && canVisualEdit
                        ? handleAddInlineAnnotation
                        : undefined
                    }
                    onSinkToSubpage={
                      note.format === "qingji" && !android && !readOnly
                        ? () => void sinkToSubpage("selection")
                        : undefined
                    }
                    onConvertLinkToCard={
                      note.format === "qingji" && !android && !readOnly
                        ? convertLinkToCard
                        : undefined
                    }
                    onOpenLinkInRight={
                      !android
                        ? (href) => openPageInRightRef.current?.(href)
                        : undefined
                    }
                    formulaOpen={formulaOpen}
                    formulaLatex={formulaLatex}
                    onFormulaLatexChange={setFormulaLatex}
                    onOpenFormula={openFormula}
                    onCloseFormula={() => {
                      setFormulaOpen(false);
                      setFormulaEditPos(null);
                    }}
                    onApplyFormula={applyFormula}
                  />
                )}
                {highlightOnly && (
                  <div
                    ref={highlightViewRef}
                    className="qj-highlight-summary qj-editor-highlight-summary"
                  >
                    <div className="qj-highlight-banner">
                      <div className="qj-highlight-banner-left">
                        <Highlighter size={14} />
                        <span>
                          {highlightSummary.totalCount > 0
                            ? `已汇总本文 ${highlightSummary.totalCount} 处高亮重点 · 当前为只读复盘视图`
                            : "当前笔记暂无高亮重点 · 当前为只读复盘视图"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="qj-highlight-banner-action"
                        onClick={() => setHighlightViewMode("full")}
                      >
                        返回全文编辑
                      </button>
                    </div>
                    {highlightSummary.totalCount > 0 && (
                      <div
                        className="qj-hl-tier-filters"
                        role="group"
                        aria-label="按重要度筛选高亮"
                      >
                        <button
                          type="button"
                          className={
                            highlightTierFilter === "all" ? "active" : ""
                          }
                          onClick={() => setHighlightTierFilter("all")}
                        >
                          全部 ({highlightSummary.totalCount})
                        </button>
                        {HIGHLIGHT_TIERS.map((tier) => {
                          const count = highlightSummary.groups.reduce(
                            (acc, g) =>
                              acc +
                              g.items.filter(
                                (it) =>
                                  matchHighlightTier(it.color)?.id === tier.id,
                              ).length,
                            0,
                          );
                          return (
                            <button
                              key={tier.id}
                              type="button"
                              className={
                                highlightTierFilter === tier.id ? "active" : ""
                              }
                              onClick={() =>
                                setHighlightTierFilter(
                                  highlightTierFilter === tier.id
                                    ? "all"
                                    : tier.id,
                                )
                              }
                            >
                              <span
                                className="qj-cp-tier-dot"
                                style={{ backgroundColor: tier.accent }}
                              />
                              <span>
                                {tier.label}
                                {count > 0 ? ` ${count}` : ""}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {highlightSummary.groups.length > 0 ? (
                      <div className="qj-highlight-groups">
                        {highlightSummary.groups
                          .map((group) => ({
                            ...group,
                            items:
                              highlightTierFilter === "all"
                                ? group.items
                                : group.items.filter(
                                    (hl) =>
                                      matchHighlightTier(hl.color)?.id ===
                                      highlightTierFilter,
                                  ),
                          }))
                          .filter((g) => g.items.length > 0)
                          .map((group) => (
                            <section
                              key={group.sectionKey}
                              className="qj-highlight-group"
                              data-section-key={group.sectionKey}
                            >
                              <div className="qj-highlight-group-head">
                                <span className="qj-highlight-group-title">
                                  {group.sectionPath}
                                </span>
                                <button
                                  type="button"
                                  className="qj-highlight-locate-btn"
                                  onClick={() => {
                                    const targetPos =
                                      group.sectionPos ?? group.items[0]?.pos;
                                    setHighlightViewMode("full");
                                    if (editor && targetPos !== undefined) {
                                      requestAnimationFrame(() => {
                                        requestAnimationFrame(() => {
                                          const safe = Math.min(
                                            targetPos + 1,
                                            editor.state.doc.content.size,
                                          );
                                          if (editor.isEditable && !mobileMode) {
                                            editor.commands.setTextSelection(safe);
                                            if (editor.view.dom instanceof HTMLElement) {
                                              editor.view.dom.focus({ preventScroll: true });
                                            }
                                          }
                                          let domNode: Node | null = null;
                                          try {
                                            domNode = editor.view.nodeDOM(targetPos);
                                          } catch {
                                            domNode = null;
                                          }
                                          if (!domNode) {
                                            try {
                                              domNode = editor.view.domAtPos(safe).node;
                                            } catch {
                                              domNode = null;
                                            }
                                          }
                                          scrollElementToTop(
                                            domNode instanceof Element
                                              ? domNode
                                              : domNode?.parentElement ?? null,
                                            16,
                                          );
                                        });
                                      });
                                    }
                                  }}
                                >
                                  定位原文
                                </button>
                              </div>
                              <div className="qj-highlight-cards">
                                {group.items.map((hl) => {
                                  const tier = matchHighlightTier(hl.color);
                                  return (
                                    <div
                                      key={hl.id}
                                      className="qj-highlight-card"
                                      style={{
                                        backgroundColor: hl.color,
                                        borderLeft: tier
                                          ? `3px solid ${tier.accent}`
                                          : undefined,
                                      }}
                                    >
                                      {tier && (
                                        <span
                                          className="qj-hl-tier-tag"
                                          style={{ color: tier.accent }}
                                        >
                                          {tier.label}
                                        </span>
                                      )}
                                      <MaskedReviewText
                                        text={hl.text}
                                        maskMode={tapeSettings.highlightMask}
                                        clickCycle={tapeSettings.click}
                                        seed={(hl.pos ?? 7) + 11}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            </section>
                          ))}
                      </div>
                    ) : (
                      <p className="qj-highlight-empty">
                        在全文编辑中选中文字并添加荧光笔高亮后，即可在此汇总复盘。
                      </p>
                    )}
                  </div>
                )}
                <div
                  ref={editorContainerRef}
                  className={
                    "editor-host" +
                    (highlightOnly || underlineOnly || tapeOnly
                      ? " is-hidden"
                      : "")
                  }
                  data-tape-hover={tapeSettings.hover}
                  data-tape-click={tapeSettings.click}
                  data-hl-mask={tapeSettings.highlightMask}
                  data-ul-mask={tapeSettings.underlineMask}
                  onContextMenu={(e) => {
                    if (!editor || editor.isDestroyed || !canVisualEdit) return;
                    const target = e.target as HTMLElement | null;
                    if (!target?.closest("table")) return;
                    const coords = editor.view.posAtCoords({
                      left: e.clientX,
                      top: e.clientY,
                    });
                    if (!coords) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setFormatOpen(false);
                    setInsertMenu(false);
                    setOutlineOpen(false);
                    setFileMenuOpen(false);
                    if (!(editor.state.selection instanceof CellSelection)) {
                      editor.commands.setTextSelection(coords.pos);
                    }
                    setTableMenu({ top: e.clientY, left: e.clientX });
                  }}
                  style={{
                    color:
                      note.format === "qingji" &&
                      !(
                        activeEditorStyle === "compact" &&
                        documentColor.toUpperCase() === "#2B332C"
                      )
                        ? documentColor
                        : undefined,
                  }}
                >
                  {editor && canVisualEdit && !clipMode && (
                    <BlockControls
                      editor={editor}
                      containerRef={editorContainerRef}
                      editable={canVisualEdit}
                      onAnnotateBlock={
                        note.format === "qingji" && canVisualEdit
                          ? handleAddBlockAnnotation
                          : undefined
                      }
                      onSinkBlock={
                        note.format === "qingji" && !android && !readOnly
                          ? (pos) => void sinkToSubpage("block", pos)
                          : undefined
                      }
                      onOpenInsertMenu={(pos, coords) => {
                        try {
                          if (!editor || editor.isDestroyed) return;
                          const size = editor.state.doc.content.size;
                          const safe = Math.max(0, Math.min(pos + 1, size));
                          editor.chain().focus().setTextSelection(safe).run();
                          setFormatOpen(false);
                          setInsertCoords(coords);
                          setInsertMenu(true);
                          setInsertQuery("");
                          setInsertIndex(0);
                        } catch {
                          /* ignore stale selection */
                        }
                      }}
                    />
                  )}
                  {draftPrompt && (
                    <div className="qj-draft-banner" role="alert">
                      <span className="qj-draft-banner-text">
                        检测到{" "}
                        {new Date(draftPrompt.at).toLocaleString("zh-CN", {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}{" "}
                        的未保存草稿
                      </span>
                      <div className="qj-draft-banner-actions">
                        <button
                          type="button"
                          className="qj-draft-banner-btn is-primary"
                          onClick={restoreDraft}
                        >
                          恢复
                        </button>
                        <button
                          type="button"
                          className="qj-draft-banner-btn"
                          onClick={discardDraft}
                        >
                          丢弃
                        </button>
                      </div>
                    </div>
                  )}
                  {clipMode &&
                    clipBlockGrips.map((grip) => (
                      <button
                        key={grip.pos}
                        type="button"
                        className={
                          "qj-clip-block-grip" +
                          (grip.clipped ? " is-clipped" : "")
                        }
                        style={{ top: grip.top, left: grip.left }}
                        title={
                          grip.clipped
                            ? "取消剪摘整块：点击从右侧剪摘笔记移除此段"
                            : "剪摘整块：点击把这一段完整采集到右侧新笔记"
                        }
                        aria-label={
                          grip.clipped ? "取消剪摘此块" : "剪摘此块"
                        }
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => void toggleClipBlockAtPos(grip.pos)}
                      >
                        <svg
                          width="12"
                          height="12"
                          viewBox="0 0 12 12"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <circle cx="2.5" cy="2.5" r="1" />
                          <circle cx="6" cy="2.5" r="1" />
                          <circle cx="9.5" cy="2.5" r="1" />
                          <circle cx="2.5" cy="6" r="1" />
                          <circle cx="6" cy="6" r="1" />
                          <circle cx="9.5" cy="6" r="1" />
                          <circle cx="2.5" cy="9.5" r="1" />
                          <circle cx="6" cy="9.5" r="1" />
                          <circle cx="9.5" cy="9.5" r="1" />
                        </svg>
                      </button>
                    ))}
                  {clipMode && clipSelectionBar && (
                    <div
                      className="qj-clip-sel-bar"
                      style={{
                        top: clipSelectionBar.top,
                        left: clipSelectionBar.left,
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                    >
                      <button
                        type="button"
                        className={
                          "qj-clip-sel-btn is-icon" +
                          (clipSelectionBar.clipped ? " is-active" : "")
                        }
                        title="剪摘成文：把选中的这段内容追加到右侧新建笔记"
                        aria-label="剪摘成文"
                        onClick={() => {
                          performClipOnRange(
                            clipSelectionBar.from,
                            clipSelectionBar.to,
                            "clip",
                          );
                          setClipSelectionBar((prev) =>
                            prev ? { ...prev, clipped: true } : null,
                          );
                        }}
                      >
                        <Scissors size={14} />
                      </button>
                      <button
                        type="button"
                        className="qj-clip-sel-btn is-icon is-unclip"
                        title="取消剪摘：移除这段文字的剪摘标记"
                        aria-label="取消剪摘"
                        onClick={() => {
                          performClipOnRange(
                            clipSelectionBar.from,
                            clipSelectionBar.to,
                            "unclip",
                          );
                          setClipSelectionBar((prev) =>
                            prev ? { ...prev, clipped: false } : null,
                          );
                        }}
                      >
                        <Eraser size={14} />
                      </button>
                    </div>
                  )}
                  <EditorContent editor={editor} />
                  {editor && editorReady && (
                    <TapeQuickMenu editor={editor} enabled={!readOnly && !clipMode} />
                  )}
                  {conflictOpen && (
                    <ConflictMergeDialog
                      root={root}
                      android={android === true}
                      notePath={note.path}
                      noteFormat={note.format}
                      onClose={() => setConflictOpen(false)}
                      onApplied={(content) => {
                        void (async () => {
                          try {
                            const data = await readNote(
                              android === true,
                              root,
                              note.path,
                            );
                            revision.current = data.revision;
                            latest.current = data.content;
                            saved.current = data.content;
                            const parsed =
                              note.format === "qingji"
                                ? decodeDocument(data.content).content
                                : data.content;
                            editor?.commands.setContent(parsed, {
                              emitUpdate: false,
                            });
                            clearNoteDraft(root, note.path);
                            setDraftPrompt(null);
                            setSaveState("已保存");
                          } catch (e) {
                            setError(errorText(e));
                          }
                        })();
                      }}
                    />
                  )}
                  {historyOpen &&
                    (() => {
                      const visibleItems = historyOnlyMilestones
                        ? historyItems.filter(
                            (it) => it.pinned || it.trigger !== "auto",
                          )
                        : historyItems;
                      const grouped = groupHistoryByDay(visibleItems);
                      const selectedItem =
                        historyItems.find(
                          (it) => it.id === historyPreview?.id,
                        ) ?? null;
                      const selectedLabel = selectedItem
                        ? new Date(selectedItem.createdAtMs).toLocaleTimeString(
                            "zh-CN",
                            {
                              hour: "2-digit",
                              minute: "2-digit",
                            },
                          )
                        : "选中版本";
                      const diffOldContent =
                        historyCompareTarget === "prev"
                          ? (historyPrevPreview?.content ?? "")
                          : (historyPreview?.content ?? "");
                      const diffNewContent =
                        historyCompareTarget === "prev"
                          ? (historyPreview?.content ?? "")
                          : latest.current;
                      const diffBlocks =
                        historyPreview && historyViewMode === "diff"
                          ? computeBlockDiff(
                              extractReadableBlocks(
                                diffOldContent,
                                note.format,
                              ),
                              extractReadableBlocks(
                                diffNewContent,
                                note.format,
                              ),
                            )
                          : [];
                      const compareLabel =
                        historyCompareTarget === "prev"
                          ? historyPrevPreview?.id
                            ? `${historyPrevPreview.label} → ${selectedLabel}（本次变动）`
                            : `初始版本 → ${selectedLabel}（首次记录）`
                          : `${selectedLabel} → 当前文档`;
                      return (
                        <div
                          className="qj-history-backdrop"
                          onMouseDown={() => setHistoryOpen(false)}
                        >
                          <div
                            className="qj-history-panel"
                            role="dialog"
                            aria-label="历史版本"
                            onMouseDown={(event) => event.stopPropagation()}
                          >
                            <header className="qj-history-head">
                              <div className="qj-history-title">
                                <strong>历史版本</strong>
                                <span>
                                  {historyItems.length} 个版本 · 关键帧 + 增量压缩
                                </span>
                              </div>
                              <div className="qj-history-head-actions">
                                {!android && (
                                  <form
                                    className="qj-history-milestone-form"
                                    onSubmit={(e) => {
                                      e.preventDefault();
                                      void saveMilestone();
                                    }}
                                  >
                                    <input
                                      type="text"
                                      placeholder="里程碑备注（可选）"
                                      value={milestoneLabel}
                                      onChange={(e) =>
                                        setMilestoneLabel(e.target.value)
                                      }
                                    />
                                    <button type="submit">保存里程碑</button>
                                  </form>
                                )}
                                <button
                                  type="button"
                                  className="qj-history-close"
                                  aria-label="关闭"
                                  onClick={() => setHistoryOpen(false)}
                                >
                                  <X size={15} />
                                </button>
                              </div>
                            </header>
                            <div className="qj-history-body">
                              <div className="qj-history-sidebar">
                                <div className="qj-history-filter-bar">
                                  <button
                                    type="button"
                                    className={
                                      !historyOnlyMilestones ? "active" : ""
                                    }
                                    onClick={() =>
                                      setHistoryOnlyMilestones(false)
                                    }
                                  >
                                    全部
                                  </button>
                                  <button
                                    type="button"
                                    className={
                                      historyOnlyMilestones ? "active" : ""
                                    }
                                    onClick={() =>
                                      setHistoryOnlyMilestones(true)
                                    }
                                  >
                                    重要节点
                                  </button>
                                </div>
                                <div className="qj-history-list">
                                  {grouped.map((grp) => (
                                    <div
                                      key={grp.group}
                                      className="qj-history-day-group"
                                    >
                                      <div className="qj-history-day-label">
                                        {grp.group}
                                      </div>
                                      {grp.items.map((item) => (
                                        <button
                                          key={item.id}
                                          type="button"
                                          className={
                                            "qj-history-item" +
                                            (historyPreview?.id === item.id
                                              ? " active"
                                              : "")
                                          }
                                          onClick={() =>
                                            void previewSnapshot(item.id)
                                          }
                                        >
                                          <div className="qj-history-item-top">
                                            <strong>
                                              {new Date(
                                                item.createdAtMs,
                                              ).toLocaleTimeString("zh-CN", {
                                                hour: "2-digit",
                                                minute: "2-digit",
                                              })}
                                            </strong>
                                            <span
                                              className={
                                                "qj-history-trigger " +
                                                (item.pinned ||
                                                item.trigger !== "auto"
                                                  ? "is-milestone"
                                                  : "")
                                              }
                                            >
                                              {historyTriggerLabel(
                                                item.trigger,
                                              )}
                                            </span>
                                          </div>
                                          {item.label && (
                                            <div className="qj-history-item-label">
                                              {item.label}
                                            </div>
                                          )}
                                          <div className="qj-history-item-meta">
                                            <span>
                                              {item.deltaChars > 0
                                                ? `+${item.deltaChars}`
                                                : item.deltaChars < 0
                                                  ? `${item.deltaChars}`
                                                  : "±0"}{" "}
                                              字
                                            </span>
                                            <span>
                                              {Math.max(
                                                1,
                                                Math.round(item.bytes / 1024),
                                              )}{" "}
                                              KB
                                            </span>
                                          </div>
                                        </button>
                                      ))}
                                    </div>
                                  ))}
                                  {!historyLoading &&
                                    visibleItems.length === 0 && (
                                      <p className="qj-history-empty">
                                        还没有历史版本，编辑或保存里程碑后会记录在这里。
                                      </p>
                                    )}
                                </div>
                              </div>
                              <div className="qj-history-preview">
                                <div className="qj-history-preview-bar">
                                  <div className="qj-history-bar-left">
                                    <div className="qj-history-mode-switch">
                                      <button
                                        type="button"
                                        className={
                                          historyViewMode === "diff"
                                            ? "active"
                                            : ""
                                        }
                                        onClick={() =>
                                          setHistoryViewMode("diff")
                                        }
                                      >
                                        变动对比
                                      </button>
                                      <button
                                        type="button"
                                        className={
                                          historyViewMode === "preview"
                                            ? "active"
                                            : ""
                                        }
                                        onClick={() =>
                                          setHistoryViewMode("preview")
                                        }
                                      >
                                        完整预览
                                      </button>
                                    </div>
                                    {historyViewMode === "diff" && (
                                      <div
                                        className="qj-history-mode-switch"
                                        role="group"
                                        aria-label="对比基准"
                                      >
                                        <button
                                          type="button"
                                          className={
                                            historyCompareTarget === "prev"
                                              ? "active"
                                              : ""
                                          }
                                          onClick={() =>
                                            setHistoryCompareTarget("prev")
                                          }
                                        >
                                          对比上一版本
                                        </button>
                                        <button
                                          type="button"
                                          className={
                                            historyCompareTarget === "current"
                                              ? "active"
                                              : ""
                                          }
                                          onClick={() =>
                                            setHistoryCompareTarget("current")
                                          }
                                        >
                                          对比当前文档
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  {historyPreview && (
                                    <button
                                      type="button"
                                      className="qj-history-copy-btn"
                                      onClick={() => {
                                        const text = snapshotPreviewText(
                                          historyPreview.content,
                                          note.format,
                                        );
                                        void navigator.clipboard
                                          ?.writeText(text)
                                          .then(() =>
                                            setExportMessage(
                                              "已复制该历史版本全文",
                                            ),
                                          )
                                          .catch(() => {});
                                      }}
                                    >
                                      复制全文
                                    </button>
                                  )}
                                </div>
                                {historyPreview ? (
                                  historyViewMode === "diff" ? (
                                    <HistoryDiffView
                                      blocks={diffBlocks}
                                      compareLabel={compareLabel}
                                      isInitialVersion={
                                        historyCompareTarget === "prev" &&
                                        !historyPrevPreview?.id
                                      }
                                    />
                                  ) : (
                                    <HistoryVisualPreview
                                      content={historyPreview.content}
                                      format={note.format}
                                    />
                                  )
                                ) : (
                                  <pre>
                                    {historyLoading
                                      ? "加载中…"
                                      : "选择左侧版本查看内容"}
                                  </pre>
                                )}
                                <footer className="qj-history-footer">
                                  <span>
                                    恢复前会自动备份当前版本，随时可反悔
                                  </span>
                                  <button
                                    type="button"
                                    className="qj-history-restore"
                                    disabled={!historyPreview}
                                    onClick={() => void restoreHistory()}
                                  >
                                    恢复此版本
                                  </button>
                                </footer>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  {tableMenu && editor && isInTable && (
                    <TableCellMenu
                      editor={editor}
                      position={tableMenu}
                      onClose={() => setTableMenu(null)}
                      onInsertFormula={() => {
                        setTableMenu(null);
                        openFormula();
                      }}
                    />
                  )}
                </div>
                {underlineOnly && (
                  <div className="qj-highlight-summary qj-editor-highlight-summary qj-underline-summary">
                    <div className="qj-highlight-banner">
                      <div className="qj-highlight-banner-left">
                        <UnderlineIcon size={14} />
                        <span>
                          {underlineSummary.totalCount > 0
                            ? `已汇总本文 ${underlineSummary.totalCount} 处划线标注 · 当前为只读复盘视图`
                            : "当前笔记暂无划线标注 · 当前为只读复盘视图"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="qj-highlight-banner-action"
                        onClick={() => setUnderlineViewModeExclusive("full")}
                      >
                        返回全文编辑
                      </button>
                    </div>
                    <div className="qj-highlight-groups">
                      {underlineSummary.groups.length === 0 ? (
                        <p className="qj-highlight-empty">
                          当前笔记暂无划线标注
                        </p>
                      ) : (
                        underlineSummary.groups.map((group) => (
                          <section
                            key={group.sectionKey}
                            className="qj-highlight-group"
                          >
                            <div className="qj-highlight-group-head">
                              <span className="qj-highlight-group-title">
                                {group.sectionPath}
                              </span>
                              <span className="qj-highlight-group-count">
                                {group.items.length}
                              </span>
                            </div>
                            <ul className="qj-highlight-section-list">
                              {group.items.map((item) => {
                                const block = item.blockKind === "codeBlock";
                                return (
                                  <li
                                    key={item.id}
                                    className={
                                      "qj-highlight-row qj-underline-row" +
                                      (block ? " is-code" : "")
                                    }
                                    style={
                                      {
                                        ["--qj-ul-color" as string]:
                                          item.color,
                                        ["--qj-ul-style" as string]:
                                          item.style,
                                        ["--qj-ul-thickness" as string]:
                                          item.thickness,
                                      } as React.CSSProperties
                                    }
                                  >
                                    <MaskedReviewText
                                      text={item.text}
                                      maskMode={tapeSettings.underlineMask}
                                      clickCycle={tapeSettings.click}
                                      seed={(item.pos ?? 7) + 17}
                                      className="qj-highlight-row-text qj-underline-row-text"
                                    />
                                  </li>
                                );
                              })}
                            </ul>
                          </section>
                        ))
                      )}
                    </div>
                  </div>
                )}
                {tapeOnly && (
                  <div className="qj-highlight-summary qj-editor-highlight-summary qj-tape-summary">
                    <div className="qj-highlight-banner">
                      <div className="qj-highlight-banner-left">
                        <Layers size={14} />
                        <span>
                          {tapeSummary.totalCount > 0
                            ? `已汇总本文 ${tapeSummary.totalCount} 处记忆胶布 · 点击可局部/全部揭晓`
                            : "当前笔记暂无记忆胶布 · 当前为只读复盘视图"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="qj-highlight-banner-action"
                        onClick={() => setTapeViewModeExclusive("full")}
                      >
                        返回全文编辑
                      </button>
                    </div>
                    <div className="qj-highlight-groups">
                      {tapeSummary.groups.length === 0 ? (
                        <p className="qj-highlight-empty">
                          当前笔记暂无记忆胶布
                        </p>
                      ) : (
                        tapeSummary.groups.map((group) => (
                          <section
                            key={group.sectionKey}
                            className="qj-highlight-group"
                          >
                            <div className="qj-highlight-group-head">
                              <span className="qj-highlight-group-title">
                                {group.sectionPath}
                              </span>
                              <span className="qj-highlight-group-count">
                                {group.items.length}
                              </span>
                            </div>
                            <ul className="qj-highlight-section-list">
                              {group.items.map((item) => {
                                const block = item.blockKind === "codeBlock";
                                return (
                                  <li
                                    key={item.id}
                                    className={
                                      "qj-highlight-row qj-tape-row" +
                                      (block ? " is-code" : "")
                                    }
                                  >
                                    <MaskedReviewText
                                      text={item.text}
                                      maskMode={item.mode}
                                      clickCycle={tapeSettings.click}
                                      seed={item.seed}
                                      className="qj-highlight-row-text qj-tape-row-text"
                                    />
                                  </li>
                                );
                              })}
                            </ul>
                          </section>
                        ))
                      )}
                    </div>
                  </div>
                )}
                {canVisualEdit && !highlightOnly && !underlineOnly && !tapeOnly && (
                  <div className="insert-prompt-wrap">
                    <button
                      type="button"
                      className="insert-prompt"
                      aria-label="继续写"
                      aria-expanded={insertMenu}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setFormatOpen(false);
                        setInsertCoords(null);
                        setInsertMenu(!insertMenu);
                        setInsertQuery("");
                        setInsertIndex(0);
                      }}
                    />
                  </div>
                )}
                {insertMenu && canVisualEdit && (
                  <div
                    ref={insertMenuRef}
                    className={
                      "insert-menu qj-insert-grouped " +
                      (insertCoords ? "floating" : "")
                    }
                    style={
                      insertCoords
                        ? { top: insertCoords.top, left: insertCoords.left }
                        : undefined
                    }
                  >
                    <input
                      autoFocus
                      placeholder="搜索内容块"
                      value={insertQuery}
                      onChange={(e) => {
                        setInsertQuery(e.target.value);
                        setInsertIndex(0);
                        setInsertSubGroup(null);
                        setInsertSubIndex(0);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          if (insertSubGroup) {
                            e.preventDefault();
                            setInsertSubGroup(null);
                            return;
                          }
                          setInsertMenu(false);
                          return;
                        }
                        if (insertTrimmedQuery) {
                          if (e.key === "ArrowDown" && insertFilteredFlat.length) {
                            e.preventDefault();
                            setInsertIndex(
                              (i) => (i + 1) % insertFilteredFlat.length,
                            );
                          } else if (
                            e.key === "ArrowUp" &&
                            insertFilteredFlat.length
                          ) {
                            e.preventDefault();
                            setInsertIndex(
                              (i) =>
                                (i + insertFilteredFlat.length - 1) %
                                insertFilteredFlat.length,
                            );
                          } else if (
                            e.key === "Enter" &&
                            insertFilteredFlat[insertIndex]
                          ) {
                            e.preventDefault();
                            insertBlock(insertFilteredFlat[insertIndex].kind);
                          }
                          return;
                        }
                        const activeGroup = insertSubGroup
                          ? insertMenuEntries.find(
                              (entry) =>
                                entry.type === "group" &&
                                entry.id === insertSubGroup,
                            )
                          : undefined;
                        if (activeGroup && activeGroup.type === "group") {
                          const len = activeGroup.items.length;
                          if (e.key === "ArrowDown" && len) {
                            e.preventDefault();
                            setInsertSubIndex((i) => (i + 1) % len);
                          } else if (e.key === "ArrowUp" && len) {
                            e.preventDefault();
                            setInsertSubIndex((i) => (i + len - 1) % len);
                          } else if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            setInsertSubGroup(null);
                          } else if (
                            e.key === "Enter" &&
                            activeGroup.items[insertSubIndex]
                          ) {
                            e.preventDefault();
                            insertBlock(activeGroup.items[insertSubIndex].kind);
                          }
                          return;
                        }
                        const total = insertMenuEntries.length;
                        if (e.key === "ArrowDown" && total) {
                          e.preventDefault();
                          setInsertIndex((i) => (i + 1) % total);
                        } else if (e.key === "ArrowUp" && total) {
                          e.preventDefault();
                          setInsertIndex((i) => (i + total - 1) % total);
                        } else if (e.key === "ArrowRight") {
                          const entry = insertMenuEntries[insertIndex];
                          if (entry?.type === "group") {
                            e.preventDefault();
                            setInsertSubGroup(entry.id);
                            setInsertSubIndex(0);
                          }
                        } else if (e.key === "Enter") {
                          const entry = insertMenuEntries[insertIndex];
                          if (!entry) return;
                          e.preventDefault();
                          if (entry.type === "leaf") {
                            insertBlock(entry.item.kind);
                          } else {
                            setInsertSubGroup(entry.id);
                            setInsertSubIndex(0);
                          }
                        }
                      }}
                    />
                    {insertTrimmedQuery ? (
                      <div className="qj-insert-flat-list">
                        {insertFilteredFlat.length === 0 ? (
                          <div className="qj-insert-empty">没有匹配的内容块</div>
                        ) : (
                          insertFilteredFlat.map((item, index) => (
                            <button
                              key={item.kind}
                              type="button"
                              className={
                                "qj-insert-leaf" +
                                (index === insertIndex ? " active" : "") +
                                (item.calloutColor
                                  ? " qj-insert-callout-item"
                                  : "") +
                                (item.headingLevel
                                  ? ` qj-insert-h qj-insert-h${item.headingLevel}`
                                  : "")
                              }
                              style={
                                item.calloutColor
                                  ? { color: item.calloutColor }
                                  : undefined
                              }
                              onMouseEnter={() => setInsertIndex(index)}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => insertBlock(item.kind)}
                            >
                              {item.calloutColor && (
                                <span
                                  className="qj-insert-callout-dot"
                                  style={{ backgroundColor: item.calloutColor }}
                                  aria-hidden="true"
                                />
                              )}
                              {item.headingLevel && (
                                <span className="qj-insert-h-badge">
                                  H{item.headingLevel}
                                </span>
                              )}
                              <span className="qj-insert-leaf-label">
                                {item.label}
                              </span>
                              {item.groupLabel && (
                                <span className="qj-insert-leaf-group">
                                  {item.groupLabel}
                                </span>
                              )}
                            </button>
                          ))
                        )}
                      </div>
                    ) : (
                      <div className="qj-insert-root-list">
                        {insertMenuEntries.map((entry, index) => {
                          if (entry.type === "leaf") {
                            return (
                              <button
                                key={entry.item.kind}
                                type="button"
                                className={
                                  "qj-insert-leaf" +
                                  (index === insertIndex && !insertSubGroup
                                    ? " active"
                                    : "")
                                }
                                onMouseEnter={() => {
                                  setInsertIndex(index);
                                  setInsertSubGroup(null);
                                }}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => insertBlock(entry.item.kind)}
                              >
                                <span className="qj-insert-leaf-label">
                                  {entry.item.label}
                                </span>
                              </button>
                            );
                          }
                          const isOpen = insertSubGroup === entry.id;
                          return (
                            <div
                              key={entry.id}
                              className={
                                "qj-insert-group-row" +
                                (isOpen ? " is-open" : "")
                              }
                              onMouseEnter={() => {
                                setInsertIndex(index);
                                setInsertSubGroup(entry.id);
                                setInsertSubIndex(0);
                              }}
                            >
                              <button
                                type="button"
                                className={
                                  "qj-insert-group-btn" +
                                  (index === insertIndex || isOpen
                                    ? " active"
                                    : "")
                                }
                                aria-expanded={isOpen}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => {
                                  setInsertIndex(index);
                                  setInsertSubGroup((prev) =>
                                    prev === entry.id ? null : entry.id,
                                  );
                                  setInsertSubIndex(0);
                                }}
                              >
                                <span>{entry.label}</span>
                                <ChevronRight
                                  size={13}
                                  className="qj-insert-chevron"
                                />
                              </button>
                              {isOpen && (
                                <div
                                  ref={(el) => {
                                    if (!el) return;
                                    el.style.top = "-6px";
                                    el.style.left = "calc(100% + 6px)";
                                    el.style.right = "auto";
                                    const rect = el.getBoundingClientRect();
                                    const pad = 12;
                                    if (rect.bottom > window.innerHeight - pad) {
                                      const shift =
                                        rect.bottom - (window.innerHeight - pad);
                                      const clampedShift = Math.min(
                                        shift,
                                        Math.max(0, rect.top - pad),
                                      );
                                      el.style.top = `${-6 - clampedShift}px`;
                                    }
                                    if (rect.right > window.innerWidth - pad) {
                                      el.style.left = "auto";
                                      el.style.right = "calc(100% + 6px)";
                                    }
                                    el.style.maxHeight = `${Math.max(160, window.innerHeight - pad * 2)}px`;
                                    el.style.overflowY = "auto";
                                  }}
                                  className={
                                    "qj-insert-subpanel" +
                                    (entry.id === "headings"
                                      ? " is-headings"
                                      : "")
                                  }
                                >
                                  {entry.items.map((item, subIdx) => (
                                    <button
                                      key={item.kind}
                                      type="button"
                                      className={
                                        "qj-insert-leaf" +
                                        (subIdx === insertSubIndex
                                          ? " active"
                                          : "") +
                                        (item.calloutColor
                                          ? " qj-insert-callout-item"
                                          : "") +
                                        (item.headingLevel
                                          ? ` qj-insert-h qj-insert-h${item.headingLevel}`
                                          : "")
                                      }
                                      style={
                                        item.calloutColor
                                          ? { color: item.calloutColor }
                                          : undefined
                                      }
                                      onMouseEnter={() =>
                                        setInsertSubIndex(subIdx)
                                      }
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => insertBlock(item.kind)}
                                    >
                                      {item.calloutColor && (
                                        <span
                                          className="qj-insert-callout-dot"
                                          style={{
                                            backgroundColor: item.calloutColor,
                                          }}
                                          aria-hidden="true"
                                        />
                                      )}
                                      {item.headingLevel && (
                                        <span className="qj-insert-h-badge">
                                          H{item.headingLevel}
                                        </span>
                                      )}
                                      <span className="qj-insert-leaf-label">
                                        {item.label}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          {editorSettings.showWordCount && (
            <footer className="doc-word-stats">
              <span>
                {wordStats.words} 字 · 预计阅读 {wordStats.minutes} 分钟
              </span>
            </footer>
          )}
        </article>
        {!(qaCompareOpen && !source && editor && qaStats.total > 0) &&
          dockedFormatPopover}
        {annotationsOpen && !source && note.format === "qingji" && (
          <MarginNotesPane
            containerRef={scrollHostRef}
            anchors={annotationAnchors}
            annotations={annotations}
            mode={mobileMode ? "compact" : annotationMode}
            onChangeMode={setAnnotationMode}
            activeId={activeAnnotationId}
            hoveredId={hoveredAnnotationId}
            autoFocusId={autoFocusAnnotationId}
            flashSignal={flashAnnotation}
            editable={canVisualEdit}
            mobileMode={mobileMode}
            root={root}
            notePath={note.path}
            android={android}
            onSelect={handleSelectAnnotation}
            onHover={setHoveredAnnotationId}
            onUpdateText={handleUpdateAnnotationText}
            onCommitSave={(id, text) => {
              handleUpdateAnnotationText(id, text);
              void save();
            }}
            onChangeColor={handleChangeAnnotationColor}
            onPickImages={(id) => void handlePickAnnotationImages(id)}
            onAppendImages={handleAppendAnnotationImages}
            onRemoveImage={handleRemoveAnnotationImage}
            onDelete={handleDeleteAnnotation}
            onClose={() => setAnnotationsOpen(false)}
          />
        )}
        {annotationsOpen &&
          !mobileMode &&
          !source &&
          note.format === "qingji" &&
          annotationMode === "standard" && (
            <MarginNotesConnectors
              containerRef={scrollHostRef}
              anchors={annotationAnchors}
              activeId={activeAnnotationId}
              hoveredId={hoveredAnnotationId}
            />
          )}
        {compactAnnoHover &&
          !annotationsOpen &&
          !mobileMode &&
          annotationMode === "compact" && (
            <div
              className="qj-anno-hover-tip"
              style={{
                top: compactAnnoHover.top,
                left: compactAnnoHover.left,
              }}
              role="tooltip"
            >
              <span className="qj-anno-hover-num">
                {formatCircledNumber(compactAnnoHover.index)}
              </span>
              <span className="qj-anno-hover-text">
                {compactAnnoHover.text}
              </span>
            </div>
          )}
        </div>
        {highlightSplit && !source && editor && (
          <>
          <div
            className="qj-split-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整高亮对照边栏宽度"
            title="左右拖动调整宽度"
            onMouseDown={startSplitResize}
          />
          <aside
            className="qj-highlight-margin"
            style={{ width: splitWidth }}
            aria-label="高亮对照边栏"
          >
            <div className="qj-highlight-margin-head">
              <div className="qj-highlight-margin-title">
                <Highlighter size={14} />
                <span>高亮摘录</span>
                <span className="qj-highlight-margin-count">
                  共 {highlightSummary.totalCount} 处
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="qj-margin-digest-btn"
                  disabled={highlightSummary.totalCount === 0}
                  title="合辑成文：把全部高亮摘录合并生成一篇独立笔记"
                  onClick={() => void exportReviewDigestNote("highlight")}
                >
                  成文
                </button>
                <button
                  type="button"
                  className="qj-highlight-margin-close"
                  title="刷新高亮对照：重新扫描并同步正文中的所有高亮片段"
                  aria-label="立即同步高亮摘录"
                  onClick={syncReviewSummariesNow}
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  type="button"
                  className="qj-highlight-margin-close"
                  title="关闭高亮边栏：收起右侧高亮对照面板"
                  aria-label="关闭高亮对照边栏"
                  onClick={() => setHighlightViewMode("full")}
                >
                  <X size={14} />
                </button>
              </div>
            </div>

            {highlightColorStats.length > 0 && (
              <div className="qj-highlight-margin-stats">
                <div className="qj-highlight-color-dots">
                  {highlightColorStats.map(({ color, count }) => (
                    <span key={color} className="qj-highlight-color-stat">
                      <span
                        className="qj-highlight-color-dot"
                        style={{ backgroundColor: color }}
                      />
                      <span>{count}</span>
                    </span>
                  ))}
                </div>
                <span className="qj-highlight-sync-badge">实时同步</span>
              </div>
            )}

            <div className="qj-highlight-margin-list">
              {highlightSummary.groups.length > 0 ? (
                highlightSummary.groups.map((group) => (
                  <section
                    key={group.sectionKey}
                    className="qj-highlight-margin-group"
                  >
                    <div className="qj-highlight-margin-group-head">
                      <span>{group.sectionPath}</span>
                    </div>
                    <div className="qj-highlight-margin-cards">
                      {group.items.map((hl) => {
                        const isPickerOpen = activeExcerptId === hl.id;
                        const updateHighlightColorAtPos = (newColor: string | null) => {
                          if (!editor || !editor.isEditable || hl.pos === undefined) return;
                          const markType = editor.state.schema.marks.highlight;
                          if (!markType) return;
                          const doc = editor.state.doc;
                          const probePos = Math.max(0, Math.min(hl.pos, doc.content.size));
                          const $pos = doc.resolve(probePos);
                          const parent = $pos.parent;
                          const parentStart = $pos.start();
                          let targetIdx = -1;
                          let offset = 0;
                          for (let i = 0; i < parent.childCount; i++) {
                            const child = parent.child(i);
                            const from = parentStart + offset;
                            const to = from + child.nodeSize;
                            if (
                              probePos >= from &&
                              probePos <= to &&
                              markType.isInSet(child.marks)
                            ) {
                              targetIdx = i;
                              break;
                            }
                            offset += child.nodeSize;
                          }
                          if (targetIdx === -1) return;
                          const origColor = markType.isInSet(parent.child(targetIdx).marks)?.attrs.color;
                          let startIdx = targetIdx;
                          while (
                            startIdx > 0 &&
                            markType.isInSet(parent.child(startIdx - 1).marks)?.attrs.color === origColor
                          ) startIdx--;
                          let endIdx = targetIdx;
                          while (
                            endIdx + 1 < parent.childCount &&
                            markType.isInSet(parent.child(endIdx + 1).marks)?.attrs.color === origColor
                          ) endIdx++;
                          let fromPos = parentStart;
                          for (let i = 0; i < startIdx; i++) fromPos += parent.child(i).nodeSize;
                          let toPos = fromPos;
                          for (let i = startIdx; i <= endIdx; i++) toPos += parent.child(i).nodeSize;
                          const tr = editor.state.tr;
                          if (newColor === null) {
                            tr.removeMark(fromPos, toPos, markType);
                          } else {
                            tr.addMark(fromPos, toPos, markType.create({ color: newColor }));
                          }
                          editor.view.dispatch(tr);
                          setActiveExcerptId(null);
                        };
                        return (
                          <div key={hl.id} className="qj-highlight-margin-card-wrap">
                            <button
                              type="button"
                              className={
                                "qj-highlight-margin-card " +
                                (isPickerOpen ? "picker-open" : "")
                              }
                              title="单击切换重要色卡 · 双击跳转原文"
                              onClick={() =>
                                setActiveExcerptId((prev) =>
                                  prev === hl.id ? null : hl.id,
                                )
                              }
                              onDoubleClick={() => {
                                if (!editor) return;
                                setActiveExcerptId(null);
                                const from = hl.pos ?? 0;
                                locateAndFlashReviewBlock(from, from + Math.max(1, hl.text.length));
                              }}
                            >
                              <div
                                className="qj-highlight-margin-excerpt"
                                style={{ backgroundColor: hl.color }}
                              >
                                <MaskedReviewText
                                  text={hl.text}
                                  maskMode={tapeSettings.highlightMask}
                                  clickCycle={tapeSettings.click}
                                  seed={(hl.pos ?? 7) + 11}
                                />
                              </div>
                            </button>
                            {isPickerOpen && !readOnly && !editLocked && (
                              <div
                                className="qj-highlight-tier-popover"
                                role="toolbar"
                                aria-label="切换高亮等级"
                              >
                                {HIGHLIGHT_TIERS.map((tier) => (
                                  <button
                                    key={tier.id}
                                    type="button"
                                    className={
                                      "qj-highlight-tier-chip " +
                                      (hl.color.toLowerCase() === tier.bg.toLowerCase()
                                        ? "active"
                                        : "")
                                    }
                                    style={{
                                      backgroundColor: tier.bg,
                                      color: tier.accent,
                                    }}
                                    onClick={() => updateHighlightColorAtPos(tier.bg)}
                                  >
                                    {tier.label}
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  className="qj-highlight-tier-remove"
                                  onClick={() => updateHighlightColorAtPos(null)}
                                >
                                  取消
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))
              ) : (
                <p className="qj-highlight-margin-empty">
                  在左侧划词并点击荧光笔高亮，即可在此实时查看摘录汇总与总数。
                </p>
              )}
            </div>

            <div className="qj-highlight-margin-foot">
              单击切换重要等级 · 双击直接跳转原文
            </div>
          </aside>
          </>
        )}
        {underlineSplit && !source && editor && (
          <>
          <div
            className="qj-split-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整划线对照边栏宽度"
            title="左右拖动调整宽度"
            onMouseDown={startSplitResize}
          />
          <aside
            className="qj-highlight-margin qj-underline-margin"
            style={{ width: splitWidth }}
            aria-label="划线对照边栏"
          >
            <div className="qj-highlight-margin-head">
              <div className="qj-highlight-margin-title">
                <UnderlineIcon size={14} />
                <span>划线摘录</span>
                <span className="qj-highlight-margin-count">
                  共 {underlineSummary.totalCount} 处
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="qj-margin-digest-btn"
                  disabled={underlineSummary.totalCount === 0}
                  title="合辑成文：把全部划线摘录合并生成一篇独立笔记"
                  onClick={() => void exportReviewDigestNote("underline")}
                >
                  成文
                </button>
                <button
                  type="button"
                  className="qj-highlight-margin-close"
                  title="刷新划线对照：重新扫描并同步正文中的所有划线片段"
                  aria-label="立即同步划线摘录"
                  onClick={syncReviewSummariesNow}
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  type="button"
                  className="qj-highlight-margin-close"
                  title="关闭划线边栏：收起右侧划线对照面板"
                  aria-label="关闭划线对照边栏"
                  onClick={() => setUnderlineViewModeExclusive("full")}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="qj-highlight-margin-list">
              {underlineSummary.groups.length === 0 ? (
                <p className="qj-highlight-margin-empty">
                  当前笔记暂无划线标注
                </p>
              ) : (
                underlineSummary.groups.map((group) => (
                  <div
                    key={group.sectionKey}
                    className="qj-highlight-margin-group"
                  >
                    <div className="qj-highlight-margin-group-head">
                      {group.sectionTitle}
                      <span>{group.items.length}</span>
                    </div>
                    <div className="qj-highlight-margin-cards">
                      {group.items.map((item) => {
                        const block = item.blockKind === "codeBlock";
                        const isPickerOpen = activeUnderlineExcerptId === item.id;
                        const updateUnderlineAtPos = (
                          newAttrs:
                            | { color?: string; style?: string; thickness?: string }
                            | null,
                        ) => {
                          if (!editor || !editor.isEditable || item.pos === undefined)
                            return;
                          const markType = editor.state.schema.marks.underline;
                          if (!markType) return;
                          const doc = editor.state.doc;
                          const probePos = Math.max(0, Math.min(item.pos, doc.content.size));
                          const $pos = doc.resolve(probePos);
                          const parent = $pos.parent;
                          const parentStart = $pos.start();
                          let targetIdx = -1;
                          let offset = 0;
                          for (let i = 0; i < parent.childCount; i++) {
                            const child = parent.child(i);
                            const from = parentStart + offset;
                            const to = from + child.nodeSize;
                            if (
                              probePos >= from &&
                              probePos <= to &&
                              markType.isInSet(child.marks)
                            ) {
                              targetIdx = i;
                              break;
                            }
                            offset += child.nodeSize;
                          }
                          if (targetIdx === -1) return;
                          const targetChild = parent.child(targetIdx);
                          const origAttrs = markType.isInSet(targetChild.marks)?.attrs;
                          const attrsEqual = (a: any, b: any) =>
                            a?.color === b?.color &&
                            a?.style === b?.style &&
                            a?.thickness === b?.thickness;
                          let startIdx = targetIdx;
                          while (
                            startIdx > 0 &&
                            attrsEqual(
                              markType.isInSet(parent.child(startIdx - 1).marks)?.attrs,
                              origAttrs,
                            )
                          ) startIdx--;
                          let endIdx = targetIdx;
                          while (
                            endIdx + 1 < parent.childCount &&
                            attrsEqual(
                              markType.isInSet(parent.child(endIdx + 1).marks)?.attrs,
                              origAttrs,
                            )
                          ) endIdx++;
                          let fromPos = parentStart;
                          for (let i = 0; i < startIdx; i++) fromPos += parent.child(i).nodeSize;
                          let toPos = fromPos;
                          for (let i = startIdx; i <= endIdx; i++) toPos += parent.child(i).nodeSize;
                          const tr = editor.state.tr;
                          tr.removeMark(fromPos, toPos, markType);
                          if (newAttrs !== null) {
                            tr.addMark(fromPos, toPos, markType.create(newAttrs));
                          }
                          editor.view.dispatch(tr);
                        };
                        return (
                          <div
                            key={item.id}
                            className={
                              "qj-highlight-margin-card-wrap" +
                              (block ? " is-code" : "") +
                              (isPickerOpen ? " is-open" : "")
                            }
                          >
                            <button
                              type="button"
                              className="qj-highlight-margin-card qj-underline-margin-card"
                              style={
                                {
                                  ["--qj-ul-color" as string]: item.color,
                                  ["--qj-ul-style" as string]: item.style,
                                  ["--qj-ul-thickness" as string]: item.thickness,
                                  textDecorationThickness:
                                    item.thickness === "bold" ? "2px" : "1.5px",
                                } as React.CSSProperties
                              }
                              onClick={() => {
                                setActiveUnderlineExcerptId(
                                  isPickerOpen ? null : item.id,
                                );
                                if (
                                  item.from === undefined ||
                                  item.to === undefined
                                )
                                  return;
                                locateAndFlashReviewBlock(item.from, item.to);
                              }}
                              onDoubleClick={() => {
                                setActiveUnderlineExcerptId(null);
                                if (
                                  item.from === undefined ||
                                  item.to === undefined
                                )
                                  return;
                                locateAndFlashReviewBlock(item.from, item.to);
                              }}
                              title="单击切换颜色 · 双击红框定位原文"
                            >
                              <MaskedReviewText
                                text={item.text}
                                maskMode={tapeSettings.underlineMask}
                                clickCycle={tapeSettings.click}
                                seed={(item.pos ?? 7) + 17}
                              />
                            </button>
                            {isPickerOpen && !readOnly && !editLocked && (
                              <div
                                className="qj-underline-tier-popover"
                                role="toolbar"
                                aria-label="切换划线颜色"
                              >
                                {UNDERLINE_TIERS.map((tier) => (
                                  <button
                                    key={tier.id}
                                    type="button"
                                    className={
                                      "qj-ul-line-swatch " +
                                      (item.color.toLowerCase() ===
                                      tier.color.toLowerCase()
                                        ? "active"
                                        : "")
                                    }
                                    title={`${tier.label} · ${tier.desc}`}
                                    aria-label={tier.label}
                                    onClick={() => {
                                      updateUnderlineAtPos({
                                        color: tier.color,
                                        style: "solid",
                                        thickness: "normal",
                                      });
                                      setActiveUnderlineExcerptId(null);
                                    }}
                                  >
                                    <span
                                      className="qj-ul-line"
                                      style={{ backgroundColor: tier.color }}
                                    />
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  className="qj-ul-remove"
                                  onClick={() => {
                                    updateUnderlineAtPos(null);
                                    setActiveUnderlineExcerptId(null);
                                  }}
                                >
                                  取消划线
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="qj-highlight-margin-foot">
              单击定位并闪烁原文 · 再次点击切换颜色
            </div>
          </aside>
          </>
        )}
        {tapeSplit && !source && editor && !qaCompareOpen && (
          <>
          <div
            className="qj-split-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="调整胶布对照面板宽度"
            onPointerDown={startSplitResize}
          />
          <aside
            className="qj-highlight-margin-panel qj-tape-margin-panel"
            style={{ width: splitWidth }}
            aria-label="胶布对照面板"
          >
            <div className="qj-highlight-margin-head">
              <span className="qj-highlight-margin-title">
                <Layers size={13} />
                <span>胶布对照</span>
                <em>{tapeSummary.totalCount}</em>
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="qj-margin-digest-btn"
                  disabled={tapeSummary.totalCount === 0}
                  title="将全部胶布合并成一篇独立笔记"
                  onClick={() => void exportReviewDigestNote("tape")}
                >
                  成文
                </button>
                <button
                  type="button"
                  className="qj-highlight-margin-close"
                  onClick={syncReviewSummariesNow}
                  title="刷新胶布对照：重新扫描并同步正文中的记忆胶带"
                  aria-label="立即同步胶布对照"
                >
                  <RefreshCw size={13} />
                </button>
                <button
                  type="button"
                  className="qj-highlight-margin-close"
                  onClick={() => setTapeViewModeExclusive("full")}
                  title="关闭胶布边栏：收起右侧记忆胶带对照面板"
                >
                  收起
                </button>
              </div>
            </div>
            <div className="qj-highlight-margin-body">
              {tapeSummary.groups.length === 0 ? (
                <p className="qj-highlight-margin-empty">
                  在左侧选中文字并添加记忆胶布后，这里会按章节自动对照汇总。
                </p>
              ) : (
                tapeSummary.groups.map((group) => (
                  <div
                    key={group.sectionKey}
                    className="qj-highlight-margin-group"
                  >
                    <div className="qj-highlight-margin-sec">
                      {group.sectionPath}
                    </div>
                    <div className="qj-highlight-margin-cards">
                      {group.items.map((item) => (
                        <div
                          key={item.id}
                          className="qj-highlight-margin-card qj-tape-margin-card"
                          onClickCapture={() => {
                            locateAndFlashReviewBlock(
                              item.pos,
                              item.pos + Math.max(1, item.text.length),
                            );
                          }}
                          onDoubleClick={() => {
                            setRevealedTapeIds((prev) => ({
                              ...prev,
                              [item.id]: true,
                            }));
                            locateAndFlashReviewBlock(
                              item.pos,
                              item.pos + Math.max(1, item.text.length),
                            );
                          }}
                        >
                          <button
                            type="button"
                            className="qj-highlight-margin-card-btn"
                            title="单击定位原文 · 双击揭晓内容并红框闪烁对应段落"
                          >
                            <div className="qj-highlight-margin-excerpt qj-tape-margin-excerpt">
                              <MaskedReviewText
                                text={item.text}
                                maskMode={
                                  revealedTapeIds[item.id]
                                    ? "transparent"
                                    : item.mode
                                }
                                clickCycle={tapeSettings.click}
                                seed={item.seed}
                              />
                            </div>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="qj-highlight-margin-foot">
              单击定位原文 · 点击遮盖文本可逐步/全部揭晓
            </div>
          </aside>
          </>
        )}
        {clipSession && !source && editor && !qaCompareOpen && (
          <>
            <div
              className="qj-split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整剪摘成文面板宽度"
              onMouseDown={startSplitResize}
            />
            <ClipComposePanel
              key={clipSession.sessionId}
              ref={clipPanelRef}
              root={root}
              android={android}
              targetPath={clipSession.targetPath}
              targetTitle={clipSession.targetTitle}
              initialRevision={clipSession.initialRevision}
              initialContent={clipSession.initialContent}
              persisted={clipSession.persisted}
              onEnsurePersisted={ensureClipNotePersisted}
              width={splitWidth}
              clipCount={clipSession.count}
              onSaveAsFormalNote={handleSaveClipAsFormalNote}
              onClearAllClips={handleClearAllClipsFromSource}
              onOpenTarget={() => {
                const cur = clipSessionRef.current;
                if (!cur) return;
                const filename =
                  cur.targetPath.split("/").pop() || `${cur.targetTitle}.qn`;
                setClipSession(null);
                openPageRef.current(filename);
              }}
              onClose={() => {
                setClipSession(null);
              }}
            />
          </>
        )}
      </div>

      {/* full-width Mobile Compact Dock Toolbar (Highlights work even when locked; hidden in clipMode) */}
      {mobileMode && !readOnly && !clipMode && editor && (() => {
        const resolveHighlightRange = (): { from: number; to: number } | null => {
          const { from, to } = editor.state.selection;
          if (from !== to) return { from, to };
          // In locked/touch mode, read native DOM selection and map to ProseMirror positions
          try {
            const domSel = window.getSelection();
            if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
              const range = domSel.getRangeAt(0);
              const view = editor.view;
              if (view.dom.contains(range.startContainer) && view.dom.contains(range.endContainer)) {
                const startPos = view.posAtDOM(range.startContainer, range.startOffset);
                const endPos = view.posAtDOM(range.endContainer, range.endOffset);
                if (startPos !== endPos) {
                  return { from: Math.min(startPos, endPos), to: Math.max(startPos, endPos) };
                }
              }
            }
          } catch {
            // Fallback to cached selection
          }
          return lastMobileSelectionRef.current;
        };

        const applyMobileHighlight = (color: string | null) => {
          const range = resolveHighlightRange();
          if (!range || range.from === range.to) return;
          const wasEditable = editor.isEditable;
          if (!wasEditable) {
            editor.setEditable(true, false);
          }
          const chain = editor.chain().setTextSelection(range);
          if (color) {
            chain.setHighlightColor(color).run();
            const tier = HIGHLIGHT_TIERS.find(
              (t) => t.bg.toLowerCase() === color.toLowerCase(),
            );
            recordMobileRecentAction({
              kind: "highlight",
              color,
              label: tier ? `高亮：${tier.label}` : "高亮",
            });
          } else {
            chain.unsetHighlightColor().run();
          }
          lastMobileSelectionRef.current = range;
          if (!wasEditable) {
            editor.setEditable(false, false);
          }
        };

        const applyMobileUnderline = (
          style: "solid" | "wavy" | null,
          thickness: "normal" | "bold" = "normal",
        ) => {
          const range = resolveHighlightRange();
          if (!range || range.from === range.to) return;
          const markType = editor.state.schema.marks.underline;
          if (!markType) return;
          const wasEditable = editor.isEditable;
          if (!wasEditable) {
            editor.setEditable(true, false);
          }
          const chain = editor.chain().setTextSelection(range);
          if (style) {
            chain
              .setMark("underline", { color: "#161922", style, thickness })
              .run();
            recordMobileRecentAction({
              kind: "underline",
              color: "#161922",
              style,
              thickness,
            });
          } else {
            chain.unsetMark("underline").run();
          }
          lastMobileSelectionRef.current = range;
          if (!wasEditable) {
            editor.setEditable(false, false);
          }
        };

        const applyMobileTape = (mode: TapeMode | null) => {
          const range = resolveHighlightRange();
          if (!range || range.from === range.to) return;
          const markType = editor.state.schema.marks.memoryTape;
          if (!markType) return;
          const wasEditable = editor.isEditable;
          if (!wasEditable) {
            editor.setEditable(true, false);
          }
          const chain = editor.chain().setTextSelection(range);
          if (mode) {
            chain.setMemoryTape(mode, "cream").run();
            recordMobileRecentAction({
              kind: "tape",
              mode,
              color: "cream",
            });
          } else {
            chain.unsetMemoryTape().run();
          }
          setTapeCount(countMemoryTapes(editor));
          lastMobileSelectionRef.current = range;
          if (!wasEditable) {
            editor.setEditable(false, false);
          }
        };

        return (
          <div
            className="qj-mobile-compact-dock"
            role="toolbar"
            aria-label="手机快捷编辑工具栏"
            data-no-swipe="true"
            onTouchStart={(e) => e.stopPropagation()}
          >
            {isRecentToolbarActionAllowed(mobileRecentAction, {
              highlightOnly: editLocked,
              isQNote: true,
              hasTapeSupport: true,
            }) && (() => {
              const action = mobileRecentAction;
              const label = formatRecentToolbarActionLabel(action);
              const handleMobileRecent = () => {
                if (action.kind === "highlight") {
                  applyMobileHighlight(action.color);
                } else if (action.kind === "underline") {
                  applyMobileUnderline(action.style, action.thickness);
                } else if (action.kind === "tape") {
                  applyMobileTape(action.mode);
                } else if (action.kind === "bold") {
                  editor.chain().focus().toggleBold().run();
                } else if (action.kind === "italic") {
                  editor.chain().focus().toggleItalic().run();
                } else if (action.kind === "strike") {
                  editor.chain().focus().toggleStrike().run();
                } else if (action.kind === "code") {
                  editor.chain().focus().toggleCode().run();
                } else if (action.kind === "link") {
                  openLinkDialog();
                } else if (action.kind === "formula") {
                  insertBlock("formula");
                } else if (action.kind === "heading") {
                  editor.chain().focus().toggleHeading({ level: 2 }).run();
                } else if (action.kind === "taskList") {
                  editor.chain().focus().toggleTaskList().run();
                } else if (action.kind === "bulletList") {
                  editor.chain().focus().toggleBulletList().run();
                } else if (action.kind === "outlineList") {
                  editor.chain().focus().toggleOutlineList().run();
                } else if (action.kind === "blockquote") {
                  editor.chain().focus().toggleBlockquote().run();
                } else if (action.kind === "codeBlock") {
                  insertBlock("code");
                } else if (action.kind === "table") {
                  insertTable();
                } else if (action.kind === "callout") {
                  insertBlock("callout:note");
                } else if (action.kind === "qa") {
                  insertBlock("qa");
                }
              };

              let icon: React.ReactNode = null;
              if (action.kind === "highlight") {
                const tier = HIGHLIGHT_TIERS.find(
                  (t) => t.bg.toLowerCase() === action.color.toLowerCase(),
                );
                icon = (
                  <span
                    className="qj-mobile-dock-hl-dot"
                    style={{
                      background: action.color,
                      borderColor: tier?.accent || "rgba(29, 36, 31, 0.25)",
                    }}
                  />
                );
              } else if (action.kind === "underline") {
                icon = (
                  <span
                    aria-hidden="true"
                    style={{
                      textDecorationLine: "underline",
                      textDecorationStyle: action.style,
                      textDecorationThickness:
                        action.thickness === "bold" ? "2px" : "1px",
                      textUnderlineOffset: 3,
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    U
                  </span>
                );
              } else if (action.kind === "tape") {
                icon =
                  action.mode === "cloze" ? (
                    <Shuffle size={15} />
                  ) : action.mode === "transparent" ? (
                    <Eye size={15} />
                  ) : (
                    <EyeOff size={15} />
                  );
              } else if (action.kind === "bold") {
                icon = <Bold size={16} />;
              } else if (action.kind === "italic") {
                icon = <Italic size={15} />;
              } else if (action.kind === "strike") {
                icon = <Strikethrough size={15} />;
              } else if (action.kind === "code") {
                icon = <CodeIcon size={15} />;
              } else if (action.kind === "link") {
                icon = <Link2 size={15} />;
              } else if (action.kind === "formula") {
                icon = <Sigma size={15} />;
              } else if (action.kind === "heading") {
                icon = <Heading2 size={17} />;
              } else if (action.kind === "taskList") {
                icon = <CheckSquare size={16} />;
              } else if (action.kind === "bulletList") {
                icon = <List size={16} />;
              } else if (action.kind === "outlineList") {
                icon = <ListTree size={16} />;
              } else if (action.kind === "blockquote") {
                icon = <Quote size={16} />;
              } else if (action.kind === "codeBlock") {
                icon = <Code2 size={15} />;
              } else if (action.kind === "table") {
                icon = <Table2 size={15} />;
              } else if (action.kind === "callout") {
                icon = <Lightbulb size={15} />;
              } else if (action.kind === "qa") {
                icon = <MessageCircle size={15} />;
              }

              return (
                <>
                  <div className="qj-mobile-dock-group">
                    <button
                      type="button"
                      className="qj-mobile-dock-btn qj-mobile-dock-recent-slot"
                      title={`最近使用：${label}`}
                      aria-label={`最近使用：${label}`}
                      onPointerDown={(e) => {
                        e.preventDefault();
                        const r = resolveHighlightRange();
                        if (r) lastMobileSelectionRef.current = r;
                      }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleMobileRecent}
                    >
                      {icon}
                    </button>
                  </div>
                  <span className="qj-mobile-dock-sep" />
                </>
              );
            })()}
            <div className="qj-mobile-dock-group">
              {HIGHLIGHT_TIERS.map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  className="qj-mobile-dock-hl"
                  title={`高亮：${tier.label}`}
                  aria-label={`高亮 ${tier.label}`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const r = resolveHighlightRange();
                    if (r) lastMobileSelectionRef.current = r;
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyMobileHighlight(tier.bg)}
                >
                  <span
                    className="qj-mobile-dock-hl-dot"
                    style={{ background: tier.bg, borderColor: tier.accent }}
                  />
                </button>
              ))}
              <button
                type="button"
                className="qj-mobile-dock-btn"
                title="清除高亮"
                aria-label="清除高亮"
                onPointerDown={(e) => {
                  e.preventDefault();
                  const r = resolveHighlightRange();
                  if (r) lastMobileSelectionRef.current = r;
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyMobileHighlight(null)}
              >
                <Highlighter size={16} />
              </button>
            </div>
            <span className="qj-mobile-dock-sep" />
            <div className="qj-mobile-dock-group">
              {(
                [
                  { key: "normal", label: "下划线", style: "solid", thickness: "normal" },
                  { key: "bold", label: "粗下划线", style: "solid", thickness: "bold" },
                  { key: "wavy", label: "波浪下划线", style: "wavy", thickness: "normal" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className="qj-mobile-dock-btn"
                  title={opt.label}
                  aria-label={opt.label}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const r = resolveHighlightRange();
                    if (r) lastMobileSelectionRef.current = r;
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyMobileUnderline(opt.style, opt.thickness)}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      textDecorationLine: "underline",
                      textDecorationStyle: opt.style,
                      textDecorationThickness:
                        opt.thickness === "bold" ? "2px" : "1px",
                      textUnderlineOffset: 3,
                      fontSize: 15,
                      fontWeight: 600,
                    }}
                  >
                    U
                  </span>
                </button>
              ))}
              <button
                type="button"
                className="qj-mobile-dock-btn"
                title="清除下划线"
                aria-label="清除下划线"
                onPointerDown={(e) => {
                  e.preventDefault();
                  const r = resolveHighlightRange();
                  if (r) lastMobileSelectionRef.current = r;
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyMobileUnderline(null)}
              >
                <Eraser size={16} />
              </button>
            </div>
            <span className="qj-mobile-dock-sep" />
            <div className="qj-mobile-dock-group">
              {(
                [
                  { mode: "cover", label: "全遮胶带", icon: <EyeOff size={15} /> },
                  { mode: "cloze", label: "部分遮盖", icon: <Shuffle size={15} /> },
                  { mode: "transparent", label: "透明胶带", icon: <Eye size={15} /> },
                ] as const
              ).map((opt) => (
                <button
                  key={`tape-${opt.mode}`}
                  type="button"
                  className="qj-mobile-dock-btn"
                  title={opt.label}
                  aria-label={opt.label}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    const r = resolveHighlightRange();
                    if (r) lastMobileSelectionRef.current = r;
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applyMobileTape(opt.mode)}
                >
                  {opt.icon}
                </button>
              ))}
              <button
                type="button"
                className="qj-mobile-dock-btn"
                title="撕掉胶带"
                aria-label="撕掉胶带"
                onPointerDown={(e) => {
                  e.preventDefault();
                  const r = resolveHighlightRange();
                  if (r) lastMobileSelectionRef.current = r;
                }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyMobileTape(null)}
              >
                <Scissors size={15} />
              </button>
            </div>
            {editLocked ? (
              <span className="qj-mobile-dock-lock-hint">已锁定 · 划词可高亮 / 划线 / 贴胶带</span>
            ) : (
              <>
                <span className="qj-mobile-dock-sep" />
                <div className="qj-mobile-dock-group">
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " + (editor.isActive("bold") ? "active" : "")
                    }
                    title="加粗"
                    aria-label="加粗"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleBold().run();
                      recordMobileRecentAction({ kind: "bold" });
                    }}
                  >
                    <Bold size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " + (editor.isActive("italic") ? "active" : "")
                    }
                    title="斜体"
                    aria-label="斜体"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleItalic().run();
                      recordMobileRecentAction({ kind: "italic" });
                    }}
                  >
                    <Italic size={15} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " + (editor.isActive("strike") ? "active" : "")
                    }
                    title="删除线"
                    aria-label="删除线"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleStrike().run();
                      recordMobileRecentAction({ kind: "strike" });
                    }}
                  >
                    <Strikethrough size={15} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " + (editor.isActive("code") ? "active" : "")
                    }
                    title="行内代码"
                    aria-label="行内代码"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleCode().run();
                      recordMobileRecentAction({ kind: "code" });
                    }}
                  >
                    <CodeIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="插入链接"
                    aria-label="插入链接"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      recordMobileRecentAction({ kind: "link" });
                      openLinkDialog();
                    }}
                  >
                    <Link2 size={15} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="插入公式"
                    aria-label="插入公式"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      recordMobileRecentAction({ kind: "formula" });
                      insertBlock("formula");
                    }}
                  >
                    <Sigma size={15} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("heading") ? "active" : "")
                    }
                    title="标题"
                    aria-label="标题"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleHeading({ level: 2 }).run();
                      recordMobileRecentAction({ kind: "heading", level: 2 });
                    }}
                  >
                    <Heading2 size={17} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("taskList") ? "active" : "")
                    }
                    title="任务清单"
                    aria-label="任务清单"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleTaskList().run();
                      recordMobileRecentAction({ kind: "taskList" });
                    }}
                  >
                    <CheckSquare size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("bulletList") ? "active" : "")
                    }
                    title="无序列表"
                    aria-label="无序列表"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleBulletList().run();
                      recordMobileRecentAction({ kind: "bulletList" });
                    }}
                  >
                    <List size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("outlineList") ? "active" : "")
                    }
                    title="大纲笔记"
                    aria-label="大纲笔记"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleOutlineList().run();
                      recordMobileRecentAction({ kind: "outlineList" });
                    }}
                  >
                    <ListTree size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("blockquote") ? "active" : "")
                    }
                    title="引用"
                    aria-label="引用"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      editor.chain().focus().toggleBlockquote().run();
                      recordMobileRecentAction({ kind: "blockquote" });
                    }}
                  >
                    <Quote size={16} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("codeBlock") ? "active" : "")
                    }
                    title="代码块"
                    aria-label="代码块"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      insertBlock("code");
                      recordMobileRecentAction({ kind: "codeBlock" });
                    }}
                  >
                    <Code2 size={15} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="插入表格"
                    aria-label="插入表格"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      insertTable();
                      recordMobileRecentAction({ kind: "table" });
                    }}
                  >
                    <Table2 size={15} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="提示块"
                    aria-label="提示块"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      insertBlock("callout:note");
                      recordMobileRecentAction({ kind: "callout" });
                    }}
                  >
                    <Lightbulb size={15} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="问答块"
                    aria-label="问答块"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      insertBlock("qa");
                      recordMobileRecentAction({ kind: "qa" });
                    }}
                  >
                    <MessageCircle size={15} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="分隔线"
                    aria-label="分隔线"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() =>
                      editor.chain().focus().setHorizontalRule().run()
                    }
                  >
                    <Minus size={15} />
                  </button>
                </div>
                <span className="qj-mobile-dock-sep" />
                <div className="qj-mobile-dock-group">
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="撤销"
                    aria-label="撤销"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => editor.chain().focus().undo().run()}
                  >
                    <Undo2 size={16} />
                  </button>
                  <button
                    type="button"
                    className="qj-mobile-dock-btn"
                    title="重做"
                    aria-label="重做"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => editor.chain().focus().redo().run()}
                  >
                    <Redo2 size={16} />
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })()}
      {polishOpen && polishPreview && (
        <DocumentPolishDialog
          counts={polishPreview.counts}
          enabled={polishRules}
          tableFit={polishTableFit}
          onToggle={togglePolishRule}
          onToggleAll={toggleAllPolishRules}
          onApply={applyPolish}
          onClose={() => {
            setPolishOpen(false);
            setPolishPreview(null);
          }}
        />
      )}
      {taskDateTarget && editor && (
        <TaskDatePopover
          anchorRect={taskDateTarget.rect}
          dates={taskDateTarget.dates}
          onChange={(dates) => {
            if (!taskDateTarget) return;
            if (applyTaskDates(editor, taskDateTarget.pos, dates)) {
              setTaskDateTarget({ ...taskDateTarget, dates });
            }
          }}
          onClose={() => setTaskDateTarget(null)}
        />
      )}
      {!highlightOnly && (!scrollAtTop || (scrollOverflow && !scrollAtBottom)) && (
        <div className="qj-scroll-nav" role="group" aria-label="快速滚动">
          {!scrollAtTop && (
            <button
              type="button"
              className={
                "qj-back-to-top" + (scrollAtBottom ? " at-bottom" : " in-middle")
              }
              title="回到顶部"
              aria-label="回到顶部"
              onClick={() => {
                const el = scrollHostRef.current;
                if (el) el.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <ChevronUp size={18} />
            </button>
          )}
          {scrollOverflow && !scrollAtBottom && (
            <button
              type="button"
              className={
                "qj-back-to-top qj-scroll-to-bottom" +
                (scrollAtTop ? " at-edge" : " in-middle")
              }
              title="快速到底部"
              aria-label="快速到底部"
              onClick={() => {
                const el = scrollHostRef.current;
                if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
              }}
            >
              <ChevronDown size={18} />
            </button>
          )}
        </div>
      )}
      {pasteCapsule && editor && !readOnly && (
        <div
          className={
            "qj-paste-capsule" + (android ? " is-mobile" : " is-desktop")
          }
          role="status"
          aria-label="粘贴格式切换"
        >
          <span className="qj-paste-capsule-label">粘贴为</span>
          {pasteCapsule.standaloneUrl ? (
            <button
              type="button"
              className="qj-paste-capsule-btn is-primary"
              onClick={() => {
                const { from, to } = pasteCapsule.insertedRange;
                const docSize = editor.state.doc.content.size;
                const safeFrom = Math.max(0, Math.min(from, docSize));
                const safeTo = Math.max(safeFrom, Math.min(to, docSize));
                editor
                  .chain()
                  .focus()
                  .insertContentAt(
                    { from: safeFrom, to: safeTo },
                    {
                      type: "linkBookmark",
                      attrs: {
                        url: pasteCapsule.standaloneUrl,
                        title: "",
                        description: "",
                      },
                    },
                  )
                  .run();
                setPasteCapsule(null);
              }}
            >
              网址卡片
            </button>
          ) : (
            <>
              <button
                type="button"
                className="qj-paste-capsule-btn"
                onClick={() => {
                  const { from, to } = pasteCapsule.insertedRange;
                  const docSize = editor.state.doc.content.size;
                  const safeFrom = Math.max(0, Math.min(from, docSize));
                  const safeTo = Math.max(safeFrom, Math.min(to, docSize));
                  const lines = pasteCapsule.plain
                    .split(/\r?\n/)
                    .map((l) => l.trimEnd())
                    .filter((l) => l.trim().length > 0);
                  if (lines.length > 0) {
                    editor
                      .chain()
                      .focus()
                      .insertContentAt(
                        { from: safeFrom, to: safeTo },
                        lines.map((line) => ({
                          type: "paragraph",
                          content: [{ type: "text", text: line }],
                        })),
                      )
                      .run();
                  }
                  setPasteCapsule(null);
                }}
              >
                纯文本
              </button>
              <button
                type="button"
                className="qj-paste-capsule-btn"
                onClick={() => {
                  const { from, to } = pasteCapsule.insertedRange;
                  const docSize = editor.state.doc.content.size;
                  const safeFrom = Math.max(0, Math.min(from, docSize));
                  const safeTo = Math.max(safeFrom, Math.min(to, docSize));
                  const lines = pasteCapsule.plain
                    .split(/\r?\n/)
                    .map((l) =>
                      l
                        .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, "")
                        .trim(),
                    )
                    .filter(Boolean);
                  if (lines.length > 0) {
                    editor
                      .chain()
                      .focus()
                      .insertContentAt(
                        { from: safeFrom, to: safeTo },
                        {
                          type: "taskList",
                          content: lines.map((line) => ({
                            type: "taskItem",
                            attrs: { checked: false },
                            content: [
                              {
                                type: "paragraph",
                                content: [{ type: "text", text: line }],
                              },
                            ],
                          })),
                        },
                      )
                      .run();
                  }
                  setPasteCapsule(null);
                }}
              >
                待办清单
              </button>
            </>
          )}
          <button
            type="button"
            className="qj-paste-capsule-close"
            aria-label="关闭粘贴格式切换"
            onClick={() => setPasteCapsule(null)}
          >
            <X size={12} />
          </button>
        </div>
      )}
    </main>
  );
}
