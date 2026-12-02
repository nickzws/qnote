/**
 * 设置页 —— 日历同步源。
 * 负责：CalDAV 连接配置、测试连接、定时同步频率、手动立即同步、同步状态展示。
 */
import { CalendarSync, CheckCircle2, Cloud, Server, AlertCircle, RefreshCw, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  buildIcsEvent,
  eventDateKey,
  formatEventTime,
  loadCalDavConfig,
  loadCachedRemoteEvents,
  loadSyncState,
  pullRemoteEvents,
  saveCalDavConfig,
  startSyncScheduler,
  testConnection,
  type CalDavConfig,
  type RemoteEvent,
  type SyncState,
} from "../sync";
import { startBackgroundCalDavSync, useSyncStatus } from "../syncStatus";

const INTERVAL_OPTIONS: { label: string; value: number }[] = [
  { label: "仅手动", value: 0 },
  { label: "每 30 分钟", value: 30 * 60 * 1000 },
  { label: "每 2 小时", value: 2 * 60 * 60 * 1000 },
  { label: "每 6 小时", value: 6 * 60 * 60 * 1000 },
  { label: "每 24 小时", value: 24 * 60 * 60 * 1000 },
];

export function SyncSettings({
  onStateChange,
}: {
  onStateChange?: (state: SyncState) => void;
}) {
  const [cfg, setCfg] = useState<CalDavConfig>(() => loadCalDavConfig());
  const [state, setState] = useState<SyncState>(() => loadSyncState());
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [cached, setCached] = useState<RemoteEvent[]>(() => loadCachedRemoteEvents());
  const { activeTask } = useSyncStatus();
  const syncing = activeTask?.channel === "caldav";

  const stateRef = useRef(onStateChange);
  stateRef.current = onStateChange;

  // 配置变化时持久化 + 重启调度器
  useEffect(() => {
    saveCalDavConfig(cfg);
    startSyncScheduler(cfg, (s) => {
      setState(s);
      stateRef.current?.(s);
    });
    return () => {};
  }, [cfg]);

  const onTestConnect = async () => {
    if (!cfg.serverUrl || !cfg.username || !cfg.password) {
      setTestMsg("请填写服务器地址、用户名和应用密码");
      return;
    }
    setTesting(true);
    setTestMsg(null);
    try {
      const msg = await testConnection(cfg);
      setTestMsg(msg);
    } catch (e) {
      setTestMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setTesting(false);
    }
  };

  const onSyncNow = async () => {
    try {
      const result = await startBackgroundCalDavSync({
        cfg,
        silent: false,
      });
      setCached(loadCachedRemoteEvents());
      setState(loadSyncState());
      if (result.errors.length > 0) {
        setTestMsg(result.errors.join("；"));
      } else {
        setTestMsg(`同步完成：拉取 ${result.fetched} 条`);
      }
    } catch (e) {
      setTestMsg(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <>
      <section className="qj-settings-section">
        <div className="qj-settings-section-head">
          <span className="qj-settings-icon">
            <Server size={18} />
          </span>
          <h3>CalDAV 连接</h3>
        </div>

        <p className="qj-settings-note">
          QNote 支持连接主流 CalDAV 服务器（iCloud、Google、Nextcloud、QNAP 等），
          从手机/平板上的系统日历拉取日程，也可把 QNote 本地日程推送到远程。
          不需要自建服务器，用你已经在用的那个账号即可。
        </p>

        {/* 开关 */}
        <div className="qj-settings-switch-row">
          <span className="qj-settings-switch-copy">
            <strong>启用日历同步</strong>
            <em>关闭后不会自动拉取或推送任何数据</em>
          </span>
          <label className="qj-switch">
            <input
              type="checkbox"
              checked={cfg.enabled}
              onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
            />
            <span />
          </label>
        </div>

        {/* 表单 */}
        <div className="qj-sync-form" style={{ marginTop: 16 }}>
          <label className="qj-sync-field">
            <span>CalDAV 服务器地址</span>
            <input
              type="url"
              placeholder="https://caldav.icloud.com/你的AppleID/calendars/default/"
              value={cfg.serverUrl}
              onChange={(e) => setCfg({ ...cfg, serverUrl: e.target.value.trim() })}
            />
            <small>
              iCloud：caldav.icloud.com / Google：apidata.googleusercontent.com / Nextcloud：<code>/remote.php/dav/calendars/</code>
            </small>
          </label>

          <label className="qj-sync-field">
            <span>用户名</span>
            <input
              type="text"
              placeholder="你的 AppleID 邮箱 / Gmail / 用户名"
              value={cfg.username}
              onChange={(e) => setCfg({ ...cfg, username: e.target.value })}
            />
          </label>

          <label className="qj-sync-field">
            <span>应用密码</span>
            <input
              type="password"
              placeholder="iCloud/Google 需要在账号安全页生成专用的应用密码"
              value={cfg.password}
              onChange={(e) => setCfg({ ...cfg, password: e.target.value })}
            />
            <small>
              出于安全考虑，iCloud 和 Google 不接受主密码，请在账号「安全」设置页生成
              <em>应用专用密码</em>。
            </small>
          </label>

          <label className="qj-sync-field">
            <span>自动同步频率</span>
            <select
              value={cfg.intervalMs}
              onChange={(e) =>
                setCfg({ ...cfg, intervalMs: Number(e.target.value) })
              }
            >
              {INTERVAL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* 操作按钮 */}
        <div className="qj-settings-actions" style={{ marginTop: 16 }}>
          <button
            className="qj-settings-btn"
            onClick={onTestConnect}
            disabled={testing}
          >
            {testing ? "测试中…" : "测试连接"}
          </button>
          <button
            className="qj-settings-btn is-primary"
            onClick={onSyncNow}
            disabled={syncing}
          >
            {syncing ? (
              <>
                <RefreshCw size={14} className="qj-spinning" />
                同步中…
              </>
            ) : (
              <>
                <RefreshCw size={14} />
                立即同步
              </>
            )}
          </button>
        </div>

        {/* 测试 / 同步结果提示 */}
        {testMsg && (
          <div
            className={
              "qj-settings-note" +
              (testMsg.startsWith("连接成功") || testMsg.startsWith("同步完成")
                ? " qj-sync-ok"
                : " qj-sync-err")
            }
            style={{ marginTop: 12 }}
          >
            {testMsg}
          </div>
        )}
      </section>

      {/* 同步状态 */}
      <section className="qj-settings-section">
        <div className="qj-settings-section-head">
          <span className="qj-settings-icon">
            <Cloud size={18} />
          </span>
          <h3>同步状态</h3>
        </div>

        <div className="qj-sync-status-grid">
          <div className="qj-sync-status-card">
            <span className="qj-sync-status-label">当前状态</span>
            <span
              className={
                "qj-sync-status-value" +
                (state.status === "error"
                  ? " is-error"
                  : state.status === "syncing"
                  ? " is-syncing"
                  : "")
              }
            >
              {state.status === "syncing" ? "同步中" : state.status === "error" ? "错误" : "就绪"}
            </span>
          </div>
          <div className="qj-sync-status-card">
            <span className="qj-sync-status-label">上次同步</span>
            <span className="qj-sync-status-value">
              {state.lastSyncAt
                ? new Date(state.lastSyncAt).toLocaleString("zh-CN")
                : "从未同步"}
            </span>
          </div>
          <div className="qj-sync-status-card">
            <span className="qj-sync-status-label">冲突</span>
            <span className="qj-sync-status-value">
              {state.conflictCount || 0} 条
            </span>
          </div>
          <div className="qj-sync-status-card">
            <span className="qj-sync-status-label">本地缓存</span>
            <span className="qj-sync-status-value">{cached.length} 条日程</span>
          </div>
        </div>

        {state.lastError && (
          <div
            className="qj-settings-note qj-sync-err"
            style={{ marginTop: 12 }}
          >
            <AlertCircle size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
            {state.lastError}
          </div>
        )}

        {cached.length > 0 && (
          <div style={{ marginTop: 16 }}>
            <button
              className="qj-settings-btn"
              onClick={() => setPreviewOpen((v) => !v)}
            >
              {previewOpen ? "收起日程预览" : `预览 ${cached.length} 条远程日程`}
            </button>
            {previewOpen && (
              <div className="qj-sync-preview">
                {cached
                  .sort((a, b) =>
                    (a.start || "").localeCompare(b.start || ""),
                  )
                  .slice(0, 50)
                  .map((ev) => (
                    <div key={ev.href} className="qj-sync-preview-item">
                      <div className="qj-sync-preview-title">{ev.title}</div>
                      <div className="qj-sync-preview-meta">
                        {formatEventTime(ev)}
                        {ev.location ? ` · ${ev.location}` : ""}
                      </div>
                      <div className="qj-sync-preview-datekey" style={{ display: "none" }}>
                        {eventDateKey(ev)}
                      </div>
                    </div>
                  ))}
                {cached.length > 50 && (
                  <div className="qj-settings-note">还有 {cached.length - 50} 条未显示…</div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
