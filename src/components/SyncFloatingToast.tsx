import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RotateCcw,
  X,
} from "lucide-react";
import { dismissSyncToast, useSyncStatus } from "../syncStatus";

/**
 * 全局同步进度与完成浮出胶囊：
 * - macOS 桌面端：底部居中（Craft / Notion / Linear 风格），悬停暂停自动消失
 * - Android 手机端：顶部极细进度条 + 灵动岛式浮出胶囊，不遮挡底部操作与输入法
 */
export function SyncFloatingToast({
  android = false,
  onOpenSync,
}: {
  android?: boolean;
  onOpenSync?: () => void;
}) {
  const { activeTask, toast } = useSyncStatus();
  const [hovered, setHovered] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showActive =
    Boolean(activeTask) &&
    (!activeTask!.silent || activeTask!.phase === "transferring");

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!toast || showActive || hovered) return;
    timerRef.current = setTimeout(() => {
      dismissSyncToast(toast.id);
    }, toast.durationMs);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [toast, showActive, hovered]);

  if (!showActive && !toast) return null;

  if (showActive && activeTask) {
    const pct = Math.max(4, Math.min(100, activeTask.percent));
    const countText =
      activeTask.total > 0
        ? `${activeTask.current}/${activeTask.total}`
        : `${pct}%`;

    return (
      <>
        {android && (
          <div
            className="qj-sync-top-bar"
            role="progressbar"
            aria-label={activeTask.title}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="qj-sync-top-bar-fill"
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        <div
          className={
            "qj-sync-capsule is-progress" +
            (android ? " is-mobile" : " is-desktop")
          }
          role="status"
          aria-live="polite"
          onClick={android && onOpenSync ? onOpenSync : undefined}
        >
          <span className="qj-sync-capsule-icon is-spinning">
            <Loader2 size={14} className="qj-spin" />
          </span>
          <span className="qj-sync-capsule-copy">
            <strong className="qj-sync-capsule-title">{activeTask.title}</strong>
            <span className="qj-sync-capsule-detail">{activeTask.label}</span>
          </span>
          <span className="qj-sync-capsule-pct">{countText}</span>
          {!android && (
            <div className="qj-sync-capsule-progress" aria-hidden="true">
              <div
                className="qj-sync-capsule-progress-fill"
                style={{ width: `${pct}%` }}
              />
            </div>
          )}
        </div>
      </>
    );
  }

  if (!toast) return null;

  return (
    <div
      className={
        `qj-sync-capsule is-toast is-${toast.kind}` +
        (android ? " is-mobile" : " is-desktop")
      }
      role="status"
      aria-live={toast.kind === "error" ? "assertive" : "polite"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={
        android && !toast.retry ? () => dismissSyncToast(toast.id) : undefined
      }
    >
      <span className="qj-sync-capsule-icon">
        {toast.kind === "ok" ? (
          <CheckCircle2 size={15} />
        ) : toast.kind === "warn" ? (
          <AlertTriangle size={15} />
        ) : (
          <AlertCircle size={15} />
        )}
      </span>
      <span className="qj-sync-capsule-copy">
        <strong className="qj-sync-capsule-title">{toast.title}</strong>
        {toast.detail && (
          <span className="qj-sync-capsule-detail">{toast.detail}</span>
        )}
      </span>
      {toast.retry && (
        <button
          type="button"
          className="qj-sync-capsule-retry"
          onClick={(e) => {
            e.stopPropagation();
            dismissSyncToast(toast.id);
            toast.retry?.();
          }}
        >
          <RotateCcw size={12} />
          <span>重试</span>
        </button>
      )}
      <button
        type="button"
        className="qj-sync-capsule-close"
        aria-label="关闭通知"
        onClick={(e) => {
          e.stopPropagation();
          dismissSyncToast(toast.id);
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
}
