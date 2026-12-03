// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import {
  formatRecentToolbarActionLabel,
  isRecentToolbarActionAllowed,
  loadRecentToolbarAction,
  saveRecentToolbarAction,
  type RecentToolbarAction,
} from "./recentToolbarAction";

describe("recentToolbarAction", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("桌面端与移动端分别持久化最近使用动作（含具体颜色与线型）", () => {
    const desktopAction: RecentToolbarAction = {
      kind: "underline",
      color: "#C43B3B",
      style: "wavy",
      thickness: "normal",
    };
    const mobileAction: RecentToolbarAction = { kind: "strike" };

    saveRecentToolbarAction("desktop", desktopAction);
    saveRecentToolbarAction("mobile", mobileAction);

    expect(loadRecentToolbarAction("desktop")).toEqual(desktopAction);
    expect(loadRecentToolbarAction("mobile")).toEqual(mobileAction);
    expect(formatRecentToolbarActionLabel(desktopAction)).toBe("波浪下划线");
    expect(formatRecentToolbarActionLabel(mobileAction)).toBe(
      "删除线（中划线）",
    );
  });

  it("根据只读高亮模式与笔记格式正确过滤可用动作", () => {
    expect(
      isRecentToolbarActionAllowed(
        { kind: "strike" },
        { highlightOnly: true, isQNote: true, hasTapeSupport: true },
      ),
    ).toBe(false);
    expect(
      isRecentToolbarActionAllowed(
        { kind: "highlight", color: "#FFF2A8" },
        { highlightOnly: true, isQNote: true, hasTapeSupport: true },
      ),
    ).toBe(true);
    expect(
      isRecentToolbarActionAllowed(
        { kind: "strike" },
        { highlightOnly: false, isQNote: false, hasTapeSupport: false },
      ),
    ).toBe(true);
    expect(
      isRecentToolbarActionAllowed(
        { kind: "formula" },
        { highlightOnly: false, isQNote: false, hasTapeSupport: false },
      ),
    ).toBe(false);
  });
});
