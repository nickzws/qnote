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

  // 静默后台同步（自动同步/切前台预检/15秒防抖推送）绝不弹出浮层或顶部进度条，仅在手动触发同步时展示
  const showCapsule = Boolean(activeTask) && !activeTask!.silent;
  const showSilentHairline = false;

  useEffect(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!toast || showCapsule || hovered) return;
    timerRef.current = setTimeout(() => {
      dismissSyncToast(toast.id);
    }, toast.durationMs);
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [toast, showCapsule, hovered]);

  if (!showCapsule && !showSilentHairline && !toast) return null;

  if (showSilentHairline && activeTask && !toast) {
    const pct = Math.max(8, Math.min(100, activeTask.percent));
    return (
      <div
        className="qj-sync-top-bar is-silent"
        role="progressbar"
        aria-label="后台静默同步中"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className="qj-sync-top-bar-fill"
          style={{ width: `${pct}%` }}
        />
      </div>
    );
  }

  if (showCapsule && activeTask) {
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
