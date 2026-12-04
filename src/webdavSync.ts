/**
 * QNote 云同步核心引擎（标准 WebDAV：内置坚果云预设，兼容 Alist / 群晖 NAS / Nextcloud）。
 *
 * 设计原则：
 * 1. 增量对比：只上传/下载有变化的文件，秒级完成。
 * 2. 永不丢字：本地与云端同时修改同一文件时，保留本地并将云端版本存为「(冲突副本)」文件。
 * 3. 跨平台复用：macOS 与 Android 共用同一套同步算法与配置存储。
 */
import { invoke } from "@tauri-apps/api/core";
import {
  deleteAndroidNote,
  invalidateLibraryCache,
  invalidateNoteCache,
  listNotes,
  readNote,
  writeAndroidNote,
} from "./storage";
import { flushAllOpenNotes, isOpenNoteDirty } from "./openNotesRegistry";
import {
  loadSyncBase,
  saveSyncBase,
  threeWayMergeNote,
  upsertPendingConflict,
} from "./syncMerge";
import {
  loadTombstones,
  saveTombstones,
  isSyncableNotePath,
  type Tombstones,
} from "./syncTombstones";

export type SyncBackend = "webdav" | "s3";
export type WebDavPreset = "jianguoyun" | "custom";
export type S3Preset = "r2" | "oss" | "cos" | "custom";

export type WebDavSyncConfig = {
  backend?: SyncBackend;
  preset: WebDavPreset;
  serverUrl: string;
  remoteDir: string;
  username: string;
  password: string;
  s3Preset?: S3Preset;
  s3Endpoint?: string;
  s3Region?: string;
  s3Bucket?: string;
  s3Prefix?: string;
  s3AccessKey?: string;
  s3SecretKey?: string;
  s3ForcePathStyle?: boolean;
  autoSync: boolean;
  connected: boolean;
  lastSyncAt: number;
  lastSyncSummary: string;
};

export type WebDavRemoteFile = {
  path: string;
  size: number;
  etag?: string | null;
  lastModified?: string | null;
};

export type SyncManifestEntry = {
  localHash: string;
  remoteEtag: string;
  syncedAt: number;
  /** 本地文件最后修改时间戳（ms），用于增量快速剪枝，未改动时不再重复读盘算哈希 */
  localMtime?: number;
};

export type SyncManifest = Record<string, SyncManifestEntry>;

export type RemoteIndexFileEntry = {
  hash: string;
  mtime: number;
  size: number;
  kind: "note" | "asset";
  etag?: string;
};

export type RemoteSyncIndex = {
  version: 2;
  seq: number;
  updatedAt: number;
  files: Record<string, RemoteIndexFileEntry>;
};

type LocalIndexCursor = {
  etag: string;
  seq: number;
  lastFullScanAt: number;
  /** 上次索引回写失败或需要校准时置为 true，下次同步自动走全量 listRemote 重建索引 */
  needsRebuild?: boolean;
};

type RemoteIndexFetch = {
  status: "ok" | "not_modified" | "not_found";
  content?: string | null;
  etag?: string | null;
};

type LocalAssetInfo = {
  path: string;
  size: number;
  modifiedMs: number;
};

export type SyncMode = "sync" | "upload" | "restore";

export type SyncProgressDetail = {
  phase: "scanning" | "transferring";
  label: string;
  current: number;
  total: number;
  percent: number;
};

export type SyncResult = {
  uploaded: number;
  downloaded: number;
  conflicts: number;
  unchanged: number;
  /** 本次同步执行掉的删除数（本地删 → 删云端、云端删 → 删本地） */
  deleted: number;
  summary: string;
  at: number;
};

export const JIANGUOYUN_WEBDAV_URL = "https://dav.jianguoyun.com/dav/";
export const DEFAULT_REMOTE_DIR = "QNote";

const CONFIG_KEY_PREFIX = "qingji.webdav.config.v1:";
const MANIFEST_KEY_PREFIX = "qingji.webdav.manifest.v1:";
const DIRTY_KEY_PREFIX = "qingji.webdav.dirty.v1:";
const CURSOR_KEY_PREFIX = "qingji.webdav.cursor.v1:";

function dirtyStorageKey(root: string): string {
  return `${DIRTY_KEY_PREFIX}${root || "global"}`;
}

function cursorStorageKey(root: string): string {
  return `${CURSOR_KEY_PREFIX}${root || "global"}`;
}

export function loadDirtyQueue(root: string): string[] {
  try {
    const raw = localStorage.getItem(dirtyStorageKey(root));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? Array.from(new Set(parsed.filter((p): p is string => typeof p === "string" && p.trim().length > 0)))
      : [];
  } catch {
    return [];
  }
}

function emitDirtyChanged(root: string): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent("qingji-dirty-changed", { detail: { root } }),
    );
  } catch {
    /* ignore */
  }
}

export function markSyncDirty(root: string, relPath: string): void {
  if (!root || !relPath) return;
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized) return;
  try {
    const prev = loadDirtyQueue(root);
    if (!prev.includes(normalized)) {
      prev.push(normalized);
      localStorage.setItem(dirtyStorageKey(root), JSON.stringify(prev));
      emitDirtyChanged(root);
    }
  } catch {
    // ignore
  }
}

export function clearDirtyPaths(root: string, paths: Iterable<string>): void {
  if (!root) return;
  const removeSet = new Set(Array.from(paths));
  if (removeSet.size === 0) return;
  try {
    const prev = loadDirtyQueue(root);
    const next = prev.filter((p) => !removeSet.has(p));
    if (next.length !== prev.length) {
      localStorage.setItem(dirtyStorageKey(root), JSON.stringify(next));
      emitDirtyChanged(root);
    }
  } catch {
    // ignore
  }
}

function loadIndexCursor(root: string): LocalIndexCursor {
  try {
    const raw = localStorage.getItem(cursorStorageKey(root));
    if (!raw) return { etag: "", seq: 0, lastFullScanAt: 0, needsRebuild: false };
    const parsed = JSON.parse(raw) as Partial<LocalIndexCursor>;
    return {
      etag: typeof parsed.etag === "string" ? parsed.etag : "",
      seq: Number(parsed.seq) || 0,
      lastFullScanAt: Number(parsed.lastFullScanAt) || 0,
      needsRebuild: Boolean(parsed.needsRebuild),
    };
  } catch {
    return { etag: "", seq: 0, lastFullScanAt: 0, needsRebuild: false };
  }
}

export function isRemoteNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /HTTP\s*(?:404|409|410)|（(?:404|409|410)）|\b(?:404|410)\b|NoSuchKey|Not\s*Found/i.test(
    msg,
  );
}

function saveIndexCursor(root: string, cursor: LocalIndexCursor): void {
  try {
    localStorage.setItem(cursorStorageKey(root), JSON.stringify(cursor));
  } catch {
    // ignore
  }
}

const MAX_SYNC_BINARY_BYTES = 50 * 1024 * 1024;

function isDocAttachmentPath(relPath: string): boolean {
  const lower = relPath.replace(/\\/g, "/").toLowerCase();
  return /\.(?:pdf|html?)$/.test(lower);
}

function isSyncableAssetPath(relPath: string): boolean {
  const lower = relPath.replace(/\\/g, "/").toLowerCase();
  if (isDocAttachmentPath(lower)) return true;
  if (!lower.startsWith("assets/") && !lower.includes("/assets/")) return false;
  return /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/.test(lower);
}

