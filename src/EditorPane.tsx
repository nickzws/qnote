import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { createTable, TableKit } from "@tiptap/extension-table";
import { decodeDocument, encodeDocument, preservesOriginal } from "./model";
import type { Data, Note, SaveState } from "./types";
import { noteImage } from "./NoteImage";
import { Callout } from "./Callout";
import { QABlock } from "./QABlock";
import { extractNoteSummary, type QAItem } from "./folderDirectory";
import { countWordsAndReadingTime } from "./fullTextSearch";
import {
  containsTable,
  preservedTrailingNewlines,
  restoreTrailingNewlines,
} from "./markdown";
import { pageCards } from "./PageCards";
import { ImageGrid } from "./ImageGrid";
import { insertAfterCurrentBlock } from "./insertBlock";
import { moveBlockToEdge, moveCurrentBlock } from "./moveBlock";
import { decorateMarkdownAlerts } from "./markdownAlerts";
import { isSuijiPath } from "./suiji";
import { encodeAssetPath } from "./imageMarkdown";
import { isExternalLink, resolveNoteLink } from "./links";
import { DeferredSnapshot } from "./deferredSnapshot";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { readNote, writeAndroidNote } from "./storage";
import { scrollElementToTop } from "./scrollToTop";
import { markdownTableGuard } from "./markdownTableGuard";
import {
  DocumentSearch,
  documentSearchKey,
  findTextMatches,
} from "./documentSearch";
import {
  readEditorStyle,
  type EditorStyle,
  type NoteFormat,
} from "./model";
import {
  Bold,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  Heading2,
  Highlighter,
  List,
  Lock,
  Plus,
  Quote,
  Redo2,
  Search,
  SlidersHorizontal,
  Undo2,
  Unlock,
  X,
} from "lucide-react";
import { Highlight } from "./extensions/Highlight";
import { BlockStyle } from "./extensions/BlockStyle";
import { mathFormula } from "./extensions/MathFormula";
import { QingjiCodeBlock } from "./extensions/QingjiCodeBlock";
import { ToggleBlock } from "./extensions/ToggleBlock";
import {
  TodoProgressBar,
  computeSectionTaskStats,
  type SectionTaskInfo,
} from "./extensions/TodoProgressBar";
import {
  HIGHLIGHT_TIERS,
  extractHighlightsFromDoc,
  matchHighlightTier,
  type HighlightExtractionResult,
  type HighlightTierId,
} from "./highlights";
import { FormatPopover, type ContentWidth } from "./components/FormatPopover";
import { SelectionToolbar } from "./components/SelectionToolbar";
import { BlockControls } from "./components/BlockMenu";
import type {
  DocAttachmentItem,
  DocHighlightSection,
  DocOutlineItem,
  DocSubpageItem,
  DocTaskItem,
} from "./components/DocumentPanel";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type EditorDocBridge = {
  outline: DocOutlineItem[];
  tasks: DocTaskItem[];
  sectionTasks: SectionTaskInfo[];
  attachments: DocAttachmentItem[];
  subpages: DocSubpageItem[];
  editable: boolean;
  highlightOnly: boolean;
  highlightSections: DocHighlightSection[];
  jumpToPos: (pos: number) => void;
  jumpToHighlightSection: (sectionKey: string) => void;
  toggleTask: (pos: number) => void;
};

