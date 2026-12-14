/**
 * 有效上下文策略 —— 「标称窗口 ≠ 可用窗口」的**唯一定义处**（2026-10-02）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ★★★ 为什么必须有这个模块
 *
 * 用户原话：「好像最优的上下文就是 258K 啊，如果超出了是不是应该有优化策略？现在虽然很多大模型
 *   号称支持 1M 但是上下文过多后效果就不好了」。
 *
 * **这个判断是对的，且有 2025–2026 年的系统性证据**：
 *
 * ① **Context Rot（Chroma，2026）**：测了 18 个前沿模型（含标称 1M 窗口的），
 *    **无一例外**都随长度退化；单靠"长度"就掉 **7.9%**（连干扰内容都去掉也一样）；
 *    相关信息落在 20 篇文档的**第 5–15 位**（中段）时掉 **30+ 个百分点**。
 *    ⇒ 他们的生产建议：**按标称窗口的 25–30% 设定预算**。
 *
 * ② **RULER（NVIDIA，COLM 2024）**：17 个长上下文模型 × 13 类任务，
 *    需要多跳推理/聚合时，**有效上下文普遍只有标称的 50–65%**。
 *
 * ③ **Lost in the Middle（Liu et al.）**：U 形曲线 —— 开头与结尾召回好，中段最差（掉 30%+）。
 *    这个形状**不随窗口变大而消失**（注意力是序列长度的二次方，token 越多关系越被稀释）。
 *
 * ④ **社区实测甜点区（2026）**：GPT-4.1（标称 1M+）≈ **256K**、Llama 4 long（1M–10M）≈ **256K**、
 *    Gemini 2.5 Pro（2M）≈ 500K。**LongCodeBench 更直接：多数模型的编程能力在 256K 之后已经崩了。**
 *    ⇒ 用户说的「258K」正是这一档 —— 对编程/长任务，**256K 就是大窗口模型的实际天花板**。
 *
 * ⑤ **Aider 作者 Aider/Paul Gauthier 的经验值更低**：25–30K 之后模型就开始"犯迷糊"。
 *    ⇒ 说明"能塞多少"与"该塞多少"相差一个数量级。
 *
 * ---
 * ## 本模块的结论（工程化的表述）
 *
 * ```
 * 标称窗口（模型 API 上限）        ← 只用来看"怎么算安全"，从不当作目标
 *   × 25%                          ← 有效占比上限（Chroma 的生产建议；RULER 的 50–65% 是更乐观口径，
 *                                     这里取更保守的 25%，且对 1M 模型正好落在 ~256K，与社区甜点区一致）
 *   = 有效可用预算
 *   − 输出预留（4K~16K）
 *   = 实际装载历史的上限
 * ```
 *
 * ★ 为什么用**比例**而不是硬编码 256K：比例能自动适配小窗口模型（32K 模型不该也按 256K 估），
 *   且对 1M 窗口恰好收敛到用户的直觉值 —— 一个公式同时解释两种情况。
 * ★ 但小窗口别被压得太狠：比例会算出 32K×25% = 8K（太紧），故设 16K 下限兜底。
 * ═══════════════════════════════════════════════════════════════════════════
 */

/**
 * 有效上下文占比上限：**实际可用 = 标称窗口 × 该系数**。
 *
 * ★ 取值依据见文件头：Chroma 生产建议 25–30% 的保守端；RULER 的 50–65% 是乐观端，
 *   而"取更保守值"的代价只是多几次压缩（且压缩现在已落库、成本很低），
 *   取乐观值的代价是模型在中段丢事实且**没有任何错误信号** —— 误判成本不对称。
 */
export const EFFECTIVE_CONTEXT_RATIO = 0.25;

/**
 * 有效预算的绝对下限：小窗口模型（32K）按 25% 只有 8K，太紧 → 抬到 16K。
 * ★ 只对 `标称窗口 × 比例 < 16K` 的情况生效；大窗口模型不受影响。
 */
export const EFFECTIVE_CONTEXT_FLOOR = 16384;

