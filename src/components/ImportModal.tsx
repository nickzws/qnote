import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FolderOpen,
  FolderPlus,
  Upload,
  X,
} from "lucide-react";
import {
  importFilesToLibrary,
  scanImportSources,
  type ImportConflictMode,
  type ImportProgress,
  type ImportSkippedFile,
  type ImportSourceFile,
  type LibraryImportResult,
} from "../libraryImport";
import { useDialogFocus } from "./useDialogFocus";

export interface ImportModalProps {
  root: string;
  folders: string[];
  initialFolder?: string;
  initialDroppedPaths?: string[];
  onClose: () => void;
  onImported: (result: LibraryImportResult, targetFolder: string) => void;
}

export function ImportModal({
  root,
  folders,
  initialFolder = "",
  initialDroppedPaths,
  onClose,
  onImported,
}: ImportModalProps) {
  const [importing, setImporting] = useState(false);
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose, () => !importing);

  const [targetFolder, setTargetFolder] = useState(initialFolder);
  const [localFolders, setLocalFolders] = useState<string[]>(folders);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [folderError, setFolderError] = useState("");

  const [dragOver, setDragOver] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [files, setFiles] = useState<ImportSourceFile[]>([]);
  const [skipped, setSkipped] = useState<ImportSkippedFile[]>([]);
  const [conflictMode, setConflictMode] =
    useState<ImportConflictMode>("rename");

  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<LibraryImportResult | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    setLocalFolders((prev) =>
      Array.from(new Set([...prev, ...folders])).sort((a, b) =>
        a.localeCompare(b, "zh-CN"),
      ),
    );
  }, [folders]);

  const addSourcePaths = useCallback(async (paths: string[]) => {
    if (!paths.length) return;
    setScanning(true);
    setError("");
    setResult(null);
    try {
      const scan = await scanImportSources(paths);
      setFiles((prev) => {
        const seen = new Set(prev.map((f) => f.absPath));
        const next = [...prev];
        for (const item of scan.files) {
          if (!seen.has(item.absPath)) {
            seen.add(item.absPath);
            next.push(item);
          }
        }
        return next;
      });
      if (scan.skipped.length > 0) {
        setSkipped((prev) => {
          const seen = new Set(prev.map((s) => `${s.relPath}:${s.reason}`));
          const next = [...prev];
          for (const s of scan.skipped) {
            const key = `${s.relPath}:${s.reason}`;
            if (!seen.has(key)) {
              seen.add(key);
              next.push(s);
            }
          }
          return next;
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (initialDroppedPaths && initialDroppedPaths.length > 0) {
      void addSourcePaths(initialDroppedPaths);
    }
  }, [initialDroppedPaths, addSourcePaths]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    try {
      void getCurrentWebview()
        .onDragDropEvent((event) => {
          if (event.payload.type === "over" || event.payload.type === "enter") {
            setDragOver(true);
          } else if (event.payload.type === "leave") {
            setDragOver(false);
          } else if (event.payload.type === "drop") {
            setDragOver(false);
            if (!importing) {
              void addSourcePaths(event.payload.paths);
            }
          }
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {
          /* ignore non-tauri test env */
        });
    } catch {
      /* ignore non-tauri test env */
    }
    return () => {
      unlisten?.();
    };
  }, [addSourcePaths, importing]);

  const handlePickFiles = async () => {
    try {
      const selected = await openDialog({
        multiple: true,
        directory: false,
        filters: [
          { name: "笔记文件", extensions: ["md", "markdown", "qn"] },
        ],
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      await addSourcePaths(paths);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handlePickFolder = async () => {
    try {
      const selected = await openDialog({
        multiple: true,
        directory: true,
      });
      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      await addSourcePaths(paths);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) {
      setFolderError("请输入文件夹名称");
      return;
    }
    setFolderError("");
    try {
      await invoke("create_directory", {
        root,
        folder: targetFolder,
        name: trimmed,
      });
      const created = targetFolder ? `${targetFolder}/${trimmed}` : trimmed;
      setLocalFolders((prev) =>
        Array.from(new Set([...prev, created])).sort((a, b) =>
          a.localeCompare(b, "zh-CN"),
        ),
      );
      setTargetFolder(created);
      setNewFolderName("");
      setCreatingFolder(false);
    } catch (e) {
      setFolderError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleStartImport = async () => {
    if (files.length === 0 || importing) return;
    setImporting(true);
    setError("");
    setProgress({ current: 0, total: files.length, currentName: "" });
    try {
      const res = await importFilesToLibrary({
        root,
        targetFolder,
        files,
        conflictMode,
        onProgress: setProgress,
      });
      setResult(res);
      onImported(res, targetFolder);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  };

  const folderOptions = useMemo(
    () => ["", ...localFolders],
    [localFolders],
  );

  return (
    <div
      className="qj-dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="qj-dialog qj-import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qj-import-title"
        tabIndex={-1}
      >
        <div className="qj-import-head">
          <div>
            <h2 id="qj-import-title">导入笔记</h2>
            <p className="qj-import-sub">
              支持拖入或选择 .md、.markdown、.qn 文件及文件夹
            </p>
          </div>
          <button
            type="button"
            className="qj-dialog-close"
            onClick={onClose}
            disabled={importing}
            aria-label="关闭"
          >
            <X size={16} />
          </button>
        </div>

        {/* 目标目录 + 快捷新建文件夹 */}
        <div className="qj-import-target-row">
          <label htmlFor="qj-import-folder">导入到文件夹</label>
          <div className="qj-import-target-controls">
            <select
              id="qj-import-folder"
              value={targetFolder}
              onChange={(e) => setTargetFolder(e.target.value)}
              disabled={importing}
            >
              {folderOptions.map((f) => (
                <option key={f || "__root__"} value={f}>
                  {f || "根目录"}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="qj-import-secondary-btn"
              onClick={() => {
                setCreatingFolder((v) => !v);
                setFolderError("");
              }}
              disabled={importing}
            >
              <FolderPlus size={14} />
              <span>新建文件夹</span>
            </button>
          </div>
        </div>

        {creatingFolder && (
          <div className="qj-import-new-folder">
            <input
              type="text"
              value={newFolderName}
              placeholder={
                targetFolder
                  ? `在「${targetFolder}」下新建子文件夹`
                  : "在根目录下新建文件夹"
              }
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleCreateFolder();
                } else if (e.key === "Escape") {
                  setCreatingFolder(false);
                }
              }}
              autoFocus
            />
            <button
              type="button"
              className="qj-dialog-btn is-primary"
              onClick={() => void handleCreateFolder()}
            >
              创建
            </button>
            {folderError && (
              <span className="qj-import-inline-err">{folderError}</span>
            )}
          </div>
        )}

        {/* 拖拽与选择区 */}
        {!result && (
          <div
            className={`qj-import-dropzone${dragOver ? " is-drag-over" : ""}`}
          >
            <Upload size={22} className="qj-import-drop-icon" />
            <div className="qj-import-drop-title">
              {scanning
                ? "正在扫描文件…"
                : "将文件或文件夹拖拽到这里"}
            </div>
            <div className="qj-import-drop-actions">
              <button
                type="button"
                className="qj-import-secondary-btn"
                onClick={() => void handlePickFiles()}
                disabled={importing || scanning}
              >
                <FileText size={14} />
                <span>选择文件</span>
              </button>
              <button
                type="button"
                className="qj-import-secondary-btn"
                onClick={() => void handlePickFolder()}
                disabled={importing || scanning}
              >
                <FolderOpen size={14} />
                <span>选择文件夹</span>
              </button>
            </div>
          </div>
        )}

        {/* 待导入列表预览 */}
        {!result && files.length > 0 && (
          <div className="qj-import-preview">
            <div className="qj-import-preview-head">
              <span>待导入 {files.length} 篇笔记</span>
              <div className="qj-import-conflict-wrap">
                <span>同名时：</span>
                <select
                  value={conflictMode}
                  onChange={(e) =>
                    setConflictMode(e.target.value as ImportConflictMode)
                  }
                  disabled={importing}
                >
                  <option value="rename">自动重命名</option>
                  <option value="skip">跳过</option>
                  <option value="overwrite">覆盖原笔记</option>
                </select>
                <button
                  type="button"
                  className="qj-import-clear-btn"
                  onClick={() => {
                    setFiles([]);
                    setSkipped([]);
                  }}
                  disabled={importing}
                >
                  清空
                </button>
              </div>
            </div>
            <ul className="qj-import-file-list">
              {files.slice(0, 80).map((f) => (
                <li key={f.absPath}>
                  <FileText size={13} />
                  <span className="qj-import-file-path">{f.relPath}</span>
                </li>
              ))}
              {files.length > 80 && (
                <li className="qj-import-more">
                  其余 {files.length - 80} 篇将一并导入…
                </li>
              )}
            </ul>
          </div>
        )}

        {/* 不支持的文件提示（仅在存在时显示） */}
        {!result && skipped.length > 0 && (
          <div className="qj-import-warning-box">
            <AlertTriangle size={14} />
            <span>
              已忽略 {skipped.length} 个不支持或无法读取的文件（仅支持
              .md、.markdown、.qn）
            </span>
          </div>
        )}

        {/* 导入进度 */}
        {importing && progress && (
          <div className="qj-import-progress">
            <span>
              正在导入 {progress.current} / {progress.total}：{progress.currentName}
            </span>
          </div>
        )}

        {/* 导入结果：成功时不啰嗦内部转换细节，仅在存在异常时列出 */}
        {result && (
          <div className="qj-import-result">
            <div className="qj-import-result-ok">
              <CheckCircle2 size={18} />
              <span>
                已导入 {result.importedPaths.length} 篇笔记到「
                {targetFolder || "根目录"}」
                {result.skippedCount > 0
                  ? `，跳过 ${result.skippedCount} 篇`
                  : ""}
              </span>
            </div>
            {result.warnings.length > 0 && (
              <div className="qj-import-warning-list">
                <div className="qj-import-warning-title">
                  <AlertTriangle size={14} />
                  <span>以下项目未能完整处理：</span>
                </div>
                <ul>
                  {result.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {error && <div className="qj-dialog-error">{error}</div>}

        <div className="qj-dialog-foot">
          {!result ? (
            <>
              <button
                type="button"
                className="qj-dialog-btn"
                onClick={onClose}
                disabled={importing}
              >
                取消
              </button>
              <button
                type="button"
                className="qj-dialog-btn is-primary"
                onClick={() => void handleStartImport()}
                disabled={files.length === 0 || importing || scanning}
              >
                {importing
                  ? "导入中…"
                  : `开始导入${files.length > 0 ? ` (${files.length})` : ""}`}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="qj-dialog-btn is-primary"
              onClick={onClose}
            >
              完成
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
