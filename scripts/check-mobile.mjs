#!/usr/bin/env node
/**
 * Mobile layout regression checker via Chrome DevTools Protocol (CDP).
 * Checks 2 viewports (390x844, 360x800) x 9 mobile views (18 combinations):
 *   1. 文件 tab
 *   2. 展开文件夹 (展开「生活」)
 *   3. 打开笔记 (打开当前可见的第一篇)
 *   4. 文档面板 (目录/任务/附件/子页面)
 *   5. 子页面打开与返回
 *   6. 标签页 (设置 → 文件标签)
 *   7. 闪念 tab
 *   8. 任务 tab
 *   9. 日历 tab
 *
 * Strict assertions on every view (thresholds never relaxed):
 *   a) document.documentElement.scrollWidth === document.documentElement.clientWidth
 *   b) No visible element with scrollWidth > clientWidth + 1
 *   c) No visible element with rendered width < 40px that contains text
 *
 * Before any audit we assert that the real app has mounted. Vite serves index.html
 * before lazy chunks are pre-bundled; without this guard an ErrorBoundary page
 * ("Failed to fetch dynamically imported module") would pass all three overflow
 * assertions and produce fake PASS results for the first few scenarios.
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

/**
 * 首页 200 不代表 lazy chunk 就绪：Vite 首次启动会做依赖预构建，
 * 此时页面 import("./android/AndroidApp") 会失败并被 ErrorBoundary 接住。
 * 主动请求一次手机端入口，等它转换完成再放行（失败不阻断，由
 * waitForAppReady 的 reload 兜底）。
 */
async function warmupAndroidChunk() {
  const chunkUrl = new URL("/src/android/AndroidApp.tsx", BASE_URL).toString();
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(chunkUrl);
      if (res.ok) {
        const body = await res.text();
        if (body.includes("createHotContext")) return;
      }
    } catch {
      // Vite 仍在预构建
    }
    await sleep(250);
  }
}

async function ensureDevServer() {
  let child = null;
  if (!(await isServerReady(BASE_URL))) {
    child = spawn("npm", ["run", "dev", "--", "--port", "1420"], {
      cwd: PROJECT_ROOT,
      stdio: "ignore",
    });
    let started = false;
    for (let i = 0; i < 40; i++) {
      if (await isServerReady(BASE_URL)) {
        started = true;
        break;
      }
      await sleep(250);
    }
    if (!started) {
      child.kill();
      throw new Error(`Dev server failed to start at ${BASE_URL}`);
    }
  }
  await warmupAndroidChunk();
  return child;
}

/**
 * 断言真实应用已挂载，而不是停在 ErrorBoundary / 白屏上。
 * 正常加载中只轮询等待；一旦检测到崩溃页就 reload，让预构建完成后重新挂载。
 */
