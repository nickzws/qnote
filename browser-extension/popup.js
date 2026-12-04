const SETTINGS_KEY = "qnote_clipper_settings";
const QUEUE_KEY = "qnote_clip_queue";

const statusDot = document.getElementById("statusDot");
const statusText = document.getElementById("statusText");
const cfgBox = document.getElementById("cfgBox");
const toggleCfgBtn = document.getElementById("toggleCfgBtn");
const portInput = document.getElementById("portInput");
const tokenInput = document.getElementById("tokenInput");
const saveCfgBtn = document.getElementById("saveCfgBtn");
const folderSelect = document.getElementById("folderSelect");
const tagsInput = document.getElementById("tagsInput");
const noteInput = document.getElementById("noteInput");
const queueBar = document.getElementById("queueBar");
const queueText = document.getElementById("queueText");
const flushQueueBtn = document.getElementById("flushQueueBtn");
const feedback = document.getElementById("feedback");

function showFeedback(text, isErr = false) {
  feedback.textContent = text;
  feedback.className = isErr ? "feedback err" : "feedback";
}

function parseTags(raw) {
  return raw
    .split(/[\s,，]+/)
    .map((t) => t.trim().replace(/^#+/, ""))
    .filter(Boolean);
}

async function loadSettings() {
  const res = await chrome.storage.local.get(SETTINGS_KEY);
  const s = res[SETTINGS_KEY] || {};
  return {
    port: Number(s.port) || 27123,
    token: (s.token || "").trim(),
    defaultFolder: (s.defaultFolder || "剪藏").trim() || "剪藏",
  };
}

async function refreshQueueBar() {
  const res = await chrome.storage.local.get(QUEUE_KEY);
  const q = Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
  if (q.length > 0) {
    queueBar.classList.remove("hidden");
    queueText.textContent = `离线队列待同步：${q.length} 条`;
  } else {
    queueBar.classList.add("hidden");
  }
}

async function checkConnection() {
  const { port, token, defaultFolder } = await loadSettings();
  portInput.value = String(port);
  tokenInput.value = token;

  if (!token) {
    statusDot.className = "dot err";
    statusText.textContent = "请先填写 QNote 配对密钥";
    cfgBox.classList.remove("hidden");
    return false;
  }

  try {
    const pingResp = await fetch(`http://127.0.0.1:${port}/v1/ping`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const ping = await pingResp.json();
    if (!pingResp.ok || !ping.ok) {
      throw new Error(ping.error || "连接失败");
    }
    statusDot.className = "dot ok";
    statusText.textContent = `已连接 QNote · ${ping.rootName || "QNote"}`;

    const fResp = await fetch(`http://127.0.0.1:${port}/v1/folders`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const fData = await fResp.json();
    if (fResp.ok && Array.isArray(fData.folders)) {
      const set = new Set(["剪藏", ...fData.folders]);
      folderSelect.innerHTML = "";
      for (const f of set) {
        const opt = document.createElement("option");
        opt.value = f;
        opt.textContent = f === "剪藏" ? "剪藏（默认）" : f;
        if (f === defaultFolder) opt.selected = true;
        folderSelect.appendChild(opt);
      }
    }
    return true;
  } catch (err) {
    statusDot.className = "dot err";
    statusText.textContent = "未连接 QNote（将自动离线暂存）";
    return false;
  }
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function runClip(payload) {
  showFeedback("正在处理并保存…");
  const resp = await chrome.runtime.sendMessage({
    type: "QNOTE_CLIP_PAYLOAD",
    payload,
  });
  await refreshQueueBar();
  if (!resp?.ok) {
    showFeedback(resp?.error || "保存失败", true);
    return;
  }
  if (resp.queued) {
    showFeedback("QNote 未打开，已暂存离线队列，打开后自动同步");
  } else {
    showFeedback(
      payload.mode === "suiji"
        ? "已存入今日闪念 ✓"
        : `已保存到 ${resp.res?.path || "剪藏"} ✓`,
    );
  }
}

toggleCfgBtn.addEventListener("click", () => {
  cfgBox.classList.toggle("hidden");
});

saveCfgBtn.addEventListener("click", async () => {
  const port = Number(portInput.value) || 27123;
  const token = tokenInput.value.trim();
  await chrome.storage.local.set({
    [SETTINGS_KEY]: {
      port,
      token,
      defaultFolder: folderSelect.value || "剪藏",
    },
  });
  const ok = await checkConnection();
  showFeedback(ok ? "配对成功 ✓" : "尚未连上 QNote，请检查端口与密钥", !ok);
});

folderSelect.addEventListener("change", async () => {
  const s = await loadSettings();
  await chrome.storage.local.set({
    [SETTINGS_KEY]: { ...s, defaultFolder: folderSelect.value || "剪藏" },
  });
});

flushQueueBtn.addEventListener("click", async () => {
  showFeedback("正在同步离线队列…");
  const res = await chrome.runtime.sendMessage({ type: "QNOTE_FLUSH_QUEUE" });
  await refreshQueueBar();
  showFeedback(`已同步 ${res?.flushed || 0} 条，剩余 ${res?.remaining || 0} 条`);
});

document.getElementById("clipArticleBtn").addEventListener("click", async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["extractor.js"],
  });
  const res = await chrome.tabs.sendMessage(tab.id, {
    type: "QNOTE_EXTRACT_ARTICLE",
  });
  if (!res?.ok || !res.data) {
    showFeedback("当前页面不支持正文抽取", true);
    return;
  }
  await runClip({
    mode: "article",
    folder: folderSelect.value || "剪藏",
    tags: parseTags(tagsInput.value),
    ...res.data,
  });
});

document
  .getElementById("clipSelectionBtn")
  .addEventListener("click", async () => {
    const tab = await getActiveTab();
    if (!tab?.id) return;
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["extractor.js"],
    });
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: "QNOTE_EXTRACT_SELECTION",
    });
    if (!res?.ok || !res.data) {
      showFeedback("请先在网页中划选一段内容", true);
      return;
    }
    await runClip({
      mode: "selection",
      folder: folderSelect.value || "剪藏",
      tags: parseTags(tagsInput.value),
      ...res.data,
    });
  });

document.getElementById("clipShotBtn").addEventListener("click", async () => {
  const tab = await getActiveTab();
  if (!tab?.id) return;
  const res = await chrome.runtime.sendMessage({
    type: "QNOTE_BEGIN_SCREENSHOT",
    tabId: tab.id,
    windowId: tab.windowId,
    meta: {
      folder: folderSelect.value || "剪藏",
      tags: parseTags(tagsInput.value),
      note: noteInput.value.trim(),
    },
  });
  if (!res?.ok) {
    showFeedback(res?.error || "当前页面不支持框选截图", true);
    return;
  }
  window.close();
});

document.getElementById("clipSuijiBtn").addEventListener("click", async () => {
  const tab = await getActiveTab();
  await runClip({
    mode: "suiji",
    title: tab?.title || "",
    url: tab?.url || "",
    text: noteInput.value.trim(),
    tags: parseTags(tagsInput.value),
  });
});

void checkConnection();
void refreshQueueBar();
