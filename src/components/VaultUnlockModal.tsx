import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { KeyRound, Lock, X } from "lucide-react";

type Props = {
  open: boolean;
  root: string;
  onUnlocked: () => void;
  onClose: () => void;
};

export function VaultUnlockModal({ open, root, onUnlocked, onClose }: Props) {
  const [mode, setMode] = useState<"password" | "recovery">("password");
  const [password, setPassword] = useState("");
  const [recoveryKey, setRecoveryKey] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "password") {
        await invoke("vault_unlock", { root, password });
      } else {
        if (newPassword.trim().length < 6) {
          setError("新密码长度至少 6 位");
          setBusy(false);
          return;
        }
        await invoke("vault_recover_with_key", {
          root,
          recoveryKey,
          newPassword,
        });
      }
      setPassword("");
      setRecoveryKey("");
      setNewPassword("");
      onUnlocked();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qj-modal-backdrop" onClick={onClose}>
      <div
        className="qj-modal-card qj-vault-unlock-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qj-vault-unlock-head">
          <span className="qj-vault-unlock-icon">
            {mode === "password" ? <Lock size={16} /> : <KeyRound size={16} />}
          </span>
          <div>
            <h3>解锁 L2 加密笔记库</h3>
            <p>密钥仅在本地 Rust 内存中解锁，绝不上传或写入明文。</p>
          </div>
          <button
            type="button"
            className="qj-icon-btn"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="qj-vault-unlock-form">
          {mode === "password" ? (
            <div className="qj-security-field">
              <label>主密码</label>
              <input
                type="password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入笔记库主密码"
              />
            </div>
          ) : (
            <>
              <div className="qj-security-field">
                <label>24 位恢复密钥</label>
                <input
                  type="text"
                  autoFocus
                  value={recoveryKey}
                  onChange={(e) => setRecoveryKey(e.target.value)}
                  placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                />
              </div>
              <div className="qj-security-field">
                <label>设置新主密码（至少 6 位）</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="请输入新主密码"
                />
              </div>
            </>
          )}

          {error && <p className="qj-security-error">{error}</p>}

          <div className="qj-vault-unlock-actions">
            <button
              type="button"
              className="qj-link-btn"
              onClick={() => {
                setError(null);
                setMode(mode === "password" ? "recovery" : "password");
              }}
            >
              {mode === "password" ? "忘记密码？使用恢复密钥" : "返回主密码解锁"}
            </button>
            <button
              type="submit"
              className="qj-settings-btn is-primary"
              disabled={busy}
            >
              {busy ? "正在验证…" : mode === "password" ? "解锁笔记库" : "重设密码并解锁"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