export function defaultWebDavConfig(): WebDavSyncConfig {
  return {
    backend: "webdav",
    preset: "jianguoyun",
    serverUrl: JIANGUOYUN_WEBDAV_URL,
    remoteDir: DEFAULT_REMOTE_DIR,
    username: "",
    password: "",
    s3Preset: "r2",
    s3Endpoint: "",
    s3Region: "auto",
    s3Bucket: "",
    s3Prefix: DEFAULT_REMOTE_DIR,
    s3AccessKey: "",
    s3SecretKey: "",
    s3ForcePathStyle: true,
    autoSync: false,
    connected: false,
    lastSyncAt: 0,
    lastSyncSummary: "",
  };
}

function configStorageKey(root: string): string {
  return `${CONFIG_KEY_PREFIX}${root || "global"}`;
}

function manifestStorageKey(root: string): string {
  return `${MANIFEST_KEY_PREFIX}${root || "global"}`;
}

export function loadWebDavConfig(root: string): WebDavSyncConfig {
  const fallback = defaultWebDavConfig();
  try {
    const raw =
      localStorage.getItem(configStorageKey(root)) ||
      localStorage.getItem(configStorageKey("global"));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<WebDavSyncConfig>;
    return {
      backend: parsed.backend === "s3" ? "s3" : "webdav",
      preset: parsed.preset === "custom" ? "custom" : "jianguoyun",
      serverUrl:
        typeof parsed.serverUrl === "string" && parsed.serverUrl.trim()
          ? parsed.serverUrl.trim()
          : JIANGUOYUN_WEBDAV_URL,
      remoteDir:
        typeof parsed.remoteDir === "string" && parsed.remoteDir.trim()
          ? parsed.remoteDir.trim()
          : DEFAULT_REMOTE_DIR,
      username: typeof parsed.username === "string" ? parsed.username : "",
      password: typeof parsed.password === "string" ? parsed.password : "",
      s3Preset:
        parsed.s3Preset === "oss" ||
        parsed.s3Preset === "cos" ||
        parsed.s3Preset === "custom"
          ? parsed.s3Preset
          : "r2",
      s3Endpoint: typeof parsed.s3Endpoint === "string" ? parsed.s3Endpoint : "",
      s3Region:
        typeof parsed.s3Region === "string" && parsed.s3Region.trim()
          ? parsed.s3Region.trim()
          : "auto",
      s3Bucket: typeof parsed.s3Bucket === "string" ? parsed.s3Bucket : "",
      s3Prefix:
        typeof parsed.s3Prefix === "string"
          ? parsed.s3Prefix
          : DEFAULT_REMOTE_DIR,
      s3AccessKey: typeof parsed.s3AccessKey === "string" ? parsed.s3AccessKey : "",
      s3SecretKey: typeof parsed.s3SecretKey === "string" ? parsed.s3SecretKey : "",
      s3ForcePathStyle:
        typeof parsed.s3ForcePathStyle === "boolean"
          ? parsed.s3ForcePathStyle
          : true,
      autoSync: Boolean(parsed.autoSync),
      connected: Boolean(parsed.connected),
      lastSyncAt: Number(parsed.lastSyncAt) || 0,
      lastSyncSummary:
        typeof parsed.lastSyncSummary === "string"
          ? parsed.lastSyncSummary
          : "",
    };
  } catch {
    return fallback;
  }
}

export function saveWebDavConfig(root: string, config: WebDavSyncConfig): void {
  try {
    const serialized = JSON.stringify(config);
    localStorage.setItem(configStorageKey(root), serialized);
    localStorage.setItem(configStorageKey("global"), serialized);
  } catch {
    // 忽略隐私模式写入失败
  }
}

export function loadSyncManifest(root: string): SyncManifest {
  try {
    const raw = localStorage.getItem(manifestStorageKey(root));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SyncManifest;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSyncManifest(root: string, manifest: SyncManifest): void {
  try {
    localStorage.setItem(manifestStorageKey(root), JSON.stringify(manifest));
  } catch {
    // ignore
  }
}

/** 轻量稳定内容指纹（FNV-1a 64-bit 双路组合，跨平台零依赖、同步快速）。 */
export function hashSyncContent(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0)
    .toString(16)
    .padStart(8, "0")}-${text.length}`;
}

export function buildConflictPath(originalPath: string, now = new Date()): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const stamp = `${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(
    now.getHours(),
  )}${pad2(now.getMinutes())}`;
  const dotIdx = originalPath.lastIndexOf(".");
  if (dotIdx <= 0) return `${originalPath} (冲突副本 ${stamp})`;
  return `${originalPath.slice(0, dotIdx)} (冲突副本 ${stamp})${originalPath.slice(dotIdx)}`;
}

export function formatSyncClock(ts: number): string {
  if (!ts) return "从未同步";
  const d = new Date(ts);
  const now = new Date();
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return hm;
  }
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`;
}

function toBackendCfg(config: WebDavSyncConfig) {
  return {
    serverUrl:
      config.preset === "jianguoyun"
        ? JIANGUOYUN_WEBDAV_URL
        : config.serverUrl.trim(),
    remoteDir: config.remoteDir.trim() || DEFAULT_REMOTE_DIR,
    username: config.username.trim(),
    password: config.password,
  };
}

function toS3BackendCfg(config: WebDavSyncConfig) {
  return {
    endpoint: (config.s3Endpoint || "").trim(),
    region: (config.s3Region || "auto").trim() || "auto",
    bucket: (config.s3Bucket || "").trim(),
    prefix: (config.s3Prefix ?? DEFAULT_REMOTE_DIR).trim(),
    accessKeyId: (config.s3AccessKey || "").trim(),
    secretAccessKey: config.s3SecretKey || "",
    forcePathStyle: config.s3ForcePathStyle !== false,
  };
}

export function isSyncConfigReady(config: WebDavSyncConfig): boolean {
  if (config.backend === "s3") {
    const s3 = toS3BackendCfg(config);
    return Boolean(
      s3.endpoint && s3.bucket && s3.accessKeyId && s3.secretAccessKey,
    );
  }
  const dav = toBackendCfg(config);
  return Boolean(dav.serverUrl && dav.username && dav.password);
}

export async function testWebDavConnection(
  config: WebDavSyncConfig,
): Promise<string> {
  if (config.backend === "s3") {
    const cfg = toS3BackendCfg(config);
    if (!cfg.endpoint || !cfg.bucket) {
      throw new Error("请填写 S3 Endpoint 与 Bucket 名称");
    }
    if (!cfg.accessKeyId || !cfg.secretAccessKey) {
      throw new Error("请填写 AccessKey 与 SecretKey");
    }
    return invoke<string>("s3_test", { cfg });
  }
  const cfg = toBackendCfg(config);
  if (!cfg.serverUrl) throw new Error("请填写 WebDAV 服务器地址");
  if (!cfg.username || !cfg.password) {
    throw new Error("请填写账号与应用密码");
  }
  return invoke<string>("webdav_test", { cfg });
}

