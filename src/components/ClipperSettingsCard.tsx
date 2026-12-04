import { useEffect, useState } from "react";
import { Check, Copy, Globe, RefreshCw } from "lucide-react";
import {
  generateClipperToken,
  getClipperServerStatus,
  loadClipperSettings,
  saveClipperSettings,
  syncClipperServer,
  type ClipperRuntimeStatus,
  type ClipperSettings,
} from "../clipperClient";

export function ClipperSettingsCard({ root }: { root: string }) {
  const [settings, setSettings] = useState<ClipperSettings>(() =>
    loadClipperSettings(),
  );
  const [runtime, setRuntime] = useState<ClipperRuntimeStatus>({
    running: false,
    port: 0,
    root: "",
    lastError: "",
  });
  const [portDraft, setPortDraft] = useState(String(settings.port));
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    void getClipperServerStatus()
      .then(setRuntime)
      .catch(() => {});
  }, [root, settings.enabled, settings.port, settings.token]);

  const applySettings = async (next: ClipperSettings) => {
    setSettings(next);
    saveClipperSettings(next);
    try {
      const res = await syncClipperServer(root, next);
      setRuntime(res);
    } catch (err) {
      setRuntime({
        running: false,
        port: 0,
        root,
        lastError: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(settings.token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <section className="qj-settings-section">
      <div className="qj-settings-section-head">
        <span className="qj-settings-icon">
          <Globe size={15} />
        </span>
        <div>
          <h3>浏览器剪藏插件（本地端口）</h3>
          <p>
            开启本地 <code>127.0.0.1</code> 接口，配合仓库内{" "}
            <code>browser-extension</code> 扩展一键剪藏网页、划词与截图到「剪藏」目录或闪念。
          </p>
        </div>
      </div>

      <div className="qj-clipper-settings-card">
        <label className="qj-clipper-row">
          <span>
            <strong>启用本地剪藏接口</strong>
            <small>
              {runtime.running
                ? `运行中 · http://127.0.0.1:${runtime.port}`
                : runtime.lastError
                  ? `启动异常：${runtime.lastError}`
                  : "未启动"}
            </small>
          </span>
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) =>
              void applySettings({ ...settings, enabled: e.target.checked })
            }
          />
        </label>

        <div className="qj-clipper-row">
          <span>
            <strong>监听端口</strong>
            <small>默认 27123（1024 ～ 65535）</small>
          </span>
          <div className="qj-clipper-inline-controls">
            <input
              type="number"
              min={1024}
              max={65535}
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
              className="qj-clipper-port-input"
            />
            <button
              type="button"
              className="qj-clipper-btn"
              onClick={() => {
                const p = Number(portDraft);
                const validPort =
                  Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : 27123;
                setPortDraft(String(validPort));
                void applySettings({ ...settings, port: validPort });
              }}
            >
              应用端口
            </button>
          </div>
        </div>

        <div className="qj-clipper-row">
          <span>
            <strong>配对密钥（Token）</strong>
            <small>填入浏览器插件即可安全配对，防止其他网页写入</small>
          </span>
          <div className="qj-clipper-inline-controls">
            <code className="qj-clipper-token-code">{settings.token}</code>
            <button
              type="button"
              className="qj-clipper-btn"
              onClick={() => void handleCopyToken()}
              title="复制配对密钥"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
            <button
              type="button"
              className="qj-clipper-btn"
              onClick={() =>
                void applySettings({
                  ...settings,
                  token: generateClipperToken(),
                })
              }
              title="重新生成密钥"
            >
              <RefreshCw size={13} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
