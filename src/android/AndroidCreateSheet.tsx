import { useState } from "react";
import {
  ChevronRight,
  FileText,
  FolderPlus,
  MessageSquare,
  Sparkles,
} from "lucide-react";
import { DIALOG_FOLDER_NAME } from "../folderDirectory";

export type AndroidCreateKind = "normal" | "qa" | "folder";

export function AndroidCreateSheet({
  open,
  targetFolder,
  busy,
  error,
  onClose,
  onStartSuiji,
  onCreate,
}: {
  open: boolean;
  targetFolder: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onStartSuiji: () => void;
  onCreate: (kind: AndroidCreateKind, name: string) => Promise<void>;
}) {
  const [step, setStep] = useState<"menu" | AndroidCreateKind>("menu");
  const [name, setName] = useState("");

  if (!open) return null;

  const handleClose = () => {
    if (busy) return;
    setStep("menu");
    setName("");
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step === "menu" || !name.trim() || busy) return;
    await onCreate(step, name.trim());
    setStep("menu");
    setName("");
  };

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
          <strong>
            {step === "menu"
              ? "新建内容"
              : step === "normal"
                ? "新建普通笔记"
                : step === "qa"
                  ? "新建对话笔记"
                  : "新建文件夹"}
          </strong>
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
                <span>自由排版、标题、待办与图片</span>
              </span>
              <ChevronRight size={15} color="var(--sage-light)" />
            </button>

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
                <strong>记一条随记</strong>
                <span>自动按天归档到「随记」，支持标签分类</span>
              </span>
              <ChevronRight size={15} color="var(--sage-light)" />
            </button>

            <button
              type="button"
              className="and-sheet-option"
              onClick={() => setStep("qa")}
            >
              <span className="and-sheet-opt-icon dialog">
                <MessageSquare size={18} />
              </span>
              <span className="and-sheet-opt-text">
                <strong>新建对话笔记</strong>
                <span>自动归档至「{DIALOG_FOLDER_NAME}/」，支持问答与背诵</span>
              </span>
              <ChevronRight size={15} color="var(--sage-light)" />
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
                <span>在当前目录整理子分类</span>
              </span>
              <ChevronRight size={15} color="var(--sage-light)" />
            </button>
          </div>
        ) : (
          <form className="and-sheet-form" onSubmit={(e) => void handleSubmit(e)}>
            <p>
              {step === "qa"
                ? `将自动保存在「${DIALOG_FOLDER_NAME}」文件夹中。`
                : targetFolder
                  ? `将保存在「${targetFolder}」中。`
                  : "将保存在根目录中。"}
            </p>
            <input
              className="and-sheet-input"
              autoFocus
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                step === "folder"
                  ? "输入文件夹名称"
                  : step === "qa"
                    ? "输入对话或背诵主题"
                    : "输入笔记名称"
              }
            />
            {error && (
              <p role="alert" style={{ color: "var(--red-pen, #c25e4c)" }}>
                {error}
              </p>
            )}
            <button
              type="submit"
              className="and-sheet-submit"
              disabled={busy || !name.trim()}
            >
              {busy ? "正在创建…" : "创建"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
