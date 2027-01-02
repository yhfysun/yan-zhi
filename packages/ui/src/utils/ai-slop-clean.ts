// 去 AI 味文本清理（2027-01-02；依据 unslop 口径与 docs/UI文案规范.md）
// 只做确定性、可验证的模板句与固定后缀清理，不改写事实内容。
const CLICHE_LINES = [
  /^\s*(摘要如下|总结如下|综上所述|总而言之|希望对你有帮助|希望以上内容对你有所帮助|如有任何问题请随时告诉我|如果需要进一步帮助[，,]?请告诉我)[：:。！!]?\s*$/gm,
  /^\s*（?注[：:]?\s*以上内容为 AI 生成[，,]?仅供参考）?\s*$/gm,
];
const CLICHE_TAILS = [
  /[，,]?\s*(希望对你有帮助|希望以上内容对你有所帮助|如有任何问题请随时告诉我|如果需要进一步帮助[，,]?请告诉我)[。！!]?\s*$/,
  /[，,]?\s*(总而言之|综上所述)[，,]?\s*$/,
];
const FILLER_LEADS = [
  /^\s*(当然[，,]?\s*|没问题[，,]?\s*|好的[，,]?\s*|以下是[^\n]{0,12}[：:])\s*/,
];

export interface SlopCleanResult {
  text: string;
  removed: number;
}

export function cleanAiSlop(input: string): SlopCleanResult {
  let text = String(input || '');
  let removed = 0;
  const strip = (re: RegExp) => {
    const before = text;
    text = text.replace(re, '');
    if (text !== before) removed++;
  };
  for (const re of CLICHE_LINES) strip(re);
  for (const re of CLICHE_TAILS) strip(re);
  // 开头套话可能叠加（「好的，以下是方案：」），重复两轮剥离
  for (let pass = 0; pass < 2; pass++) for (const re of FILLER_LEADS) strip(re);
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  return { text, removed };
}
