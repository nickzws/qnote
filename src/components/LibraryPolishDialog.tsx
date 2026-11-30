import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, RotateCcw, Wand2, X } from "lucide-react";
import {
  POLISH_RULES,
  clearPolishBackup,
  loadPolishSettings,
  savePolishBackup,
  type PolishBackup,
  type PolishCounts,
} from "../documentPolish";
import {
  diffLines,
  scanLibraryPolish,
  type LibraryPolishCandidate,
} from "../libraryPolish";
import { useDialogFocus } from "./useDialogFocus";

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

type Phase = "scanning" | "ready" | "applying" | "done" | "error";

/** 整库批量整理：先扫描生成 diff，勾选后统一备份再写入。 */
export function LibraryPolishDialog({
  root,
  excludePath,
  onClose,
  onApplied,
  onChanged,
}: {
  root: string;
  excludePath?: string | null;
  onClose: () => void;
  onApplied: (backup: PolishBackup) => void;
  onChanged: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("scanning");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [applyProgress, setApplyProgress] = useState(0);
  const [candidates, setCandidates] = useState<LibraryPolishCandidate[]>([]);
  const [scanned, setScanned] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [skippedDetails, setSkippedDetails] = useState<
    { path: string; reason: string }[]
  >([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activePath, setActivePath] = useState<string | null>(null);
  const [backup, setBackup] = useState<PolishBackup | null>(null);
  const [rolledBack, setRolledBack] = useState(false);
  const [error, setError] = useState("");
  const panelRef = useDialogFocus<HTMLElement>(
    onClose,
    () => phase !== "applying",
  );
  const settings = useMemo(() => loadPolishSettings(), []);
  const activeRules = useMemo(
    () => POLISH_RULES.filter((rule) => settings.rules.includes(rule.id)),
    [settings.rules],
  );

  useEffect(() => {
    let alive = true;
    setPhase("scanning");
    setProgress({ done: 0, total: 0 });
    void scanLibraryPolish(root, {
      rules: settings.rules,
      tableFit: settings.tableFit,
      availableWidth: 760,
      excludePath,
      onProgress: (done, total) => {
        if (alive) setProgress({ done, total });
      },
    })
      .then((result) => {
        if (!alive) return;
        setCandidates(result.candidates);
        setScanned(result.scanned);
        setSkipped(result.skipped);
        setSkippedDetails(result.skippedDetails);
        setSelected(new Set(result.candidates.map((item) => item.note.path)));
        setActivePath(result.candidates[0]?.note.path ?? null);
        setPhase("ready");
      })
      .catch((reason) => {
        if (!alive) return;
        setError(errorText(reason));
        setPhase("error");
      });
    return () => {
      alive = false;
    };
  }, [root, excludePath, settings.rules, settings.tableFit]);

  const toggle = useCallback((path: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const chosen = candidates.filter((item) => selected.has(item.note.path));
  const active = candidates.find((item) => item.note.path === activePath) || null;
  const diff = useMemo(
    () => (active ? diffLines(active.original, active.next).slice(0, 400) : []),
    [active],
  );
  const totalChanges = chosen.reduce((sum, item) => sum + item.total, 0);

  const apply = async () => {
    if (chosen.length === 0) return;
    setError("");
    setPhase("applying");
    setApplyProgress(0);
    let createdBackup: PolishBackup | null = null;
    let done = 0;
    try {
      const id = await invoke<string>("backup_notes", {
        root,
        entries: chosen.map((item) => ({
          path: item.note.path,
          content: item.original,
        })),
      });
      createdBackup = {
        root,
        id,
        files: chosen.length,
        at: Date.now(),
      };
      setBackup(createdBackup);
      // 备份一创建就落盘：中途某个文件写入失败时，用户仍能在下次打开
      // 设置时找到「回滚上次整理」的入口，而不是只剩磁盘上的孤儿备份。
      savePolishBackup(createdBackup);
      for (const item of chosen) {
        await invoke<string>("save_note", {
          root,
          path: item.note.path,
          content: item.next,
          expectedRevision: item.revision,
        });
        done++;
        setApplyProgress(done);
      }
      setRolledBack(false);
      setPhase("done");
      onApplied(createdBackup);
      onChanged();
    } catch (reason) {
      const partial =
        done > 0 ? ` 已写入 ${done} 个文件，建议点「回滚」恢复整理前的内容。` : "";
      setError(`${errorText(reason)}${partial}`);
      setPhase("error");
    }
  };

  const rollback = async () => {
    if (!backup) return;
    setError("");
    setPhase("applying");
    try {
      await invoke<number>("restore_backup", {
        root,
        backup: backup.id,
      });
      clearPolishBackup();
      setRolledBack(true);
      setPhase("done");
      onChanged();
    } catch (reason) {
      setError(errorText(reason));
      setPhase("error");
    }
  };

  const countsFor = (counts: PolishCounts) =>
    POLISH_RULES.filter((rule) => (counts[rule.id] || 0) > 0);

  return (
    <div
      className="overlay qj-polish-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && phase !== "applying") {
          onClose();
        }
      }}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        className="qj-polish-panel qj-libpolish-panel"
        role="dialog"
        aria-modal="true"
        aria-label="整库批量整理"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="qj-polish-head">
          <div className="qj-polish-heading">
            <span className="qj-polish-icon">
              <Wand2 size={16} />
            </span>
            <div>
              <h2>整库批量整理</h2>
              <p>先扫描并预览差异，应用前会自动备份，可随时回滚。</p>
            </div>
          </div>
          <button
            type="button"
            className="qj-polish-close"
            aria-label="关闭"
            disabled={phase === "applying"}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </header>

        {phase === "scanning" && (
          <div className="qj-libpolish-status" role="status" aria-live="polite">
            <span>
              正在扫描笔记
              {progress.total > 0
                ? ` ${Math.min(progress.done + 1, progress.total)}/${progress.total}`
                : "…"}
            </span>
            <div
              className="qj-libpolish-bar"
              role="progressbar"
              aria-label="扫描进度"
              aria-valuemin={0}
              aria-valuemax={progress.total || 1}
              aria-valuenow={progress.done}
            >
              <span
                style={{
                  width:
                    progress.total > 0
                      ? `${Math.round((progress.done / progress.total) * 100)}%`
                      : "0%",
                }}
              />
            </div>
          </div>
        )}

        {phase === "applying" && (
          <div className="qj-libpolish-status" role="status" aria-live="polite">
            <span>
              正在备份并写入
              {chosen.length > 0
                ? ` ${Math.min(applyProgress + 1, chosen.length)}/${chosen.length}`
                : "…"}
            </span>
            <div
              className="qj-libpolish-bar"
              role="progressbar"
              aria-label="写入进度"
              aria-valuemin={0}
              aria-valuemax={chosen.length || 1}
              aria-valuenow={applyProgress}
            >
              <span
                style={{
                  width:
                    chosen.length > 0
                      ? `${Math.round((applyProgress / chosen.length) * 100)}%`
                      : "0%",
                }}
              />
            </div>
          </div>
        )}

        {phase === "ready" && (
          <div className="qj-libpolish-body">
            <div className="qj-libpolish-summary">
              <span>
                扫描 {scanned} 篇笔记，可整理 {candidates.length} 篇
                {skipped > 0 ? `，跳过 ${skipped} 篇` : ""}。
              </span>
              {skippedDetails.length > 0 && (
                <details className="qj-libpolish-skips">
                  <summary>查看跳过原因（{skipped}）</summary>
                  <ul>
                    {skippedDetails.map((item) => (
                      <li key={item.path}>
                        <strong>{item.path.split("/").pop()}</strong>：{item.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {excludePath && <span className="qj-libpolish-hint">当前打开的文件已跳过。</span>}
            </div>

            {candidates.length === 0 ? (
              <div className="qj-libpolish-empty">整库已经很整齐了，没有需要修改的内容。</div>
            ) : (
              <div className="qj-libpolish-content">
                <div className="qj-libpolish-list" role="group" aria-label="可整理文件">
                  {candidates.map((item) => {
                    const checked = selected.has(item.note.path);
                    return (
                      <div
                        key={item.note.path}
                        className={
                          "qj-libpolish-file" +
                          (activePath === item.note.path ? " active" : "")
                        }
                      >
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          className="qj-libpolish-check"
                          onClick={() => toggle(item.note.path)}
                        >
                          <span className={"qj-polish-check" + (checked ? " on" : "")}>
                            {checked && <Check size={11} strokeWidth={3} />}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="qj-libpolish-file-main"
                          onClick={() => setActivePath(item.note.path)}
                        >
                          <strong>{item.note.name}</strong>
                          <span>{item.note.folder || "根目录"}</span>
                        </button>
                        <span className="qj-libpolish-count">{item.total} 处</span>
                      </div>
                    );
                  })}
                </div>

                <div className="qj-libpolish-diff">
                  {active && (
                    <>
                      <div className="qj-libpolish-diff-head">
                        <span>{active.note.name}</span>
                        <span className="qj-libpolish-chips">
                          {countsFor(active.counts).map((rule) => (
                            <span key={rule.id}>
                              {rule.label} × {active.counts[rule.id]}
                            </span>
                          ))}
                        </span>
                      </div>
                      <pre className="qj-libpolish-diff-body">
                        {diff.map((row, index) => (
                          <span
                            key={index}
                            className={
                              row.kind === "add"
                                ? "add"
                                : row.kind === "remove"
                                  ? "remove"
                                  : "same"
                            }
                          >
                            {row.kind === "add" ? "+ " : row.kind === "remove" ? "- " : "  "}
                            {row.text}
                            {"\n"}
                          </span>
                        ))}
                      </pre>
                    </>
                  )}
                </div>
              </div>
            )}

            {activeRules.length > 0 && (
              <div className="qj-libpolish-rules">
                使用设置中的规则：{activeRules.map((rule) => rule.label).join("、")}
              </div>
            )}
          </div>
        )}

        {phase === "done" && (
          <div className="qj-libpolish-status" role="status" aria-live="polite">
            <span>
              {rolledBack
                ? "已回滚到整理前的版本。"
                : `已整理 ${backup?.files ?? 0} 个文件。`}
            </span>
            {!rolledBack && backup && (
              <span className="qj-libpolish-hint">
                备份已保存在笔记库中，可随时回滚。
              </span>
            )}
          </div>
        )}

        {phase === "error" && (
          <div className="qj-libpolish-status error" role="alert">
            <span>{error || "操作失败"}</span>
            {backup && <span className="qj-libpolish-hint">可用下方回滚恢复整理前的文件。</span>}
          </div>
        )}

        <footer className="qj-polish-foot">
          <span className="qj-polish-total">
            {phase === "ready"
              ? chosen.length === 0
                ? "尚未选择文件"
                : `选中 ${chosen.length} 个文件，将修改 ${totalChanges} 处`
              : ""}
          </span>
          <div className="qj-polish-actions">
            {(phase === "done" || phase === "error") && backup && !rolledBack && (
              <button
                type="button"
                className="qj-polish-cancel"
                onClick={() => void rollback()}
              >
                <RotateCcw size={13} />
                回滚
              </button>
            )}
            {phase === "ready" && (
              <>
                <button type="button" className="qj-polish-cancel" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="qj-polish-apply"
                  disabled={chosen.length === 0}
                  onClick={() => void apply()}
                >
                  备份并整理
                </button>
              </>
            )}
            {(phase === "done" || phase === "error") && (
              <button type="button" className="qj-polish-apply" onClick={onClose}>
                完成
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
