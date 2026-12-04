import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, Check, GitMerge, X } from "lucide-react";
import {
  removePendingConflict,
  saveSyncBase,
  type PendingSyncConflict,
} from "../syncMerge";
import {
  hashSyncContent,
  loadSyncManifest,
  markSyncDirty,
  saveSyncManifest,
} from "../webdavSync";
import {
  invalidateLibraryCache,
  invalidateNoteCache,
  writeAndroidNote,
} from "../storage";
import { enqueueNoteSync } from "../syncStatus";
import { decodeDocument, encodeDocument } from "../model";

function extractPreviewLines(path: string, content: string): string[] {
  if (path.toLowerCase().endsWith(".qn")) {
    try {
      const parsed = decodeDocument(content);
      const blocks = parsed.content.content;
      if (Array.isArray(blocks)) {
        return blocks.map((b: any, i: number) => {
          const text = collectText(b).trim();
          const prefix =
            b?.type === "qaBlock"
              ? `问${i + 1}: ${b?.attrs?.question || ""} → `
              : "";
          return `${prefix}${text || `[${b?.type || "块"}]`}`;
        });
      }
    } catch {
      /* fallback */
    }
  }
  return content.split("\n");
}

function collectText(node: any): string {
  if (!node) return "";
  if (typeof node.text === "string") return node.text;
  if (Array.isArray(node.content)) {
    return node.content.map(collectText).join(" ");
  }
  return "";
}

function mergeBothContent(
  path: string,
  localContent: string,
  remoteContent: string,
): string {
  if (path.toLowerCase().endsWith(".qn")) {
    try {
      // 读走 decodeDocument（读时迁移），写走 encodeDocument（版本号统一为当前版本）
      const l = decodeDocument(localContent);
      const r = decodeDocument(remoteContent);
      const lBlocks = Array.isArray(l.content.content) ? l.content.content : [];
      const rBlocks = Array.isArray(r.content.content) ? r.content.content : [];
      const seen = new Set(lBlocks.map((b: unknown) => JSON.stringify(b)));
      const merged = [...lBlocks];
      for (const rb of rBlocks) {
        const s = JSON.stringify(rb);
        if (!seen.has(s)) merged.push(rb);
      }
      return encodeDocument({ ...l.content, content: merged }, l);
    } catch {
      /* fallback */
    }
  }
  return `${localContent.trimEnd()}\n\n---\n\n${remoteContent.trimStart()}`;
}

export function SyncConflictModal({
  open,
  android,
  root,
  conflicts,
  onResolved,
  onClose,
}: {
  open: boolean;
  android: boolean;
  root: string;
  conflicts: PendingSyncConflict[];
  onResolved: (resolvedPath: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const current = conflicts[0] ?? null;

  const { localLines, remoteLines } = useMemo(() => {
    if (!current) return { localLines: [], remoteLines: [] };
    return {
      localLines: extractPreviewLines(current.path, current.localContent),
      remoteLines: extractPreviewLines(current.path, current.remoteContent),
    };
  }, [current]);

  if (!open || !current) return null;

  const remoteSet = new Set(remoteLines);
  const localSet = new Set(localLines);

  const applyResolution = async (choice: "local" | "remote" | "both") => {
    if (busy) return;
    setBusy(true);
    try {
      const nextContent =
        choice === "local"
          ? current.localContent
          : choice === "remote"
            ? current.remoteContent
            : mergeBothContent(
                current.path,
                current.localContent,
                current.remoteContent,
              );

      if (android) {
        await writeAndroidNote(root, current.path, nextContent);
      } else {
        await invoke<string>("write_sync_note", {
          root,
          path: current.path,
          content: nextContent,
        });
        invalidateNoteCache(root, current.path);
        invalidateLibraryCache(root);
      }

      await saveSyncBase(root, current.path, nextContent);
      const manifest = loadSyncManifest(root);
      const prev = manifest[current.path];
      manifest[current.path] = {
        localHash: hashSyncContent(nextContent),
        remoteEtag: prev?.remoteEtag || "",
        syncedAt: Date.now(),
      };
      saveSyncManifest(root, manifest);
      markSyncDirty(root, current.path);
      removePendingConflict(root, current.path);
      enqueueNoteSync(android, root, current.path);
      onResolved(current.path);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qj-modal-backdrop" onClick={onClose}>
      <div
        className="qj-modal-card qj-conflict-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="qj-conflict-head">
          <span className="qj-conflict-icon">
            <AlertTriangle size={16} />
          </span>
          <div>
            <h3>
              合并同步冲突（{conflicts.length} 处待处理）
            </h3>
            <p>
              <strong>{current.path}</strong> · {current.reason}
            </p>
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

        <div className="qj-conflict-columns">
          <div className="qj-conflict-col">
            <div className="qj-conflict-col-title is-local">
              本机版本（当前设备）
            </div>
            <div className="qj-conflict-diff-body">
              {localLines.map((line, i) => (
                <div
                  key={i}
                  className={
                    "qj-conflict-line " +
                    (!remoteSet.has(line) ? "is-diff-local" : "")
                  }
                >
                  {line || " "}
                </div>
              ))}
            </div>
          </div>

          <div className="qj-conflict-col">
            <div className="qj-conflict-col-title is-remote">
              云端版本（另一台设备）
            </div>
            <div className="qj-conflict-diff-body">
              {remoteLines.map((line, i) => (
                <div
                  key={i}
                  className={
                    "qj-conflict-line " +
                    (!localSet.has(line) ? "is-diff-remote" : "")
                  }
                >
                  {line || " "}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="qj-conflict-actions">
          <button
            type="button"
            className="qj-settings-btn"
            disabled={busy}
            onClick={() => void applyResolution("local")}
          >
            <Check size={13} />
            保留本机版本
          </button>
          <button
            type="button"
            className="qj-settings-btn"
            disabled={busy}
            onClick={() => void applyResolution("remote")}
          >
            <Check size={13} />
            采用云端版本
          </button>
          <button
            type="button"
            className="qj-settings-btn is-primary"
            disabled={busy}
            onClick={() => void applyResolution("both")}
          >
            <GitMerge size={13} />
            两版都保留（智能合并）
          </button>
        </div>
      </div>
    </div>
  );
}
