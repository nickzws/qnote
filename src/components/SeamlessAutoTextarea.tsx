import {
  useLayoutEffect,
  useRef,
  type TextareaHTMLAttributes,
} from "react";

type Props = TextareaHTMLAttributes<HTMLTextAreaElement>;

/**
 * 原地无感编辑自动撑高文本框：
 * 视觉完全复用展示态排版（无蓝框、无滚动条、无拖拽角），
 * 随内容与容器宽度变化实时贴合高度，避免任何闪烁或跳动。
 */
export function SeamlessAutoTextarea({ value, onChange, ...rest }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const syncHeight = () => {
      el.style.height = "0px";
      el.style.height = `${Math.max(el.scrollHeight, 24)}px`;
    };
    syncHeight();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={onChange}
      {...rest}
    />
  );
}
