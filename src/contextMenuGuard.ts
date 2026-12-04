/**
 * 全应用右键行为统一在这里收口：
 *
 * 1. 不再弹出 WebView 自带的系统右键菜单（在 macOS 上常常是英文，
 *    且带有「服务 / 查词 / 重新载入」等与笔记无关的项目）。
 * 2. 在正文或输入框里右键，展示应用自己的中文菜单：复制 / 剪切 / 粘贴 / 全选。
 * 3. 右键点击按钮、标签、卡片等界面控件时，清理右键误产生的文本选区，
 *    不激活、不高亮按钮文字；配合 style.css 里的 user-select 规则彻底防误选。
 * 4. 业务右键菜单（文件树、标签页、表格、内容块等）仍由各自的
 *    onContextMenu 渲染，本模块只 preventDefault，不 stopPropagation。
 */

const TEXT_EDITABLE_SELECTOR =
  "input, textarea, [contenteditable='true'], [contenteditable=''], .ProseMirror";

// 注意：不把 <a> 算进来——正文里的超链接文字要能被选中、复制、右键查词
const UI_CONTROL_SELECTOR =
  "button, select, label, [role='button'], [role='menuitem'], [role='tab'], [role='radio'], [role='checkbox'], [data-no-text-menu]";

/** 这些元素自己实现了业务右键菜单，不再叠加文本菜单 */
const CUSTOM_MENU_SELECTOR = [
  ".qj-tab-item",
  ".tree-folder-btn",
  ".tree-note-btn",
  ".qj-suiji-filter-pill-wrap",
  ".qj-block-handle",
  ".qj-folder-context-menu",
  ".qj-context-menu",
  ".qj-table-menu",
  ".qj-table-submenu",
  ".qj-color-panel",
  ".qj-app-context-menu",
  "table",
  "[data-memory-tape]",
  "[data-qj-context-menu='custom']",
].join(", ");

type EditableHost = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

type SavedState = {
  editable: EditableHost;
  range: Range | null;
  inputRange: { start: number; end: number } | null;
  hasSelection: boolean;
  canEdit: boolean;
  linkHref: string | null;
};

type ActionId = "copy" | "cut" | "paste" | "selectAll" | "copyLink";

const ICONS: Record<ActionId, string> = {
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  cut: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M8.1 7.7 20 19M8.1 16.3 20 5"/>',
  paste: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 4V3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1M9 10h6M9 14h6"/>',
  selectAll:
    '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/>',
  copyLink:
    '<path d="M10 13a5 5 0 0 0 7.1 0l2-2A5 5 0 0 0 12 4l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.1 0l-2 2A5 5 0 0 0 12 20l1.2-1.2"/>',
};

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(
    (navigator as Navigator & { platform?: string }).platform ||
      navigator.userAgent ||
      "",
  );
const MOD = IS_MAC ? "⌘" : "Ctrl+";
const SHORTCUTS: Record<ActionId, string> = {
  copy: `${MOD}C`,
  cut: `${MOD}X`,
  paste: `${MOD}V`,
  selectAll: `${MOD}A`,
  copyLink: "",
};
const LABELS: Record<ActionId, string> = {
  copy: "复制",
  cut: "剪切",
  paste: "粘贴",
  selectAll: "全选",
  copyLink: "复制链接地址",
};

export type ExtraContextAction = {
  id: string;
  label: string;
  disabled?: boolean;
  iconSvg?: string;
  onSelect?: () => void;
  children?: ExtraContextAction[];
};

const extraActionsByHost = new WeakMap<
  HTMLElement,
  () => ExtraContextAction[]
>();

/** 允许编辑器实例为自身的 .ProseMirror 容器挂载自定义右键操作（如合并块 / 拆开块） */
export function registerEditorContextActions(
  host: HTMLElement,
  provider: () => ExtraContextAction[],
): () => void {
  extraActionsByHost.set(host, provider);
  return () => {
    if (extraActionsByHost.get(host) === provider) {
      extraActionsByHost.delete(host);
    }
  };
}