function createTransport(config: WebDavSyncConfig) {
  if (config.backend === "s3") {
    const cfg = toS3BackendCfg(config);
    return {
      getIndex: (ifNoneMatch: string | null) =>
        invoke<RemoteIndexFetch>("s3_get_index", { cfg, ifNoneMatch }),
      putIndex: (content: string) =>
        invoke<string | null>("s3_put_index", { cfg, content }),
      listRemote: () =>
        invoke<WebDavRemoteFile[]>("s3_list_remote", { cfg }),
      getFile: (relPath: string) =>
        invoke<[string, string | null]>("s3_get_file", { cfg, relPath }),
      putFile: (relPath: string, content: string) =>
        invoke<string | null>("s3_put_file", { cfg, relPath, content }),
      getBytesB64: (relPath: string) =>
        invoke<[string, string | null]>("s3_get_bytes_b64", { cfg, relPath }),
      putBytesB64: (relPath: string, dataB64: string) =>
        invoke<string | null>("s3_put_bytes_b64", { cfg, relPath, dataB64 }),
      deleteFile: (relPath: string) =>
        invoke<void>("s3_delete_file", { cfg, relPath }),
    };
  }
  const cfg = toBackendCfg(config);
  return {
    getIndex: (ifNoneMatch: string | null) =>
      invoke<RemoteIndexFetch>("webdav_get_index", { cfg, ifNoneMatch }),
    putIndex: (content: string) =>
      invoke<string | null>("webdav_put_index", { cfg, content }),
    listRemote: () =>
      invoke<WebDavRemoteFile[]>("webdav_list_remote", { cfg }),
    getFile: (relPath: string) =>
      invoke<[string, string | null]>("webdav_get_file", { cfg, relPath }),
    putFile: (relPath: string, content: string) =>
      invoke<string | null>("webdav_put_file", { cfg, relPath, content }),
    getBytesB64: (relPath: string) =>
      invoke<[string, string | null]>("webdav_get_bytes_b64", { cfg, relPath }),
    putBytesB64: (relPath: string, dataB64: string) =>
      invoke<string | null>("webdav_put_bytes_b64", { cfg, relPath, dataB64 }),
    deleteFile: (relPath: string) => invoke<void>("webdav_delete_file", { cfg, relPath }),
  };
}

/** 云端已删除某篇笔记时，把本地这份也清掉（桌面端进废纸篓，Android 直接删） */
async function deleteLocalSyncedNote(
  android: boolean,
  root: string,
  path: string,
): Promise<void> {
  if (android) {
    await deleteAndroidNote(root, path, { recordTombstone: false });
  } else {
    // 桌面端移入系统废纸篓：先取当前 revision，改动过就放弃（交给上层回退成上传）
    const current = await readNote(false, root, path);
    await invoke("trash_note", {
      root,
      path,
      expectedRevision: current.revision,
    });
    invalidateNoteCache(root, path);
    invalidateLibraryCache(root);
  }
}

async function writeLocalSyncedNote(
  android: boolean,
  root: string,
  path: string,
  content: string,
): Promise<void> {
  if (android) {
    await writeAndroidNote(root, path, content);
  } else {
    await invoke<string>("write_sync_note", { root, path, content });
    invalidateNoteCache(root, path);
    invalidateLibraryCache(root);
  }
}

function remoteSignature(file: WebDavRemoteFile): string {
  return (file.etag || `${file.size}:${file.lastModified || ""}`).trim();
}

