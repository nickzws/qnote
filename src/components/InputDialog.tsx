/**
 * 统一输入型弹窗：新建笔记 / 新建文件夹 / 重命名。
 * 只负责外观与键盘交互，业务提交逻辑由调用方传入。
 */
import { useEffect, type ReactNode } from "react";
import { AlertCircle, X } from "lucide-react";

export interface InputDialogProps {
  icon: ReactNode;
  title: string;
  subtitle: ReactNode;
  label: string;
  inputId: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  error?: string;
  hint?: ReactNode;
  submitLabel: string;
  submitBusyLabel?: string;
  busy?: boolean;
  submitDisabled?: boolean;
  selectOnFocus?: boolean;
}

export function InputDialog({
  icon,
  title,
  subtitle,
  label,
  inputId,
  value,
  placeholder,
  onChange,
  onSubmit,
  onClose,
  error,
  hint,
  submitLabel,
  submitBusyLabel,
  busy = false,
  submitDisabled = false,
  selectOnFocus = false,
}: InputDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 中文输入法选词时按 Esc 只取消候选，不应关闭弹窗
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        if (!busy) onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const blocked = busy || submitDisabled;

  return (
    <div className="qj-dialog-backdrop" onMouseDown={() => !busy && onClose()}>
      <form
        className="qj-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${inputId}-title`}
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) onSubmit();
        }}
      >
        <header className="qj-dialog-head">
          <span className="qj-dialog-icon" aria-hidden="true">
            {icon}
          </span>
          <div className="qj-dialog-titles">
            <h2 className="qj-dialog-title" id={`${inputId}-title`}>
              {title}
            </h2>
            <p className="qj-dialog-sub">{subtitle}</p>
          </div>
          <button
            type="button"
            className="qj-dialog-close"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          >
            <X size={15} strokeWidth={2.2} />
          </button>
        </header>

        <div className="qj-dialog-body">
          <label className="qj-dialog-label" htmlFor={inputId}>
            {label}
          </label>
          <input
            id={inputId}
            className={`qj-dialog-input${error ? " is-invalid" : ""}`}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={value}
            disabled={busy}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            onFocus={(e) => {
              if (selectOnFocus) e.currentTarget.select();
            }}
          />
          {error ? (
            <p className="qj-dialog-error" role="alert">
              <AlertCircle size={14} strokeWidth={2} aria-hidden="true" />
              <span>{error}</span>
            </p>
          ) : hint ? (
            <p className="qj-dialog-hint">{hint}</p>
          ) : null}
        </div>

        <footer className="qj-dialog-foot">
          <span className="qj-dialog-keys" aria-hidden="true">
            <span className="qj-dialog-key">Enter</span>
            <span>{submitLabel}</span>
          </span>
          <button
            type="button"
            className="qj-dialog-btn is-ghost"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="qj-dialog-btn is-primary"
            disabled={blocked}
          >
            {busy && submitBusyLabel ? submitBusyLabel : submitLabel}
          </button>
        </footer>
      </form>
    </div>
  );
}
