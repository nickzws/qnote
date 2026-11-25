#!/usr/bin/env node
/**
 * Mobile layout regression checker via Chrome DevTools Protocol (CDP).
 * Checks 2 viewports (390x844, 360x800) x 6 mobile views (12 combinations):
 *   1. 文件 tab
 *   2. 展开文件夹 (展开「生活」)
 *   3. 打开笔记 (打开「给生活留一点空白」)
 *   4. 随记 tab
 *   5. 待办 tab
 *   6. 日历 tab
 *
 * Strict assertions on every view (thresholds never relaxed):
 *   a) document.documentElement.scrollWidth === document.documentElement.clientWidth
 *   b) No visible element with scrollWidth > clientWidth + 1
 *   c) No visible element with rendered width < 40px that contains text
 *
 * Saves failure screenshots to tests/screenshots/ and exits non-zero on any failure.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const SCREENSHOT_DIR = path.join(PROJECT_ROOT, "tests", "screenshots");
const BASE_URL = process.env.MOBILE_CHECK_URL || "http://127.0.0.1:1420/?android=1";
const CHROME_PATH =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function isServerReady(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDevServer() {
  if (await isServerReady(BASE_URL)) {
    return null;
  }
  const child = spawn("npm", ["run", "dev", "--", "--port", "1420"], {
    cwd: PROJECT_ROOT,
    stdio: "ignore",
  });
  for (let i = 0; i < 40; i++) {
    if (await isServerReady(BASE_URL)) return child;
    await sleep(250);
  }
  child.kill();
  throw new Error(`Dev server failed to start at ${BASE_URL}`);
}

async function launchChrome() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(
      `Chrome executable not found at ${CHROME_PATH}. Set CHROME_PATH env var.`,
    );
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "qingji-cdp-"));
  const port = 9333 + Math.floor(Math.random() * 500);
  const chrome = spawn(
    CHROME_PATH,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) {
        wsUrl = page.webSocketDebuggerUrl;
        break;
      }
    } catch {
      // wait for Chrome to bind port
    }
    await sleep(150);
  }

  if (!wsUrl) {
    chrome.kill();
    throw new Error("Failed to connect to Chrome DevTools Protocol");
  }

  return { chrome, wsUrl, userDataDir };
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (evt) => {
      const msg = JSON.parse(evt.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          "Runtime.evaluate failed",
      );
    }
    return res.result?.value;
  }

  async screenshot(filePath) {
    const { data } = await this.send("Page.captureScreenshot", {
      format: "png",
    });
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.from(data, "base64"));
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

const AUDIT_EXPRESSION = `(() => {
  const docEl = document.documentElement;
  const docScrollWidth = docEl.scrollWidth;
  const docClientWidth = docEl.clientWidth;

  function selectorOf(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.')
      : '';
    return tag + id + cls;
  }

  function isVisible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function hasDirectText(el) {
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent && node.textContent.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  const overflowing = [];
  const narrowText = [];

  for (const el of document.querySelectorAll('body *')) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    const sw = el.scrollWidth;
    const cw = el.clientWidth;

    if (cw > 0 && sw > cw + 1) {
      overflowing.push({
        selector: selectorOf(el),
        scrollWidth: Math.round(sw),
        clientWidth: Math.round(cw),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: (el.textContent || '').trim().slice(0, 30),
      });
    }

    if (rect.width < 40 && hasDirectText(el)) {
      narrowText.push({
        selector: selectorOf(el),
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        text: (el.textContent || '').trim().slice(0, 30),
      });
    }
  }

  return {
    docScrollWidth,
    docClientWidth,
    overflowing,
    narrowText,
  };
})()`;

async function clickBySelectorOrText(client, jsFindAndClick) {
  const ok = await client.eval(jsFindAndClick);
  if (!ok) throw new Error(`Element not found for action: ${jsFindAndClick}`);
  await sleep(450);
}

async function run() {
  const devServer = await ensureDevServer();
  const { chrome, wsUrl, userDataDir } = await launchChrome();
  const client = new CDPClient(wsUrl);
  const failures = [];
  let totalChecks = 0;

  try {
    await client.connect();
    await client.send("Page.enable");
    await client.send("Runtime.enable");

    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    for (const vp of VIEWPORTS) {
      await client.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 2,
        mobile: true,
      });

      await client.send("Page.navigate", { url: BASE_URL });
      await sleep(900);

      const scenarios = [
        {
          slug: "files",
          name: "文件 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent?.includes('文件'));
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
          },
        },
        {
          slug: "folder-expanded",
          name: "展开文件夹（生活）",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('.and-tree-folder-btn')).find(b => b.textContent?.includes('生活'));
                if (!btn) return false;
                if (btn.getAttribute('aria-expanded') !== 'true') btn.click();
                return true;
              })()`,
            );
          },
        },
        {
          slug: "open-note",
          name: "打开笔记（给生活留一点空白）",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('.and-tree-note-btn')).find(b => b.textContent?.includes('给生活留一点空白'));
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
            await sleep(500);
          },
          cleanup: async () => {
            await client.eval(`(() => {
              const back = document.querySelector('.and-back-btn');
              if (back) back.click();
              return true;
            })()`);
            await sleep(350);
          },
        },
        {
          slug: "suiji",
          name: "随记 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent?.includes('随记'));
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
          },
        },
        {
          slug: "tasks",
          name: "待办 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent?.includes('待办'));
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
          },
        },
        {
          slug: "calendar",
          name: "日历 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('[role="tab"]')).find(b => b.textContent?.includes('日历'));
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
          },
        },
      ];

      for (const sc of scenarios) {
        totalChecks++;
        await sc.action();
        const audit = await client.eval(AUDIT_EXPRESSION);
        const errs = [];

        if (audit.docScrollWidth !== audit.docClientWidth) {
          errs.push(
            `[A] 页面横向溢出: scrollWidth=${audit.docScrollWidth} !== clientWidth=${audit.docClientWidth}`,
          );
        }
        if (audit.overflowing.length > 0) {
          for (const item of audit.overflowing) {
            errs.push(
              `[B] 元素横向溢出: ${item.selector} (scrollWidth=${item.scrollWidth} > clientWidth=${item.clientWidth}, ${item.width}x${item.height}) text="${item.text}"`,
            );
          }
        }
        if (audit.narrowText.length > 0) {
          for (const item of audit.narrowText) {
            errs.push(
              `[C] 窄文本元素 (<40px): ${item.selector} (${item.width}x${item.height}) text="${item.text}"`,
            );
          }
        }

        if (errs.length > 0) {
          const shotPath = path.join(
            SCREENSHOT_DIR,
            `${vp.width}x${vp.height}-${sc.slug}.png`,
          );
          await client.screenshot(shotPath);
          failures.push({
            viewport: `${vp.width}x${vp.height}`,
            page: sc.name,
            screenshot: path.relative(PROJECT_ROOT, shotPath),
            errs,
          });
          console.error(
            `\n[FAIL] ${vp.width}x${vp.height} | ${sc.name} (截图: ${path.relative(PROJECT_ROOT, shotPath)})`,
          );
          for (const line of errs) {
            console.error(`  - ${line}`);
          }
        } else {
          console.log(`[PASS] ${vp.width}x${vp.height} | ${sc.name}`);
        }

        if (sc.cleanup) await sc.cleanup();
      }
    }

    console.log(
      `\n=== Mobile Layout Check Summary: ${totalChecks - failures.length}/${totalChecks} passed, ${failures.length} failed ===`,
    );
    if (failures.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    client.close();
    chrome.kill();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    if (devServer) devServer.kill();
  }
}

run().catch((err) => {
  console.error("[check:mobile] Fatal error:", err);
  process.exit(1);
});