/**
 * 单会话消息条数上限（token 预算之外的**第二道**闸门）。
 *
 * ★ 为什么需要：token 数不是唯一退化维度。实测经验（Manus 生产数据）—— 一个复杂任务平均
 *   **50 次工具调用**，而"中间那些调用"恰好落在 U 形曲线的谷底（开头有 primacy bias、
 *   结尾有 recency bias，中段两头不靠）。即使每条都很短，条数一多中段照样失效。
 *   ⇒ 长任务里"很多条短消息"和"少数条长消息"是**两种不同的病**，要两道闸门分别治。
 */
export const MAX_SESSION_MESSAGES = 400;

/**
 * ═══ 任务预算闸（2026-10-07，P1-9）—— **已于 2026-10-18 退役** ═══
 *
 * 原 P1-9 在这里定义过任务级「token 总预算 + 墙钟预算」（TASK_TOKEN_BUDGET 100 万 /
 * TASK_WALL_CLOCK_BUDGET_MS 15 分钟），触达后跳出循环走「结账 → 自评 → 接力」收尾。
 * 其间修过两轮大坑（等待抵扣 wait-credit、预算基线 budgetBaselineAt 每批重置），
 * 但用户实测后明确反馈：「**不要程序自动停，这样效果不好，就费用提醒就好了**」——
 * 自动停会把做到一半的工作现场丢掉，用户宁可多花 token。
 *
 * ★ 2026-10-18 起，任务级"停"语义只剩：
 *   ① 模型自然完成（无工具调用）；
 *   ② 单批步数上限 → 结账 → 自评 → **接力**（有 autoContinueHardCap 30 批 + 停滞闸兜底）；
 *   ③ 空转断路器 / 循环闸门（防的是**失控循环**，不是正常干活）；
 *   ④ 费用提醒（cost-notice，默认只提醒不停）；
 *   ⑤ 费用硬停 hardStopCny（用户自填 > 0 才启用，D4 唯一例外）；
 *   ⑥ server 侧 TASK_TOTAL_WALL_CLOCK_HARD_CAP_MS（4h 总时长硬顶，防后端假死）+ 2h 回收看门狗。
 *
 * ⇒ 原常量（TASK_TOKEN_BUDGET / TASK_WALL_CLOCK_BUDGET_MS / resolveTaskBudgets /
 *   checkTaskBudgetHit）与 wait-credit 三件套（TASK_WAIT_CREDIT_* / resolveWaitCredit /
 *   addWaitCredit）随闸门一并删除 —— 唯一消费方没了，留壳只会造成"看似还有闸"的假象。
 */

/**
 * 计算**有效可用预算**（token）：`标称窗口 × 比例`，带小窗口下限。
 *
 * ★ 调用方必须传入**已解析过的**窗口（服务端走 `resolveContextWindow`，含 32K 保守兜底）——
 *   "窗口多大"与"能用多少"是两个不同的判断，本函数只管后者（避免把两件事耦合在一起）。
 */
export function effectiveContextLimit(declaredWindow: number): number {
  const w = Number(declaredWindow);
  if (!Number.isFinite(w) || w <= 0) return EFFECTIVE_CONTEXT_FLOOR;
  const byRatio = Math.floor(w * EFFECTIVE_CONTEXT_RATIO);
  return Math.max(Math.min(w, EFFECTIVE_CONTEXT_FLOOR), Math.min(byRatio, w));
}

/** 用量档位：给 UI 一个统一口径（不要各页面自己拍阈值） */
export type ContextUsageLevel = 'ok' | 'watch' | 'over';

/**
 * 按**有效预算**判定用量档位（而不是按标称窗口 —— 那会让人以为还剩很多）。
 * @param usedTokens 当前上下文估算 token
 * @param declaredWindow 标称窗口
 */
export function contextUsageLevel(usedTokens: number, declaredWindow: number): ContextUsageLevel {
  const limit = effectiveContextLimit(declaredWindow);
  if (!Number.isFinite(usedTokens) || usedTokens <= 0) return 'ok';
  const pct = usedTokens / limit;
  if (pct >= 1) return 'over';
  if (pct >= 0.8) return 'watch';
  return 'ok';
}

