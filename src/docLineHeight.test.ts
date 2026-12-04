// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOC_LINE_HEIGHT_KEY,
  applyDocLineHeight,
  docLineHeightRatio,
  loadDocLineHeight,
  normalizeDocLineHeight,
  saveDocLineHeight,
  subscribeDocLineHeight,
} from "./docLineHeight";

function installStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-qj-line-height");
  document.documentElement.style.removeProperty("--qj-doc-line-height");
});

describe("正文行距", () => {
  it("缺省与非法值一律回落到标准", () => {
    installStorage();
    expect(loadDocLineHeight()).toBe("normal");
    expect(normalizeDocLineHeight("tight")).toBe("tight");
    expect(normalizeDocLineHeight("relaxed")).toBe("relaxed");
    expect(normalizeDocLineHeight("loose")).toBe("loose");
    expect(normalizeDocLineHeight("随便什么")).toBe("normal");
    expect(normalizeDocLineHeight(undefined)).toBe("normal");
  });

  it("四档行距都有可预期的倍率", () => {
    expect(docLineHeightRatio("tight")).toBe(1.5);
    expect(docLineHeightRatio("normal")).toBe(1.65);
    expect(docLineHeightRatio("relaxed")).toBe(1.8);
    expect(docLineHeightRatio("loose")).toBe(2);
  });

  it("保存后持久化并广播，订阅者能收到新值", () => {
    const store = installStorage();
    const seen: string[] = [];
    const unsubscribe = subscribeDocLineHeight((v) => seen.push(v));
    try {
      saveDocLineHeight("relaxed");
      expect(store.get(DOC_LINE_HEIGHT_KEY)).toBe("relaxed");
      expect(loadDocLineHeight()).toBe("relaxed");
      expect(seen).toEqual(["relaxed"]);
    } finally {
      unsubscribe();
    }
    // 取消订阅后不再收到
    saveDocLineHeight("loose");
    expect(seen).toEqual(["relaxed"]);
  });

  it("「标准」不接管行距，其余档位才写入 CSS 变量", () => {
    installStorage();
    applyDocLineHeight("normal");
    expect(
      document.documentElement.getAttribute("data-qj-line-height"),
    ).toBeNull();
    expect(
      document.documentElement.style.getPropertyValue("--qj-doc-line-height"),
    ).toBe("");

    applyDocLineHeight("loose");
    expect(
      document.documentElement.getAttribute("data-qj-line-height"),
    ).toBe("custom");
    expect(
      document.documentElement.style.getPropertyValue("--qj-doc-line-height"),
    ).toBe("2");

    // 切回标准要把接管标记撤掉，否则会一直盖住各排版风格自己的行距
    applyDocLineHeight("normal");
    expect(
      document.documentElement.getAttribute("data-qj-line-height"),
    ).toBeNull();
  });
});
