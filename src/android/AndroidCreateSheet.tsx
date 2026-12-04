import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  FileUp,
  Folder,
  FolderPlus,
  MessageCircleQuestion,
  Sparkles,
  X,
} from "lucide-react";
import { DIALOG_FOLDER_NAME, isDialogPath } from "../folderDirectory";

export type AndroidCreateKind = "normal" | "qa" | "folder";

export function AndroidCreateSheet({
  open,
  targetFolder,
  availableFolders = [],
  busy,
  error,
  onClose,
  onStartSuiji,
  onImportMarkdown,
  onCreate,
}: {
  open: boolean;
  targetFolder: string;
  availableFolders?: string[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onStartSuiji: () => void;
  onImportMarkdown?: (targetFolder: string) => void | Promise<void>;
  onCreate: (
    kind: AndroidCreateKind,
    name: string,
    folderOverride?: string,
  ) => Promise<boolean>;
}) {
  const [step, setStep] = useState<"menu" | AndroidCreateKind>("menu");
  const [name, setName] = useState("");
  const [chosenFolder, setChosenFolder] = useState(targetFolder);

  useEffect(() => {
    if (open) {
      setChosenFolder(targetFolder);
    }
  }, [open, targetFolder]);

  if (!open) return null;

  const handleClose = () => {
    if (busy) return;
    setStep("menu");
    setName("");
    onClose();
  };

  const handleBackToMenu = () => {
    if (busy) return;
    setStep("menu");
    setName("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step === "menu" || !name.trim() || busy) return;
    const ok = await onCreate(step, name.trim(), chosenFolder);
    if (ok) {
      setStep("menu");
      setName("");
    }
  };

  const inQaFolder = isDialogPath(targetFolder);
  const folderOptions = Array.from(
    new Set(
      [targetFolder, ...availableFolders].filter(
        (f) => Boolean(f) && !isDialogPath(f),
      ),
    ),
  );

  return (
    <div
      className="and-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="新建内容"
      onClick={handleClose}
    >
      <div className="and-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="and-sheet-handle">
          <span />
        </div>
        <div className="and-sheet-head">
          <div className="and-sheet-head-left">
            {step !== "menu" && (
              <button
                type="button"
                className="and-sheet-back-btn"
                aria-label="返回上一步"
                disabled={busy}
                onClick={handleBackToMenu}
              >
                <ChevronLeft size={18} />
              </button>
            )}
            <strong>
              {step === "menu"
                ? "新建内容"
                : step === "normal"
                  ? "新建普通笔记"
                  : step === "qa"
                    ? "新建问答笔记"
                    : "新建文件夹"}
            </strong>
          </div>
          <button
            type="button"
            className="and-sheet-cancel"
            disabled={busy}
            onClick={handleClose}
          >
            取消
          </button>
        </div>

        {step === "menu" ? (
          <div className="and-sheet-list">
            {!inQaFolder && (
              <button
                type="button"
                className="and-sheet-option"
                onClick={() => setStep("normal")}
              >
                <span className="and-sheet-opt-icon">
                  <FileText size={18} />
                </span>
                <span className="and-sheet-opt-text">
                  <strong>新建普通笔记</strong>
                  <span>QNote 格式，支持标题、任务、高亮与公式</span>
                </span>
                <ChevronRight size={15} color="var(--faint)" />
              </button>
            )}

            <button
              type="button"
              className="and-sheet-option"
              onClick={() => {
                setStep("menu");
                setName("");
                onStartSuiji();
              }}
            >
              <span className="and-sheet-opt-icon suiji">
                <Sparkles size={18} />
              </span>
              <span className="and-sheet-opt-text">
                <strong>记一条闪念</strong>
                <span>按天自动归档，随时捕捉灵感</span>
              </span>
              <ChevronRight size={15} color="var(--faint)" />
            </button>

            <button
              type="button"
              className="and-sheet-option"
              onClick={() => setStep("qa")}
            >
              <span className="and-sheet-opt-icon dialog">
                <MessageCircleQuestion size={18} />
              </span>
              <span className="and-sheet-opt-text">
                <strong>新建问答笔记</strong>
                <span>归档至「{DIALOG_FOLDER_NAME}」，支持逐题复习与背诵</span>
              </span>
              <ChevronRight size={15} color="var(--faint)" />
            </button>

            <button
              type="button"
              className="and-sheet-option"
              onClick={() => setStep("folder")}
            >
              <span className="and-sheet-opt-icon">
                <FolderPlus size={18} />
              </span>
              <span className="and-sheet-opt-text">
                <strong>新建文件夹</strong>
                <span>在指定目录下整理分类</span>
              </span>
              <ChevronRight size={15} color="var(--faint)" />
            </button>

            {onImportMarkdown && !inQaFolder && (
              <button
                type="button"
                className="and-sheet-option"
                onClick={() => {
                  setStep("menu");
                  setName("");
                  void onImportMarkdown(targetFolder);
                }}
              >
                <span className="and-sheet-opt-icon">
                  <FileUp size={18} />
                </span>
                <span className="and-sheet-opt-text">
                  <strong>导入 Markdown</strong>
                  <span>选择 .md 文件并转换为 QNote 笔记</span>
                </span>
                <ChevronRight size={15} color="var(--faint)" />
              </button>
            )}
          </div>
        ) : (
          <form className="and-sheet-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="and-sheet-field-group">
              <label className="and-sheet-field-label" htmlFor="and-create-name">
                {step === "folder"
                  ? "文件夹名称"
                  : step === "qa"
                    ? "问答主题"
                    : "笔记名称"}
              </label>
              <div className="and-sheet-input-wrap">
                <input
                  id="and-create-name"
                  className="and-sheet-input"
                  autoFocus
                  value={name}
                  disabled={busy}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={
                    step === "folder"
                      ? "例如：读书笔记"
                      : step === "qa"
                        ? "例如：计算机网络核心问答"
                        : "输入笔记标题…"
                  }
                />
                {name && !busy && (
                  <button
                    type="button"
                    className="and-sheet-input-clear"
                    aria-label="清空名称"
                    onClick={() => setName("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {step === "qa" ? (
              <div className="and-sheet-location-hint">
                <Folder size={13} />
                <span>自动保存在「{DIALOG_FOLDER_NAME}」文件夹</span>
              </div>
            ) : (
              <div className="and-sheet-field-group">
                <span className="and-sheet-field-label">保存位置</span>
                <div className="and-sheet-folder-chips" role="radiogroup" aria-label="保存位置">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={chosenFolder === ""}
                    className={
                      "and-sheet-folder-chip " +
                      (chosenFolder === "" ? "active" : "")
                    }
                    onClick={() => setChosenFolder("")}
                  >
                    根目录
                  </button>
                  {folderOptions.map((f) => (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={chosenFolder === f}
                      className={
                        "and-sheet-folder-chip " +
                        (chosenFolder === f ? "active" : "")
                      }
                      onClick={() => setChosenFolder(f)}
                    >
                      {f.split("/").pop() || f}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <p className="and-sheet-error" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              className="and-sheet-submit"
              disabled={busy || !name.trim()}
            >
              {busy ? "正在创建…" : "确认创建"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