/** 用量百分比（相对**有效预算**，0–100，封顶 100） */
export function contextUsagePercent(usedTokens: number, declaredWindow: number): number {
  const limit = effectiveContextLimit(declaredWindow);
  if (!Number.isFinite(usedTokens) || usedTokens <= 0 || limit <= 0) return 0;
  return Math.min(100, Math.round((usedTokens / limit) * 100));
}

/**
 * ═══ 动态实测窗口（2026-12-13）═══
 *
 * 问题：标称窗口是用户填的声明（可能虚高到 1M），`effectiveContextLimit` 的固定 ×25%
 *   仍是基于"标称可信"的假设。真实端点（尤其中转网关 / 小模型）上限可能远小于此 ——
 *   上游在输入远未到策略预算时就抛 400 `code:10005 invalid request`。
 *
 * 解法：**用任务实测收敛真实窗口**，三层取 min：
 *   ① 标称 declaredWindow       （用户填 / 平台推断，可能虚高）
 *   ② 策略预算 = ×25%（本文件既有，保留）
 *   ③ 实测窗口 runtimeWindow    （400 反推 / 成功 usage 夹逼 / 主动探针，落库复用）
 *   最终预算 = min(②, ③)；③ 缺省时不约束（退回 ②）。
 *
 * ★ 只收紧不放宽：实测值永远 ≤ 标称；overflow 样本带安全系数，避免卡在临界点反复 400。
 */
export const RUNTIME_WINDOW_SAFETY = 0.7;
/** 实测窗口的最低可用预算（比 16K 策略下限更激进：真小的端点就该按小的算） */
export const RUNTIME_WINDOW_FLOOR = 1024;

export interface RuntimeWindowSample {
  /** 触发上游 token 溢出的估算输入 token（失败样本 → 硬上界） */
  overflowAt?: number | null;
  /** 成功请求里观测到的最大 prompt_tokens（成功样本 → 软下界） */
  maxSuccessTokens?: number | null;
  /** 主动探针探测到的最大成功档（可选，与 maxSuccessTokens 取大） */
  probedWindow?: number | null;
}

export interface WindowBudget {
  /** 策略预算（标称 ×25%，带下限） */
  policyBudget: number;
  /** 实测窗口给出的预算（无实测 = Infinity 不约束） */
  runtimeBudget: number;
  /** 最终预算 = min(策略, 实测)，带 RUNTIME_WINDOW_FLOOR 下限 */
  finalBudget: number;
  /** 预算由哪层决定（UI 展示 + 审计用） */
  source: 'policy' | 'runtime-success' | 'runtime-overflow' | 'runtime-probe';
}