let installed = false;
let menuEl: HTMLDivElement | null = null;
let toastEl: HTMLDivElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let saved: SavedState | null = null;

function nodeElement(node: Node | null): Element | null {
  if (!node) return null;
  return node instanceof Element ? node : node.parentElement;
}

function isTextInput(el: Element): el is HTMLInputElement | HTMLTextAreaElement {
  if (el instanceof HTMLTextAreaElement) return true;
  if (!(el instanceof HTMLInputElement)) return false;
  return ![
    "button",
    "checkbox",
    "color",
    "file",
    "image",
    "radio",
    "range",
    "reset",
    "submit",
  ].includes(el.type.toLowerCase());
}

function editableHost(target: Element | null): EditableHost | null {
  const host = target?.closest(TEXT_EDITABLE_SELECTOR);
  if (!(host instanceof HTMLElement)) return null;
  if (host instanceof HTMLInputElement && !isTextInput(host)) return null;
  // contentEditable={false} 的 NodeView（代码块工具条等）不是文本编辑区；
  // 只读模式下的 ProseMirror 根节点例外，仍要允许复制与全选。
  if (
    host.getAttribute("contenteditable") === "false" &&
    !host.classList.contains("ProseMirror")
  )
    return null;
  return host;
}

function canEdit(host: EditableHost | null): boolean {
  if (!host) return false;
  if (host instanceof HTMLInputElement || host instanceof HTMLTextAreaElement) {
    return !host.disabled && !host.readOnly;
  }
  if (host.getAttribute("contenteditable") === "false") return false;
  return host.isContentEditable || host.classList.contains("ProseMirror");
}

/** 右键点界面控件时，清掉这次手势造成的误选；正文里的正常选区要保留给复制/剪切 */
function clearAccidentalSelection(target: Element | null, host: EditableHost | null) {
  if (typeof window.getSelection !== "function") return;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
  const start = nodeElement(selection.anchorNode);
  const end = nodeElement(selection.focusNode);
  const inControl =
    (!!start && !!start.closest(UI_CONTROL_SELECTOR)) ||
    (!!end && !!end.closest(UI_CONTROL_SELECTOR));
  const inEditableText =
    !!host &&
    !!start &&
    host.contains(start) &&
    !start.closest(UI_CONTROL_SELECTOR);
  if (inControl || (!inEditableText && !host && !!target?.closest(UI_CONTROL_SELECTOR))) {
    selection.removeAllRanges();
  }
}

function captureSelection(host: EditableHost): SavedState {
  let range: Range | null = null;
  let inputRange: { start: number; end: number } | null = null;
  let hasSelection = false;
  if (isTextInput(host)) {
    const start = host.selectionStart ?? host.value.length;
    const end = host.selectionEnd ?? start;
    inputRange = { start, end };
    hasSelection = end > start;
  } else {
    const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
    if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
      const candidate = selection.getRangeAt(0);
      const anchor = nodeElement(candidate.startContainer);
      if (anchor && host.contains(anchor)) {
        range = candidate.cloneRange();
        hasSelection = true;
      }
    }
  }
  return {
    editable: host,
    range,
    inputRange,
    hasSelection,
    canEdit: canEdit(host),
    linkHref: null,
  };
}

function restoreSelection(state: SavedState) {
  const { editable: host } = state;
  try {
    host.focus({ preventScroll: true });
  } catch {
    /* jsdom 等环境可能不支持 focus options */
  }
  if (isTextInput(host) && state.inputRange) {
    host.setSelectionRange(state.inputRange.start, state.inputRange.end);
  } else if (state.range && typeof window.getSelection === "function") {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(state.range);
  }
}

function selectedText(state: SavedState): string {
  if (isTextInput(state.editable) && state.inputRange) {
    return state.editable.value.slice(state.inputRange.start, state.inputRange.end);
  }
  return state.range?.toString() ?? "";
}

