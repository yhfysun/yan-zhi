/**
 * 智能体（agent）采样参数默认 —— **前后端共用的单一真相源**。
 *
 * ★★★ 2026-12-29 口径翻转（用户实据）：
 *   旧的 `maxTokens: 65536`（2026-10-10 为绕开推理模型 2048 截断而提到 64K）是**错的归属**：
 *     · 输出 token 上限、reasoning_effort 是**模型/厂商能力**，不同模型上限 4K/8K/32K/64K 不等；
 *       家里跑的本地小模型根本不接受 65536，硬发过去直接 400（code 10163 等）；
 *     · temperature / top_p / frequency_penalty / presence_penalty 同理 —— 不少推理模型
 *       （o 系 / gpt-5 / deepseek-R1 等）明确拒绝自定义采样参数。
 *   ⇒ 智能体侧一律默认 `null`（= 用户未显式设置），请求体**不序列化该字段**，
 *     由模型厂商默认或模型侧配置（`model.max_tokens` / `model.reasoning_effort`）决定。
 *   ⇒ 显式覆盖优先级：调用方显式传入 > 智能体显式设置 > 模型侧配置 > 厂商默认（不发字段）。
 *
 *   迁移只做「清掉历史上被写死的旧默认值」（2048 / 65536 / 0.7 / 1.0 / 0），
 *   绝不再往 agent 表回填任何采样数值。用户显式手调过的其它值保留。
 */
export const DEFAULT_AGENT_PARAMS = {
  temperature: null,
  maxTokens: null,
  topP: null,
  frequencyPenalty: null,
  presencePenalty: null,
} as const;

/** 旧默认值：仅用于识别并清理历史行，不得当作默认值使用 */
export const LEGACY_AGENT_MAX_TOKENS = 2048;
export const LEGACY_AGENT_MAX_TOKENS_64K = 65536;
