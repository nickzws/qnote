import { afterEach, describe, expect, it } from "vitest";
import { fileManagerName, setPlatformKind, trashCopy } from "./platformTerms";

/** 每个用例结束后回到 macOS，避免污染同进程里的其他用例。 */
afterEach(() => setPlatformKind("macos"));

describe("平台文案", () => {
  it("macOS 走废纸篓，并在访达里恢复", () => {
    setPlatformKind("macos");
    expect(trashCopy().menu).toBe("移入废纸篓");
    expect(trashCopy().destination).toBe("移入 Mac 废纸篓");
    expect(trashCopy().recovery).toBe("可在访达中恢复");
    expect(fileManagerName()).toBe("访达");
  });

  it("Windows 直接删除，不出现废纸篓和访达", () => {
    setPlatformKind("windows");
    const copy = trashCopy();
    expect(copy.menu).toBe("删除");
    expect(copy.title).toBe("删除？");
    expect(copy.busy).toBe("正在删除…");
    for (const value of Object.values(copy)) {
      expect(value).not.toContain("废纸篓");
      expect(value).not.toContain("访达");
    }
    expect(fileManagerName()).toBe("资源管理器");
  });

  it("Linux 说文件管理器，同样直接删除", () => {
    setPlatformKind("linux");
    expect(trashCopy().menu).toBe("删除");
    expect(fileManagerName()).toBe("文件管理器");
  });

  it("忽略无法识别的平台名", () => {
    setPlatformKind("windows");
    setPlatformKind("plan9");
    expect(trashCopy().menu).toBe("删除");
  });
});
