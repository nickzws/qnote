import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ClipboardPaste,
  Columns2,
  ExternalLink,
  FileCode2,
  FileText,
  Highlighter,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Scissors,
  Trash2,
  Underline,
  X,
} from "lucide-react";
import type { Data, Note } from "../types";
import { encodeDocument } from "../model";
import { readNote, writeAndroidNote } from "../storage";
import { enqueueNoteSync } from "../syncStatus";
import { SidebarExpandButton } from "./SidebarExpandButton";
import {
  ClipComposePanel,
  type ClipComposeHandle,
} from "./ClipComposePanel";
import { toggleZoomOnDoubleClick } from "../windowZoom";

type Props = {
  root: string;
  note: Note;
  data: Data;
  android?: boolean;
  compact?: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onOpenInRightPane?: (note: Note) => void;
  onLibraryChanged?: () => Promise<void>;
  onOpenNote?: (filename: string) => void;
  onClose?: () => void;
  onReload?: () => Promise<boolean> | void;
};

type VaultBinaryFile = {
  data: string;
  size: number;
};

type AttachmentMark = {
  id: string;
  kind: "highlight" | "underline";
  text: string;
  createdAt: number;
};

const ATTACHMENT_MARKS_PREFIX = "qingji.attachment-marks.v1:";

function loadAttachmentMarks(root: string, path: string): AttachmentMark[] {
  try {
    const raw = localStorage.getItem(`${ATTACHMENT_MARKS_PREFIX}${root}::${path}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAttachmentMarks(
  root: string,
  path: string,
  marks: AttachmentMark[],
): void {
  try {
    localStorage.setItem(
      `${ATTACHMENT_MARKS_PREFIX}${root}::${path}`,
      JSON.stringify(marks),
    );
  } catch {
    /* ignore */
  }
}

/**
 * 拦截 HTML 内置目录锚点跳转（#id / about:srcdoc#id），改为容器内平滑滚动，
 * 避免 sandbox srcDoc iframe 在 WebView 中触发整页导航导致白屏。
 */
export function injectHtmlAnchorGuard(html: string): string {
  const guardScript = `<script>(function(){document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;var href=a.getAttribute("href")||"";var hashIdx=href.indexOf("#");if(href.startsWith("#")||(href.startsWith("about:srcdoc#")&&hashIdx>=0)){var id=decodeURIComponent(href.slice(hashIdx+1));e.preventDefault();if(!id){window.scrollTo({top:0,behavior:"smooth"});return;}var el=document.getElementById(id)||document.getElementsByName(id)[0];if(el&&el.scrollIntoView){el.scrollIntoView({behavior:"smooth",block:"start"});}}},true);})();</script>`;
  if (!html) return html;
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${guardScript}</body>`);
  }
  return `${html}\n${guardScript}`;
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function base64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * PDF / 离线 HTML 文档附件阅读器：
 * - PDF：100% 宽度自适应铺满（#view=FitH&zoom=page-width）+ 100% 全屏阅读 + 剪摘成文 + 高亮/划线摘录；
 * - HTML：修复目录锚点点击白屏（容器内平滑滚动），支持 100% 全屏、分栏笔记与浏览器打开。
 */
