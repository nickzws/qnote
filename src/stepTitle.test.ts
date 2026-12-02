import { describe, expect, it } from "vitest";
import {
  chineseStepNumber,
  defaultStepTitle,
  normalizeStepTitle,
} from "./stepTitle";

describe("stepTitle", () => {
  it("把数字转成中文序号", () => {
    expect(chineseStepNumber(1)).toBe("一");
    expect(chineseStepNumber(9)).toBe("九");
    expect(chineseStepNumber(10)).toBe("十");
    expect(chineseStepNumber(11)).toBe("十一");
    expect(chineseStepNumber(20)).toBe("二十");
    expect(chineseStepNumber(24)).toBe("二十四");
  });

  it("生成默认标题", () => {
    expect(defaultStepTitle(0)).toBe("步骤一");
    expect(defaultStepTitle(2)).toBe("步骤三");
    expect(defaultStepTitle(11)).toBe("步骤十二");
  });

  it("历史默认名归一，自定义标题原样保留", () => {
    expect(normalizeStepTitle("", 0)).toBe("步骤一");
    expect(normalizeStepTitle("   ", 4)).toBe("步骤五");
    expect(normalizeStepTitle("第一步", 1)).toBe("步骤二");
    expect(normalizeStepTitle("第二步", 0)).toBe("步骤一");
    expect(normalizeStepTitle("步骤 3", 2)).toBe("步骤三");
    expect(normalizeStepTitle("步骤4", 3)).toBe("步骤四");
    expect(normalizeStepTitle("先看文档结构", 0)).toBe("先看文档结构");
    expect(normalizeStepTitle("步骤三：整理结论", 0)).toBe("步骤三：整理结论");
  });
});