export default function EditorPane({
  root,
  note,
  initial,
  onStatus,
  onReload,
  readOnly,
  android = false,
  defaultFormat,
  editorStyle: controlledEditorStyle,
  onEditorStyleChange,
  onOpenPage,
  scrollRef,
  initialScrollTop = 0,
  canGoBack = false,
  backDisabled = false,
  onBack,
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
}: {
  root: string;
  note: Note;
  initial: Data;
  onStatus: (s: SaveState) => void;
  onReload: () => Promise<boolean>;
  readOnly: boolean;
  android?: boolean;
  defaultFormat: NoteFormat;
  editorStyle?: EditorStyle;
  onEditorStyleChange?: (style: EditorStyle) => void;
  onOpenPage: (filename: string) => void;
  scrollRef?: RefObject<HTMLElement | null>;
  initialScrollTop?: number;
  canGoBack?: boolean;
  backDisabled?: boolean;
  onBack?: () => void;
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
  const [contentWidth, setContentWidth] = useState<ContentWidth>(() => {
    const saved =
      typeof localStorage !== "undefined" &&
      typeof localStorage.getItem === "function"
        ? localStorage.getItem("qingji.content-width")
        : null;
    if (saved === "narrow" || saved === "wide") return saved;
    return "standard";
  });
  const [localEditorStyle, setLocalEditorStyle] = useState<EditorStyle>(() =>
    typeof localStorage !== "undefined" &&
    typeof localStorage.getItem === "function"
      ? readEditorStyle(localStorage.getItem("qingji.editor-style"))
      : "default",
  );
  const activeEditorStyle = controlledEditorStyle ?? localEditorStyle;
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
    }
  };
  const [editLocked, setEditLocked] = useState(Boolean(externalEditLocked));
  const editLockedRef = useRef(Boolean(externalEditLocked));
  const lastMobileSelectionRef = useRef<{ from: number; to: number } | null>(null);
  const [mobileKbOffset, setMobileKbOffset] = useState(0);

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

  // Keep mobile bottom dock toolbar pinned above virtual keyboard via visualViewport
  useEffect(() => {
    if (!mobileMode || typeof window === "undefined" || !window.visualViewport) {
      return;
    }
    const vv = window.visualViewport;
    const syncKb = () => {
      const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setMobileKbOffset(offset > 40 ? Math.round(offset) : 0);
    };
    syncKb();
    vv.addEventListener("resize", syncKb);
    vv.addEventListener("scroll", syncKb);
    return () => {
      vv.removeEventListener("resize", syncKb);
      vv.removeEventListener("scroll", syncKb);
    };
  }, [mobileMode]);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [formulaLatex, setFormulaLatex] = useState("");
  const [formulaEditPos, setFormulaEditPos] = useState<number | null>(null);
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const formatMenuRef = useRef<HTMLDivElement>(null);
  const openPageRef = useRef(onOpenPage);
  const localScrollRef = useRef<HTMLElement | null>(null);
  const documentElementRef = scrollRef ?? localScrollRef;
  openPageRef.current = onOpenPage;
  const onDocBridgeRef = useRef(onDocBridge);
  onDocBridgeRef.current = onDocBridge;
  const latest = useRef(initial.content);
  const saved = useRef(initial.content);
  const revision = useRef(initial.revision);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const snapshotRef = useRef<DeferredSnapshot<ProseMirrorNode> | null>(null);
  const mountedRef = useRef(true);
  const [text, setText] = useState(initial.content);
  const [status, setStatus] = useState<SaveState>("已保存");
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
  const [markdownHasTable, setMarkdownHasTable] = useState(false);
  const [insertMenu, setInsertMenu] = useState(false);
  const [insertCoords, setInsertCoords] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const insertMenuRef = useRef<HTMLDivElement>(null);
  const [formatOpen, setFormatOpen] = useState(false);
  const [insertQuery, setInsertQuery] = useState("");
  const [insertIndex, setInsertIndex] = useState(0);
  useEffect(() => {
    if (!insertMenu) return;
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
  const outlineMenuRef = useRef<HTMLDivElement>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const [outline, setOutline] = useState<DocOutlineItem[]>([]);
  const [qaStats, setQaStats] = useState<{
    total: number;
    allCollapsed: boolean;
  }>({ total: 0, allCollapsed: false });
  const [highlightViewMode, setHighlightViewMode] = useState<
    "full" | "split" | "only"
  >("full");
  const highlightOnly = highlightViewMode === "only";
  const highlightSplit = highlightViewMode === "split";
  const [splitWidth, setSplitWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.split-width"));
      return saved >= 240 && saved <= 640 ? saved : 336;
    } catch {
      return 336;
    }
  });
  const [activeExcerptId, setActiveExcerptId] = useState<string | null>(null);
  const [dualColumn, setDualColumn] = useState<boolean>(() => {
    try {
      return localStorage.getItem("qingji.dual-column") === "1";
    } catch {
      return false;
    }
  });
  const effectiveDualColumn = dualColumn && !mobileMode;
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
  useEffect(() => {
    onHighlightSplitChange?.(highlightSplit && !source);
    return () => {
      onHighlightSplitChange?.(false);
    };
  }, [highlightSplit, source, onHighlightSplitChange]);
  const highlightViewRef = useRef<HTMLDivElement>(null);
  const [pageDialog, setPageDialog] = useState(false);
  const [pageItems, setPageItems] = useState([{ name: "", preview: "" }]);
  const [pageColumns, setPageColumns] = useState(2);
  const [creatingPages, setCreatingPages] = useState(false);
  const fileOperationRef = useRef(false);
  const [imageDialog, setImageDialog] = useState(false);
  const [imageImporting, setImageImporting] = useState(false);
  const [imageColumns, setImageColumns] = useState(2);
  const insertItems = [
    ["paragraph", "正文"],
    ["heading1", "一级标题"],
    ["heading2", "二级标题"],
    ["heading3", "三级标题"],
    ["heading4", "四级标题"],
    ["list", "列表"],
    ["ordered-list", "编号列表"],
    ["task-list", "待办列表"],
    ["progress-bar", "待办进度条"],
    ["quote", "引用"],
    ["code", "代码块"],
    ["divider", "分隔线"],
    ["table", "表格"],
    ["formula", "公式"],
    ["callout:note", "提示块"],
    ["callout:tip", "提示块"],
    ["callout:important", "提示块"],
    ["callout:warning", "提示块"],
    ["callout:caution", "提示块"],
    ["toggle", "折叠块"],
    ["qa", "问答块（支持背诵）"],
    ["page", "页面"],
    ["image", "单张图片"],
    ["image-grid", "图片排列"],
  ].filter(([, label]) =>
    label.toLowerCase().includes(insertQuery.toLowerCase()),
  );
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
        !formatMenuRef.current?.contains(target)
      ) {
        setOutlineOpen(false);
        setFileMenuOpen(false);
        setFormatOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOutlineOpen(false);
        setFileMenuOpen(false);
        setFormatOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [outlineOpen, fileMenuOpen, formatOpen]);
  const setSaveState = useCallback(
    (s: SaveState) => {
      statusRef.current = s;
      setStatus(s);
      onStatus(s);
    },
    [onStatus],
  );
  const save = useCallback(async () => {
    if (reloadingRef.current || fileOperationRef.current) return;
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    if (saving.current) return;
    clearTimeout(timer.current);
    if (latest.current === saved.current) {
      setSaveState("已保存");
      return;
    }
    saving.current = true;
    setSaveState("正在保存");
    const value = latest.current;
    try {
      if (android) {
        const res = await writeAndroidNote(root, note.path, value);
        revision.current = res.revision;
      } else {
        const next = await invoke<string>("save_note", {
          root,
          path: note.path,
          content: value,
          expectedRevision: revision.current,
        });
        revision.current = next;
      }
      saved.current = value;
      setError("");
      setSaveState(
        latest.current === value && !snapshotRef.current?.hasPending()
          ? "已保存"
          : "等待保存",
      );
    } catch (e) {
      setError(errorText(e));
      setSaveState("保存失败");
    } finally {
      saving.current = false;
      if (
        snapshotRef.current?.hasPending() ||
        (latest.current !== saved.current && value !== latest.current)
      ) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          void save();
        }, 700);
      }
    }
  }, [root, note.path, android, setSaveState]);
  const queue = useCallback(
    (value: string) => {
      if (reloadingRef.current) return;
      latest.current = value;
      setText(value);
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
      }, 700);
    },
    [save, setSaveState],
  );
  const queueRef = useRef(queue);
  queueRef.current = queue;
  if (!snapshotRef.current) {
    snapshotRef.current = new DeferredSnapshot(
      150,
      (doc: ProseMirrorNode) =>
        encodeDocument(doc.toJSON(), documentRef.current),
      (value) => queueRef.current(value),
      (error) => {
        setError(`无法准备笔记内容：${errorText(error)}`);
        setSaveState("保存失败");
      },
    );
  }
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
        setExternalNotice(
          next.revision === baseRevision
            ? ""
            : "此笔记已在外部更新。重新读取后可查看最新内容。",
        );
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
      }, 700);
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
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          link: { openOnClick: false },
          ...(note.format === "qingji" ? { codeBlock: false } : {}),
        }),
        Placeholder.configure({ placeholder: "开始写作…" }),
        ...(note.format === "qingji"
          ? [
              TextStyle,
              Color,
              Highlight,
              BlockStyle,
              QingjiCodeBlock,
              mathFormula((pos, latex) => {
                setFormulaEditPos(pos);
                setFormulaLatex(latex);
                setFormulaOpen(true);
              }),
            ]
          : mobileMode
            ? [Highlight]
            : []),
        Markdown,
        DocumentSearch,
        TaskList,
        TaskItem.configure({ nested: true }),
        TableKit,
        ...(note.format === "md"
          ? [
              markdownTableGuard(() =>
                setExportMessage(
                  "Markdown 表格请使用源码编辑；已保留当前内容。",
                ),
              ),
            ]
          : []),
        Callout,
        QABlock,
        ToggleBlock,
        TodoProgressBar,
        ImageGrid,
        noteImage(root, note.path, android || readOnly),
        ...pageCards(root, note.folder, android || readOnly, (filename) =>
          openPageRef.current(filename),
        ),
      ],
      content:
        note.format === "qingji"
          ? documentRef.current!.content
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
            let hasTable = false;
            editor.state.doc.descendants((n) => {
              if (n.type.name === "table") {
                hasTable = true;
                return false;
              }
              return true;
            });
            setMarkdownHasTable(hasTable);
            if (hasTable) {
              setSource(false);
              editor.setEditable(false, false);
            } else {
              const suffix = preservedTrailingNewlines(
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
        }
        if (
          originalDocument &&
          !preservesOriginal(originalDocument.content, editor.getJSON())
        ) {
          unsupportedRef.current = true;
          setUnsupported(true);
          editor.setEditable(false, false);
        }
      },
      onUpdate: ({ editor }) => {
        if (
          note.format === "qingji" &&
          !unsupportedRef.current &&
          !reloadingRef.current
        ) {
          snapshotRef.current?.schedule(editor.state.doc);
          setSaveState("等待保存");
        } else if (!readOnly && markdownSafeRef.current)
          queue(
            restoreTrailingNewlines(
              editor.getMarkdown(),
              markdownSuffixRef.current,
            ),
          );
      },
      editorProps: {
        attributes: { class: "prose" },
        handleClick(view, _pos, event) {
          const target =
            event.target instanceof Element ? event.target.closest("a") : null;
          if (!target || !view.dom.contains(target)) return false;
          const href = target.getAttribute("href") || "";
          event.preventDefault();
          if (view.editable && !event.metaKey && !event.ctrlKey) return false;
          if (isExternalLink(href)) {
            void invoke("open_external_link", { href }).catch((e) =>
              setExportMessage(errorText(e)),
            );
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
        handleKeyDown(view, event) {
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
          const atSlashPosition =
            parent.type.name === "paragraph" &&
            !/https?:\/\/\S*$/i.test(beforeText);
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
              const menuH = 300;
              const spaceBelow = window.innerHeight - cursor.bottom;
              const top =
                spaceBelow >= menuH + 16
                  ? cursor.bottom + 6
                  : Math.max(16, cursor.top - menuH - 6);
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
  useLayoutEffect(() => {
    const element = documentElementRef.current;
    if (!editor || !element) return;
    element.scrollTop = initialScrollTop;
    const frame = requestAnimationFrame(() => {
      element.scrollTop = initialScrollTop;
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, documentElementRef, initialScrollTop]);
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
      const sectionTasks = computeSectionTaskStats(editor.state.doc);
      const sectionTaskMap = new Map(
        sectionTasks.map((s) => [s.headingPos, s]),
      );
      const hl = extractHighlightsFromDoc(editor.state.doc);
      setHighlightSummary(hl);
      let qaTotal = 0;
      let qaCollapsedCount = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "qaBlock") {
          qaTotal += 1;
          if (node.attrs.collapsed) qaCollapsedCount += 1;
          let qaTaskDone = 0;
          let qaTaskTotal = 0;
          node.descendants((child) => {
            if (child.type.name === "taskItem") {
              qaTaskTotal += 1;
              if (child.attrs.checked) qaTaskDone += 1;
            }
            return true;
          });
          headings.push({
            pos,
            level: 1,
            title: String(node.attrs.question || "").trim() || "未命名问答",
            taskDone: qaTaskDone,
            taskTotal: qaTaskTotal,
            highlightCount: hl.headingPosCounts[pos] || 0,
          });
          // Also collect nested headings inside this QA block as child outline items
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
              tasks.push({
                pos: childPos,
                text: child.textContent.trim(),
                checked: Boolean(child.attrs.checked),
              });
            } else if (child.type.name === "image") {
              attachments.push({
                src: String(child.attrs.src || ""),
                alt: String(child.attrs.alt || ""),
              });
            } else if (child.type.name === "pageCard") {
              subpages.push({
                title: String(child.attrs.title || ""),
                filename: String(child.attrs.filename || ""),
              });
            }
            return true;
          });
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
          subpages.push({
            title: String(node.attrs.title || ""),
            filename: String(node.attrs.filename || ""),
          });
        }
      });
      setQaStats({
        total: qaTotal,
        allCollapsed: qaTotal > 0 && qaCollapsedCount === qaTotal,
      });
      setDocTaskStats({
        done: tasks.filter((t) => t.checked).length,
        total: tasks.length,
      });
      setWordStats(countWordsAndReadingTime(editor.getText()));
      setOutline(headings);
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
      onDocBridgeRef.current?.({
        outline: headings,
        tasks,
        sectionTasks,
        attachments,
        subpages,
        editable: editor.isEditable,
        highlightOnly,
        highlightSections,
        jumpToPos: (pos: number) => {
          const wasHighlightOnly = highlightOnly;
          setHighlightViewMode("full");
          const runJump = () => {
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
          if (wasHighlightOnly) {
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
      });
    };
    const schedule = () => {
      clearTimeout(timerId);
      timerId = setTimeout(extractAndPublish, 220);
    };
    const initRaf = requestAnimationFrame(extractAndPublish);
    editor.on("update", schedule);
    return () => {
      cancelAnimationFrame(initRaf);
      clearTimeout(timerId);
      editor.off("update", schedule);
      onDocBridgeRef.current?.(null);
    };
  }, [editor, editLocked, highlightOnly]);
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
  const insertBlock = (kind: string) => {
    if (!editor) return;
    const chain = editor.chain().focus();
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
    if (kind === "heading1") chain.setHeading({ level: 1 }).run();
    else if (kind === "heading2") chain.setHeading({ level: 2 }).run();
    else if (kind === "heading3") chain.setHeading({ level: 3 }).run();
    else if (kind === "heading4") chain.setHeading({ level: 4 }).run();
    else if (kind === "list") chain.toggleBulletList().run();
    else if (kind === "ordered-list") chain.toggleOrderedList().run();
    else if (kind === "task-list") chain.toggleTaskList().run();
    else if (kind === "progress-bar")
      insertAfterCurrentBlock(editor, {
        type: "todoProgressBar",
        attrs: { title: `${note.name} · 待办进度`, scope: "document" },
      });
    else if (kind === "quote") chain.toggleBlockquote().run();
    else if (kind === "code") chain.toggleCodeBlock().run();
    else if (kind === "divider") chain.setHorizontalRule().run();
    else if (kind === "table") insertTable();
    else if (kind === "toggle")
      insertAfterCurrentBlock(editor, {
        type: "toggleBlock",
        attrs: { title: "", collapsed: false },
        content: [{ type: "paragraph" }],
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
          .insertContentAt(outerQAPos, [
            {
              type: "qaBlock",
              attrs: { question: "", collapsed: false },
              content: [{ type: "paragraph" }],
            },
            { type: "paragraph" },
          ])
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
  const handleContentWidthChange = (width: ContentWidth) => {
    setContentWidth(width);
    if (
      typeof localStorage !== "undefined" &&
      typeof localStorage.setItem === "function"
    ) {
      localStorage.setItem("qingji.content-width", width);
    }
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
      if (node && node.type.name === "mathFormula") {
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
      setLinkError("请输入网页地址或笔记库内的 Markdown、轻记文件相对路径。");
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
          format: defaultFormat,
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
      await invoke("trash_note", {
        root,
        path: note.path,
        expectedRevision: revision.current,
      });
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
    if (reloadingRef.current || saving.current || fileOperationRef.current)
      return;
    if (snapshotRef.current && !snapshotRef.current.flush()) return;
    if (latest.current === saved.current) return;
    reloadingRef.current = true;
    setReloading(true);
    clearTimeout(timer.current);
    setSaveState("正在保存");
    editor?.setEditable(false, false);
    try {
      const copy = await invoke<Data & { path: string }>("save_copy", {
        root,
        path: note.path,
        content: latest.current,
      });
      onSavedCopy(copy);
    } catch (e) {
      reloadingRef.current = false;
      setReloading(false);
      setSaveState("保存失败");
      setError(`保存副本失败：${errorText(e)}`);
      editor?.setEditable(
        !readOnly &&
          !unsupportedRef.current &&
          (note.format === "qingji" || (!source && markdownSafeRef.current)),
        false,
      );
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
      !reloading &&
      !unsupported &&
      (note.format === "qingji" || (!source && markdownSafe));
    editor.setEditable(allowEdit, false);
  }, [editor, readOnly, isPresentation, editLocked, reloading, unsupported, note.format, source, markdownSafe]);
  const canVisualEdit =
    !readOnly &&
    !isPresentation &&
    !editLocked &&
    !reloading &&
    !imageImporting &&
    !creatingPages &&
    !unsupported &&
    Boolean(editor) &&
    (note.format === "qingji" || (!source && markdownSafe));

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
    const timer = setTimeout(() => {
      const headings = editor.view.dom.querySelectorAll("h1, h2, h3, h4");
      for (const el of Array.from(headings)) {
        if ((el.textContent || "").trim() === initialHeading.trim()) {
          scrollElementToTop(el, 16);
          break;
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

  return (
    <main
      className={
        "document " +
        (writingMode ? "is-writing-mode " : "") +
        (isPresentation ? "is-presentation-mode" : "")
      }
      ref={documentElementRef}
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
      <header className="document-bar">
        <div className="document-location">
          {canGoBack && (
            <button
              className="back-page"
              aria-label="返回上一页"
              title="返回上一页"
              disabled={backDisabled}
              onClick={onBack}
            >
              ‹
            </button>
          )}
          <span>
            {note.folder || "我的笔记"} / {note.name}
          </span>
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
        <div className="actions">
          {canVisualEdit && editor && (
            <div className="outline-menu" ref={formatMenuRef}>
              <button
                className={
                  "qj-format-btn " + (formatOpen ? "active" : "")
                }
                aria-expanded={formatOpen}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setInsertMenu(false);
                  setOutlineOpen(false);
                  setFileMenuOpen(false);
                  setFormatOpen(!formatOpen);
                }}
              >
                <SlidersHorizontal size={15} />
                <span>格式</span>
              </button>
              {formatOpen && (
                <FormatPopover
                  editor={editor}
                  isQingji={note.format === "qingji"}
                  isInTable={isInTable}
                  contentWidth={contentWidth}
                  onContentWidthChange={handleContentWidthChange}
                  editorStyle={activeEditorStyle}
                  onEditorStyleChange={handleEditorStyleChange}
                  documentColor={documentColor}
                  onDocumentColorChange={handleDocumentColorChange}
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
                  onOpenLink={() => {
                    setFormatOpen(false);
                    openLinkDialog();
                  }}
                />
              )}
            </div>
          )}
          {!source && editor && qaStats.total > 0 && (
            <button
              type="button"
              className="qj-qa-collapse-all-btn"
              title={
                qaStats.allCollapsed
                  ? "一键展开所有问答块的答案"
                  : "一键收起所有问答块的答案"
              }
              onClick={() => {
                const nextCollapsed = !qaStats.allCollapsed;
                const tr = editor.state.tr;
                let changed = false;
                editor.state.doc.descendants((node, pos) => {
                  if (
                    node.type.name === "qaBlock" &&
                    Boolean(node.attrs.collapsed) !== nextCollapsed
                  ) {
                    tr.setNodeMarkup(pos, undefined, {
                      ...node.attrs,
                      collapsed: nextCollapsed,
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
              {qaStats.allCollapsed ? (
                <>
                  <ChevronsUpDown size={13} />
                  <span>展开全部答案</span>
                </>
              ) : (
                <>
                  <ChevronsDownUp size={13} />
                  <span>收起全部答案</span>
                </>
              )}
            </button>
          )}
          {!readOnly && !unsupported && !(note.format === "md" && source) && (
            <button
              className={"qj-icon-btn " + (editLocked ? "locked" : "")}
              aria-label={editLocked ? "解锁编辑" : "锁定阅读"}
              title={
                editLocked
                  ? "阅读状态 · 已锁定（点击解锁编辑）"
                  : "编辑状态 · 已解锁（点击锁定阅读）"
              }
              disabled={reloading || imageImporting || creatingPages}
              onClick={toggleEditLock}
            >
              {editLocked ? <Lock size={16} /> : <Unlock size={16} />}
            </button>
          )}
          <div className="outline-menu" ref={fileMenuRef}>
            <button
              aria-label="更多操作"
              aria-expanded={fileMenuOpen}
              onClick={() => {
                setOutlineOpen(false);
                setFormatOpen(false);
                setFileMenuOpen(!fileMenuOpen);
              }}
            >
              ···
            </button>
            {fileMenuOpen && (
              <div className="outline-list">
                <button
                  type="button"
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
                {onToggleWritingMode && !mobileMode && (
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
                    {isPresentation ? "退出展示模式" : "展示模式（全屏预览）"}
                  </button>
                )}
                {!source && editor && !mobileMode && (
                  <button
                    type="button"
                    className={dualColumn ? "active" : ""}
                    onClick={() => {
                      setFileMenuOpen(false);
                      toggleDualColumn();
                    }}
                  >
                    {dualColumn ? "切换为单栏阅读" : "双栏阅读"}
                  </button>
                )}
                {!source &&
                  editor &&
                  (highlightSummary.totalCount > 0 ||
                    highlightViewMode !== "full") && (
                    <>
                      <button
                        type="button"
                        className={highlightOnly ? "active" : ""}
                        onClick={() => {
                          setFileMenuOpen(false);
                          setHighlightViewMode((m) =>
                            m === "only" ? "full" : "only",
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
                          setHighlightViewMode((m) =>
                            m === "split" ? "full" : "split",
                          );
                        }}
                      >
                        {highlightSplit ? "退出高亮对照" : "高亮对照"}
                      </button>
                    </>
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
                        const { qaItems } = extractNoteSummary(note, raw);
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
                {!readOnly && (
                  <>
                    <div className="qj-menu-divider" />
                    <button
                      onClick={() => {
                        setFileMenuOpen(false);
                        void invoke("reveal_in_finder", {
                          root,
                          path: note.path,
                        }).catch((e) => setExportMessage(errorText(e)));
                      }}
                    >
                      在访达中显示
                    </button>
                    <button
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
                        disabled={status !== "已保存" || unsupported}
                        onClick={() => {
                          setFileMenuOpen(false);
                          setConfirmExport(true);
                        }}
                      >
                        导出 Markdown
                      </button>
                    )}
                    <button
                      disabled={status !== "已保存" || reloading}
                      onClick={() => {
                        setFileMenuOpen(false);
                        setConfirmTrash(true);
                      }}
                    >
                      移入废纸篓
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {note.format === "md" && !readOnly && (
            <button
              disabled={reloading || imageImporting || creatingPages}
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
                  const suffix = preservedTrailingNewlines(
                    text,
                    editor.getMarkdown(),
                  );
                  const hasTable = containsTable(editor.getJSON());
                  setMarkdownHasTable(hasTable);
                  const safe = suffix !== null && !hasTable;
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
          {onClosePane && (
            <button
              type="button"
              className="qj-icon-btn"
              title="关闭右侧编辑区"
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
            aria-label="上一个结果"
            disabled={!findCount}
            onClick={() => moveFind(-1)}
          >
            <ChevronUp size={16} />
          </button>
          <button
            aria-label="下一个结果"
            disabled={!findCount}
            onClick={() => moveFind(1)}
          >
            <ChevronDown size={16} />
          </button>
          <button aria-label="关闭查找" onClick={() => setFindOpen(false)}>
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
            <h2>移入废纸篓？</h2>
            <p>
              “{note.name}
              ”将移入系统废纸篓，可在访达中恢复。附件会保留；指向此笔记的链接可能失效。
            </p>
            <div className="dialog-actions">
              <button
                disabled={reloading}
                onClick={() => setConfirmTrash(false)}
              >
                取消
              </button>
              <button disabled={reloading} onClick={() => void moveToTrash()}>
                {reloading ? "正在移动…" : "移入废纸篓"}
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
        <div className="error" role="alert">
          {error}{" "}
          <button
            disabled={reloading || imageImporting || creatingPages}
            onClick={() => void save()}
          >
            重试保存
          </button>{" "}
          <button
            disabled={
              reloading ||
              imageImporting ||
              creatingPages ||
              (latest.current === saved.current &&
                !snapshotRef.current?.hasPending())
            }
            onClick={() => void saveAsCopy()}
          >
            保存副本
          </button>{" "}
          {confirmReload ? (
            <>
              <span>确认放弃当前未保存内容？</span>
              <button
                disabled={reloading || imageImporting || creatingPages}
                onClick={() => void reloadAfterConfirmation()}
              >
                {reloading ? "正在读取…" : "确认放弃并重新读取"}
              </button>
              <button
                disabled={reloading || imageImporting || creatingPages}
                onClick={() => setConfirmReload(false)}
              >
                取消
              </button>
            </>
          ) : (
            <button
              disabled={imageImporting || creatingPages}
              onClick={() => setConfirmReload(true)}
            >
              重新读取文件
            </button>
          )}
        </div>
      )}
      <div
        className={
          "qj-editor-split-wrap" +
          (highlightSplit && !source && editor ? " is-split" : "")
        }
      >
        <div className="paper-workspace">
        <article className="paper-sheet">
          <div
            className={
              "paper paper-" +
              contentWidth +
              (effectiveDualColumn ? " paper-dual-column" : "") +
              (activeEditorStyle === "feishu" ? " paper-style-feishu" : "") +
              (mobileMode &&
              editor?.state.doc.firstChild?.type.name === "heading" &&
              editor.state.doc.firstChild.attrs?.level === 1 &&
              editor.state.doc.firstChild.textContent.trim() === note.name.trim()
                ? " mobile-dedup-h1"
                : "")
            }
            data-editor-style={activeEditorStyle}
          >
            {!readOnly && !editLocked ? (
              <input
                type="text"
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
                  aria-label={`本文待办进度 ${pct}%（${docTaskStats.done}/${docTaskStats.total}）`}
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
                    {markdownHasTable
                      ? "Markdown 表格暂以只读方式预览；请切换源码编辑。"
                      : "当前不能确认转换后原文完全一致，暂以只读预览显示；请切换源码编辑。"}
                  </p>
                )}
                {editor && (
                  <SelectionToolbar
                    editor={editor}
                    isQingji={note.format === "qingji"}
                    editable={canVisualEdit}
                    onOpenLink={openLinkDialog}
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
                                      <span>{hl.text}</span>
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
                  className={"editor-host" + (highlightOnly ? " is-hidden" : "")}
                  style={{
                    color:
                      note.format === "qingji" &&
                      !(
                        activeEditorStyle === "feishu" &&
                        documentColor.toUpperCase() === "#2B332C"
                      )
                        ? documentColor
                        : undefined,
                  }}
                >
                  {editor && canVisualEdit && (
                    <BlockControls
                      editor={editor}
                      containerRef={editorContainerRef}
                      editable={canVisualEdit}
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
                  <EditorContent editor={editor} />
                </div>
                {canVisualEdit && !highlightOnly && (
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
                    >
                      <Plus size={15} />
                      <span>继续写</span>
                    </button>
                  </div>
                )}
                {insertMenu && canVisualEdit && (
                  <div
                    ref={insertMenuRef}
                    className={
                      "insert-menu " + (insertCoords ? "floating" : "")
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
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setInsertMenu(false);
                        if (e.key === "ArrowDown" && insertItems.length) {
                          e.preventDefault();
                          setInsertIndex((i) => (i + 1) % insertItems.length);
                        }
                        if (e.key === "ArrowUp" && insertItems.length) {
                          e.preventDefault();
                          setInsertIndex(
                            (i) =>
                              (i + insertItems.length - 1) % insertItems.length,
                          );
                        }
                        if (e.key === "Enter" && insertItems[insertIndex]) {
                          e.preventDefault();
                          insertBlock(insertItems[insertIndex][0]);
                        }
                      }}
                    />
                    {insertItems.map(([kind, label], index) => {
                      const calloutColors: Record<string, string> = {
                        "callout:note": "#2563EB",
                        "callout:tip": "#16A34A",
                        "callout:important": "#7C3AED",
                        "callout:warning": "#D97706",
                        "callout:caution": "#DC2626",
                      };
                      const calloutColor = calloutColors[kind];
                      return (
                        <button
                          key={kind}
                          className={
                            (index === insertIndex ? "active " : "") +
                            (calloutColor ? "qj-insert-callout-item" : "")
                          }
                          style={
                            calloutColor ? { color: calloutColor } : undefined
                          }
                          onMouseEnter={() => setInsertIndex(index)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => insertBlock(kind)}
                        >
                          {calloutColor && (
                            <span
                              className="qj-insert-callout-dot"
                              style={{ backgroundColor: calloutColor }}
                              aria-hidden="true"
                            />
                          )}
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
          <footer className="doc-word-stats">
            <span>
              {wordStats.words} 字 · 预计阅读 {wordStats.minutes} 分钟
            </span>
          </footer>
        </article>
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
              <button
                type="button"
                className="qj-highlight-margin-close"
                title="关闭高亮对照边栏"
                aria-label="关闭高亮对照边栏"
                onClick={() => setHighlightViewMode("full")}
              >
                <X size={14} />
              </button>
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
                                const safe = Math.min(
                                  (hl.pos ?? 0) + 1,
                                  editor.state.doc.content.size,
                                );
                                editor
                                  .chain()
                                  .focus()
                                  .setTextSelection(safe)
                                  .scrollIntoView()
                                  .run();
                              }}
                            >
                              <div
                                className="qj-highlight-margin-excerpt"
                                style={{ backgroundColor: hl.color }}
                              >
                                {hl.text}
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
      </div>

      {/* Feishu-style Mobile Compact Dock Toolbar (Highlights work even when locked; pinned above keyboard) */}
      {mobileMode && !readOnly && editor && (() => {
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
          } else {
            chain.unsetHighlightColor().run();
          }
          lastMobileSelectionRef.current = range;
          if (!wasEditable) {
            editor.setEditable(false, false);
          }
        };

        return (
          <div
            className="qj-mobile-feishu-dock"
            role="toolbar"
            aria-label="手机快捷编辑工具栏"
            style={mobileKbOffset > 0 ? { marginBottom: mobileKbOffset } : undefined}
          >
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
            {editLocked ? (
              <span className="qj-mobile-dock-lock-hint">已锁定 · 划词可高亮</span>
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
                    onClick={() => editor.chain().focus().toggleBold().run()}
                  >
                    <Bold size={16} />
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
                    onClick={() =>
                      editor.chain().focus().toggleHeading({ level: 2 }).run()
                    }
                  >
                    <Heading2 size={17} />
                  </button>
                  <button
                    type="button"
                    className={
                      "qj-mobile-dock-btn " +
                      (editor.isActive("taskList") ? "active" : "")
                    }
                    title="待办清单"
                    aria-label="待办清单"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => editor.chain().focus().toggleTaskList().run()}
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
                    onClick={() => editor.chain().focus().toggleBulletList().run()}
                  >
                    <List size={16} />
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
                    onClick={() => editor.chain().focus().toggleBlockquote().run()}
                  >
                    <Quote size={16} />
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
    </main>
  );
}