function exec(command: string, value?: string): boolean {
  if (typeof document.execCommand !== "function") return false;
  try {
    return document.execCommand(command, false, value);
  } catch {
    return false;
  }
}

/** React 受控输入框必须用原型上的原生 setter 赋值，否则 onChange 不会触发 */
function setNativeValue(host: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    host instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(host, value);
  else host.value = value;
  host.dispatchEvent(new Event("input", { bubbles: true }));
}

function insertText(state: SavedState, text: string) {
  const host = state.editable;
  if (isTextInput(host)) {
    const start = host.selectionStart ?? host.value.length;
    const end = host.selectionEnd ?? start;
    setNativeValue(host, host.value.slice(0, start) + text + host.value.slice(end));
    host.setSelectionRange(start + text.length, start + text.length);
    return;
  }
  if (exec("insertText", text)) return;
  const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
  const range = selection?.rangeCount ? selection.getRangeAt(0) : state.range;
  if (!range) return;
  range.deleteContents();
  range.insertNode(document.createTextNode(text));
  range.collapse(false);
}

function toast(message: string) {
  if (typeof document === "undefined") return;
  if (!toastEl) {
    toastEl = document.createElement("div");
    toastEl.className = "qj-app-toast";
    toastEl.setAttribute("role", "status");
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = message;
  toastEl.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl?.classList.remove("is-visible"), 2400);
}

async function runAction(id: ActionId) {
  const state = saved;
  hideMenu();
  if (!state) return;
  restoreSelection(state);
  switch (id) {
    case "copy": {
      const text = selectedText(state);
      if (!exec("copy") && text && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          toast("复制失败，请使用键盘快捷键");
        }
      }
      break;
    }
    case "cut": {
      if (!state.canEdit || !state.hasSelection) break;
      const text = selectedText(state);
      if (!exec("cut") && text && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          insertText(state, "");
        } catch {
          toast("剪切失败，请使用键盘快捷键");
        }
      }
      break;
    }
    case "paste": {
      if (!state.canEdit) break;
      let text = "";
      let html = "";
      if (
        !isTextInput(state.editable) &&
        typeof navigator.clipboard?.read === "function"
      ) {
        try {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            if (!html && item.types.includes("text/html")) {
              html = await (await item.getType("text/html")).text();
            }
            if (!text && item.types.includes("text/plain")) {
              text = await (await item.getType("text/plain")).text();
            }
          }
        } catch {
          /* 部分 WebView 拒绝 read() 时回退 readText() */
        }
      }
      if (!text) {
        try {
          text = (await navigator.clipboard?.readText()) ?? "";
        } catch {
          text = "";
        }
      }
      if (!isTextInput(state.editable) && (text || html) && typeof DataTransfer !== "undefined") {
        try {
          const dt = new DataTransfer();
          if (text) dt.setData("text/plain", text);
          if (html) dt.setData("text/html", html);
          const pasteEvent = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          // 让 ProseMirror 的 handlePaste（handleSmartMarkdownPaste）优先接管转换
          if (!state.editable.dispatchEvent(pasteEvent)) {
            break;
          }
        } catch {
          /* 部分测试环境不支持带 clipboardData 构造 ClipboardEvent */
        }
      }
      if (text) {
        insertText(state, text);
      } else if (!exec("paste")) {
        toast(`请按 ${SHORTCUTS.paste} 粘贴`);
      }
      break;
    }
    case "selectAll": {
      if (isTextInput(state.editable)) state.editable.select();
      else exec("selectAll");
      break;
    }
    case "copyLink": {
      if (!state.linkHref) break;
      try {
        await navigator.clipboard.writeText(state.linkHref);
        toast("链接地址已复制");
      } catch {
        toast("复制失败，请选中链接后手动复制");
      }
      break;
    }
  }
}

