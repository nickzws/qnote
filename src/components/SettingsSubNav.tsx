import { useEffect, useState } from "react";

export type SettingsSubItem = { id: string; label: string };

const SCROLLER_SELECTOR = ".qj-settings-content";
const ANCHOR_SELECTOR = "[data-settings-sub]";
/** sticky 子导航高度 + 一点呼吸感，定位时不让目标区块被遮挡 */
const STICKY_OFFSET = 56;

/**
 * 设置详情页的二级锚点条：选中一级菜单后，在 hero 下方出现一排粘性标签。
 * 点击平滑滚动到对应区块，滚动时高亮当前所在区块。
 * 所有区块仍在同一页连续展示，不割裂上下文，只提供快速定位。
 */
export function SettingsSubNav({ items }: { items: SettingsSubItem[] }) {
  const [active, setActive] = useState<string>(items[0]?.id ?? "");

  useEffect(() => {
    const scroller = document.querySelector<HTMLElement>(SCROLLER_SELECTOR);
    if (!scroller) return;
    // 切换一级菜单时回到顶部，让第一个二级项处于激活态
    scroller.scrollTo({ top: 0 });
    setActive(items[0]?.id ?? "");

    const anchors = () =>
      Array.from(scroller.querySelectorAll<HTMLElement>(ANCHOR_SELECTOR));
    const update = () => {
      const scrollerRect = scroller.getBoundingClientRect();
      const threshold = scroller.scrollTop + STICKY_OFFSET;
      let current = items[0]?.id ?? "";
      for (const el of anchors()) {
        const top =
          el.getBoundingClientRect().top -
          scrollerRect.top +
          scroller.scrollTop;
        if (top <= threshold) current = el.dataset.settingsSub ?? current;
        else break;
      }
      setActive((prev) => (prev === current ? prev : current));
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [items]);

  const jump = (id: string) => {
    const scroller = document.querySelector<HTMLElement>(SCROLLER_SELECTOR);
    const target = scroller?.querySelector<HTMLElement>(
      `[data-settings-sub="${id}"]`,
    );
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="qj-settings-subnav" role="tablist">
      {items.map((item) => {
        const isActive = active === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={
              "qj-settings-subnav-item" + (isActive ? " active" : "")
            }
            onClick={() => jump(item.id)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
