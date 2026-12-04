const SETTINGS_KEY = "qnote_clipper_settings";
const QUEUE_KEY = "qnote_clip_queue";

async function getSettings() {
  const res = await chrome.storage.local.get(SETTINGS_KEY);
  const s = res[SETTINGS_KEY] || {};
  return {
    port: Number(s.port) || 27123,
    token: (s.token || "").trim(),
    defaultFolder: (s.defaultFolder || "剪藏").trim() || "剪藏",
  };
}

async function getQueue() {
  const res = await chrome.storage.local.get(QUEUE_KEY);
  return Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
}

async function setQueue(items) {
  await chrome.storage.local.set({ [QUEUE_KEY]: items });
  await chrome.action.setBadgeText({
    text: items.length > 0 ? String(items.length) : "",
  });
  if (items.length > 0) {
    await chrome.action.setBadgeBackgroundColor({ color: "#f59e0b" });
  }
}

async function sendToQNote(payload) {
  const { port, token } = await getSettings();
  if (!token) {
    throw new Error("请先在插件中填写 QNote 配对密钥（Token）");
  }
  const resp = await fetch(`http://127.0.0.1:${port}/v1/clip`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${resp.status}`);
  }
  return data;
}

async function clipWithOfflineFallback(payload) {
  try {
    const res = await sendToQNote(payload);
    // 顺便冲刷离线队列
    void flushQueue();
    return { ok: true, queued: false, res };
  } catch (err) {
    const msg = String(err?.message || err);
    // 密钥错误不进离线队列，提示用户检查配置
    if (msg.includes("密钥")) {
      throw err;
    }
    const queue = await getQueue();
    queue.push({ ...payload, queuedAt: Date.now() });
    await setQueue(queue);
    return { ok: true, queued: true, error: msg };
  }
}

async function flushQueue() {
  const queue = await getQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };
  const remaining = [];
  let flushed = 0;
  for (let i = 0; i < queue.length; i++) {
    try {
      await sendToQNote(queue[i]);
      flushed++;
    } catch {
      remaining.push(...queue.slice(i));
      break;
    }
  }
  await setQueue(remaining);
  return { flushed, remaining: remaining.length };
}

function bytesToBase64(bytes) {
  const chunkSize = 8192;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function captureAndCropRegion(
  windowId,
  rect,
  dpr,
  viewportWidth,
  viewportHeight,
) {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId ?? undefined, {
    format: "png",
  });
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const bitmap = await createImageBitmap(blob);
  const scaleX = viewportWidth > 0 ? bitmap.width / viewportWidth : dpr || 1;
  const scaleY = viewportHeight > 0 ? bitmap.height / viewportHeight : dpr || 1;
  const sx = Math.max(0, Math.round(rect.x * scaleX));
  const sy = Math.max(0, Math.round(rect.y * scaleY));
  const sw = Math.min(
    bitmap.width - sx,
    Math.max(1, Math.round(rect.width * scaleX)),
  );
  const sh = Math.min(
    bitmap.height - sy,
    Math.max(1, Math.round(rect.height * scaleY)),
  );
  const canvas = new OffscreenCanvas(Math.max(1, sw), Math.max(1, sh));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  if (typeof bitmap.close === "function") bitmap.close();
  const outBlob = await canvas.convertToBlob({ type: "image/png" });
  const buf = await outBlob.arrayBuffer();
  return `data:image/png;base64,${bytesToBase64(new Uint8Array(buf))}`;
}

async function notifyTab(tabId, text, isError = false) {
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, {
      type: "QNOTE_SHOW_TOAST",
      text,
      isError,
    });
  } catch {
    /* 受限页面忽略提示 */
  }
}

async function ensureContentScript(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["extractor.js"],
    });
  } catch {
    /* 已注入或受限页面 */
  }
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "qnote-clip-selection",
      title: "剪藏选中内容到 QNote（剪藏）",
      contexts: ["selection"],
    });
    chrome.contextMenus.create({
      id: "qnote-clip-article",
      title: "剪藏整页到 QNote",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "qnote-clip-screenshot",
      title: "框选截图到 QNote",
      contexts: ["page"],
    });
    chrome.contextMenus.create({
      id: "qnote-clip-suiji",
      title: "记为 QNote 闪念",
      contexts: ["page"],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
  chrome.alarms.create("qnote-flush-queue", { periodInMinutes: 1 });
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "qnote-flush-queue") {
    void flushQueue();
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  const { defaultFolder } = await getSettings();
  await ensureContentScript(tab.id);

  try {
    if (info.menuItemId === "qnote-clip-article") {
      const resp = await chrome.tabs.sendMessage(tab.id, {
        type: "QNOTE_EXTRACT_ARTICLE",
      });
      if (resp?.ok && resp.data) {
        const res = await clipWithOfflineFallback({
          mode: "article",
          folder: defaultFolder,
          ...resp.data,
        });
        await notifyTab(
          tab.id,
          res.queued ? "QNote 未打开，已暂存离线队列" : "已剪藏整页到 QNote",
        );
      }
    } else if (info.menuItemId === "qnote-clip-selection") {
      const resp = await chrome.tabs
        .sendMessage(tab.id, {
          type: "QNOTE_EXTRACT_SELECTION",
        })
        .catch(() => null);
      const selectionData =
        resp?.ok && resp.data
          ? resp.data
          : info.selectionText?.trim()
            ? {
                title: tab.title || "网页摘录",
                url: tab.url || "",
                text: info.selectionText.trim(),
                markdown: info.selectionText.trim(),
              }
            : null;
      if (!selectionData) {
        await notifyTab(tab.id, "未检测到可剪藏的选中内容", true);
        return;
      }
      const res = await clipWithOfflineFallback({
        mode: "selection",
        folder: "剪藏",
        ...selectionData,
      });
      await notifyTab(
        tab.id,
        res.queued
          ? "QNote 未打开，已暂存离线队列"
          : "已将选中内容剪藏到 QNote（剪藏）",
      );
    } else if (info.menuItemId === "qnote-clip-suiji") {
      const res = await clipWithOfflineFallback({
        mode: "suiji",
        title: tab.title || "",
        url: tab.url || "",
        text: info.selectionText || "",
        tags: [],
      });
      await notifyTab(
        tab.id,
        res.queued ? "QNote 未打开，已暂存离线队列" : "已存入 QNote 闪念",
      );
    } else if (info.menuItemId === "qnote-clip-screenshot") {
      await chrome.tabs.sendMessage(tab.id, {
        type: "QNOTE_START_REGION_SCREENSHOT",
        meta: { folder: defaultFolder },
      });
    }
  } catch (err) {
    await notifyTab(tab.id, `剪藏失败：${err?.message || err}`, true);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "QNOTE_CLIP_PAYLOAD") {
    clipWithOfflineFallback(msg.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg?.type === "QNOTE_FLUSH_QUEUE") {
    flushQueue()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  if (msg?.type === "QNOTE_BEGIN_SCREENSHOT") {
    (async () => {
      if (!msg.tabId) throw new Error("缺少目标标签页");
      await ensureContentScript(msg.tabId);
      await chrome.tabs.sendMessage(msg.tabId, {
        type: "QNOTE_START_REGION_SCREENSHOT",
        meta: msg.meta || {},
      });
      return { ok: true };
    })()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg?.type === "QNOTE_FINISH_REGION_SCREENSHOT") {
    (async () => {
      const tabId = sender?.tab?.id;
      const windowId = sender?.tab?.windowId ?? msg.windowId;
      const dataB64 = await captureAndCropRegion(
        windowId,
        msg.rect,
        msg.dpr,
        msg.viewportWidth,
        msg.viewportHeight,
      );
      const { defaultFolder } = await getSettings();
      const targetFolder = msg.folder || defaultFolder || "剪藏";
      const res = await clipWithOfflineFallback({
        mode: "screenshot",
        folder: targetFolder,
        title: `${msg.title || "网页截图"} - 截图`,
        url: msg.url || "",
        tags: Array.isArray(msg.tags) ? msg.tags : [],
        note: msg.note || "",
        images: [{ key: "img-0", dataB64, mime: "image/png" }],
      });
      await notifyTab(
        tabId,
        res.queued
          ? "QNote 未打开，截图已暂存离线队列"
          : `已保存截图到 QNote（${targetFolder}）`,
      );
      return { ok: true, queued: res.queued };
    })()
      .catch(async (err) => {
        const errorMsg = String(err?.message || err);
        await notifyTab(sender?.tab?.id, `截图保存失败：${errorMsg}`, true);
        return { ok: false, error: errorMsg };
      })
      .then(sendResponse);
    return true;
  }
  if (msg?.type === "QNOTE_CROP_SCREENSHOT") {
    captureAndCropRegion(
      sender?.tab?.windowId,
      msg.rect,
      msg.dpr,
      msg.viewportWidth,
      msg.viewportHeight,
    )
      .then((dataB64) => sendResponse({ ok: true, dataB64 }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }
  return false;
});