function hideMenu() {
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
  }
  saved = null;
}

function showMenu(x: number, y: number, state: SavedState) {
  hideMenu();
  saved = state;
  const menu = document.createElement("div");
  menu.className = "qj-app-context-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "编辑操作菜单");
  menuEl = menu;

  const actions: { id: ActionId; disabled: boolean }[] = [
    { id: "copy", disabled: !state.hasSelection },
    { id: "cut", disabled: !state.hasSelection || !state.canEdit },
    { id: "paste", disabled: !state.canEdit },
    { id: "selectAll", disabled: false },
  ];
  if (state.linkHref) actions.push({ id: "copyLink", disabled: false });
  for (const [index, action] of actions.entries()) {
    if (index === 2 || action.id === "copyLink") {
      const separator = document.createElement("div");
      separator.className = "qj-app-menu-sep";
      separator.setAttribute("role", "separator");
      menu.appendChild(separator);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "menuitem");
    button.dataset.action = action.id;
    button.disabled = action.disabled;
    button.innerHTML =
      `<span class="qj-app-menu-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[action.id]}</svg></span>` +
      `<span class="qj-app-menu-label">${LABELS[action.id]}</span>` +
      `<span class="qj-app-menu-shortcut" aria-hidden="true">${SHORTCUTS[action.id]}</span>`;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void runAction(action.id);
    });
    menu.appendChild(button);
  }

  // 挂载编辑器注册的块级自定义右键操作（如 现代风格合并块 / 拆开块）
  const extraProvider = extraActionsByHost.get(state.editable);
  const extraActions = extraProvider ? extraProvider() : [];
  if (extraActions.length > 0) {
    const separator = document.createElement("div");
    separator.className = "qj-app-menu-sep";
    separator.setAttribute("role", "separator");
    menu.appendChild(separator);

    for (const item of extraActions) {
      if (item.children && item.children.length > 0) {
        const wrap = document.createElement("div");
        wrap.className = "qj-app-menu-sub-wrap";
        const trigger = document.createElement("button");
        trigger.type = "button";
        trigger.setAttribute("role", "menuitem");
        trigger.setAttribute("aria-haspopup", "menu");
        trigger.dataset.action = item.id;
        trigger.disabled = Boolean(item.disabled);
        trigger.innerHTML =
          `<span class="qj-app-menu-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${item.iconSvg || ""}</svg></span>` +
          `<span class="qj-app-menu-label">${item.label}</span>` +
          `<span class="qj-app-menu-shortcut" aria-hidden="true">›</span>`;

        const sub = document.createElement("div");
        sub.className = "qj-app-menu-sub";
        sub.setAttribute("role", "menu");
        for (const child of item.children) {
          const childBtn = document.createElement("button");
          childBtn.type = "button";
          childBtn.setAttribute("role", "menuitem");
          childBtn.dataset.action = child.id;
          childBtn.disabled = Boolean(child.disabled);
          childBtn.innerHTML =
            `<span class="qj-app-menu-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${child.iconSvg || ""}</svg></span>` +
            `<span class="qj-app-menu-label">${child.label}</span>`;
          childBtn.addEventListener("click", (event) => {
            event.preventDefault();
            hideMenu();
            child.onSelect?.();
          });
          sub.appendChild(childBtn);
        }

        const positionSub = () => {
          sub.style.top = "-6px";
          sub.style.left = "calc(100% + 4px)";
          sub.style.right = "auto";
          const rect = sub.getBoundingClientRect();
          const pad = 10;
          if (rect.right > (window.innerWidth || 1024) - pad) {
            sub.style.left = "auto";
            sub.style.right = "calc(100% + 4px)";
          }
          if (rect.bottom > (window.innerHeight || 768) - pad) {
            const overflow = rect.bottom - ((window.innerHeight || 768) - pad);
            const shift = Math.min(overflow, Math.max(0, rect.top - pad));
            sub.style.top = `${-6 - shift}px`;
          }
          sub.style.maxHeight = `${Math.max(160, (window.innerHeight || 768) - pad * 2)}px`;
          sub.style.overflowY = "auto";
        };
        wrap.addEventListener("mouseenter", () => {
          wrap.classList.add("is-open");
          positionSub();
        });
        wrap.addEventListener("mouseleave", () => {
          wrap.classList.remove("is-open");
        });
        trigger.addEventListener("click", (event) => {
          event.preventDefault();
          const open = wrap.classList.toggle("is-open");
          if (open) positionSub();
        });

        wrap.appendChild(trigger);
        wrap.appendChild(sub);
        menu.appendChild(wrap);
        continue;
      }
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.dataset.action = item.id;
      button.disabled = Boolean(item.disabled);
      button.innerHTML =
        `<span class="qj-app-menu-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${item.iconSvg || ""}</svg></span>` +
        `<span class="qj-app-menu-label">${item.label}</span>` +
        `<span class="qj-app-menu-shortcut" aria-hidden="true"></span>`;
      button.addEventListener("click", (event) => {
        event.preventDefault();
        hideMenu();
        item.onSelect?.();
      });
      menu.appendChild(button);
    }
  }

  // 右键菜单里的按钮不参与业务菜单的关闭判定
  menu.addEventListener("pointerdown", (event) => event.stopPropagation());
  document.body.appendChild(menu);
  const width = menu.offsetWidth || 188;
  const height = menu.offsetHeight || 156;
  const maxX = Math.max(8, (window.innerWidth || 1024) - width - 8);
  const maxY = Math.max(8, (window.innerHeight || 768) - height - 8);
  menu.style.left = `${Math.max(8, Math.min(x, maxX))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, maxY))}px`;
}

