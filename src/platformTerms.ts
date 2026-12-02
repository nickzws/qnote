/**
 * 平台相关文案：同一个动作在不同系统里的叫法不一样。
 *
 * - macOS 走系统废纸篓，恢复入口是「访达」；
 * - Windows / Linux 上是直接删除，不存在废纸篓，文件管理器叫「资源管理器」/「文件管理器」；
 * - Android 走 SAF，没有桌面文件管理器概念。
 *
 * 默认值先按 UA 判断，桌面端启动后由 Rust 的 `platform` 命令覆盖，
 * 这样 jsdom（单测）与真实浏览器都能拿到合理结果。
 */

export type PlatformKind = "macos" | "windows" | "linux" | "android";

function detectFromUserAgent(): PlatformKind {
  if (typeof navigator === "undefined") return "macos";
  const probe = `${navigator.userAgent ?? ""} ${navigator.platform ?? ""}`;
  if (/android/i.test(probe)) return "android";
  if (/windows|win32|win64/i.test(probe)) return "windows";
  if (/linux/i.test(probe)) return "linux";
  return "macos";
}

let current: PlatformKind = detectFromUserAgent();

export function setPlatformKind(platform: string): void {
  if (
    platform === "macos" ||
    platform === "windows" ||
    platform === "linux" ||
    platform === "android"
  ) {
    current = platform;
  }
}

export function platformKind(): PlatformKind {
  return current;
}

export type TrashCopy = {
  /** 菜单项 / 确认按钮上的动作名 */
  menu: string;
  /** 确认弹窗标题 */
  title: string;
  /** 弹窗正文里的去向描述，接在「将」后面 */
  destination: string;
  /** 恢复提示，接在去向描述后面 */
  recovery: string;
  /** 用于「……后，xxx 将被移除」这类句式 */
  afterVerb: string;
  /** 执行中的按钮文案 */
  busy: string;
};

const macOSCopy: TrashCopy = {
  menu: "移入废纸篓",
  title: "移入废纸篓？",
  destination: "移入 Mac 废纸篓",
  recovery: "可在访达中恢复",
  afterVerb: "移入废纸篓后",
  busy: "正在移动…",
};

const directDeleteCopy: TrashCopy = {
  menu: "删除",
  title: "删除？",
  destination: "被直接删除（不进入回收站）",
  recovery: "删除后无法恢复",
  afterVerb: "删除后",
  busy: "正在删除…",
};

export function trashCopy(): TrashCopy {
  return current === "macos" ? macOSCopy : directDeleteCopy;
}

/** 系统文件管理器的中文叫法：Windows 上没有「访达」。 */
export function fileManagerName(): string {
  if (current === "windows") return "资源管理器";
  if (current === "linux") return "文件管理器";
  return "访达";
}
