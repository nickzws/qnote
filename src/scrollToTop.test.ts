// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { scrollElementToTop } from "./scrollToTop";

describe("scrollElementToTop", () => {
  it("将目标标题滚动到滚动容器顶部（保留顶部间距）", () => {
    const container = document.createElement("div");
    container.className = "paper-workspace";
    container.style.overflowY = "auto";
    container.scrollTop = 120;
    const scrollTo = vi.fn();
    container.scrollTo = scrollTo;
    container.getBoundingClientRect = () =>
      ({ top: 52, left: 0, right: 800, bottom: 852, width: 800, height: 800 }) as DOMRect;

    const heading = document.createElement("h2");
    heading.textContent = "二级目录";
    heading.getBoundingClientRect = () =>
      ({ top: 452, left: 0, right: 800, bottom: 484, width: 800, height: 32 }) as DOMRect;

    container.appendChild(heading);
    document.body.appendChild(container);

    scrollElementToTop(heading, 16);

    // 120 + (452 - 52) - 16 = 504
    expect(scrollTo).toHaveBeenCalledWith({ top: 504, behavior: "smooth" });
    container.remove();
  });

  it("没有滚动容器时回退到 block: 'start' 顶部对齐", () => {
    const heading = document.createElement("h2");
    const scrollIntoView = vi.fn();
    heading.scrollIntoView = scrollIntoView;
    document.body.appendChild(heading);

    scrollElementToTop(heading, 16);

    expect(scrollIntoView).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
    heading.remove();
  });
});
