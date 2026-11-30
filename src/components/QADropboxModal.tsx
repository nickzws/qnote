import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FolderPlus,
  Inbox,
  Maximize2,
  Minimize2,
  Plus,
  Send,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import {
  QA_AI_PROMPT,
  QA_INBOX_NOTE_NAME,
  QA_INBOX_NOTE_PATH,
  QA_LAST_TARGET_KEY,
  QA_TEMPLATE_MARKDOWN,
  parseQAMarkdownBatch,
  type ParsedQAEntry,
} from "../qaDropbox";
import { DIALOG_FOLDER_NAME, isDialogPath } from "../folderDirectory";
import type { Note } from "../types";

export type QADropboxSubmitResult = {
  addedCount: number;
  skippedCount: number;
  targetPath: string;
  totalQaCount?: number;
};

const PREVIEW_LIMIT = 30;
const QA_RECOMMENDED_MAX = 50;

export function QADropboxModal({
  notes,
  currentNote,
  onClose,
  onSubmitEntries,
  onOpenTargetNote,
}: {
  notes: Note[];
  currentNote: Note | null;
  onClose: () => void;
  onSubmitEntries: (
    targetPath: string,
    entries: ParsedQAEntry[],
  ) => Promise<QADropboxSubmitResult>;
  onOpenTargetNote?: (path: string) => void;
}) {
  const [tab, setTab] = useState<"single" | "batch">("single");
  const [customTargets, setCustomTargets] = useState<
    { path: string; label: string; group: string }[]
  >([]);
  const [creatingTarget, setCreatingTarget] = useState(false);
  const [newSubfolder, setNewSubfolder] = useState("");
  const [newNoteName, setNewNoteName] = useState("");
  const [targetQaCount, setTargetQaCount] = useState<number>(0);

  // Extract existing subfolders under 对话/ so user can pick or create new ones
  const dialogSubfolders = useMemo(() => {
    const set = new Set<string>();
    for (const n of notes) {
      if (n.folder.startsWith(`${DIALOG_FOLDER_NAME}/`)) {
        set.add(n.folder.slice(DIALOG_FOLDER_NAME.length + 1));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [notes]);

  // Group target options by folder (对话根目录 / 对话子文件夹 / 其他笔记)
  const groupedTargets = useMemo(() => {
    const groups = new Map<string, { path: string; label: string }[]>();
    const seen = new Set<string>();
    const push = (group: string, path: string, label: string) => {
      if (seen.has(path)) return;
      seen.add(path);
      const list = groups.get(group) || [];
      list.push({ path, label });
      groups.set(group, list);
    };

    if (currentNote && currentNote.format === "qingji") {
      const grp = isDialogPath(currentNote.path)
        ? currentNote.folder === DIALOG_FOLDER_NAME
          ? `${DIALOG_FOLDER_NAME}（根目录）`
          : currentNote.folder.replace(/\//g, " / ")
        : "当前打开笔记";
      push(grp, currentNote.path, `${currentNote.name}（当前）`);
    }

    push(
      `${DIALOG_FOLDER_NAME}（根目录）`,
      QA_INBOX_NOTE_PATH,
      `${QA_INBOX_NOTE_NAME}（默认信箱）`,
    );

    for (const ct of customTargets) {
      push(ct.group, ct.path, ct.label);
    }

    const qaNotes = notes
      .filter((n) => n.format === "qingji" && isDialogPath(n.path))
      .sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));

    for (const n of qaNotes) {
      const grp =
        n.folder === DIALOG_FOLDER_NAME
          ? `${DIALOG_FOLDER_NAME}（根目录）`
          : n.folder.replace(/\//g, " / ");
      push(grp, n.path, n.name);
    }

    return Array.from(groups.entries()).map(([group, items]) => ({
      group,
      items,
    }));
  }, [notes, currentNote, customTargets]);

  const allTargetPaths = useMemo(
    () => groupedTargets.flatMap((g) => g.items.map((i) => i.path)),
    [groupedTargets],
  );

  const [targetPath, setTargetPath] = useState<string>(() => {
    if (
      currentNote &&
      currentNote.format === "qingji" &&
      isDialogPath(currentNote.path)
    ) {
      return currentNote.path;
    }
    try {
      const saved = localStorage.getItem(QA_LAST_TARGET_KEY);
      if (saved && allTargetPaths.includes(saved)) return saved;
    } catch {
      // Ignore storage errors
    }
    return QA_INBOX_NOTE_PATH;
  });

  // Single-entry continuous drop state
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [sessionCount, setSessionCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: "ok" | "warn" | "err";
    text: string;
  } | null>(null);
  const questionInputRef = useRef<HTMLTextAreaElement>(null);

  // Batch import state
  const [batchText, setBatchText] = useState("");
  const deferredBatchText = useDeferredValue(batchText);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [showAllPreview, setShowAllPreview] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 非阻塞悬浮面板：支持拖拽移动、折叠收起，以及按目标文件独立暂存草稿（多文件并行录入互不干扰）
  const [minimized, setMinimized] = useState(false);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const modalRef = useRef<HTMLDivElement>(null);
  const draftsByTargetRef = useRef<
    Map<string, { question: string; answer: string; batchText: string }>
  >(new Map());

  const parsedBatch = useMemo(
    () => parseQAMarkdownBatch(deferredBatchText),
    [deferredBatchText],
  );

  useEffect(() => {
    if (tab === "single") {
      requestAnimationFrame(() => questionInputRef.current?.focus());
    }
  }, [tab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const persistTarget = (next: string) => {
    if (next === targetPath) return;
    // 保存当前目标文件的未提交草稿，切换回来时自动恢复
    draftsByTargetRef.current.set(targetPath, {
      question,
      answer,
      batchText,
    });
    const restored = draftsByTargetRef.current.get(next);
    setQuestion(restored?.question ?? "");
    setAnswer(restored?.answer ?? "");
    setBatchText(restored?.batchText ?? "");
    setFeedback(null);
    setTargetPath(next);
    setTargetQaCount(0);
    try {
      localStorage.setItem(QA_LAST_TARGET_KEY, next);
    } catch {
      // Ignore storage errors
    }
  };

  const handleHeaderDragStart = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest("button, input, select, textarea")) return;
    const modal = modalRef.current;
    if (!modal) return;
    e.preventDefault();
    const rect = modal.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    const onMove = (ev: MouseEvent) => {
      const w = modal.offsetWidth || 560;
      const h = modal.offsetHeight || 120;
      const maxX = Math.max(8, window.innerWidth - w - 8);
      const maxY = Math.max(8, window.innerHeight - h - 8);
      setPanelPos({
        x: Math.max(8, Math.min(maxX, ev.clientX - offsetX)),
        y: Math.max(8, Math.min(maxY, ev.clientY - offsetY)),
      });
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const handleConfirmNewTarget = () => {
    const rawName = newNoteName.trim().replace(/[\\:*?"<>|]/g, "");
    if (!rawName) return;
    // Support typing "工作/Go面试" directly in the name box, or using subfolder + name
    const cleanSub = newSubfolder
      .trim()
      .replace(/^\/+|\/+$/g, "")
      .replace(/[\\:*?"<>|]/g, "");
    const combined = rawName.includes("/")
      ? rawName.replace(/^\/+|\/+$/g, "")
      : cleanSub
        ? `${cleanSub}/${rawName}`
        : rawName;
    const parts = combined.split("/").filter(Boolean);
    const fileBase = parts.pop()?.replace(/\.(?:qn|md)$/i, "") || "";
    if (!fileBase) return;
    const subPath = parts.join("/");
    const folder = subPath
      ? `${DIALOG_FOLDER_NAME}/${subPath}`
      : DIALOG_FOLDER_NAME;
    const fullPath = `${folder}/${fileBase}.qn`;
    const group = subPath
      ? `${DIALOG_FOLDER_NAME} / ${subPath.replace(/\//g, " / ")}`
      : `${DIALOG_FOLDER_NAME}（根目录）`;

    setCustomTargets((prev) =>
      prev.some((c) => c.path === fullPath)
        ? prev
        : [...prev, { path: fullPath, label: fileBase, group }],
    );
    persistTarget(fullPath);
    setCreatingTarget(false);
    setNewNoteName("");
    setNewSubfolder("");
    setFeedback({
      kind: "ok",
      text: `已切换到「${subPath ? `${subPath} / ` : ""}${fileBase}」，投递时将自动创建`,
    });
  };

  const submitSingle = async (keepOpen: boolean) => {
    const q = question.trim();
    if (!q || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onSubmitEntries(targetPath, [
        { question: q, answerMarkdown: answer.trim() },
      ]);
      if (res.totalQaCount !== undefined) {
        setTargetQaCount(res.totalQaCount);
      }
      if (res.addedCount > 0) {
        const nextCount = sessionCount + res.addedCount;
        setSessionCount(nextCount);
        setQuestion("");
        setAnswer("");
        if (keepOpen) {
          setFeedback({
            kind: "ok",
            text: `已投入第 ${nextCount} 条问答，可继续录入下一条`,
          });
          requestAnimationFrame(() => questionInputRef.current?.focus());
        } else {
          onClose();
        }
      } else if (res.skippedCount > 0) {
        setFeedback({
          kind: "warn",
          text: "目标笔记中已存在相同问题，已自动跳过",
        });
      }
    } catch (e) {
      setFeedback({
        kind: "err",
        text: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaving(false);
    }
  };

  const submitBatch = async () => {
    if (parsedBatch.length === 0 || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await onSubmitEntries(targetPath, parsedBatch);
      if (res.totalQaCount !== undefined) {
        setTargetQaCount(res.totalQaCount);
      }
      const parts = [`成功导入 ${res.addedCount} 条问答`];
      if (res.skippedCount > 0) {
        parts.push(`跳过 ${res.skippedCount} 条重复`);
      }
      setSessionCount((c) => c + res.addedCount);
      setBatchText("");
      setFeedback({
        kind: res.addedCount > 0 ? "ok" : "warn",
        text: parts.join("，"),
      });
    } catch (e) {
      setFeedback({
        kind: "err",
        text: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([QA_TEMPLATE_MARKDOWN], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "轻记问答模板.md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopyAiPrompt = async () => {
    try {
      await navigator.clipboard.writeText(QA_AI_PROMPT);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      setFeedback({ kind: "warn", text: "复制失败，请手动授权剪贴板权限" });
    }
  };

  const readUploadedFile = async (file: File) => {
    const text = await file.text();
    setBatchText(text);
    setFeedback(null);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void readUploadedFile(file);
  };

  const previewItems = showAllPreview
    ? parsedBatch
    : parsedBatch.slice(0, PREVIEW_LIMIT);

  const canQuickFollowCurrent = Boolean(
    currentNote &&
      currentNote.format === "qingji" &&
      currentNote.path !== targetPath,
  );

  return (
    <div
      ref={modalRef}
      className={
        "qj-dropbox-modal is-floating" + (minimized ? " is-minimized" : "")
      }
      role="dialog"
      aria-modal="false"
      aria-label="问答投递箱"
      style={
        panelPos
          ? { left: panelPos.x, top: panelPos.y, right: "auto", bottom: "auto" }
          : undefined
      }
    >
      <header className="qj-dropbox-head" onMouseDown={handleHeaderDragStart}>
        <div className="qj-dropbox-title-row">
          <span className="qj-dropbox-icon">
            <Inbox size={16} />
          </span>
          <div>
            <h2>问答投递箱</h2>
            {!minimized && (
              <p>非阻塞悬浮录入：可随时切换左侧文件并行操作，各文件草稿自动暂存</p>
            )}
          </div>
        </div>
        <div className="qj-dropbox-head-actions">
          <button
            type="button"
            className="qj-dropbox-close"
            title={minimized ? "展开问答投递箱" : "收起为悬浮条"}
            aria-label={minimized ? "展开问答投递箱" : "收起为悬浮条"}
            onClick={() => setMinimized((v) => !v)}
          >
            {minimized ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
          </button>
          <button
            type="button"
            className="qj-dropbox-close"
            aria-label="关闭问答投递箱"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {!minimized && (
        <>
          <div className="qj-dropbox-toolbar">
            <div className="qj-dropbox-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "single"}
                className={"qj-dropbox-tab" + (tab === "single" ? " is-active" : "")}
                onClick={() => {
                  setTab("single");
                  setFeedback(null);
                }}
              >
                <Send size={13} />
                <span>单条连录</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "batch"}
                className={"qj-dropbox-tab" + (tab === "batch" ? " is-active" : "")}
                onClick={() => {
                  setTab("batch");
                  setFeedback(null);
                }}
              >
                <Upload size={13} />
                <span>批量导入</span>
              </button>
            </div>

            <div className="qj-dropbox-target-wrap">
              <label className="qj-dropbox-target">
                <span>投递到</span>
                <select
                  aria-label="投递目标笔记"
                  value={targetPath}
                  onChange={(e) => persistTarget(e.target.value)}
                >
                  {groupedTargets.map((grp) => (
                    <optgroup key={grp.group} label={grp.group}>
                      {grp.items.map((opt) => (
                        <option key={opt.path} value={opt.path}>
                          {opt.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              {canQuickFollowCurrent && currentNote && (
                <button
                  type="button"
                  className="qj-dropbox-follow-btn"
                  title={`切换到当前打开的笔记：${currentNote.name}`}
                  onClick={() => persistTarget(currentNote.path)}
                >
                  切到「{currentNote.name}」
                </button>
              )}
              <button
                type="button"
                className={
                  "qj-dropbox-new-target-btn" + (creatingTarget ? " is-open" : "")
                }
                title="新建问答集或子文件夹（如：工作 / 个人 / 生活）"
                onClick={() => setCreatingTarget((v) => !v)}
              >
                <Plus size={13} />
                <span>新建</span>
              </button>
            </div>
          </div>

        {creatingTarget && (
          <div className="qj-dropbox-create-bar">
            <div className="qj-dropbox-create-row">
              <div className="qj-dropbox-create-field">
                <FolderPlus size={13} />
                <input
                  type="text"
                  list="qj-dialog-subfolders"
                  placeholder="子文件夹（选填，如：工作 / 生活 / 个人）"
                  value={newSubfolder}
                  onChange={(e) => setNewSubfolder(e.target.value)}
                />
                <datalist id="qj-dialog-subfolders">
                  {dialogSubfolders.map((sub) => (
                    <option key={sub} value={sub} />
                  ))}
                </datalist>
              </div>
              <input
                type="text"
                className="qj-dropbox-create-name"
                placeholder="问答集名称（如：面试题库）"
                value={newNoteName}
                onChange={(e) => setNewNoteName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleConfirmNewTarget();
                  }
                }}
              />
              <button
                type="button"
                className="qj-dropbox-create-ok"
                disabled={!newNoteName.trim()}
                onClick={handleConfirmNewTarget}
              >
                确定
              </button>
            </div>
          </div>
        )}

        {targetQaCount >= QA_RECOMMENDED_MAX && (
          <div className="qj-dropbox-feedback is-warn" role="status">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <AlertCircle size={13} />
              当前问答集已有 {targetQaCount} 条，建议点右上角「+ 新建」按专题拆分成新文件以保持流畅
            </span>
          </div>
        )}

        {feedback && (
          <div className={`qj-dropbox-feedback is-${feedback.kind}`} role="status">
            <span>{feedback.text}</span>
            {feedback.kind === "ok" && onOpenTargetNote && (
              <button
                type="button"
                className="qj-dropbox-open-link"
                onClick={() => {
                  onOpenTargetNote(targetPath);
                  onClose();
                }}
              >
                去查看 →
              </button>
            )}
          </div>
        )}

        {tab === "single" ? (
          <div
            className="qj-dropbox-body"
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitSingle(true);
              }
            }}
          >
            <label className="qj-dropbox-field">
              <span className="qj-dropbox-label">问题</span>
              <textarea
                ref={questionInputRef}
                className="qj-dropbox-textarea is-question"
                rows={2}
                placeholder="输入或粘贴问题…"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
            </label>

            <label className="qj-dropbox-field">
              <span className="qj-dropbox-label">
                答案
                <em>支持直接粘贴 AI 回复的 Markdown（代码块、表格、公式均自动还原）</em>
              </span>
              <textarea
                className="qj-dropbox-textarea is-answer"
                rows={8}
                placeholder="粘贴答案内容…"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
            </label>

            <footer className="qj-dropbox-footer">
              <span className="qj-dropbox-counter">
                {sessionCount > 0 ? `本次已投入 ${sessionCount} 条` : "⌘↵ 投入并继续"}
              </span>
              <div className="qj-dropbox-footer-actions">
                <button
                  type="button"
                  className="qj-hub-btn-secondary"
                  disabled={!question.trim() || saving}
                  onClick={() => void submitSingle(false)}
                >
                  投入并关闭
                </button>
                <button
                  type="button"
                  className="qj-hub-btn-primary"
                  disabled={!question.trim() || saving}
                  onClick={() => void submitSingle(true)}
                >
                  <Send size={13} />
                  <span>{saving ? "投入中…" : "投入并继续"}</span>
                </button>
              </div>
            </footer>
          </div>
        ) : (
          <div
            className={
              "qj-dropbox-body" + (draggingFile ? " is-dragging" : "")
            }
            onDragOver={(e) => {
              e.preventDefault();
              setDraggingFile(true);
            }}
            onDragLeave={() => setDraggingFile(false)}
            onDrop={handleDrop}
          >
            <div className="qj-dropbox-batch-tools">
              <button
                type="button"
                className="qj-dropbox-chip-btn"
                onClick={handleDownloadTemplate}
              >
                <Download size={13} />
                <span>下载模板 (.md)</span>
              </button>
              <button
                type="button"
                className="qj-dropbox-chip-btn"
                onClick={() => void handleCopyAiPrompt()}
              >
                {copiedPrompt ? <Check size={13} /> : <Sparkles size={13} />}
                <span>{copiedPrompt ? "已复制提示词" : "复制 AI 整理提示词"}</span>
              </button>
              <button
                type="button"
                className="qj-dropbox-chip-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} />
                <span>上传 .md / .txt 文件</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void readUploadedFile(file);
                  e.target.value = "";
                }}
              />
            </div>

            <textarea
              className="qj-dropbox-textarea is-batch"
              rows={8}
              placeholder={
                "直接粘贴 AI 按模板整理的 Markdown，或把 .md 文件拖到这里…\n\n示例：\n## Q: 问题一\n答案内容（支持列表、表格、代码块、公式）\n\n---\n\n## Q: 问题二\n答案内容"
              }
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
            />

            <div className="qj-dropbox-preview-box">
              <div className="qj-dropbox-preview-head">
                <span>
                  {parsedBatch.length > 0
                    ? `已识别 ${parsedBatch.length} 条问答`
                    : "等待识别（每条以 ## Q: 或 问：开头）"}
                </span>
                {parsedBatch.length > PREVIEW_LIMIT && (
                  <button
                    type="button"
                    className="qj-hub-inline-link"
                    onClick={() => setShowAllPreview((v) => !v)}
                  >
                    {showAllPreview
                      ? "收起预览"
                      : `展开全部 ${parsedBatch.length} 条`}
                  </button>
                )}
              </div>
              {previewItems.length > 0 && (
                <ol className="qj-dropbox-preview-list">
                  {previewItems.map((item, idx) => (
                    <li key={`${idx}-${item.question}`}>
                      <span className="qj-dropbox-preview-q">
                        {item.question}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <footer className="qj-dropbox-footer">
              <span className="qj-dropbox-counter">
                导入时自动跳过目标笔记中已存在的同名问题
              </span>
              <div className="qj-dropbox-footer-actions">
                <button
                  type="button"
                  className="qj-hub-btn-secondary"
                  onClick={onClose}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="qj-hub-btn-primary"
                  disabled={parsedBatch.length === 0 || saving}
                  onClick={() => void submitBatch()}
                >
                  <Copy size={13} />
                  <span>
                    {saving
                      ? "导入中…"
                      : `一键导入 ${parsedBatch.length} 条`}
                  </span>
                </button>
              </div>
            </footer>
          </div>
        )}
        </>
      )}
    </div>
  );
}
