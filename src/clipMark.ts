import { Mark, mergeAttributes } from "@tiptap/core";

/**
 * 剪摘模式中划线标记（类似报纸剪摘效果）：
 * 在左侧原文保留温和的中划线与淡琥珀纸感底色，表示该片段已采集到右侧新笔记。
 */
export const ClipMark = Mark.create({
  name: "clipMark",

  inclusive: false,

  addAttributes() {
    return {
      clipped: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-qj-clip") === "true",
        renderHTML: () => ({ "data-qj-clip": "true" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-qj-clip="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, { class: "qj-clipped-text" }),
      0,
    ];
  },
});