export function DocumentAttachmentPreview({
  root,
  note,
  data,
  android = false,
  compact = false,
  sidebarCollapsed = false,
  onToggleSidebar,
  onOpenInRightPane,
  onLibraryChanged,
  onOpenNote,
  onClose,
  onReload,
}: Props) {
  const isPdf = note.format === "pdf";
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfSize, setPdfSize] = useState<number | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [externalError, setExternalError] = useState("");
  const [statusTip, setStatusTip] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 高亮与划线摘录（PDF/HTML 通用持久化标注）
  const [marks, setMarks] = useState<AttachmentMark[]>(() =>
    loadAttachmentMarks(root, note.path),
  );
  const [marksOpen, setMarksOpen] = useState(false);
  const [draftMarkKind, setDraftMarkKind] = useState<
    "highlight" | "underline" | null
  >(null);
  const [draftMarkText, setDraftMarkText] = useState("");

  // 剪摘成文分栏会话
  const [clipSession, setClipSession] = useState<{
    targetPath: string;
    targetTitle: string;
    initialRevision: string;
    initialContent: string;
    count: number;
  } | null>(null);
  const [clipStarting, setClipStarting] = useState(false);
  const clipPanelRef = useRef<ClipComposeHandle | null>(null);
  const [clipWidth, setClipWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("qingji.attachment-clip-width"));
      return saved >= 280 && saved <= 760 ? saved : 420;
    } catch {
      return 420;
    }
  });

  useEffect(() => {
    setMarks(loadAttachmentMarks(root, note.path));
    setClipSession(null);
    setDraftMarkKind(null);
    setStatusTip("");
  }, [root, note.path]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isFullscreen]);

  const htmlByteSize = useMemo(() => {
    if (isPdf) return null;
    try {
      return new Blob([data.content || ""]).size;
    } catch {
      return (data.content || "").length;
    }
  }, [isPdf, data.content]);

  const safeHtmlSrcDoc = useMemo(() => {
    if (isPdf) return "";
    return injectHtmlAnchorGuard(data.content || "");
  }, [isPdf, data.content]);

  useEffect(() => {
    if (!isPdf || android) {
      setPdfUrl(null);
      setPdfSize(null);
      setPdfLoading(false);
      setPdfError("");
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    setPdfLoading(true);
    setPdfError("");
    void invoke<VaultBinaryFile>("read_vault_file_b64", {
      root,
      path: note.path,
    })
      .then((res) => {
        if (cancelled) return;
        const bytes = base64ToUint8Array(res.data);
        const blob = new Blob([bytes], { type: "application/pdf" });
        createdUrl = URL.createObjectURL(blob);
        setPdfUrl(`${createdUrl}#view=FitH&zoom=page-width`);
        setPdfSize(res.size);
      })
      .catch((err) => {
        if (cancelled) return;
        setPdfUrl(null);
        setPdfError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setPdfLoading(false);
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [isPdf, android, root, note.path, data.revision, reloadTick]);

  const showTip = useCallback((msg: string) => {
    setStatusTip(msg);
    window.setTimeout(() => {
      setStatusTip((curr) => (curr === msg ? "" : curr));
    }, 2600);
  }, []);

  const handleOpenExternal = useCallback(async () => {
    setExternalError("");
    try {
      await invoke("open_local_file", { root, path: note.path });
    } catch (err) {
      setExternalError(err instanceof Error ? err.message : String(err));
    }
  }, [root, note.path]);

  const handleRefresh = useCallback(async () => {
    setExternalError("");
    if (onReload) {
      await onReload();
    }
    setReloadTick((t) => t + 1);
  }, [onReload]);

  const addMark = useCallback(
    async (kind: "highlight" | "underline", explicitText?: string) => {
      let text = (explicitText ?? "").trim();
      if (!text) {
        try {
          text = (await navigator.clipboard.readText()).trim();
        } catch {
          text = "";
        }
      }
      if (!text) {
        setMarksOpen(true);
        setDraftMarkKind(kind);
        setDraftMarkText("");
        return;
      }
      const next: AttachmentMark[] = [
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, text, createdAt: Date.now() },
        ...marks,
      ];
      setMarks(next);
      saveAttachmentMarks(root, note.path, next);
      setMarksOpen(true);
      setDraftMarkKind(null);
      setDraftMarkText("");
      showTip(kind === "highlight" ? "已加入高亮摘录" : "已加入划线摘录");
    },
    [marks, root, note.path, showTip],
  );

  const removeMark = useCallback(
    (id: string) => {
      const next = marks.filter((m) => m.id !== id);
      setMarks(next);
      saveAttachmentMarks(root, note.path, next);
    },
    [marks, root, note.path],
  );

  const toggleClipComposeMode = useCallback(async () => {
    if (clipSession) {
      await clipPanelRef.current?.flushSave();
      setClipSession(null);
      return;
    }
    if (clipStarting) return;
    setClipStarting(true);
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
            enqueueNoteSync(false, root, createdPath);
          }
          if (onLibraryChanged) await onLibraryChanged();
          setClipSession({
            targetPath: createdPath,
            targetTitle: candidateName,
            initialRevision: createdRevision,
            initialContent: initialEncoded,
            count: 0,
          });
          return;
        } catch (err) {
          const msg = String(err);
          if (msg.includes("已存在") || msg.includes("AlreadyExists")) {
            continue;
          }
          setExternalError(err instanceof Error ? err.message : String(err));
          return;
        }
      }
    } finally {
      setClipStarting(false);
    }
  }, [clipSession, clipStarting, note.name, note.folder, android, root, onLibraryChanged]);

  const pasteClipboardToClip = useCallback(async () => {
    if (!clipSession) return;
    try {
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        showTip("请先在左侧选中并复制（⌘C）需要剪摘的文字");
        return;
      }
      const nodes = clipText
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({
          type: "paragraph",
          content: [{ type: "text", text: line }],
        }));
      if (nodes.length > 0) {
        clipPanelRef.current?.appendNodes(nodes);
        setClipSession((prev) =>
          prev ? { ...prev, count: prev.count + 1 } : prev,
        );
        showTip("已剪摘到右侧笔记");
      }
    } catch {
      showTip("无法读取剪贴板，请直接在右侧按 ⌘V 粘贴");
    }
  }, [clipSession, showTip]);

  const startClipResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = clipWidth;
    document.body.classList.add("qj-resizing");
    const clamp = (v: number) => Math.max(280, Math.min(760, v));
    const onMove = (ev: MouseEvent) => {
      setClipWidth(clamp(startW + (startX - ev.clientX)));
    };
    const onUp = (ev: MouseEvent) => {
      document.body.classList.remove("qj-resizing");
      const next = clamp(startW + (startX - ev.clientX));
      setClipWidth(next);
      try {
        localStorage.setItem("qingji.attachment-clip-width", String(next));
      } catch {
        /* ignore */
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const sizeLabel = formatFileSize(isPdf ? pdfSize : htmlByteSize);

  return (
    <main
      className={
        "workspace-card qj-attachment-pane" +
        (compact ? " is-compact" : "") +
        (isFullscreen ? " is-fullscreen" : "")
      }
    >
      <div
        className="pen-top-nav qj-attachment-nav"
        data-tauri-drag-region={compact || isFullscreen ? undefined : "deep"}
        onDoubleClick={compact ? undefined : toggleZoomOnDoubleClick}
      >
        <div className="pen-nav-left qj-attachment-left">
          {!compact && !isFullscreen && sidebarCollapsed && onToggleSidebar && (
            <SidebarExpandButton onClick={onToggleSidebar} />
          )}
          <span
            className={
              "qj-attachment-badge " + (isPdf ? "is-pdf" : "is-html")
            }
          >
            {isPdf ? <FileText size={12} /> : <FileCode2 size={12} />}
            <span>{isPdf ? "PDF" : "HTML"}</span>
          </span>
          <span className="qj-attachment-name" title={note.path}>
            {note.name}
          </span>
          {sizeLabel && (
            <span className="qj-attachment-size">{sizeLabel}</span>
          )}
          {statusTip && (
            <span className="qj-attachment-tip">{statusTip}</span>
          )}
        </div>

        <div className="actions qj-attachment-actions">
          {!compact && !android && (
            <>
              <button
                type="button"
                className={clipSession ? "active" : ""}
                disabled={clipStarting}
                title={
                  clipSession
                    ? "退出剪摘模式（右侧已自动保存）"
                    : "开启剪摘成文：左侧 100% 展开，右侧新建可编辑笔记"
                }
                onClick={() => void toggleClipComposeMode()}
              >
                <Scissors size={14} />
                <span>{clipSession ? "退出剪摘" : "剪摘成文"}</span>
              </button>
              {clipSession && (
                <button
                  type="button"
                  title="把刚复制（⌘C）的文字一键追加到右侧笔记"
                  onClick={() => void pasteClipboardToClip()}
                >
                  <ClipboardPaste size={14} />
                  <span>粘贴剪摘</span>
                </button>
              )}
              <button
                type="button"
                className={marksOpen ? "active" : ""}
                title="高亮摘录（读取剪贴板或手动录入）"
                onClick={() => void addMark("highlight")}
              >
                <Highlighter size={14} />
                <span>高亮{marks.filter((m) => m.kind === "highlight").length > 0 ? `(${marks.filter((m) => m.kind === "highlight").length})` : ""}</span>
              </button>
              <button
                type="button"
                className={marksOpen ? "active" : ""}
                title="划线摘录（读取剪贴板或手动录入）"
                onClick={() => void addMark("underline")}
              >
                <Underline size={14} />
                <span>划线{marks.filter((m) => m.kind === "underline").length > 0 ? `(${marks.filter((m) => m.kind === "underline").length})` : ""}</span>
              </button>
            </>
          )}
          {!compact && !android && onOpenInRightPane && (
            <button
              type="button"
              title="在右侧分栏打开配套笔记，方便边看边记"
              aria-label="在右侧分栏打开配套笔记"
              onClick={() => onOpenInRightPane(note)}
            >
              <Columns2 size={14} />
              <span>右侧分栏</span>
            </button>
          )}
          {!compact && (
            <button
              type="button"
              className={isFullscreen ? "active" : ""}
              title={isFullscreen ? "退出 100% 全屏（Esc）" : "100% 全屏阅读"}
              aria-label={isFullscreen ? "退出全屏" : "100% 全屏阅读"}
              onClick={() => setIsFullscreen((f) => !f)}
            >
              {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span>{isFullscreen ? "退出全屏" : "全屏"}</span>
            </button>
          )}
          {!android && (
            <button
              type="button"
              title={isPdf ? "用系统默认 PDF 应用打开" : "用系统浏览器打开"}
              onClick={() => void handleOpenExternal()}
            >
              <ExternalLink size={14} />
              <span>{isPdf ? "系统应用打开" : "浏览器打开"}</span>
            </button>
          )}
          <button
            type="button"
            title="重新加载预览"
            aria-label="刷新预览"
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={14} />
          </button>
          {compact && onClose && (
            <button
              type="button"
              title="关闭右侧分栏"
              aria-label="关闭右侧分栏"
              onClick={onClose}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {externalError && (
        <div className="qj-attachment-banner-err">{externalError}</div>
      )}

      {marksOpen && (
        <div className="qj-attachment-marks-bar">
          <div className="qj-attachment-marks-head">
            <span>高亮与划线摘录（{marks.length}）</span>
            <div className="qj-attachment-marks-head-btns">
              <button
                type="button"
                onClick={() => {
                  setDraftMarkKind("highlight");
                  setDraftMarkText("");
                }}
              >
                + 手动高亮
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftMarkKind("underline");
                  setDraftMarkText("");
                }}
              >
                + 手动划线
              </button>
              <button
                type="button"
                onClick={() => setMarksOpen(false)}
                aria-label="收起摘录栏"
              >
                <X size={13} />
              </button>
            </div>
          </div>
          {draftMarkKind && (
            <div className="qj-attachment-mark-input-row">
              <input
                type="text"
                value={draftMarkText}
                onChange={(e) => setDraftMarkText(e.target.value)}
                placeholder={`输入或粘贴要${draftMarkKind === "highlight" ? "高亮" : "划线"}的内容，回车保存…`}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draftMarkText.trim()) {
                    void addMark(draftMarkKind, draftMarkText);
                  } else if (e.key === "Escape") {
                    setDraftMarkKind(null);
                  }
                }}
              />
              <button
                type="button"
                disabled={!draftMarkText.trim()}
                onClick={() => void addMark(draftMarkKind, draftMarkText)}
              >
                保存
              </button>
            </div>
          )}
          {marks.length > 0 && (
            <div className="qj-attachment-marks-list">
              {marks.map((m) => (
                <div
                  key={m.id}
                  className={
                    "qj-attachment-mark-chip " +
                    (m.kind === "highlight" ? "is-highlight" : "is-underline")
                  }
                >
                  <span className="qj-attachment-mark-text">{m.text}</span>
                  {clipSession && (
                    <button
                      type="button"
                      title="送入右侧剪摘笔记"
                      onClick={() => {
                        clipPanelRef.current?.appendNodes([
                          {
                            type: "paragraph",
                            content: [
                              {
                                type: "text",
                                text: m.text,
                                marks: [
                                  m.kind === "highlight"
                                    ? { type: "highlight", attrs: { color: "#fef08a" } }
                                    : { type: "underline" },
                                ],
                              },
                            ],
                          },
                        ]);
                        setClipSession((prev) =>
                          prev ? { ...prev, count: prev.count + 1 } : prev,
                        );
                      }}
                    >
                      <Scissors size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    title="删除"
                    onClick={() => removeMark(m.id)}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="qj-attachment-split-wrap">
        <div className="qj-attachment-stage">
          {isPdf ? (
            android ? (
              <div className="qj-attachment-fallback">
                <FileText size={32} />
                <strong>{note.name}.pdf</strong>
                <p>移动端暂不支持内置 PDF 渲染，可使用系统应用打开查看。</p>
              </div>
            ) : pdfLoading ? (
              <div className="qj-attachment-fallback">
                <Loader2 size={24} className="qj-spin" />
                <p>正在加载 PDF…</p>
              </div>
            ) : pdfError || !pdfUrl ? (
              <div className="qj-attachment-fallback">
                <FileText size={32} />
                <strong>无法直接内嵌预览该 PDF</strong>
                <p>{pdfError || "文件可能已移动或体积过大"}</p>
                <button
                  type="button"
                  className="qj-attachment-primary-btn"
                  onClick={() => void handleOpenExternal()}
                >
                  <ExternalLink size={14} />
                  <span>在系统应用中打开</span>
                </button>
              </div>
            ) : (
              <iframe
                key={`${note.path}:${data.revision}:${reloadTick}`}
                src={pdfUrl}
                title={note.name}
                className="qj-attachment-frame is-pdf"
              />
            )
          ) : (
            <iframe
              key={`${note.path}:${data.revision}:${reloadTick}`}
              sandbox="allow-scripts allow-forms allow-popups"
              srcDoc={safeHtmlSrcDoc}
              title={note.name}
              className="qj-attachment-frame is-html"
            />
          )}
        </div>

        {clipSession && (
          <>
            <div
              className="qj-split-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="调整剪摘成文面板宽度"
              onMouseDown={startClipResize}
            />
            <ClipComposePanel
              ref={clipPanelRef}
              root={root}
              android={android}
              targetPath={clipSession.targetPath}
              targetTitle={clipSession.targetTitle}
              initialRevision={clipSession.initialRevision}
              initialContent={clipSession.initialContent}
              width={clipWidth}
              clipCount={clipSession.count}
              onOpenTarget={() => {
                const filename =
                  clipSession.targetPath.split("/").pop() ||
                  `${clipSession.targetTitle}.qn`;
                setClipSession(null);
                onOpenNote?.(filename);
              }}
              onClose={() => setClipSession(null)}
            />
          </>
        )}
      </div>
    </main>
  );
}