function positive(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * 计算最终上下文预算：策略预算与实测窗口取 min。
 *
 * 判据（钉死在 runtime-window.test.ts）：
 *   · 无实测 → finalBudget = policyBudget，source='policy'（完全兼容既有行为）
 *   · 只有成功样本 → runtimeBudget = maxSuccess（不放宽），source='runtime-success'
 *   · 只有溢出样本 → runtimeBudget = overflowAt × 0.7（安全系数），source='runtime-overflow'
 *   · 两者都有 → 用成功样本兜底防止 overflow×0.7 反而小于已成功过的量（夹逼）
 *   · 有探针 → 与成功样本取大
 *   · 实测值再小也不低于 RUNTIME_WINDOW_FLOOR；且永不超过 policyBudget
 */
export function resolveWindowBudget(
  declaredWindow: number,
  sample?: RuntimeWindowSample | null,
): WindowBudget {
  const policyBudget = effectiveContextLimit(declaredWindow);
  const overflow = positive(sample?.overflowAt);
  const successSample = positive(sample?.maxSuccessTokens);
  const probed = positive(sample?.probedWindow);
  // 成功类样本取大：usage 实测与主动探针都证明"这个量能过"
  const success = Math.max(successSample, probed);
  const successSource: WindowBudget['source'] = probed > successSample ? 'runtime-probe' : 'runtime-success';

  let runtimeBudget = Infinity;
  let source: WindowBudget['source'] = 'policy';
  if (overflow && success) {
    const safeOverflow = overflow * RUNTIME_WINDOW_SAFETY;
    // 夹逼：实测能过的量不能被"溢出×系数"压到以下（否则等于既成功过又判超，矛盾）
    runtimeBudget = Math.max(success, safeOverflow);
    source = success >= safeOverflow ? successSource : 'runtime-overflow';
  } else if (overflow) {
    runtimeBudget = overflow * RUNTIME_WINDOW_SAFETY;
    source = 'runtime-overflow';
  } else if (success) {
    runtimeBudget = success;
    source = successSource;
  }

  const finalBudget = Math.max(
    Math.min(RUNTIME_WINDOW_FLOOR, policyBudget),
    Math.min(policyBudget, runtimeBudget),
  );
  return { policyBudget, runtimeBudget, finalBudget, source };
}

/**
 * 与 resolveWindowBudget 同语义，但**输入已经是策略预算**（不再做 ×25% 换算）。
 * 供 context-view 使用：它手里的 `effectiveWindowOf()` 结果已是策略预算，
 *   再走 resolveWindowBudget 会被二次折扣（这正是本仓库反复栽的"串联两个保守兜底"）。
 */
export function resolveWindowBudgetFromPolicy(
  policyBudget: number,
  sample?: RuntimeWindowSample | null,
): WindowBudget {
  const policy = Number.isFinite(policyBudget) && policyBudget > 0 ? policyBudget : EFFECTIVE_CONTEXT_FLOOR;
  const overflow = positive(sample?.overflowAt);
  const successSample = positive(sample?.maxSuccessTokens);
  const probed = positive(sample?.probedWindow);
  const success = Math.max(successSample, probed);
  const successSource: WindowBudget['source'] = probed > successSample ? 'runtime-probe' : 'runtime-success';

  let runtimeBudget = Infinity;
  let source: WindowBudget['source'] = 'policy';
  if (overflow && success) {
    const safeOverflow = overflow * RUNTIME_WINDOW_SAFETY;
    runtimeBudget = Math.max(success, safeOverflow);
    source = success >= safeOverflow ? successSource : 'runtime-overflow';
  } else if (overflow) {
    runtimeBudget = overflow * RUNTIME_WINDOW_SAFETY;
    source = 'runtime-overflow';
  } else if (success) {
    runtimeBudget = success;
    source = successSource;
  }

  const finalBudget = Math.max(
    Math.min(RUNTIME_WINDOW_FLOOR, policy),
    Math.min(policy, runtimeBudget),
  );
  return { policyBudget: policy, runtimeBudget, finalBudget, source };
}

/**
 * 判断一段上游 4xx 响应是否"疑似 token 溢出"（用于 400 时记录实测样本 + 裁剪重试）。
 *
 * ★ 关键判据（防误判，吸取 code 10005 上一轮误判工具协议的教训）：
 *   · code=10005 是讯飞的**泛化 invalid request**，单看它不算溢出证据；
 *     必须同时命中 context/length/token/limit 等字样才计入。
 *   · 通用 OpenAI 系文案：context_length_exceeded / maximum context length / token limit 等。
 * ★ 宁可漏判（这次没记样本，下次靠 usage 或探针补）也不误判（把工具协议错当窗口小，白压上下文）。
 */
export function isTokenOverflowError(status: number, code: string, text: string): boolean {
  if (status !== 400) return false;
  const lower = `${code} ${String(text || '')}`.toLowerCase();
  const hasTokenHint = /context[_ -]?length|max(imum)?[_ -]?context|token[_ -]?limit|too many tokens|exceed.{0,20}token|input.{0,20}too long|length.{0,20}exceed|上下文.{0,10}(过长|超限)/i.test(lower);
  return hasTokenHint;
}