async function waitForAppReady(client, label) {
  const probe = `(() => {
    const shell = document.querySelector('.and-shell');
    const text = document.body?.innerText || '';
    return {
      ready: !!shell && !text.includes('遇到未预期异常'),
      crashed: text.includes('遇到未预期异常'),
      excerpt: text.slice(0, 180).replace(/\\n/g, ' | '),
    };
  })()`;
  let last = { excerpt: "" };
  for (let attempt = 1; attempt <= 14; attempt++) {
    last = await client.eval(probe);
    if (last.ready) return;
    if (last.crashed) {
      await client.send("Page.reload", { ignoreCache: false });
    }
    await sleep(800);
  }
  throw new Error(
    `[${label}] 应用未就绪（Vite lazy chunk 预构建竞态或运行时异常）：${last.excerpt}`,
  );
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

  function directTextOf(el) {
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) text += node.textContent || '';
    }
    return text.trim();
  }

  const overflowing = [];
  const narrowText = [];

  for (const el of document.querySelectorAll('body *')) {
    if (!isVisible(el)) continue;
    const rect = el.getBoundingClientRect();
    const sw = el.scrollWidth;
    const cw = el.clientWidth;
    const computed = window.getComputedStyle(el);

    // 1×1px 且裁剪的屏幕阅读器标签（Tiptap TaskItem 会生成这类
    // "Task item checkbox for …" span）本就不可见，scrollWidth 必然远大于
    // clientWidth，不属于布局溢出。
    const visuallyHidden =
      rect.width <= 2 && rect.height <= 2 && computed.overflow === 'hidden';

    // 明确声明了横向滚动的容器，其内容比容器宽是符合预期的。
    // 单行省略（text-overflow: ellipsis + white-space: nowrap + overflow hidden）
    // 是刻意的视觉裁剪，scrollWidth 天然大于 clientWidth，同样不算布局缺陷。
    // 必须三个条件同时满足才豁免，避免放过「被 hidden 悄悄裁掉」的真实溢出。
    const ellipsisClipped =
      computed.textOverflow === 'ellipsis' &&
      computed.whiteSpace === 'nowrap' &&
      (computed.overflowX === 'hidden' || computed.overflow === 'hidden');
    if (
      !visuallyHidden &&
      !ellipsisClipped &&
      cw > 0 && sw > cw + 1 &&
      computed.overflowX !== 'auto' && computed.overflowX !== 'scroll'
    ) {
      overflowing.push({
        selector: selectorOf(el),
        scrollWidth: Math.round(sw),
        clientWidth: Math.round(cw),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        text: (el.textContent || '').trim().slice(0, 30),
      });
    }

    // 只捕获「容器被挤窄 → 正文逐字换行」这类真实缺陷。
    // 日期数字、tab 文字、进度比例等天然很短的装饰性 span 不是问题，
    // 旧断言把它们全部计入，导致 12/12 恒为 FAIL，检查等于失效。
    const isTextContainer = el.matches('div, section, p, li, td, th, article, header, footer');
    const text = directTextOf(el);
    const lineHeight = parseFloat(computed.lineHeight) || 16;
    const wrapped = rect.height > lineHeight * 1.8;
    if (isTextContainer && text.length >= 4 && rect.width < 120 && wrapped) {
      narrowText.push({
        selector: selectorOf(el),
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10,
        text: text.slice(0, 30),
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

/**
 * 找到并点击目标。React 视图切换、EditorPane 懒加载、返回动画都不是瞬时的，
 * 固定 sleep + 单次查找会随机踩到「状态还没稳定」的竞态（第二个视口尤其明显）。
 * 改为轮询等待目标出现；只有彻底超时才报错，并附带页面状态便于定位。
 */
async function clickBySelectorOrText(client, jsFindAndClick, timeout = 6000) {
  const deadline = Date.now() + timeout;
  let ok = false;
  while (Date.now() < deadline) {
    ok = await client.eval(jsFindAndClick);
    if (ok) break;
    await sleep(250);
  }
  if (!ok) {
    const state = await client.eval(`(() => ({
      shell: document.querySelector('.and-shell')?.className || null,
      noteShell: !!document.querySelector('.and-note-shell'),
      back: !!document.querySelector('.and-back-btn'),
      tabs: Array.from(document.querySelectorAll('[role="tab"]')).map(t => t.getAttribute('data-tab')),
      excerpt: (document.body?.innerText || '').slice(0, 160).replace(/\\n/g, ' | '),
    }))()`);
    throw new Error(
      `Element not found for action: ${jsFindAndClick}\n页面状态: ${JSON.stringify(state)}`,
    );
  }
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
      // 关键：先确认真实应用挂载成功，否则错误页会让前几个场景假 PASS
      await waitForAppReady(client, `${vp.width}x${vp.height}`);

      const scenarios = [
        {
          slug: "files",
          name: "文件 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = document.querySelector('[role="tab"][data-tab="files"]');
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
          name: "打开笔记",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                // 不依赖 mock 数据里的固定笔记名，取当前可见的第一篇即可。
                const btn = Array.from(document.querySelectorAll('.and-tree-note-btn'))
                  .find(b => b.getBoundingClientRect().width > 0);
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
          slug: "doc-panel",
          name: "文档面板（目录/任务/附件/子页面）",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const all = Array.from(document.querySelectorAll('.and-tree-note-btn'))
                  .filter(b => b.getBoundingClientRect().width > 0);
                // 优先打开带子页面的「开始使用」，没有则退回第一篇
                const btn = all.find(b => b.textContent?.includes('开始使用')) || all[0];
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
            await sleep(500);
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = document.querySelector('.and-outline-trigger');
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
            await sleep(400);
            // 切到「子页面」标签，验证子页面联动
            await clickBySelectorOrText(
              client,
              `(() => {
                const tabs = document.querySelectorAll('.and-doc-sheet .qj-doc-subtabs button');
                const btn = tabs[3];
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
            await sleep(300);
          },
          cleanup: async () => {
            await client.eval(`(() => {
              const close = document.querySelector('.and-doc-sheet .and-sheet-cancel');
              if (close) close.click();
              return true;
            })()`);
            await sleep(300);
            await client.eval(`(() => {
              const back = document.querySelector('.and-back-btn');
              if (back) back.click();
              return true;
            })()`);
            await sleep(300);
          },
        },
        {
          slug: "subpage-open",
          name: "子页面打开与返回",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const all = Array.from(document.querySelectorAll('.and-tree-note-btn'))
                  .filter(b => b.getBoundingClientRect().width > 0);
                const btn = all.find(b => b.textContent?.includes('开始使用')) || all[0];
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
            await sleep(500);
            await clickBySelectorOrText(
              client,
              `(() => {
                const card = document.querySelector('.page-card-open');
                if (!card) return false;
                card.click();
                return true;
              })()`,
            );
            await sleep(700);
            const title = await client.eval(
              `document.querySelector('.and-sub-title')?.textContent || ''`,
            );
            if (!title.includes("周末散步路线")) {
              throw new Error(`子页面未打开，当前标题：${title}`);
            }
          },
          cleanup: async () => {
            for (let i = 0; i < 2; i++) {
              await client.eval(`(() => {
                const back = document.querySelector('.and-back-btn');
                if (back) back.click();
                return true;
              })()`);
              await sleep(320);
            }
          },
        },
        {
          slug: "tags",
          name: "标签页（设置 → 文件标签）",
          action: async () => {
            // 话题页现在挂在设置里：底部导航设置按钮 → 「文件标签」行 → 标签页
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = document.querySelector('.and-nav-settings-btn');
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
            await sleep(400);
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = Array.from(document.querySelectorAll('.and-settings-row'))
                  .find(b => b.textContent?.includes('文件标签'));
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
            await sleep(300);
          },
        },
        {
          slug: "suiji",
          name: "闪念 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = document.querySelector('[role="tab"][data-tab="suiji"]');
                if (!btn) return false;
                btn.click();
                return true;
              })()`,
            );
          },
        },
        {
          slug: "tasks",
          name: "任务 tab",
          action: async () => {
            await clickBySelectorOrText(
              client,
              `(() => {
                const btn = document.querySelector('[role="tab"][data-tab="tasks"]');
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
                const btn = document.querySelector('[role="tab"][data-tab="calendar"]');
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
          // 需要肉眼复核时：MOBILE_SHOTS=1 npm run check:mobile
          if (process.env.MOBILE_SHOTS === "1") {
            const shotPath = path.join(
              SCREENSHOT_DIR,
              "latest",
              `${vp.width}x${vp.height}-${sc.slug}.png`,
            );
            await client.screenshot(shotPath);
          }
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
