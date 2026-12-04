(() => {
  if (window.__qnoteClipperInjected) return;
  window.__qnoteClipperInjected = true;

  const NOISE_SELECTORS = [
    "script",
    "style",
    "noscript",
    "iframe",
    "svg",
    "nav",
    "header",
    "footer",
    "aside",
    "button",
    "form",
    "input",
    "select",
    "textarea",
    "dialog",
    "[hidden]",
    "[aria-hidden='true']",
    "[role='dialog']",
    "[role='alertdialog']",
    "[role='search']",
    ".sr-only",
    ".visually-hidden",
    ".sidebar",
    ".nav",
    ".menu",
    ".advertisement",
    ".ad",
    ".ads",
    ".comments",
    "#comments",
    ".recommend",
    ".related-posts",
    ".search-results",
    ".book-search-results",
    "#search-results",
    ".has-results",
    ".no-results",
    ".search-results-title",
    "#reward",
    ".reward",
    ".reward-box",
    ".reward-container",
    ".entry-reward",
    "#QR",
    ".donate",
    ".donate-box",
    ".gitbook-plugin-donate",
    ".post-donate",
    ".share",
    ".social-share",
    ".post-share",
    ".navigation",
    ".page-nav",
    ".prev-next"
  ];
  const NOISE_SELECTOR = NOISE_SELECTORS.join(",");

  function matchesNoise(el) {
    try {
      return el.matches(NOISE_SELECTOR);
    } catch {
      return false;
    }
  }

  function resolveLazySrc(img) {
    const candidates = [
      img.getAttribute("data-src"),
      img.getAttribute("data-original"),
      img.getAttribute("data-actualsrc"),
      img.getAttribute("data-lazy-src"),
      img.currentSrc,
      img.getAttribute("src")
    ];
    for (const raw of candidates) {
      if (!raw) continue;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.startsWith("data:image/gif;base64,R0lGOD")) continue;
      try {
        return new URL(trimmed, location.href).href;
      } catch {
        continue;
      }
    }
    return "";
  }

  function isElementHidden(el) {
    if (!el || el.hidden || matchesNoise(el)) return true;
    const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (!style) return false;
    if (style.display === "none") return true;
    if (style.visibility === "hidden" || style.visibility === "collapse") return true;
    return false;
  }

  function findArticleRoot() {
    const preferred = [
      "#js_content", // 微信公众号
      ".Post-RichTextContainer", // 知乎专栏
      ".RichText", // 知乎回答
      ".markdown-section", // GitBook
      ".vp-doc", // VitePress
      ".theme-default-content", // VuePress
      ".markdown-body",
      "article",
      "main",
      "[role='main']",
      ".post-content",
      ".article-content",
      ".entry-content"
    ];
    for (const sel of preferred) {
      const el = document.querySelector(sel);
      if (
        el &&
        !isElementHidden(el) &&
        (el.innerText || el.textContent || "").trim().length > 120
      ) {
        return el;
      }
    }
    // 启发式密度评分（类 Readability）
    let bestEl = document.body;
    let bestScore = 0;
    const candidates = document.querySelectorAll("div, section, main, article");
    for (const el of candidates) {
      if (isElementHidden(el)) continue;
      const text = (el.innerText || el.textContent || "").trim();
      if (text.length < 180) continue;
      const pCount = el.querySelectorAll("p, h2, h3, pre, li").length;
      const linkTextLen = Array.from(el.querySelectorAll("a"))
        .map((a) => (a.innerText || a.textContent || "").length)
        .reduce((a, b) => a + b, 0);
      const density = text.length - linkTextLen * 0.8 + pCount * 40;
      if (density > bestScore) {
        bestScore = density;
        bestEl = el;
      }
    }
    return bestEl || document.body;
  }

  async function fetchImageAsB64(url) {
    if (!url) return null;
    if (url.startsWith("data:image/")) {
      const semi = url.indexOf(";");
      const mime = semi > 5 ? url.slice(5, semi) : "image/png";
      return { dataB64: url, mime };
    }
    try {
      const resp = await fetch(url, { credentials: "include" });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (!blob.type.startsWith("image/") || blob.size > 12 * 1024 * 1024) {
        return null;
      }
      const dataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : "");
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
      });
      if (!dataUrl) return null;
      return { dataB64: dataUrl, mime: blob.type };
    } catch {
      return null;
    }
  }

  function extractInlineNodes(el, pendingImages) {
    const out = [];
    const walk = (node, marks) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.nodeValue || "";
        if (!txt) return;
        const item = { type: "text", text: txt };
        if (marks.length > 0) item.marks = marks;
        out.push(item);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      if (tag === "br") {
        out.push({ type: "hardBreak" });
        return;
      }
      if (tag === "img") {
        const url = resolveLazySrc(node);
        if (url) {
          const key = `img-${pendingImages.length}`;
          pendingImages.push({ key, url });
          // 图片单独成块在外部处理，这里跳过或留空
        }
        return;
      }
      let nextMarks = marks;
      if (tag === "strong" || tag === "b") {
        nextMarks = [...marks, { type: "bold" }];
      } else if (tag === "em" || tag === "i") {
        nextMarks = [...marks, { type: "italic" }];
      } else if (tag === "code") {
        nextMarks = [...marks, { type: "code" }];
      } else if (tag === "s" || tag === "del") {
        nextMarks = [...marks, { type: "strike" }];
      } else if (tag === "a") {
        const href = node.getAttribute("href");
        if (href && !href.startsWith("javascript:")) {
          try {
            const abs = new URL(href, location.href).href;
            nextMarks = [...marks, { type: "link", attrs: { href: abs } }];
          } catch {
            /* ignore */
          }
        }
      }
      for (const child of node.childNodes) {
        walk(child, nextMarks);
      }
    };
    walk(el, []);
    return out;
  }

  function domToTipTapBlocks(rootNode, pendingImages) {
    const blocks = [];

    const pushParagraphFromInline = (el) => {
      const imgs = el.querySelectorAll("img");
      const inlines = extractInlineNodes(el, pendingImages);
      const hasText = inlines.some((n) => n.type === "text" && n.text.trim());
      if (hasText) {
        blocks.push({ type: "paragraph", content: inlines });
      }
      for (const img of imgs) {
        const url = resolveLazySrc(img);
        if (url) {
          const key = `img-${pendingImages.length}`;
          pendingImages.push({ key, url });
          blocks.push({ type: "image", attrs: { imageKey: key, src: url } });
        }
      }
    };

    const walkBlock = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = (node.nodeValue || "").trim();
        if (txt) {
          blocks.push({
            type: "paragraph",
            content: [{ type: "text", text: txt }],
          });
        }
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      if (
        tag === "script" ||
        tag === "style" ||
        tag === "noscript" ||
        tag === "svg"
      ) {
        return;
      }
      if (/^h[1-6]$/.test(tag)) {
        const level = Math.min(4, Math.max(1, Number(tag[1])));
        const inlines = extractInlineNodes(node, pendingImages);
        if (inlines.some((n) => n.type === "text" && n.text.trim())) {
          blocks.push({ type: "heading", attrs: { level }, content: inlines });
        }
        return;
      }
      if (tag === "p") {
        pushParagraphFromInline(node);
        return;
      }
      if (tag === "img") {
        const url = resolveLazySrc(node);
        if (url) {
          const key = `img-${pendingImages.length}`;
          pendingImages.push({ key, url });
          blocks.push({ type: "image", attrs: { imageKey: key, src: url } });
        }
        return;
      }
      if (tag === "pre") {
        const codeEl = node.querySelector("code");
        const text = (codeEl ? codeEl.innerText : node.innerText) || "";
        if (text.trim()) {
          blocks.push({
            type: "codeBlock",
            content: [{ type: "text", text }],
          });
        }
        return;
      }
      if (tag === "blockquote") {
        const innerBlocks = [];
        const text = (node.innerText || "").trim();
        if (text) {
          for (const line of text.split(/\n+/)) {
            if (line.trim()) {
              innerBlocks.push({
                type: "paragraph",
                content: [{ type: "text", text: line.trim() }],
              });
            }
          }
          if (innerBlocks.length > 0) {
            blocks.push({ type: "blockquote", content: innerBlocks });
          }
        }
        return;
      }
      if (tag === "ul" || tag === "ol") {
        const listType = tag === "ol" ? "orderedList" : "bulletList";
        const items = [];
        for (const li of node.children) {
          if (li.tagName.toLowerCase() !== "li") continue;
          const inlines = extractInlineNodes(li, pendingImages);
          if (inlines.some((n) => n.type === "text" && n.text.trim())) {
            items.push({
              type: "listItem",
              content: [{ type: "paragraph", content: inlines }],
            });
          }
        }
        if (items.length > 0) {
          blocks.push({ type: listType, content: items });
        }
        return;
      }
      if (tag === "hr") {
        blocks.push({ type: "horizontalRule" });
        return;
      }
      for (const child of node.childNodes) {
        walkBlock(child);
      }
    };

    walkBlock(rootNode);
    return blocks;
  }

  async function resolveImagesPayload(pendingImages) {
    const unique = new Map();
    for (const item of pendingImages) {
      if (!unique.has(item.key)) unique.set(item.key, item);
    }
    const entries = Array.from(unique.values()).slice(0, 40);
    const results = await Promise.all(
      entries.map(async (item) => {
        const fetched = await fetchImageAsB64(item.url);
        return {
          key: item.key,
          url: item.url,
          dataB64: fetched?.dataB64 || "",
          mime: fetched?.mime || "",
        };
      }),
    );
    return results;
  }

  function cloneCleanSubtree(rootEl) {
    const walk = (node, parentVisHidden) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (parentVisHidden) return null;
        return document.createTextNode(node.nodeValue || "");
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return null;
      const el = node;
      if (el !== rootEl && (el.hidden || matchesNoise(el))) {
        return null;
      }
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style) {
        if (style.display === "none") return null;
        if (style.opacity === "0" && style.pointerEvents === "none") return null;
      }
      const visHidden = Boolean(
        style && (style.visibility === "hidden" || style.visibility === "collapse"),
      );
      const tag = el.tagName.toLowerCase();
      if (tag === "img") {
        if (visHidden) return null;
        const imgClone = el.cloneNode(false);
        const realSrc = resolveLazySrc(el);
        if (realSrc) imgClone.setAttribute("src", realSrc);
        return imgClone;
      }
      const cloned = el.cloneNode(false);
      for (const child of el.childNodes) {
        const childClone = walk(child, visHidden);
        if (childClone) cloned.appendChild(childClone);
      }
      if (visHidden && cloned.childNodes.length === 0) {
        return null;
      }
      return cloned;
    };
    return walk(rootEl, false) || document.createElement("div");
  }

  async function extractFullArticle() {
    const root = findArticleRoot();
    const clone = cloneCleanSubtree(root);

    const pendingImages = [];
    const blocks = domToTipTapBlocks(clone, pendingImages);
    const images = await resolveImagesPayload(pendingImages);
    const h1 =
      clone.querySelector("h1")?.textContent?.trim() ||
      document.querySelector("h1")?.innerText?.trim();
    const title = h1 || document.title || "网页剪藏";
    return {
      title,
      url: location.href,
      blocks,
      images,
      text: (clone.innerText || clone.textContent || "").trim(),
    };
  }

  async function extractSelection() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      return null;
    }
    const range = sel.getRangeAt(0);
    const wrap = document.createElement("div");
    wrap.appendChild(range.cloneContents());
    const pendingImages = [];
    const blocks = domToTipTapBlocks(wrap, pendingImages);
    const images = await resolveImagesPayload(pendingImages);
    const text = sel.toString().trim();
    if (blocks.length === 0 && !text && images.length === 0) return null;
    return {
      title: `${document.title || "网页"} - 选区剪藏`,
      url: location.href,
      blocks,
      images,
      text,
    };
  }

  function showPageToast(text, isError = false) {
    const existing = document.getElementById("__qnote_clipper_toast__");
    if (existing) existing.remove();
    const toast = document.createElement("div");
    toast.id = "__qnote_clipper_toast__";
    toast.textContent = text;
    toast.style.cssText = [
      "position:fixed",
      "top:18px",
      "right:18px",
      "z-index:2147483647",
      "max-width:340px",
      "padding:10px 14px",
      "border-radius:10px",
      `background:${isError ? "rgba(185,28,28,0.95)" : "rgba(15,23,42,0.92)"}`,
      "color:#fff",
      "font-size:13px",
      "font-weight:500",
      "line-height:1.4",
      "font-family:system-ui,-apple-system,sans-serif",
      "box-shadow:0 10px 25px rgba(0,0,0,0.22)",
      "pointer-events:none",
      "transition:opacity 0.2s ease",
    ].join(";");
    document.documentElement.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 220);
    }, 2600);
  }

  function startRegionScreenshot(meta = {}) {
    if (document.getElementById("__qnote_clipper_overlay__")) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const overlay = document.createElement("div");
      overlay.id = "__qnote_clipper_overlay__";
      overlay.style.cssText =
        "position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.22);cursor:crosshair;user-select:none;";
      const hint = document.createElement("div");
      hint.textContent = "拖动框选截图区域 · Esc 取消";
      hint.style.cssText =
        "position:fixed;top:16px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:999px;background:rgba(15,23,42,0.85);color:#fff;font-size:12px;font-family:system-ui,sans-serif;pointer-events:none;";
      const box = document.createElement("div");
      box.style.cssText =
        "position:fixed;border:2px solid #3b82f6;background:rgba(59,130,246,0.12);border-radius:4px;display:none;pointer-events:none;";
      overlay.appendChild(hint);
      overlay.appendChild(box);
      document.documentElement.appendChild(overlay);

      let startX = 0;
      let startY = 0;
      let dragging = false;

      const cleanup = () => {
        overlay.remove();
        window.removeEventListener("keydown", onKeyDown);
      };

      const onKeyDown = (e) => {
        if (e.key === "Escape") {
          cleanup();
          resolve(null);
        }
      };
      window.addEventListener("keydown", onKeyDown);

      overlay.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        box.style.display = "block";
        box.style.left = `${startX}px`;
        box.style.top = `${startY}px`;
        box.style.width = "0px";
        box.style.height = "0px";
      });

      overlay.addEventListener("mousemove", (e) => {
        if (!dragging) return;
        const x = Math.min(startX, e.clientX);
        const y = Math.min(startY, e.clientY);
        const w = Math.abs(e.clientX - startX);
        const h = Math.abs(e.clientY - startY);
        box.style.left = `${x}px`;
        box.style.top = `${y}px`;
        box.style.width = `${w}px`;
        box.style.height = `${h}px`;
      });

      overlay.addEventListener("mouseup", (e) => {
        if (!dragging) return;
        dragging = false;
        const x = Math.min(startX, e.clientX);
        const y = Math.min(startY, e.clientY);
        const width = Math.abs(e.clientX - startX);
        const height = Math.abs(e.clientY - startY);
        cleanup();
        if (width < 12 || height < 12) {
          resolve(null);
          return;
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setTimeout(async () => {
              try {
                const resp = await chrome.runtime.sendMessage({
                  type: "QNOTE_FINISH_REGION_SCREENSHOT",
                  rect: { x, y, width, height },
                  dpr: window.devicePixelRatio || 1,
                  viewportWidth: window.innerWidth,
                  viewportHeight: window.innerHeight,
                  title: document.title || "网页截图",
                  url: location.href,
                  folder: meta.folder || "剪藏",
                  tags: Array.isArray(meta.tags) ? meta.tags : [],
                  note: meta.note || "",
                });
                resolve(resp || null);
              } catch (err) {
                showPageToast(`截图保存失败：${err?.message || err}`, true);
                resolve(null);
              }
            }, 40);
          });
        });
      });
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "QNOTE_EXTRACT_ARTICLE") {
      extractFullArticle()
        .then((data) => sendResponse({ ok: true, data }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (msg?.type === "QNOTE_EXTRACT_SELECTION") {
      extractSelection()
        .then((data) => sendResponse({ ok: true, data }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (msg?.type === "QNOTE_START_REGION_SCREENSHOT") {
      void startRegionScreenshot(msg.meta || {});
      sendResponse({ ok: true });
      return false;
    }
    if (msg?.type === "QNOTE_SHOW_TOAST") {
      showPageToast(String(msg.text || ""), Boolean(msg.isError));
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });
})();
