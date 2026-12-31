/**
 * 提示词消息布局 —— 前缀缓存（provider prefix cache）友好的组装顺序（唯一出口）。
 *
 * ★★★ 为什么需要（2027-01-01，P0-1/P0-2）：
 *   DeepSeek / OpenAI / Anthropic 的前缀缓存按**最长公共字节前缀**命中。
 *   言智此前每步把「每轮会变」的块（工作事实上下文、运行时注入 updates）插在**历史之前**：
 *     [sys] [dynmem] [working-context ← 每步变] [runtime-updates ← drain] [history…]
 *   工作事实在办公任务里几乎每步都变 → 从它开始的全部历史都进不了缓存 → 实测命中 ≈ 9%
 *   （只剩静态 system + dynmem 那一小段）。
 *
 *   对齐 Codex 的做法：**稳定在前 / 变动在后 / 历史只追加**。
 *     tail 模式（默认）：[sys] [stable…] [history…] [dynamic…(每步变)]
 *   这样 history 之前的部分逐字节稳定 → 前缀命中历史；只有尾部小段每步重算。
 *
 *   legacy 模式 = 旧顺序（一键回退）：YZ_PROMPT_CACHE_MODE=legacy。
 *
 * 纯逻辑、零依赖 → 可直接单测（稳定性断言：动态块变化时，稳定前缀逐字节不变）。
 */

export type PromptCacheMode = 'legacy' | 'tail';

/** 解析缓存模式（默认 tail；`YZ_PROMPT_CACHE_MODE=legacy` 回退旧顺序）。 */
export function resolvePromptCacheMode(env: Record<string, string | undefined> = process.env): PromptCacheMode {
  const raw = String(env?.YZ_PROMPT_CACHE_MODE || '').trim().toLowerCase();
  return raw === 'legacy' ? 'legacy' : 'tail';
}

/** 当前是否前缀友好模式（供 context-view 决定是否跳过"每步改写历史"的常态裁剪）。 */
export function isPrefixFriendlyMode(env: Record<string, string | undefined> = process.env): boolean {
  return resolvePromptCacheMode(env) === 'tail';
}

export interface PromptLayer {
  role: string;
  content?: any;
  [k: string]: any;
}

/**
 * 组装最终 llmMessages。
 * - legacy：system → stable（任务内静态，如动态记忆）→ dynamic（每步可能变）→ history
 * - tail  ：system → stable → history → dynamic（变动后置，保住 history 之前的前缀）
 */
export function assemblePromptMessages<T extends PromptLayer>(opts: {
  mode: PromptCacheMode;
  system?: T | null;
  stableLayers?: T[];
  dynamicLayers?: T[];
  history: T[];
}): T[] {
  const { mode, system, stableLayers = [], dynamicLayers = [], history } = opts;
  const head: T[] = [];
  if (system) head.push(system);
  head.push(...stableLayers);
  if (mode === 'legacy') return [...head, ...dynamicLayers, ...history];
  return [...head, ...history, ...dynamicLayers];
}