async function listLocalAssetsSafe(
  android: boolean,
  root: string,
): Promise<LocalAssetInfo[]> {
  try {
    if (android) {
      const res = await invoke<{ assets?: LocalAssetInfo[] }>(
        "plugin:notes-saf|list_assets",
        { root },
      );
      return Array.isArray(res?.assets) ? res.assets : [];
    }
    const res = await invoke<LocalAssetInfo[]>("list_local_assets", { root });
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

async function readLocalAssetB64Safe(
  android: boolean,
  root: string,
  path: string,
): Promise<string | null> {
  try {
    if (android) {
      const res = await invoke<{ data?: string }>(
        "plugin:notes-saf|read_asset_b64",
        { root, path },
      );
      return typeof res?.data === "string" ? res.data : null;
    }
    return await invoke<string>("read_local_asset_b64", { root, path });
  } catch {
    return null;
  }
}

async function writeLocalSyncedAsset(
  android: boolean,
  root: string,
  path: string,
  dataB64: string,
): Promise<void> {
  if (android) {
    await invoke("plugin:notes-saf|write_asset_b64", {
      root,
      path,
      data: dataB64,
    });
  } else {
    await invoke("write_sync_asset_b64", { root, path, dataB64 });
  }
}

/**
 * 执行 WebDAV 增量同步（三层增量引擎：本地脏队列 + mtime 快速剪枝 + 云端 .qingji-sync-index.json 单文件索引）。
 * 覆盖所有 `.qn`、`.md` 笔记（含闪念、问答、每日笔记、任务库）以及 `assets/` 图片附件。
 */
export async function runWebDavSync(params: {
  android: boolean;
  root: string;
  config: WebDavSyncConfig;
  mode?: SyncMode;
  forceFullScan?: boolean;
  /** true 时跳过全盘目录扫描，仅推送 dirtyQueue 改动并按云端 ETag 增量拉取 */
  fastDelta?: boolean;
  onProgress?: (label: string) => void;
  onProgressDetail?: (detail: SyncProgressDetail) => void;
}): Promise<SyncResult> {
  const {
    android,
    root,
    config,
    mode = "sync",
    forceFullScan = false,
    fastDelta = false,
    onProgress,
    onProgressDetail,
  } = params;
  if (!root) throw new Error("请先选择本地笔记文件夹");
  if (!isSyncConfigReady(config)) {
    throw new Error(
      config.backend === "s3"
        ? "请先完成 S3 存储桶与密钥配置"
        : "请先完成 WebDAV 账号与密码配置",
    );
  }
  const transport = createTransport(config);

  const report = (
    phase: "scanning" | "transferring",
    label: string,
    current: number,
    total: number,
    percent: number,
  ) => {
    onProgress?.(label);
    onProgressDetail?.({
      phase,
      label,
      current,
      total,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
    });
  };

  if (mode !== "restore") {
    await flushAllOpenNotes(root);
  }

  const now = Date.now();
  const manifest = loadSyncManifest(root);
  const nextManifest: SyncManifest = { ...manifest };
  // 本地删除的墓碑：同步时把云端那份也删掉，实现真正的双向删除
  const tombstones: Tombstones = loadTombstones(root);
  const nextTombstones: Tombstones = { ...tombstones };
  const dirtyList = loadDirtyQueue(root);
  const dirtySet = new Set(dirtyList);
  const cursor = loadIndexCursor(root);
  const syncedDirtyPaths = new Set<string>();

  report("scanning", "检查云端与本地增量变动…", 0, 0, 6);

  // 1. 优先尝试 1 次请求拉取云端增量索引（带 If-None-Match ETag），避免每次全目录递归 PROPFIND
  let remoteIndex: RemoteSyncIndex | null = null;
  let remoteIndexEtag = cursor.etag;
  let remoteIndexSupported = true;
  let remoteUnchanged304 = false;

  const shouldTryFastIndex =
    mode === "sync" &&
    !forceFullScan &&
    !cursor.needsRebuild &&
    Object.keys(manifest).length > 0;

  if (shouldTryFastIndex) {
    try {
      const idxFetch = await transport.getIndex(cursor.etag || null);
      if (idxFetch?.status === "not_modified") {
        remoteUnchanged304 = true;
        if (idxFetch.etag) remoteIndexEtag = idxFetch.etag;
      } else if (idxFetch?.status === "ok" && idxFetch.content) {
        const parsed = JSON.parse(idxFetch.content) as RemoteSyncIndex;
        if (parsed && parsed.version === 2 && parsed.files && typeof parsed.files === "object") {
          remoteIndex = parsed;
          if (idxFetch.etag) remoteIndexEtag = idxFetch.etag;
        }
      }
    } catch {
      // 兼容旧测试 mock 或不支持条件请求的旧服务端，自动降级为目录列表同步
      remoteIndexSupported = false;
    }
  }

  // 2. 判定是否可走「跳过全盘扫描」的极速增量通道（仅读 dirtyQueue + 云端索引差异）
  const canSkipLocalScan =
    fastDelta &&
    mode === "sync" &&
    !forceFullScan &&
    shouldTryFastIndex &&
    (remoteUnchanged304 || remoteIndex !== null);

  let localNotes: Array<{ path: string; modifiedMs?: number }> = [];
  let localAssets: LocalAssetInfo[] = [];

  if (!canSkipLocalScan) {
    const [allLocalFiles, assetsRes] = await Promise.all([
      listNotes(android, root, { includeTaskFiles: true }),
      listLocalAssetsSafe(android, root),
    ]);
    localNotes = allLocalFiles.filter((n) => !isSyncableAssetPath(n.path));
    localAssets = assetsRes;
  }

  const localNoteByPath = new Map<string, { modifiedMs?: number }>();
  for (const n of localNotes) {
    localNoteByPath.set(n.path, { modifiedMs: n.modifiedMs });
  }
  const localAssetByPath = new Map<string, LocalAssetInfo>();
  if (canSkipLocalScan) {
    for (const [p, entry] of Object.entries(manifest)) {
      if (isSyncableAssetPath(p)) {
        localAssetByPath.set(p, {
          path: p,
          size: 0,
          modifiedMs: entry.localMtime || entry.syncedAt || 0,
        });
      }
    }
  } else {
    for (const a of localAssets) {
      localAssetByPath.set(a.path, a);
    }
  }

  // 清理已不存在于本地的过期脏路径（如已删除或重命名的笔记），避免状态点永久停留在黄色
  if (!canSkipLocalScan) {
    for (const p of dirtyList) {
      if (!localNoteByPath.has(p) && !localAssetByPath.has(p)) {
        syncedDirtyPaths.add(p);
      }
    }
  }

  // 3. 判定本地哪些笔记真的需要读取正文（脏队列 / 新文件 / modifiedMs 变化 / 无缓存 mtime）
  const localNotesToRead: string[] = [];
  if (canSkipLocalScan) {
    for (const p of dirtyList) {
      if (!isSyncableAssetPath(p)) localNotesToRead.push(p);
    }
  } else {
    for (const note of localNotes) {
      const prev = manifest[note.path];
      const hasReliableMtime =
        typeof note.modifiedMs === "number" &&
        note.modifiedMs > 0 &&
        typeof prev?.localMtime === "number" &&
        prev.localMtime > 0;
      const mtimeChanged = hasReliableMtime
        ? note.modifiedMs !== prev!.localMtime
        : true;
      if (
        dirtySet.has(note.path) ||
        !prev ||
        mtimeChanged ||
        forceFullScan ||
        mode === "restore"
      ) {
        localNotesToRead.push(note.path);
      }
    }
  }

  // 极速短路：云端 304 无变动 + 本地无脏文件/新文件/mtime 变化 + 无未同步新图片/附件 → 0.2s 直接结束！
  const changedLocalAssets = localAssets.filter((a) => {
    const prev = manifest[a.path];
    if (!prev) return true;
    if (!isDocAttachmentPath(a.path)) return false;
    return (
      prev.localHash !== `asset:${a.size}` ||
      (a.modifiedMs > 0 && Boolean(prev.localMtime) && prev.localMtime !== a.modifiedMs)
    );
  });
  if (
    remoteUnchanged304 &&
    localNotesToRead.length === 0 &&
    dirtySet.size === 0 &&
    changedLocalAssets.length === 0 &&
    // 有待传播的删除时必须走完整流程，否则云端 304 会让删除永远同步不出去
    Object.keys(tombstones).length === 0
  ) {
    const unchangedCount = canSkipLocalScan
      ? Object.keys(manifest).filter((p) => !isSyncableAssetPath(p)).length
      : localNotes.length;
    const summary = `已是最新（${unchangedCount} 篇）`;
    saveWebDavConfig(root, {
      ...config,
      connected: true,
      lastSyncAt: now,
      lastSyncSummary: summary,
    });
    return {
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      unchanged: unchangedCount,
      deleted: 0,
      summary,
      at: now,
    };
  }

  // 4. 只读取真正有变动的本地笔记（未改动文件直接复用 manifest 中的 hash，零磁盘读取！）
  const localMap = new Map<
    string,
    { content?: string; hash: string; modifiedMs?: number }
  >();
  if (canSkipLocalScan) {
    for (const [p, prev] of Object.entries(manifest)) {
      // 已登记删除墓碑的笔记不可当作仍存在于本地，否则快路径同步会误撤墓碑
      if (!isSyncableAssetPath(p) && !dirtySet.has(p) && !tombstones[p]) {
        localMap.set(p, {
          hash: prev.localHash,
          modifiedMs: prev.localMtime,
        });
      }
    }
  } else {
    for (const note of localNotes) {
      const prev = manifest[note.path];
      if (prev && !localNotesToRead.includes(note.path)) {
        localMap.set(note.path, {
          hash: prev.localHash,
          modifiedMs: note.modifiedMs,
        });
      }
    }
  }
  const readTotal = localNotesToRead.length;
  for (let i = 0; i < readTotal; i++) {
    const notePath = localNotesToRead[i];
    if (i === 0 || (i + 1) % 5 === 0 || i + 1 === readTotal) {
      const scanPct = 10 + ((i + 1) / Math.max(1, readTotal)) * 14;
      report(
        "scanning",
        `检查变动笔记 (${i + 1}/${readTotal})…`,
        i + 1,
        readTotal,
        scanPct,
      );
    }
    try {
      const data = await readNote(android, root, notePath);
      localMap.set(notePath, {
        content: data.content,
        hash: hashSyncContent(data.content),
        modifiedMs: localNoteByPath.get(notePath)?.modifiedMs,
      });
    } catch {
      // 快路径下文件已被本地删除时，清理其脏队列标记
      if (canSkipLocalScan && tombstones[notePath]) {
        syncedDirtyPaths.add(notePath);
      }
    }
  }

  // 5. 构建云端视图：优先用 .qingji-sync-index.json；若首次同步/未命中则用 webdav_list_remote 兜底并自动建索引
  const remoteNoteMap = new Map<string, WebDavRemoteFile>();
  const remoteAssetMap = new Map<string, WebDavRemoteFile>();
  const remoteIndexHashMap = new Map<string, string>();
  let usedFastIndex = false;

  if (remoteIndex) {
    usedFastIndex = true;
    for (const [p, entry] of Object.entries(remoteIndex.files)) {
      remoteIndexHashMap.set(p, entry.hash);
      const rf: WebDavRemoteFile = {
        path: p,
        size: entry.size,
        etag: entry.etag || entry.hash,
        lastModified: String(entry.mtime || ""),
      };
      if (entry.kind === "asset" || isSyncableAssetPath(p)) {
        remoteAssetMap.set(p, rf);
      } else {
        remoteNoteMap.set(p, rf);
      }
    }
  } else if (remoteUnchanged304) {
    // 304 但本地有新改的文件：从本地 manifest 构建云端已知视图，仅上传本地变动
    usedFastIndex = true;
    for (const [p, entry] of Object.entries(manifest)) {
      remoteIndexHashMap.set(p, entry.localHash);
      const rf: WebDavRemoteFile = {
        path: p,
        size: 0,
        etag: entry.remoteEtag || entry.localHash,
        lastModified: String(entry.syncedAt || ""),
      };
      if (isSyncableAssetPath(p)) {
        remoteAssetMap.set(p, rf);
      } else {
        remoteNoteMap.set(p, rf);
      }
    }
  } else {
    report("scanning", "正在读取云端目录清单…", 0, 0, 20);
    const remoteFiles = await transport.listRemote();
    for (const rf of remoteFiles) {
      if (isSyncableAssetPath(rf.path)) {
        remoteAssetMap.set(rf.path, rf);
      } else {
        remoteNoteMap.set(rf.path, rf);
      }
    }
  }

  // 优先上传本地 dirtyQueue 改动（Fast Push），再拉取云端增量（Delta Pull）
  const allPaths = Array.from(
    new Set([
      ...localMap.keys(),
      ...remoteNoteMap.keys(),
      ...Object.keys(nextTombstones),
    ]),
  ).sort((a, b) => {
    const aDirty = dirtySet.has(a) ? 0 : 1;
    const bDirty = dirtySet.has(b) ? 0 : 1;
    if (aDirty !== bDirty) return aDirty - bDirty;
    return a.localeCompare(b);
  });
  const totalPaths = allPaths.length;

  let uploaded = 0;
  let downloaded = 0;
  let conflicts = 0;
  let unchanged = 0;
  let deleted = 0;
  let tombstonesDirty = false;
  let manifestDirty = false;
  let remoteIndexDirty = !usedFastIndex;
  let indexReconciled = false;
  const deletedRemotePaths = new Set<string>();
  const uploadedRemotePaths = new Set<string>();

  /** 拉取云端文件；若遇 HTTP 404（云端索引残留幽灵条目或外部已删），标记索引重建并返回 null 而非中断整次同步 */
  const getRemoteFileOrNull = async (
    relPath: string,
  ): Promise<[string, string | null] | null> => {
    try {
      return await transport.getFile(relPath);
    } catch (err) {
      if (isRemoteNotFoundError(err)) {
        deletedRemotePaths.add(relPath);
        remoteNoteMap.delete(relPath);
        remoteIndexDirty = true;
        return null;
      }
      throw err;
    }
  };

  const isRemoteUntouchedSinceManifest = (
    prevEntry: SyncManifestEntry | undefined,
    remoteFile: WebDavRemoteFile,
  ): boolean => {
    if (!prevEntry) return false;
    if (usedFastIndex) {
      const idxHash = remoteIndexHashMap.get(remoteFile.path);
      if (idxHash && idxHash === prevEntry.localHash) return true;
      const rEtag = (remoteFile.etag || "").trim();
      if (!rEtag) return false;
      return rEtag === prevEntry.localHash || rEtag === prevEntry.remoteEtag;
    }
    const rSig = remoteSignature(remoteFile);
    return (
      rSig === prevEntry.remoteEtag ||
      (remoteFile.etag || "").trim() === prevEntry.remoteEtag
    );
  };

  const tryDeleteRemoteForLocalDeletion = async (
    idx: number,
    relPath: string,
  ): Promise<boolean> => {
    reportPath(idx, "删除云端", relPath);
    try {
      await transport.deleteFile(relPath);
    } catch (err) {
      if (!isRemoteNotFoundError(err)) {
        return false;
      }
    }
    await saveSyncBase(root, relPath, "");
    delete nextManifest[relPath];
    remoteNoteMap.delete(relPath);
    remoteAssetMap.delete(relPath);
    deletedRemotePaths.add(relPath);
    manifestDirty = true;
    remoteIndexDirty = true;
    deleted++;
    return true;
  };

  // 若本地某个未读取文件意外需要上传（极少数边缘场景），按需懒读
  const ensureLocalContent = async (relPath: string): Promise<string | null> => {
    const entry = localMap.get(relPath);
    if (!entry) return null;
    if (typeof entry.content === "string") return entry.content;
    try {
      const data = await readNote(android, root, relPath);
      entry.content = data.content;
      entry.hash = hashSyncContent(data.content);
      return data.content;
    } catch {
      return null;
    }
  };

  const reportPath = (index: number, actionLabel: string, relPath: string) => {
    const shortName = relPath.split("/").pop() || relPath;
    const pct = 25 + ((index + 1) / Math.max(1, totalPaths)) * 65;
    report(
      "transferring",
      `${actionLabel} ${shortName}`,
      index + 1,
      totalPaths,
      pct,
    );
  };

  try {
    for (let idx = 0; idx < totalPaths; idx++) {
      const relPath = allPaths[idx];
      const local = localMap.get(relPath);
      const remote = remoteNoteMap.get(relPath);
      const prev = manifest[relPath];
      // 正在编辑且未落盘的笔记：本轮不做自动覆盖，留给下一次同步
      const openDirty = isOpenNoteDirty(root, relPath);

      // 0. 本地删除传播：之前删掉的笔记，这次把云端那份也删掉（真正的双向删除）
      const tomb = nextTombstones[relPath];
      if (tomb) {
        if (local) {
          // 本地又出现了这个文件（从废纸篓恢复 / 重新创建）→ 撤销墓碑，按正常流程走
          delete nextTombstones[relPath];
          tombstonesDirty = true;
        } else if (mode === "restore") {
          // 恢复模式以云端为准：撤销墓碑，按正常流程把云端那份拉回来
          delete nextTombstones[relPath];
          tombstonesDirty = true;
        } else if (mode === "upload") {
          // 仅上传模式不动云端，留着墓碑等下次双向同步
          continue;
        } else {
          if (openDirty) {
            unchanged++;
            continue;
          }
          if (!remote) {
            // 云端也没有了，墓碑可以退休
            delete nextTombstones[relPath];
            tombstonesDirty = true;
            continue;
          }
          const rSigDeleted = remoteSignature(remote);
          const remoteUntouched = isRemoteUntouchedSinceManifest(prev, remote);
          if (prev && remoteUntouched) {
            // 云端自上次同步后没被改过 → 删除云端
            if (await tryDeleteRemoteForLocalDeletion(idx, relPath)) {
              delete nextTombstones[relPath];
              tombstonesDirty = true;
            }
            continue;
          }
          if (!prev) {
            // 从没同步过：云端这份不是我们删的那一份，撤销墓碑，交给下面正常流程
            delete nextTombstones[relPath];
            tombstonesDirty = true;
          } else {
            // ETag/签名未命中时（如快路径/全量扫描切换、或服务端 ETag 格式差异），用真实内容哈希兜底校验
            const fetched = await getRemoteFileOrNull(relPath);
            if (!fetched) {
              // 云端其实已经不存在（404 幽灵条目）→ 清理本地基线、清单与墓碑
              await saveSyncBase(root, relPath, "");
              delete nextManifest[relPath];
              manifestDirty = true;
              delete nextTombstones[relPath];
              tombstonesDirty = true;
              continue;
            }
            const [content, etag] = fetched;
            const tombHash = hashSyncContent(content);
            if (tombHash === prev.localHash) {
              if (await tryDeleteRemoteForLocalDeletion(idx, relPath)) {
                delete nextTombstones[relPath];
                tombstonesDirty = true;
              }
              continue;
            }
            // 删除之后云端确实被别的设备改过内容 → 以云端为准拉回来，绝不误删别人的内容
            await writeLocalSyncedNote(android, root, relPath, content);
            await saveSyncBase(root, relPath, content);
            nextManifest[relPath] = {
              localHash: tombHash,
              remoteEtag: (etag || rSigDeleted).trim(),
              syncedAt: now,
            };
            manifestDirty = true;
            conflicts++;
            delete nextTombstones[relPath];
            tombstonesDirty = true;
            continue;
          }
        }
      }

      // 1. 仅本地存在
      if (local && !remote) {
        // 云端已删除（可能是另一台设备删的）：本地这份自上次同步后没改过就跟着删
        if (
          mode === "sync" &&
          !remoteUnchanged304 &&
          prev &&
          !openDirty &&
          prev.localHash === local.hash
        ) {
          reportPath(idx, "删除本地", relPath);
          try {
            await deleteLocalSyncedNote(android, root, relPath);
            await saveSyncBase(root, relPath, "");
            delete nextManifest[relPath];
            manifestDirty = true;
            if (!usedFastIndex || Boolean(remoteIndex?.files?.[relPath])) {
              remoteIndexDirty = true;
            }
            deleted++;
            continue;
          } catch {
            // 删除失败（只读 / 权限）：退回到上传逻辑，不让状态卡住
          }
        }
        if (mode === "restore") {
          unchanged++;
          continue;
        }
        if (openDirty) {
          unchanged++;
          continue;
        }
        const content = await ensureLocalContent(relPath);
        if (content === null) continue;
        reportPath(idx, "上传", relPath);
        const etag = await transport.putFile(relPath, content);
        uploadedRemotePaths.add(relPath);
        deletedRemotePaths.delete(relPath);
        await saveSyncBase(root, relPath, content);
        nextManifest[relPath] = {
          localHash: local.hash,
          remoteEtag: (etag || local.hash).trim(),
          syncedAt: now,
          localMtime: local.modifiedMs,
        };
        syncedDirtyPaths.add(relPath);
        manifestDirty = true;
        remoteIndexDirty = true;
        uploaded++;
        continue;
      }

      // 2. 仅云端存在
      if (!local && remote) {
        if (mode === "upload" || openDirty) {
          unchanged++;
          continue;
        }
        // 本地曾经同步过该文件（manifest 有记录），但现在本地已不存在：
        // 若云端未改动（或内容哈希一致），说明用户在本地（包括系统文件管理器）删除了它，应删除云端而非把已删文件拉回来
        if (mode === "sync" && prev) {
          if (isRemoteUntouchedSinceManifest(prev, remote)) {
            if (await tryDeleteRemoteForLocalDeletion(idx, relPath)) {
              continue;
            }
            unchanged++;
            continue;
          }
          reportPath(idx, "下载", relPath);
          const fetched = await getRemoteFileOrNull(relPath);
          if (!fetched) {
            // 云端已不存在（404 幽灵条目）→ 清理本地旧清单并等本轮结束移除索引条目
            await saveSyncBase(root, relPath, "");
            delete nextManifest[relPath];
            manifestDirty = true;
            continue;
          }
          const [content, etag] = fetched;
          const h = hashSyncContent(content);
          if (h === prev.localHash) {
            if (await tryDeleteRemoteForLocalDeletion(idx, relPath)) {
              continue;
            }
            unchanged++;
            continue;
          }
          await writeLocalSyncedNote(android, root, relPath, content);
          await saveSyncBase(root, relPath, content);
          nextManifest[relPath] = {
            localHash: h,
            remoteEtag: (etag || remoteSignature(remote)).trim(),
            syncedAt: now,
          };
          manifestDirty = true;
          downloaded++;
          continue;
        }
        reportPath(idx, "下载", relPath);
        const fetched = await getRemoteFileOrNull(relPath);
        if (!fetched) {
          // 云端索引残留幽灵条目，实际文件已不在云端 → 静默自愈跳过
          if (nextManifest[relPath]) {
            delete nextManifest[relPath];
            manifestDirty = true;
          }
          unchanged++;
          continue;
        }
        const [content, etag] = fetched;
        await writeLocalSyncedNote(android, root, relPath, content);
        await saveSyncBase(root, relPath, content);
        const h = hashSyncContent(content);
        nextManifest[relPath] = {
          localHash: h,
          remoteEtag: (etag || remoteSignature(remote)).trim(),
          syncedAt: now,
        };
        manifestDirty = true;
        downloaded++;
        continue;
      }

      // 3. 本地与云端均存在
      if (local && remote) {
        const rSig = remoteSignature(remote);
        const contentChanged = !prev || prev.localHash !== local.hash;
        const localChanged =
          contentChanged || (mode === "upload" && dirtySet.has(relPath));
        const remoteChanged = usedFastIndex
          ? Boolean(remote.etag && remote.etag !== prev?.localHash && remote.etag !== prev?.remoteEtag)
          : !prev || prev.remoteEtag !== rSig;

        if (mode === "upload") {
          if (!localChanged || openDirty) {
            unchanged++;
            continue;
          }
          const content = await ensureLocalContent(relPath);
          if (content === null) continue;
          reportPath(idx, "备份", relPath);
          const etag = await transport.putFile(relPath, content);
          uploadedRemotePaths.add(relPath);
          deletedRemotePaths.delete(relPath);
          await saveSyncBase(root, relPath, content);
          nextManifest[relPath] = {
            localHash: local.hash,
            remoteEtag: (etag || rSig).trim(),
            syncedAt: now,
            localMtime: local.modifiedMs,
          };
          syncedDirtyPaths.add(relPath);
          manifestDirty = true;
          remoteIndexDirty = true;
          uploaded++;
          continue;
        }

        if (mode === "restore") {
          if (openDirty) {
            unchanged++;
            continue;
          }
          reportPath(idx, "恢复", relPath);
          const fetched = await getRemoteFileOrNull(relPath);
          if (!fetched) {
            // 云端已不存在，保留本地并从索引清理
            unchanged++;
            continue;
          }
          const [remoteContent, etag] = fetched;
          const remoteHash = hashSyncContent(remoteContent);
          if (remoteHash === local.hash) {
            nextManifest[relPath] = {
              localHash: local.hash,
              remoteEtag: (etag || rSig).trim(),
              syncedAt: now,
              localMtime: local.modifiedMs,
            };
            manifestDirty = true;
            unchanged++;
          } else {
            await writeLocalSyncedNote(android, root, relPath, remoteContent);
            nextManifest[relPath] = {
              localHash: remoteHash,
              remoteEtag: (etag || rSig).trim(),
              syncedAt: now,
            };
            manifestDirty = true;
            downloaded++;
          }
          continue;
        }

        // 双向增量同步
        if (!localChanged && !remoteChanged) {
          // 回填 localMtime，加速下一次剪枝
          if (
            local.modifiedMs &&
            nextManifest[relPath] &&
            nextManifest[relPath].localMtime !== local.modifiedMs
          ) {
            nextManifest[relPath] = {
              ...nextManifest[relPath],
              localMtime: local.modifiedMs,
            };
            manifestDirty = true;
          }
          if (dirtySet.has(relPath)) {
            syncedDirtyPaths.add(relPath);
          }
          unchanged++;
          continue;
        }
        if (localChanged && !remoteChanged) {
          if (openDirty) {
            unchanged++;
            continue;
          }
          const content = await ensureLocalContent(relPath);
          if (content === null) continue;
          reportPath(idx, "上传", relPath);
          const etag = await transport.putFile(relPath, content);
          uploadedRemotePaths.add(relPath);
          deletedRemotePaths.delete(relPath);
          await saveSyncBase(root, relPath, content);
          nextManifest[relPath] = {
            localHash: local.hash,
            remoteEtag: (etag || local.hash).trim(),
            syncedAt: now,
            localMtime: local.modifiedMs,
          };
          syncedDirtyPaths.add(relPath);
          manifestDirty = true;
          remoteIndexDirty = true;
          uploaded++;
          continue;
        }
        if (!localChanged && remoteChanged) {
          if (openDirty) {
            unchanged++;
            continue;
          }
          reportPath(idx, "下载", relPath);
          const fetched = await getRemoteFileOrNull(relPath);
          if (!fetched) {
            // 云端实际已删除（404 幽灵条目）且本地自上次同步未改过 → 跟随删除本地，同步清理索引
            if (prev && prev.localHash === local.hash) {
              reportPath(idx, "删除本地", relPath);
              try {
                await deleteLocalSyncedNote(android, root, relPath);
                await saveSyncBase(root, relPath, "");
                delete nextManifest[relPath];
                manifestDirty = true;
                deleted++;
                continue;
              } catch {
                // 本地删除失败（只读/权限）：回退保留本地，不阻塞同步
              }
            }
            unchanged++;
            continue;
          }
          const [remoteContent, etag] = fetched;
          const remoteHash = hashSyncContent(remoteContent);

          // Read-Before-Overwrite 安全铁律：覆盖本地前强制实读一次磁盘真实内容，防止快路径或粗粒度 SAF mtime 误判导致丢字
          let actualLocalContent: string | null = null;
          try {
            const freshLocal = await readNote(android, root, relPath, { useCache: false });
            actualLocalContent = freshLocal.content;
          } catch {
            actualLocalContent = null;
          }

          if (actualLocalContent !== null) {
            const actualHash = hashSyncContent(actualLocalContent);
            if (actualHash === remoteHash) {
              await saveSyncBase(root, relPath, remoteContent);
              nextManifest[relPath] = {
                localHash: remoteHash,
                remoteEtag: (etag || rSig).trim(),
                syncedAt: now,
                localMtime: local.modifiedMs,
              };
              manifestDirty = true;
              unchanged++;
              continue;
            }
            if (prev && actualHash !== prev.localHash) {
              // 本地磁盘实际上有未上云修改：绝不覆盖，立即转入三路语义合并
              const baseContent = await loadSyncBase(root, relPath);
              const mergeRes = threeWayMergeNote(
                relPath,
                baseContent,
                actualLocalContent,
                remoteContent,
              );
              if (mergeRes.status === "merged") {
                await writeLocalSyncedNote(android, root, relPath, mergeRes.content);
                const nextEtag = await transport.putFile(relPath, mergeRes.content);
                uploadedRemotePaths.add(relPath);
                deletedRemotePaths.delete(relPath);
                await saveSyncBase(root, relPath, mergeRes.content);
                const mergedHash = hashSyncContent(mergeRes.content);
                nextManifest[relPath] = {
                  localHash: mergedHash,
                  remoteEtag: (nextEtag || mergedHash).trim(),
                  syncedAt: now,
                };
                syncedDirtyPaths.add(relPath);
                manifestDirty = true;
                remoteIndexDirty = true;
                uploaded++;
              } else {
                upsertPendingConflict(root, {
                  root,
                  path: relPath,
                  localContent: actualLocalContent,
                  remoteContent,
                  baseContent,
                  reason: mergeRes.reason,
                  detectedAt: now,
                });
                conflicts++;
              }
              continue;
            }
          }

          if (remoteHash !== local.hash) {
            await writeLocalSyncedNote(android, root, relPath, remoteContent);
            downloaded++;
          } else {
            unchanged++;
          }
          await saveSyncBase(root, relPath, remoteContent);
          nextManifest[relPath] = {
            localHash: remoteHash,
            remoteEtag: (etag || rSig).trim(),
            syncedAt: now,
          };
          manifestDirty = true;
          continue;
        }

        // 两端均变化：优先语义三路合并（闪念按条目 / .qn 按块 / MD 按行）；仅当同段撞车时才交由可视化解决器
        const content = await ensureLocalContent(relPath);
        if (content === null) continue;
        reportPath(idx, "合并", relPath);
        const fetched = await getRemoteFileOrNull(relPath);
        if (!fetched) {
          // 云端已删（404）但本地有新修改 → 绝不丢字，直接上传本地版本并更新索引
          reportPath(idx, "上传", relPath);
          const etag = await transport.putFile(relPath, content);
          uploadedRemotePaths.add(relPath);
          deletedRemotePaths.delete(relPath);
          await saveSyncBase(root, relPath, content);
          nextManifest[relPath] = {
            localHash: local.hash,
            remoteEtag: (etag || local.hash).trim(),
            syncedAt: now,
            localMtime: local.modifiedMs,
          };
          syncedDirtyPaths.add(relPath);
          manifestDirty = true;
          remoteIndexDirty = true;
          uploaded++;
          continue;
        }
        const [remoteContent, etag] = fetched;
        const remoteHash = hashSyncContent(remoteContent);
        if (remoteHash === local.hash) {
          await saveSyncBase(root, relPath, content);
          nextManifest[relPath] = {
            localHash: local.hash,
            remoteEtag: (etag || rSig).trim(),
            syncedAt: now,
            localMtime: local.modifiedMs,
          };
          syncedDirtyPaths.add(relPath);
          manifestDirty = true;
          unchanged++;
        } else {
          const baseContent = await loadSyncBase(root, relPath);
          const mergeRes = threeWayMergeNote(
            relPath,
            baseContent,
            content,
            remoteContent,
          );
          if (mergeRes.status === "merged") {
            await writeLocalSyncedNote(android, root, relPath, mergeRes.content);
            const nextEtag = await transport.putFile(relPath, mergeRes.content);
            uploadedRemotePaths.add(relPath);
            deletedRemotePaths.delete(relPath);
            await saveSyncBase(root, relPath, mergeRes.content);
            const mergedHash = hashSyncContent(mergeRes.content);
            nextManifest[relPath] = {
              localHash: mergedHash,
              remoteEtag: (nextEtag || mergedHash).trim(),
              syncedAt: now,
            };
            syncedDirtyPaths.add(relPath);
            manifestDirty = true;
            remoteIndexDirty = true;
            uploaded++;
          } else {
            // 不再生成混乱的 (冲突副本) 文件，登记到可视化冲突解决器并保持本地安全
            upsertPendingConflict(root, {
              root,
              path: relPath,
              localContent: content,
              remoteContent,
              baseContent,
              reason: mergeRes.reason,
              detectedAt: now,
            });
            conflicts++;
          }
        }
      }
    }

    // 6. 图片与文档附件（assets/、.pdf、.html/.htm）按需增量同步（50MB 阈值防大文件阻塞）
    const uploadAssetEntry = async (
      assetPath: string,
      localAsset: LocalAssetInfo,
    ) => {
      if (localAsset.size > MAX_SYNC_BINARY_BYTES) return;
      const b64 = await readLocalAssetB64Safe(android, root, assetPath);
      if (!b64) return;
      const labelPrefix = isDocAttachmentPath(assetPath) ? "上传附件" : "上传图片";
      report("transferring", `${labelPrefix} ${assetPath.split("/").pop() || assetPath}`, 1, 1, 93);
      const etag = await transport.putBytesB64(assetPath, b64);
      uploadedRemotePaths.add(assetPath);
      deletedRemotePaths.delete(assetPath);
      nextManifest[assetPath] = {
        localHash: `asset:${localAsset.size}`,
        remoteEtag: (etag || `asset:${localAsset.size}`).trim(),
        syncedAt: now,
        localMtime: localAsset.modifiedMs,
      };
      syncedDirtyPaths.add(assetPath);
      manifestDirty = true;
      remoteIndexDirty = true;
      uploaded++;
    };

    const downloadAssetEntry = async (
      assetPath: string,
      remoteAsset: WebDavRemoteFile,
    ) => {
      if ((remoteAsset.size || 0) > MAX_SYNC_BINARY_BYTES) return;
      const labelPrefix = isDocAttachmentPath(assetPath) ? "下载附件" : "下载图片";
      report("transferring", `${labelPrefix} ${assetPath.split("/").pop() || assetPath}`, 1, 1, 95);
      try {
        const [b64, etag] = await transport.getBytesB64(assetPath);
        await writeLocalSyncedAsset(android, root, assetPath, b64);
        nextManifest[assetPath] = {
          localHash: `asset:${remoteAsset.size}`,
          remoteEtag: (etag || remoteSignature(remoteAsset)).trim(),
          syncedAt: now,
        };
        manifestDirty = true;
        downloaded++;
      } catch (err) {
        if (isRemoteNotFoundError(err)) {
          deletedRemotePaths.add(assetPath);
          remoteAssetMap.delete(assetPath);
          if (nextManifest[assetPath]) {
            delete nextManifest[assetPath];
            manifestDirty = true;
          }
          remoteIndexDirty = true;
        }
        // 单个附件失败不阻塞整次笔记同步
      }
    };

    const allAssetPaths = Array.from(
      new Set([
        ...localAssetByPath.keys(),
        ...remoteAssetMap.keys(),
        ...Object.keys(nextTombstones).filter(isSyncableAssetPath),
      ]),
    ).sort();
    for (const assetPath of allAssetPaths) {
      const localAsset = localAssetByPath.get(assetPath);
      const remoteAsset = remoteAssetMap.get(assetPath);
      const prevAsset = manifest[assetPath];
      const tomb = nextTombstones[assetPath];
      if (localAsset && tomb) {
        delete nextTombstones[assetPath];
        tombstonesDirty = true;
      }
      if (!localAsset && tomb) {
        if (remoteAsset && mode !== "restore") {
          const ok = await tryDeleteRemoteForLocalDeletion(0, assetPath);
          if (ok) {
            delete nextTombstones[assetPath];
            tombstonesDirty = true;
          }
        } else if (!remoteAsset) {
          delete nextTombstones[assetPath];
          tombstonesDirty = true;
        }
        continue;
      }
      if (!localAsset && remoteAsset && prevAsset && mode === "sync") {
        await tryDeleteRemoteForLocalDeletion(0, assetPath);
        continue;
      }
      if (
        localAsset &&
        !remoteAsset &&
        prevAsset &&
        !remoteUnchanged304 &&
        mode === "sync" &&
        isDocAttachmentPath(assetPath)
      ) {
        const localUnchanged =
          prevAsset.localHash === `asset:${localAsset.size}` &&
          (!localAsset.modifiedMs ||
            !prevAsset.localMtime ||
            prevAsset.localMtime === localAsset.modifiedMs);
        if (localUnchanged) {
          try {
            await deleteLocalSyncedNote(android, root, assetPath);
            delete nextManifest[assetPath];
            manifestDirty = true;
            if (!usedFastIndex || Boolean(remoteIndex?.files?.[assetPath])) {
              remoteIndexDirty = true;
            }
            deleted++;
            continue;
          } catch {
            // 删除失败时回退为保留本地并上传
          }
        }
      }
      if (localAsset && !remoteAsset && mode !== "restore") {
        await uploadAssetEntry(assetPath, localAsset);
      } else if (localAsset && remoteAsset) {
        if (dirtySet.has(assetPath)) {
          syncedDirtyPaths.add(assetPath);
        }
        if (isDocAttachmentPath(assetPath) && prevAsset && mode !== "restore") {
          const localHash = `asset:${localAsset.size}`;
          const localAssetChanged =
            prevAsset.localHash !== localHash ||
            (localAsset.modifiedMs > 0 &&
              Boolean(prevAsset.localMtime) &&
              prevAsset.localMtime !== localAsset.modifiedMs);
          const remoteAssetChanged = !isRemoteUntouchedSinceManifest(
            prevAsset,
            remoteAsset,
          );
          if (localAssetChanged && !remoteAssetChanged) {
            await uploadAssetEntry(assetPath, localAsset);
          } else if (!localAssetChanged && remoteAssetChanged && mode !== "upload") {
            await downloadAssetEntry(assetPath, remoteAsset);
          }
        }
      } else if (!localAsset && remoteAsset && mode !== "upload") {
        await downloadAssetEntry(assetPath, remoteAsset);
      }
    }

    // 7. 若云端有变动或首次建索引，更新单文件增量索引 .qingji-sync-index.json
    if (remoteIndexSupported && remoteIndexDirty) {
      const nextIndexFiles: Record<string, RemoteIndexFileEntry> = {};
      if (remoteIndex?.files) {
        for (const [p, entry] of Object.entries(remoteIndex.files)) {
          if (deletedRemotePaths.has(p)) continue;
          if (
            !usedFastIndex &&
            !remoteNoteMap.has(p) &&
            !remoteAssetMap.has(p) &&
            !nextManifest[p]
          ) {
            continue;
          }
          nextIndexFiles[p] = entry;
        }
      }
      for (const [p, m] of Object.entries(nextManifest)) {
        if (deletedRemotePaths.has(p)) continue;
        // 仅把确认存在于云端的文件写入索引，防止因 openDirty / upload 模式残留的旧 manifest 条目把云端已删文件复活进索引
        const existsOnRemote =
          uploadedRemotePaths.has(p) ||
          remoteNoteMap.has(p) ||
          remoteAssetMap.has(p);
        if (!existsOnRemote) continue;
        const isAsset = isSyncableAssetPath(p);
        nextIndexFiles[p] = {
          hash: m.localHash,
          mtime: m.localMtime || m.syncedAt || now,
          size: isAsset ? localAssetByPath.get(p)?.size || 0 : 0,
          kind: isAsset ? "asset" : "note",
          ...(m.remoteEtag ? { etag: m.remoteEtag } : {}),
        };
      }
      const nextIdx: RemoteSyncIndex = {
        version: 2,
        seq: (remoteIndex?.seq || cursor.seq || 0) + 1,
        updatedAt: now,
        files: nextIndexFiles,
      };
      try {
        const newEtag = await transport.putIndex(JSON.stringify(nextIdx));
        saveIndexCursor(root, {
          etag: (newEtag || remoteIndexEtag || "").trim(),
          seq: nextIdx.seq,
          lastFullScanAt: usedFastIndex ? cursor.lastFullScanAt : now,
          needsRebuild: false,
        });
        indexReconciled = true;
      } catch {
        // 索引写入失败时标记下次同步走全量目录重建，避免云端索引与真实文件长期脱节
        saveIndexCursor(root, {
          etag: "",
          seq: cursor.seq,
          lastFullScanAt: cursor.lastFullScanAt,
          needsRebuild: true,
        });
        indexReconciled = true;
      }
    } else if (remoteIndexSupported && (remoteIndex || remoteUnchanged304)) {
      saveIndexCursor(root, {
        etag: remoteIndexEtag,
        seq: remoteIndex?.seq || cursor.seq,
        lastFullScanAt: cursor.lastFullScanAt,
        needsRebuild: false,
      });
      indexReconciled = true;
    } else {
      indexReconciled = true;
    }
  } finally {
    if (!indexReconciled && remoteIndexDirty && deletedRemotePaths.size > 0) {
      saveIndexCursor(root, {
        etag: "",
        seq: cursor.seq,
        lastFullScanAt: cursor.lastFullScanAt,
        needsRebuild: true,
      });
    }
    if (manifestDirty) {
      saveSyncManifest(root, nextManifest);
    }
    if (tombstonesDirty) {
      saveTombstones(root, nextTombstones);
    }
    if (syncedDirtyPaths.size > 0) {
      clearDirtyPaths(root, syncedDirtyPaths);
    }
  }

  saveSyncManifest(root, nextManifest);
  if (tombstonesDirty) {
    saveTombstones(root, nextTombstones);
  }
  if (syncedDirtyPaths.size > 0) {
    clearDirtyPaths(root, syncedDirtyPaths);
  }

  const parts: string[] = [];
  if (uploaded > 0) parts.push(`上传 ${uploaded}`);
  if (downloaded > 0) parts.push(`下载 ${downloaded}`);
  if (deleted > 0) parts.push(`删除 ${deleted}`);
  if (conflicts > 0) parts.push(`冲突副本 ${conflicts}`);
  const summary =
    parts.length > 0 ? parts.join(" · ") : `已是最新（${unchanged} 篇）`;

  saveWebDavConfig(root, {
    ...config,
    connected: true,
    lastSyncAt: now,
    lastSyncSummary: summary,
  });

  return { uploaded, downloaded, conflicts, unchanged, deleted, summary, at: now };
}
