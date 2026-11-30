import { AlertTriangle, RotateCcw, X } from "lucide-react";

export type RecoveryDraft = {
  id: string;
  root: string;
  path: string;
  content: string;
  reason: string;
  createdAtMs: number;
};

type Props = {
  drafts: RecoveryDraft[];
  onRestore: (draft: RecoveryDraft) => void;
  onDismiss: (draft: RecoveryDraft) => void;
};

export function RecoveryBanner({ drafts, onRestore, onDismiss }: Props) {
  if (!Array.isArray(drafts) || drafts.length === 0 || !drafts[0]?.path) {
    return null;
  }
  const latest = drafts[0];
  const fileName = latest.path.split("/").pop() || latest.path;

  return (
    <div className="qj-recovery-banner" role="status">
      <AlertTriangle size={14} className="qj-recovery-banner-icon" />
      <span className="qj-recovery-banner-text">
        发现 {drafts.length} 份上次保存异常时的本地恢复草稿（
        <strong>{fileName}</strong>）
      </span>
      <div className="qj-recovery-banner-actions">
        <button
          type="button"
          className="qj-recovery-banner-btn is-primary"
          onClick={() => onRestore(latest)}
        >
          <RotateCcw size={12} />
          恢复为副本
        </button>
        <button
          type="button"
          className="qj-recovery-banner-btn"
          onClick={() => onDismiss(latest)}
          title="忽略并清除此恢复草稿"
        >
          <X size={12} />
          忽略
        </button>
      </div>
    </div>
  );
}
