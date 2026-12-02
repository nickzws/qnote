#!/usr/bin/env node
/**
 * Mac / 桌面端 Beta 开发启动器。
 *
 * 目标：一条 `npm run beta` 就能起一个"存稿即生效"的 Beta 窗口：
 *   - 前端（React/CSS）改动 → Vite HMR 直接热更新，不用重启、不丢当前编辑位置
 *   - Rust 改动 → Tauri 自动增量编译并重启窗口
 *
 * 关键点：
 *  1. Tauri CLI 的 dev-server 探活走 `localhost`（可能解析到 ::1），而 Vite 只监听
 *     127.0.0.1，会出现"端口明明在，CLI 一直 Waiting"的假死。这里直接跳过探活。
 *  2. devUrl 必须保持 `http://localhost:1420`，否则 WebView 的 origin 变了，
 *     localStorage 里的笔记库路径 / 偏好全部读不到，表现为每次启动都要重新选目录。
 *  3. 已经手动开过 `npm run dev` 时复用现有服务，不再拉起第二个 Vite（strictPort 会直接报错）。
 */
import { spawn } from "node:child_process";
import net from "node:net";

const PORT = 1420;
const HOST = "127.0.0.1";
const DEV_URL = `http://localhost:${PORT}`;

function portOpen() {
  return new Promise((resolve) => {
    const socket = net.connect({ port: PORT, host: HOST });
    socket.setTimeout(500);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("error", () => resolve(false));
  });
}

async function waitForPort(timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await portOpen()) return true;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

let vite = null;
let tauri = null;
let closing = false;

function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  if (tauri && !tauri.killed) tauri.kill("SIGTERM");
  if (vite && !vite.killed) vite.kill("SIGTERM");
  setTimeout(() => process.exit(code), 250);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const npx = process.platform === "win32" ? "npx.cmd" : "npx";

if (await portOpen()) {
  console.log(`[beta] 复用已在运行的 Vite（${DEV_URL}）`);
} else {
  console.log("[beta] 启动 Vite 开发服务…");
  vite = spawn("npm", ["run", "dev"], {
    stdio: "inherit",
    env: process.env,
  });
  vite.on("exit", (code) => {
    if (!closing) {
      console.error(`[beta] Vite 退出（code=${code}）`);
      shutdown(code ?? 1);
    }
  });
  if (!(await waitForPort())) {
    console.error("[beta] Vite 未能在 30 秒内就绪");
    shutdown(1);
  }
}

console.log("[beta] 启动 Tauri Beta 窗口…（前端热更新即时生效）");
tauri = spawn(
  npx,
  [
    "tauri",
    "dev",
    "--no-dev-server-wait",
    "--config",
    "src-tauri/tauri.beta.conf.json",
    "--config",
    JSON.stringify({
      build: { beforeDevCommand: "", devUrl: DEV_URL },
    }),
  ],
  { stdio: "inherit", env: process.env },
);

tauri.on("exit", (code) => {
  if (!closing) {
    console.log(`[beta] Tauri 退出（code=${code}）`);
    shutdown(code ?? 0);
  }
});
