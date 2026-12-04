import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Cloud,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  DEFAULT_REMOTE_DIR,
  JIANGUOYUN_WEBDAV_URL,
  formatSyncClock,
  loadDirtyQueue,
  loadWebDavConfig,
  saveWebDavConfig,
  testWebDavConnection,
  type S3Preset,
  type SyncBackend,
  type SyncMode,
  type WebDavPreset,
  type WebDavSyncConfig,
} from "../webdavSync";
import { loadPendingConflicts, type PendingSyncConflict } from "../syncMerge";
import { SyncConflictModal } from "./SyncConflictModal";
import {
  clearSyncUnreadBadge,
  requestSmartWebDavSync,
  startBackgroundWebDavSync,
  useSyncStatus,
} from "../syncStatus";

/**
 * 统一极简云同步面板（macOS 设置页 & Android「我 → 云同步」共用）。
 * 内置坚果云一键预设，同时支持自定义 WebDAV（兼容 Alist 挂载阿里云盘 / NAS / Nextcloud）。
 */
export function CloudSyncPanel({
  root,
  android,
  onSynced,
}: {
  root: string;
  android: boolean;
  /** 同步下载了新内容或冲突副本后通知外层刷新文件树/闪念 */
  onSynced?: () => void;
}) {
  const [config, setConfig] = useState<WebDavSyncConfig>(() =>
    loadWebDavConfig(root),
  );
  const [showPassword, setShowPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [pendingConflicts, setPendingConflicts] = useState<
    PendingSyncConflict[]
  >(() => loadPendingConflicts(root));
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  const { activeTask, lastCompletedAt } = useSyncStatus();
  const webDavTask = activeTask?.channel === "webdav" ? activeTask : null;
  const syncingMode = webDavTask?.mode ?? null;
  const progress = webDavTask
    ? `${webDavTask.label}${webDavTask.total > 0 ? ` (${webDavTask.current}/${webDavTask.total})` : ` · ${webDavTask.percent}%`}`
    : "";

  useEffect(() => {
    clearSyncUnreadBadge();
  }, []);

  useEffect(() => {
    setConfig(loadWebDavConfig(root));
    setPendingConflicts(loadPendingConflicts(root));
  }, [root, lastCompletedAt]);

  useEffect(() => {
    const onConflicts = () => setPendingConflicts(loadPendingConflicts(root));
    window.addEventListener("qingji-sync-conflicts-changed", onConflicts);
    return () =>
      window.removeEventListener("qingji-sync-conflicts-changed", onConflicts);
  }, [root]);

  const updateConfig = (
    patch: Partial<WebDavSyncConfig>,
    clearNotice = false,
  ) => {
    if (clearNotice) setNotice(null);
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      saveWebDavConfig(root, next);
      return next;
    });
  };

  const handleModeSwitch = (backend: SyncBackend, preset?: WebDavPreset) => {
    setNotice(null);
    if (backend === "s3") {
      updateConfig({ backend: "s3", connected: false });
      return;
    }
    const davPreset = preset ?? "jianguoyun";
    updateConfig({
      backend: "webdav",
      preset: davPreset,
      serverUrl:
        davPreset === "jianguoyun"
          ? JIANGUOYUN_WEBDAV_URL
          : config.serverUrl === JIANGUOYUN_WEBDAV_URL
            ? ""
            : config.serverUrl,
      connected: false,
    });
  };

  const handleS3PresetChange = (s3Preset: S3Preset) => {
    setNotice(null);
    const defaults: Record<S3Preset, { region: string; pathStyle: boolean }> = {
      r2: { region: "auto", pathStyle: true },
      oss: { region: "cn-hangzhou", pathStyle: false },
      cos: { region: "ap-shanghai", pathStyle: false },
      custom: { region: "us-east-1", pathStyle: true },
    };
    const d = defaults[s3Preset];
    updateConfig({
      s3Preset,
      s3Region: d.region,
      s3ForcePathStyle: d.pathStyle,
      connected: false,
    });
  };

  const handleTestConnect = async () => {
    if (testing || syncingMode) return;
    setTesting(true);
    setNotice(null);
    try {
      const msg = await testWebDavConnection(config);
      updateConfig({ connected: true });
      setNotice({ kind: "ok", text: `${msg}，云端目录已就绪` });
    } catch (e) {
      updateConfig({ connected: false });
      setNotice({
        kind: "error",
        text: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleRunSync = async (mode: SyncMode) => {
    if (testing || syncingMode) return;
    if (!root) {
      setNotice({ kind: "error", text: "请先选择本地笔记文件夹" });
      return;
    }
    setNotice(null);
    try {
      if (mode === "sync") {
        const smart = await requestSmartWebDavSync({
          android,
          root,
          config,
          mode,
          silent: false,
          onSynced: () => onSynced?.(),
        });
        if (smart.status === "deferred" && smart.waitMs) {
          const waitSec = Math.max(1, Math.ceil(smart.waitMs / 1000));
          setNotice({
            kind: "ok",
            text: `为避免坚果云频繁请求限流，已自动排队，将在 ${waitSec} 秒后自动同步`,
          });
          return;
        }
        if (smart.status === "running") {
          setNotice({
            kind: "ok",
            text: "正在同步中，如有新改动将在本轮结束后自动续同步",
          });
          return;
        }
        const res = smart.result;
        if (res) {
          setConfig(loadWebDavConfig(root));
          setNotice({
            kind: "ok",
            text: `同步完成：${res.summary}`,
          });
        }
        return;
      }
      const res = await startBackgroundWebDavSync({
        android,
        root,
        config,
        mode,
        silent: false,
        onSynced: () => onSynced?.(),
      });
      setConfig(loadWebDavConfig(root));
      setNotice({
        kind: "ok",
        text:
          mode === "upload"
            ? `备份完成：${res.summary}`
            : `恢复完成：${res.summary}`,
      });
    } catch (e) {
      setNotice({
        kind: "error",
        text: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const busy = testing || syncingMode !== null;
  const isS3 = config.backend === "s3";

  return (
    <div className="qj-cloud-sync">
      {/* 1. 云同步方式与账号配置 */}
      <section className="qj-cloud-card">
        <div className="qj-cloud-row">
          <span className="qj-cloud-row-label">云同步引擎</span>
          <div className="qj-cloud-segmented" role="group" aria-label="云同步引擎">
            <button
              type="button"
              className={!isS3 && config.preset === "jianguoyun" ? "active" : ""}
              onClick={() => handleModeSwitch("webdav", "jianguoyun")}
            >
              坚果云
            </button>
            <button
              type="button"
              className={!isS3 && config.preset === "custom" ? "active" : ""}
              onClick={() => handleModeSwitch("webdav", "custom")}
            >
              WebDAV
            </button>
            <button
              type="button"
              className={isS3 ? "active" : ""}
              onClick={() => handleModeSwitch("s3")}
            >
              S3 对象存储
            </button>
          </div>
        </div>

        {isS3 ? (
          <>
            <div className="qj-cloud-row">
              <span className="qj-cloud-row-label">S3 服务商</span>
              <div className="qj-cloud-segmented" role="group" aria-label="S3 服务商">
                {(
                  [
                    ["r2", "Cloudflare R2"],
                    ["oss", "阿里云 OSS"],
                    ["cos", "腾讯云 COS"],
                    ["custom", "通用 S3"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={(config.s3Preset || "r2") === id ? "active" : ""}
                    onClick={() => handleS3PresetChange(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <label className="qj-cloud-field">
              <span>Endpoint 地址</span>
              <input
                type="url"
                value={config.s3Endpoint || ""}
                placeholder={
                  (config.s3Preset || "r2") === "r2"
                    ? "https://<AccountID>.r2.cloudflarestorage.com"
                    : config.s3Preset === "oss"
                      ? "https://oss-cn-hangzhou.aliyuncs.com"
                      : config.s3Preset === "cos"
                        ? "https://cos.ap-shanghai.myqcloud.com"
                        : "https://s3.example.com"
                }
                onChange={(e) =>
                  updateConfig({ s3Endpoint: e.target.value, connected: false }, true)
                }
              />
            </label>

            <div className="qj-cloud-split-actions">
              <label className="qj-cloud-field" style={{ flex: 1 }}>
                <span>Bucket 名称</span>
                <input
                  type="text"
                  value={config.s3Bucket || ""}
                  placeholder="my-qingji-bucket"
                  onChange={(e) =>
                    updateConfig({ s3Bucket: e.target.value, connected: false }, true)
                  }
                />
              </label>
              <label className="qj-cloud-field" style={{ flex: 1 }}>
                <span>Region 区域</span>
                <input
                  type="text"
                  value={config.s3Region || "auto"}
                  placeholder="auto"
                  onChange={(e) =>
                    updateConfig({ s3Region: e.target.value, connected: false }, true)
                  }
                />
              </label>
            </div>

            <label className="qj-cloud-field">
              <span>同步目录前缀</span>
              <input
                type="text"
                value={config.s3Prefix ?? DEFAULT_REMOTE_DIR}
                placeholder={DEFAULT_REMOTE_DIR}
                onChange={(e) =>
                  updateConfig({ s3Prefix: e.target.value, connected: false }, true)
                }
              />
            </label>

            <label className="qj-cloud-field">
              <span>AccessKey ID</span>
              <input
                type="text"
                value={config.s3AccessKey || ""}
                placeholder="输入 S3 AccessKey ID"
                onChange={(e) =>
                  updateConfig({ s3AccessKey: e.target.value, connected: false }, true)
                }
              />
            </label>

            <label className="qj-cloud-field">
              <span>SecretAccessKey</span>
              <div className="qj-cloud-pass-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  value={config.s3SecretKey || ""}
                  placeholder="输入 S3 SecretAccessKey"
                  onChange={(e) =>
                    updateConfig({ s3SecretKey: e.target.value, connected: false }, true)
                  }
                />
                <button
                  type="button"
                  className="qj-cloud-eye-btn"
                  aria-label={showPassword ? "隐藏密钥" : "显示密钥"}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>
          </>
        ) : (
          <>
            {config.preset === "custom" && (
              <label className="qj-cloud-field">
                <span>服务器地址</span>
                <input
                  type="url"
                  value={config.serverUrl}
                  placeholder="例如 https://your-alist.com/dav/"
                  onChange={(e) =>
                    updateConfig({ serverUrl: e.target.value, connected: false }, true)
                  }
                />
              </label>
            )}

            <label className="qj-cloud-field">
              <span>云端同步目录</span>
              <input
                type="text"
                value={config.remoteDir}
                placeholder={DEFAULT_REMOTE_DIR}
                onChange={(e) =>
                  updateConfig({ remoteDir: e.target.value, connected: false }, true)
                }
              />
            </label>

            <label className="qj-cloud-field">
              <span>{config.preset === "jianguoyun" ? "坚果云账号" : "账号"}</span>
              <input
                type="text"
                autoComplete="username"
                value={config.username}
                placeholder={
                  config.preset === "jianguoyun"
                    ? "注册邮箱（如 name@example.com）"
                    : "WebDAV 用户名"
                }
                onChange={(e) =>
                  updateConfig({ username: e.target.value, connected: false }, true)
                }
              />
            </label>

            <label className="qj-cloud-field">
              <span>
                {config.preset === "jianguoyun" ? "应用密码" : "密码 / Token"}
              </span>
              <div className="qj-cloud-pass-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={config.password}
                  placeholder={
                    config.preset === "jianguoyun"
                      ? "坚果云网页版 → 账户信息 → 安全选项 → 添加应用密码"
                      : "WebDAV 密码"
                  }
                  onChange={(e) =>
                    updateConfig({ password: e.target.value, connected: false }, true)
                  }
                />
                <button
                  type="button"
                  className="qj-cloud-eye-btn"
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </label>
          </>
        )}

        <div className="qj-cloud-row qj-cloud-status-row">
          <span className="qj-cloud-row-label">连接状态</span>
          <div className="qj-cloud-status-right">
            <span
              className={
                "qj-cloud-status-pill" +
                (config.connected ? " is-ok" : "")
              }
            >
              <span className="qj-cloud-status-dot" />
              <span>{config.connected ? "连接成功" : "未验证"}</span>
            </span>
            <button
              type="button"
              className="qj-cloud-test-btn"
              disabled={busy}
              onClick={() => void handleTestConnect()}
            >
              {testing ? (
                <>
                  <Loader2 size={13} className="qj-spin" />
                  <span>验证中</span>
                </>
              ) : (
                <>
                  <Check size={13} />
                  <span>测试连接</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* 2. 同步 / 备份 / 恢复 / 自动同步 */}
      <section className="qj-cloud-card">
        <button
          type="button"
          className="qj-cloud-action-row primary"
          disabled={busy || !root}
          onClick={() => void handleRunSync("sync")}
        >
          <span className="qj-cloud-action-left">
            {syncingMode === "sync" ? (
              <Loader2 size={16} className="qj-spin" />
            ) : (
              <RefreshCw size={16} />
            )}
            <span className="qj-cloud-action-copy">
              <strong>立即同步</strong>
              <small>
                {syncingMode === "sync"
                  ? progress
                  : config.lastSyncSummary || "双向增量同步：本地删除会同步删除云端，双端改动自动留冲突副本"}
              </small>
            </span>
          </span>
          <span className="qj-cloud-action-time">
            {webDavTask ? `${webDavTask.percent}%` : formatSyncClock(config.lastSyncAt)}
          </span>
        </button>

        {webDavTask && (
          <div className="qj-cloud-progress-wrap" aria-live="polite">
            <div className="qj-cloud-progress-track">
              <div
                className="qj-cloud-progress-fill"
                style={{ width: `${Math.max(5, webDavTask.percent)}%` }}
              />
            </div>
            <div className="qj-cloud-progress-meta">
              <span>{webDavTask.label}</span>
              <span>可退出此页，后台继续同步</span>
            </div>
          </div>
        )}

        <div className="qj-cloud-split-actions">
          <button
            type="button"
            className="qj-cloud-mini-action"
            disabled={busy || !root}
            onClick={() => void handleRunSync("upload")}
          >
            {syncingMode === "upload" ? (
              <Loader2 size={14} className="qj-spin" />
            ) : (
              <CloudUpload size={14} />
            )}
            <span>备份到云端</span>
          </button>
          <button
            type="button"
            className="qj-cloud-mini-action"
            disabled={busy || !root}
            onClick={() => setRestoreConfirmOpen(true)}
          >
            {syncingMode === "restore" ? (
              <Loader2 size={14} className="qj-spin" />
            ) : (
              <CloudDownload size={14} />
            )}
            <span>从云端恢复</span>
          </button>
        </div>

        {restoreConfirmOpen && (
          <div className="qj-cloud-notice is-error" role="alertdialog" aria-label="确认从云端恢复">
            <AlertTriangle size={14} />
            <div style={{ flex: 1 }}>
              <div>
                「从云端恢复」会直接用云端版本覆盖本地文件
                {loadDirtyQueue(root).length > 0
                  ? `（当前有 ${loadDirtyQueue(root).length} 项未上传修改，直接覆盖将丢失！）`
                  : ""}
                ，通常建议优先使用「立即同步」安全合并。
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="qj-cloud-test-btn"
                  onClick={() => {
                    setRestoreConfirmOpen(false);
                    void handleRunSync("sync");
                  }}
                >
                  改用立即同步
                </button>
                <button
                  type="button"
                  className="qj-cloud-test-btn"
                  onClick={() => {
                    setRestoreConfirmOpen(false);
                    void handleRunSync("restore");
                  }}
                >
                  仍要覆盖本地
                </button>
                <button
                  type="button"
                  className="qj-cloud-test-btn"
                  onClick={() => setRestoreConfirmOpen(false)}
                >
                  取消
                </button>
              </div>
            </div>
          </div>
        )}

        <label className="qj-cloud-row qj-cloud-toggle-row">
          <span className="qj-cloud-action-copy">
            <strong>自动同步</strong>
            <small>打开应用与保存修改后自动静默同步到云盘</small>
          </span>
          <input
            type="checkbox"
            className="and-settings-toggle"
            checked={config.autoSync}
            onChange={(e) => updateConfig({ autoSync: e.target.checked })}
          />
        </label>
      </section>

      {pendingConflicts.length > 0 && (
        <div className="qj-cloud-notice is-error" role="status">
          <AlertTriangle size={14} />
          <span style={{ flex: 1 }}>
            发现 {pendingConflicts.length} 处双端同段修改冲突，已安全暂存
          </span>
          <button
            type="button"
            className="qj-cloud-test-btn"
            onClick={() => setConflictModalOpen(true)}
          >
            立即对比合并
          </button>
        </div>
      )}

      {notice && (
        <div
          className={`qj-cloud-notice is-${notice.kind}`}
          role="status"
        >
          <Cloud size={14} />
          <span>{notice.text}</span>
        </div>
      )}

      <p className="qj-cloud-tip">
        {isS3
          ? "提示：S3 引擎无限流、支持 1 次请求列出 1000 个文件；推荐 Cloudflare R2（每月 10GB 免费免流量费）或阿里云 OSS / 腾讯云 COS。"
          : config.preset === "jianguoyun"
            ? "提示：在坚果云网页版「账户信息 → 安全选项 → 第三方应用管理」新建应用密码填入即可；已开启三路语义自动合并，不同段落各自修改零冲突。"
            : "提示：兼容 Alist（可挂载阿里云盘 / 夸克 / 百度网盘）、群晖 NAS、Nextcloud 等标准 WebDAV 服务。"}
      </p>

      <SyncConflictModal
        open={conflictModalOpen}
        android={android}
        root={root}
        conflicts={pendingConflicts}
        onResolved={() => {
          const next = loadPendingConflicts(root);
          setPendingConflicts(next);
          if (next.length === 0) setConflictModalOpen(false);
          onSynced?.();
        }}
        onClose={() => setConflictModalOpen(false)}
      />
    </div>
  );
}
