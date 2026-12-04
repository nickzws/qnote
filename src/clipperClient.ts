import { invoke, isTauri } from "@tauri-apps/api/core";

export interface ClipperSettings {
  enabled: boolean;
  port: number;
  token: string;
}

export interface ClipperRuntimeStatus {
  running: boolean;
  port: number;
  root: string;
  lastError: string;
}

const STORAGE_KEY = "qingji.clipper.v1";

export function generateClipperToken(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function loadClipperSettings(): ClipperSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ClipperSettings>;
      const portNum = Number(parsed.port);
      const port =
        Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535
          ? portNum
          : 27123;
      const token =
        typeof parsed.token === "string" && parsed.token.trim().length >= 6
          ? parsed.token.trim()
          : generateClipperToken();
      const enabled = parsed.enabled !== false;
      const settings = { enabled, port, token };
      if (!parsed.token) {
        saveClipperSettings(settings);
      }
      return settings;
    }
  } catch {
    /* ignore */
  }
  const initial: ClipperSettings = {
    enabled: true,
    port: 27123,
    token: generateClipperToken(),
  };
  saveClipperSettings(initial);
  return initial;
}

export function saveClipperSettings(settings: ClipperSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

export async function syncClipperServer(
  root: string,
  settings: ClipperSettings,
): Promise<ClipperRuntimeStatus> {
  if (!isTauri() || !root) {
    return { running: false, port: 0, root: "", lastError: "" };
  }
  if (!settings.enabled) {
    await invoke("clipper_stop");
    return { running: false, port: 0, root: "", lastError: "" };
  }
  return invoke<ClipperRuntimeStatus>("clipper_start", {
    root,
    port: settings.port,
    token: settings.token,
  });
}

export async function getClipperServerStatus(): Promise<ClipperRuntimeStatus> {
  if (!isTauri()) {
    return { running: false, port: 0, root: "", lastError: "" };
  }
  return invoke<ClipperRuntimeStatus>("clipper_status");
}