function onContextMenu(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null;
  const businessMenu = target?.closest(CUSTOM_MENU_SELECTOR) ?? null;
  const control = target?.closest(UI_CONTROL_SELECTOR) ?? null;
  const host = editableHost(target);

  // 界面控件（含编辑器内部的 NodeView 按钮）不弹任何菜单
  const controlInEditor = !!control && !!host && host.contains(control);
  if (businessMenu || (control && (controlInEditor || !host))) {
    clearAccidentalSelection(target, host);
    hideMenu();
    event.preventDefault();
    return;
  }

  if (host) {
    const state = captureSelection(host);
    const link = target?.closest("a[href]");
    state.linkHref = link?.getAttribute("href") || null;
    event.preventDefault();
    showMenu(event.clientX, event.clientY, state);
    return;
  }

  clearAccidentalSelection(target, null);
  hideMenu();
  event.preventDefault();
}

function onMouseDown(event: MouseEvent) {
  if (event.button !== 2) return;
  const target = event.target instanceof Element ? event.target : null;
  const host = editableHost(target);
  if (!host || !host.classList.contains("ProseMirror")) return;
  if (typeof window.getSelection !== "function") return;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
  const anchor = nodeElement(selection.anchorNode);
  if (anchor && host.contains(anchor)) {
    // 保留已有选区：阻止 macOS WKWebView 在右键按下瞬间把多块选区塌缩成光标
    event.preventDefault();
  }
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 2 && !menuEl) return;
  if (menuEl && event.target instanceof Node && menuEl.contains(event.target)) return;
  // 右键按下时先把上一次菜单收掉；业务菜单由各自的 window.mousedown 处理
  hideMenu();
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === "Escape" && menuEl) {
    hideMenu();
    event.preventDefault();
  }
}

function dismiss() {
  hideMenu();
}

/** 只安装一次，兼容 React.StrictMode 与测试环境的重复挂载 */
export function installContextMenuGuard(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("mousedown", onMouseDown, true);
  document.addEventListener("contextmenu", onContextMenu, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("resize", dismiss);
  window.addEventListener("blur", dismiss);
  window.addEventListener("scroll", dismiss, true);
}
