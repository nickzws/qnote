const CN_DIGITS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/** 1 → 一，11 → 十一，24 → 二十四 */
export function chineseStepNumber(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return CN_DIGITS[0];
  if (n <= 10) return CN_DIGITS[n - 1];
  if (n < 20) return `十${CN_DIGITS[n - 11]}`;
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return `${CN_DIGITS[tens - 1]}十${ones ? CN_DIGITS[ones - 1] : ""}`;
  }
  return String(n);
}

/** 步骤默认名：步骤一、步骤二…… */
export function defaultStepTitle(index: number): string {
  return `步骤${chineseStepNumber(index + 1)}`;
}

/**
 * 统一历史遗留的默认名——「第一步」「步骤 3」和空标题，一律归一成
 * 「步骤三」。用户自己写过的标题（不在上述模式内）原样保留。
 */
export function normalizeStepTitle(raw: string, index: number): string {
  const text = (raw || "").trim();
  const fallback = defaultStepTitle(index);
  if (!text) return fallback;
  if (/^第[一二三四五六七八九十百零]+步$/.test(text)) return fallback;
  if (/^步骤\s*\d+$/.test(text)) return fallback;
  return text;
}
