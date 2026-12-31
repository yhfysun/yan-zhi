// 后台子智能体回传「总量预算」（2026-12-31，Agent 工程底盘优化 P1-3）。
//
// 问题：单条后台回传已有 capToolResult（48K cap + 落盘外溢），但**多条并发**
// 没有总量上限 —— N 个子代理各回传 48K，叠加仍能把主上下文顶穿、触发压缩、
// 把任务前文挤掉（对齐 Anthropic "sub-agent 只回传精炼摘要"的口径）。
//
// 做法：按任务（LlmTask 对象，WeakMap 记账不阻止 GC）维护已内联回传的累计字符数。
// 预算内照常内联；**超预算**的回传全文落盘到会话 intermediate 目录，
// 上下文只留「占位行 + 首尾节选 + 落盘路径」（模型需要时 file_read 按路径读取）。
//
// 边界：
//   - 只管后台投递路径（deliverSubAgentResult）；同步 call_agent 的结果走工具结果
//     通道，仍由 capToolResult 单条负责，不在此重复计账；
//   - 落盘失败 → 回退原有 capToolResult 行为（信息不丢，只是没省到）；
//   - 纯判定逻辑（decideDeliveryOverBudget）独立导出，可单测。
import { spillOversizedToolOutput } from './tool-output-spill.js';

/**
 * 每个任务的回传总量预算（字符）。96K ≈ 48K token：
 * 允许约两条满额回传内联，第三条起走落盘 —— 与 capToolResult 的 48K 同量纲，
 * 不至于把正常一两个子代理的完整结论截断。
 */
export const BACKGROUND_DELIVERY_TOTAL_CAP_CHARS = 96 * 1024;

/** 超预算内联时的首/尾节选长度（占位行本体另计） */
export const BG_INLINE_HEAD_CHARS = 2 * 1024;
export const BG_INLINE_TAIL_CHARS = 800;
/** 超预算内联的预估体量（记账用；真实值由占位+节选决定，量级一致即可） */
export const BG_INLINE_ESTIMATE_CHARS = BG_INLINE_HEAD_CHARS + BG_INLINE_TAIL_CHARS + 256;

/** 纯判定：used + len 是否还在预算内。独立导出便于单测（不碰 WeakMap/fs）。 */
export function decideDeliveryOverBudget(
  usedChars: number,
  textLen: number,
  cap: number = BACKGROUND_DELIVERY_TOTAL_CAP_CHARS,
): { allowed: boolean } {
  return { allowed: usedChars + textLen <= cap };
}

/** 超预算时的内联文本：占位行 + 首尾节选（独立导出便于单测）。 */
export function backgroundDeliveryOverBudgetText(
  text: string,
  spillPath: string | undefined,
): string {
  const pathNote = spillPath
    ? `全文 ${text.length} 字符保存在 ${spillPath}；需要完整内容请用 file_read 读取该路径（支持 offset/limit 分段）`
    : `全文 ${text.length} 字符（落盘不可用，此处为首尾节选）`;
  const head = text.slice(0, BG_INLINE_HEAD_CHARS);
  const tail = text.length > BG_INLINE_HEAD_CHARS + BG_INLINE_TAIL_CHARS
    ? text.slice(-BG_INLINE_TAIL_CHARS)
    : '';
  return `[后台回传超出本任务回传总量预算，已落盘省上下文：${pathNote}]…\n\n${head}\n\n…[中段省略]…\n\n${tail}`;
}

// ── 按任务记账（WeakMap：任务对象结束自动回收，无需手动清理） ────────────────
const deliveryUsedChars = new WeakMap<object, number>();

/** 测试钩子：清空某任务记账（生产路径无需调用） */
export function resetBackgroundDeliveryQuotaForTest(task: object): void {
  deliveryUsedChars.delete(task);
}

export interface DeliveryQuotaResult {
  /** true = 预算内，可按原文内联；false = 超预算，调用方应落盘后用占位行 */
  allowed: boolean;
  /** 超预算时的占位行（已含首尾节选；落盘失败时 path 为 undefined 仍有节选） */
  overBudgetText?: string;
}

/**
 * 领取回传预算。`task` 只要求是可作 WeakMap 键的对象（LlmTask 满足）。
 * 预算内：记账 `used += len` 并放行。超预算：只按内联预估体量记账
 * （不按全文记 —— 全文已落盘，不占上下文），并返回占位行。
 */
export function takeBackgroundDeliveryQuota(
  task: object,
  deliveredText: string,
  opts?: {
    cap?: number;
    /** 注入落盘函数（默认 spillOversizedToolOutput；测试可注入假实现） */
    spill?: typeof spillOversizedToolOutput;
  },
): DeliveryQuotaResult {
  const cap = opts?.cap ?? BACKGROUND_DELIVERY_TOTAL_CAP_CHARS;
  const used = deliveryUsedChars.get(task) ?? 0;
  const len = deliveredText.length;
  if (decideDeliveryOverBudget(used, len, cap).allowed) {
    deliveryUsedChars.set(task, used + len);
    return { allowed: true };
  }
  // 超预算：全文落盘（失败回退节选），记账只记内联预估
  let spillPath: string | undefined;
  try {
    const convId = (task as { conversationId?: string }).conversationId || '';
    if (convId) {
      const sp = (opts?.spill ?? spillOversizedToolOutput)({
        conversationId: convId, toolName: 'background_subagent', text: deliveredText,
      });
      if (sp.spilled) spillPath = sp.path;
    }
  } catch { /* 落盘异常走无路径占位 */ }
  deliveryUsedChars.set(task, used + BG_INLINE_ESTIMATE_CHARS);
  return { allowed: false, overBudgetText: backgroundDeliveryOverBudgetText(deliveredText, spillPath) };
}
