import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EDITOR_FONT_PRESETS,
  loadEditorTypography,
  saveEditorTypography,
  syncTypographyForEditorStyle,
} from "./typography";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("编辑器推荐字体系统", () => {
  it("提供 12 套按推荐度排序的开源/精选字体（含霞鹜文楷）", () => {
    expect(EDITOR_FONT_PRESETS).toHaveLength(12);
    expect(EDITOR_FONT_PRESETS[0].id).toBe("modern");
    expect(EDITOR_FONT_PRESETS[1].id).toBe("lxgw");
    expect(EDITOR_FONT_PRESETS[1].name).toBe("霞鹜文楷");
    expect(EDITOR_FONT_PRESETS[1].fontFamily).toContain("LXGW WenKai");
    const ids = new Set(EDITOR_FONT_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(12);
  });

  it("支持保存并读取新字体预设", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    saveEditorTypography({ fontPreset: "lxgw", fontSize: 16, textColor: "" });
    expect(loadEditorTypography().fontPreset).toBe("lxgw");
    expect(loadEditorTypography().fontSize).toBe(16);
  });

  it("切换到「蓝图」风格不再静默清掉用户自定义的字体与字号", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    const custom = {
      fontPreset: "lxgw" as const,
      fontSize: 17,
      textColor: "#3F342A",
    };
    saveEditorTypography(custom);

    // 其他风格本来就不动用户设置
    syncTypographyForEditorStyle("compact");
    expect(loadEditorTypography()).toEqual(custom);

    // 「蓝图」也一样：用户手动调过就必须被尊重，不能被风格切换改掉
    syncTypographyForEditorStyle("handbook");
    expect(loadEditorTypography()).toEqual(custom);
  });

  it("用户从未自定义时，切到「蓝图」才套用该风格的默认字体", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
    });

    // 没有任何自定义记录 → 默认值
    syncTypographyForEditorStyle("handbook");
    expect(loadEditorTypography()).toEqual({
      fontPreset: "modern",
      fontSize: 15,
      textColor: "",
    });
  });
});
