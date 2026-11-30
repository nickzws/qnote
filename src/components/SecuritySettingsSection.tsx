import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import {
  Check,
  Copy,
  FileDown,
  KeyRound,
  Lock,
  ShieldCheck,
  Unlock,
} from "lucide-react";

export type VaultSecurityStatus = {
  l2Enabled: boolean;
  unlocked: boolean;
  defaultMode: "L1" | "L2";
};

type EnableL2Result = {
  recoveryKey: string;
  migratedCount: number;
};

type Props = {
  root: string | null;
  android: boolean;
  onStatusChanged?: (status: VaultSecurityStatus) => void;
  onRequestUnlock?: () => void;
  onVaultLocked?: () => void;
};

export function SecuritySettingsSection({
  root,
  android,
  onStatusChanged,
  onRequestUnlock,
  onVaultLocked,
}: Props) {
  const [status, setStatus] = useState<VaultSecurityStatus | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [migrateExisting, setMigrateExisting] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryKeyShown, setRecoveryKeyShown] = useState<string | null>(null);
  const [migratedCount, setMigratedCount] = useState<number>(0);
  const [copied, setCopied] = useState(false);
  const [diagMsg, setDiagMsg] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    if (!root || android) {
      setStatus(null);
      return;
    }
    try {
      const next = await invoke<VaultSecurityStatus>("vault_security_status", {
        root,
      });
      setStatus(next);
      onStatusChanged?.(next);
    } catch {
      setStatus(null);
    }
  }, [root, android, onStatusChanged]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const handleEnableL2 = async () => {
    if (!root) return;
    setError(null);
    if (password.trim().length < 6) {
      setError("主密码长度至少 6 位");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    try {
      const res = await invoke<EnableL2Result>("vault_enable_l2", {
        root,
        password,
        migrateExisting,
      });
      setRecoveryKeyShown(res.recoveryKey);
      setMigratedCount(res.migratedCount);
      setSetupOpen(false);
      setPassword("");
      setConfirmPassword("");
      await refreshStatus();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLock = async () => {
    if (!root) return;
    setBusy(true);
    setError(null);
    try {
      await invoke("vault_lock", { root });
      await refreshStatus();
      onVaultLocked?.();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyRecoveryKey = async () => {
    if (!recoveryKeyShown) return;
    try {
      await navigator.clipboard.writeText(recoveryKeyShown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("复制失败，请手动选中恢复密钥复制");
    }
  };

  const handleExportDiag = async () => {
    setDiagMsg(null);
    try {
      const text = await invoke<string>("export_diag_log");
      if (android) {
        await navigator.clipboard.writeText(text);
        setDiagMsg("已复制脱敏诊断日志到剪贴板（不含任何笔记内容与隐私）。");
        return;
      }
      const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const target = await save({
        defaultPath: `qingji-diag-${dateStr}.jsonl`,
        filters: [{ name: "JSONL 日志", extensions: ["jsonl", "log", "txt"] }],
      });
      if (!target) return;
      await invoke("write_export_file", { path: target, content: text });
      setDiagMsg("已导出脱敏诊断日志（仅含技术事件与匿名哈希，不含任何笔记内容）。");
    } catch (e) {
      setDiagMsg(`导出失败：${String(e)}`);
    }
  };

  return (
    <section className="qj-settings-section">
      <div className="qj-settings-section-head">
        <span className="qj-settings-icon">
          <ShieldCheck size={15} />
        </span>
        <div>
          <h3>安全与数据保护</h3>
          <p>
            `.qn` v2 二进制信封默认开启 L1 压缩保护；保存失败自动写入本地 WAL
            恢复草稿与滚动快照，确保零丢字。
          </p>
        </div>
      </div>

      {!android && root && status && (
        <div className="qj-security-card">
          <div className="qj-security-status-row">
            <span
              className={
                "qj-security-badge " +
                (status.l2Enabled
                  ? status.unlocked
                    ? "is-l2-unlocked"
                    : "is-l2-locked"
                  : "is-l1")
              }
            >
              {status.l2Enabled ? (
                status.unlocked ? (
                  <>
                    <Unlock size={12} /> L2 端到端强加密（已解锁）
                  </>
                ) : (
                  <>
                    <Lock size={12} /> L2 端到端强加密（已锁定）
                  </>
                )
              ) : (
                <>
                  <ShieldCheck size={12} /> L1 压缩二进制信封（默认已开启）
                </>
              )}
            </span>

            {status.l2Enabled ? (
              status.unlocked ? (
                <button
                  type="button"
                  className="qj-settings-btn"
                  disabled={busy}
                  onClick={() => void handleLock()}
                >
                  <Lock size={13} />
                  立即锁定保险库
                </button>
              ) : (
                <button
                  type="button"
                  className="qj-settings-btn is-primary"
                  disabled={busy}
                  onClick={() => onRequestUnlock?.()}
                >
                  <KeyRound size={13} />
                  输入主密码解锁
                </button>
              )
            ) : (
              !setupOpen &&
              !recoveryKeyShown && (
                <button
                  type="button"
                  className="qj-settings-btn"
                  onClick={() => {
                    setError(null);
                    setSetupOpen(true);
                  }}
                >
                  <Lock size={13} />
                  启用 L2 端到端强加密
                </button>
              )
            )}
          </div>

          <p className="qj-security-desc">
            {status.l2Enabled
              ? "采用 Argon2id + XChaCha20-Poly1305 现代认证加密，密钥仅驻留 Rust 内存。云盘（如坚果云）上存储的均为不可逆密文。"
              : "当前所有 `.qn` 笔记均自动以 QJN2 压缩二进制落盘，体积缩小约 70%。如需防止云盘或第三方读取，可为本笔记库开启 L2 端到端加密。"}
          </p>

          {setupOpen && (
            <div className="qj-security-wizard">
              <div className="qj-security-field">
                <label>设置主密码（至少 6 位）</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入强主密码"
                  autoComplete="new-password"
                />
              </div>
              <div className="qj-security-field">
                <label>确认主密码</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="请再次输入主密码"
                  autoComplete="new-password"
                />
              </div>
              <label className="qj-security-check">
                <input
                  type="checkbox"
                  checked={migrateExisting}
                  onChange={(e) => setMigrateExisting(e.target.checked)}
                />
                立即将本库现有 `.qn` 笔记一并升级为 L2 加密信封
              </label>
              <div className="qj-settings-actions">
                <button
                  type="button"
                  className="qj-settings-btn is-primary"
                  disabled={busy}
                  onClick={() => void handleEnableL2()}
                >
                  {busy ? "正在派生密钥并加密…" : "确认开启 L2 加密"}
                </button>
                <button
                  type="button"
                  className="qj-settings-btn"
                  disabled={busy}
                  onClick={() => {
                    setSetupOpen(false);
                    setError(null);
                  }}
                >
                  取消
                </button>
              </div>
            </div>
          )}

          {recoveryKeyShown && (
            <div className="qj-recovery-key-box">
              <div className="qj-recovery-key-title">
                <KeyRound size={14} /> L2 加密已开启
                {migratedCount > 0 ? `（已迁移 ${migratedCount} 篇笔记）` : ""}
              </div>
              <p className="qj-recovery-key-warn">
                请立即妥善保存下方 24 位恢复密钥（建议存入密码管理器或纸质抄录）。若忘记主密码，它是唯一可找回笔记的方式：
              </p>
              <div className="qj-recovery-key-code">
                <code>{recoveryKeyShown}</code>
                <button
                  type="button"
                  className="qj-settings-btn"
                  onClick={() => void handleCopyRecoveryKey()}
                >
                  {copied ? <Check size={13} /> : <Copy size={13} />}
                  {copied ? "已复制" : "复制"}
                </button>
              </div>
              <div className="qj-settings-actions">
                <button
                  type="button"
                  className="qj-settings-btn is-primary"
                  onClick={() => setRecoveryKeyShown(null)}
                >
                  我已妥善保存
                </button>
              </div>
            </div>
          )}

          {error && <p className="qj-security-error">{error}</p>}
        </div>
      )}

      <div className="qj-settings-actions" style={{ marginTop: 12 }}>
        <button
          type="button"
          className="qj-settings-btn"
          onClick={() => void handleExportDiag()}
        >
          <FileDown size={14} />
          导出脱敏诊断日志
        </button>
      </div>
      {diagMsg && <p className="qj-settings-note">{diagMsg}</p>}
    </section>
  );
}
