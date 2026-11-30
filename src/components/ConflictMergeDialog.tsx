import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { GitMerge, X } from "lucide-react";
import { listNotes, readNote, writeAndroidNote } from "../storage";
import { mergeConflictContent, type MergeStats } from "../conflictMerge";

type ConflictMergeDialogProps = {
  root: string;
  android: boolean;
  notePath: string;
  noteFormat: string;
  onClose: () => void;
  onApplied?: (content: string) => void;
};

type ConflictEntry = {
  path: string;
  name: string;
};

function baseName(path: string): string {
  const file = path.split("/").pop() || path;
  return file.replace(/\.(qn|md)$/i, "");
}

export function ConflictMergeDialog({
  root,
  android,
  notePath,
  noteFormat,
  onClose,
  onApplied,
}: ConflictMergeDialogProps) {
  const [entries, setEntries] = useState<ConflictEntry[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [localContent, setLocalContent] = useState("");
  const [remoteContent, setRemoteContent] = useState("");
  const [revision, setRevision] = useState("");
  const [merged, setMerged] = useState("");
  const [stats, setStats] = useState<MergeStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const targetBase = useMemo(() => baseName(notePath), [notePath]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const all = await listNotes(android, root);
        const items = all
          .filter((note) => {
            if (note.path === notePath) return false;
            const file = note.path.split("/").pop() || "";
            return file.startsWith(`${targetBase} (冲突副本`);
          })
          .map((note) => ({
            path: note.path,
            name: note.name || baseName(note.path),
          }));
        if (!alive) return;
        setEntries(items);
        setSelected(items[0]?.path || "");
      } catch (e) {
        if (alive) setError(String(e));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [android, root, notePath, targetBase]);

  const loadPair = useCallback(
    async (conflictPath: string) => {
      if (!conflictPath) return;
      setLoading(true);
      setError("");
      try {
        const [local, remote] = await Promise.all([
          readNote(android, root, notePath),
          readNote(android, root, conflictPath),
        ]);
        const result = mergeConflictContent(
          local.content,
          remote.content,
          noteFormat,
        );
        setLocalContent(local.content);
        setRemoteContent(remote.content);
        setRevision(local.revision);
        setMerged(result.content);
        setStats(result.stats);
      } catch (e) {
        setError(String(e));
      } finally {
        setLoading(false);
      }
    },
    [android, root, notePath, noteFormat],
  );

  useEffect(() => {
    if (selected) void loadPair(selected);
  }, [selected, loadPair]);

  const apply = async () => {
    if (!merged.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      if (android) {
        await writeAndroidNote(root, notePath, merged, revision);
      } else {
        await invoke<string>("save_note", {
          root,
          path: notePath,
          content: merged,
          expectedRevision: revision,
        });
      }
      onApplied?.(merged);
      onClose();
    } catch (e) {
      setError(
        typeof e === "string"
          ? e
          : "写回失败：文件可能又发生了变化，请重新打开本面板再合并",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="qj-conflict-backdrop" onMouseDown={onClose}>
      <div
        className="qj-conflict-panel"
        role="dialog"
        aria-label="冲突副本与合并"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="qj-conflict-head">
          <div className="qj-conflict-title">
            <GitMerge size={16} />
            <div>
              <strong>冲突副本与合并</strong>
              <span>按块对齐：不重叠的改动自动合并，冲突块会两份都保留</span>
            </div>
          </div>
          <button
            type="button"
            className="qj-conflict-close"
            aria-label="关闭"
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </header>

        <div className="qj-conflict-body">
          <ul className="qj-conflict-list">
            {entries.map((entry) => (
              <li key={entry.path}>
                <button
                  type="button"
                  className={
                    "qj-conflict-item" +
                    (entry.path === selected ? " active" : "")
                  }
                  onClick={() => setSelected(entry.path)}
                >
                  <strong>{entry.name}</strong>
                  <span>{entry.path}</span>
                </button>
              </li>
            ))}
            {!loading && entries.length === 0 && (
              <li className="qj-conflict-empty">
                这篇笔记还没有冲突副本。同步时若两端同时改动，会自动在这里出现。
              </li>
            )}
          </ul>

          <div className="qj-conflict-main">
            {selected ? (
              <>
                <div className="qj-conflict-stats">
                  {stats ? (
                    <>
                      <span>共同块 {stats.common}</span>
                      <span>仅当前 {stats.localOnly}</span>
                      <span>仅副本 {stats.remoteOnly}</span>
                      <span className={stats.conflicts ? "is-warn" : ""}>
                        冲突段 {stats.conflicts}
                      </span>
                      <span>合并后 {stats.total} 块</span>
                    </>
                  ) : (
                    <span>正在对齐…</span>
                  )}
                </div>
                <details className="qj-conflict-source">
                  <summary>查看两侧原文</summary>
                  <div className="qj-conflict-source-grid">
                    <div>
                      <strong>当前版本</strong>
                      <pre>{localContent.slice(0, 20000)}</pre>
                    </div>
                    <div>
                      <strong>冲突副本</strong>
                      <pre>{remoteContent.slice(0, 20000)}</pre>
                    </div>
                  </div>
                </details>
                <label className="qj-conflict-editor-label">
                  合并结果（可直接编辑）
                </label>
                <textarea
                  className="qj-conflict-editor"
                  value={merged}
                  spellCheck={false}
                  onChange={(event) => setMerged(event.target.value)}
                />
                {error && <p className="qj-conflict-error">{error}</p>}
                <footer className="qj-conflict-footer">
                  <span>写回后冲突副本仍会保留，确认无误后再手动删除</span>
                  <div className="qj-conflict-actions">
                    <button
                      type="button"
                      className="qj-conflict-btn"
                      onClick={() => void loadPair(selected)}
                      disabled={loading || saving}
                    >
                      重新合并
                    </button>
                    <button
                      type="button"
                      className="qj-conflict-btn is-primary"
                      onClick={() => void apply()}
                      disabled={saving || !merged.trim()}
                    >
                      {saving ? "写回中…" : "写回当前笔记"}
                    </button>
                  </div>
                </footer>
              </>
            ) : (
              <p className="qj-conflict-placeholder">
                {loading ? "正在查找冲突副本…" : "左侧还没有可合并的冲突副本"}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
