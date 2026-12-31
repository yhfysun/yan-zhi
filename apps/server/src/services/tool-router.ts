import { RESIDENT_TOOL_NAMES } from './tool-presentation.js';
import { estimateCompactToolSchemaTokens } from './tool-schema-diet.js';

/**
 * 动态工具路由（P2-1，2026-10-07）—— 工具面超过阈值时按任务相关性裁剪。
 *
 * ★ 2026-12-30 挂载收口：核心集与 L0 常驻底座同源（12 个），阈值 36→20；
 *   桌面操作族不再无条件豁免，改为按智能体挂载 + tool_catalog 分类激活。
 *
 * ═══ 为什么要有 ═══
 * 2026 共识（多项生产实测一致）：模型可用的工具超过 ~20-30 个后，误选率显著上升，
 * 且工具定义本身每步都占 prompt token。但全靠人工挂载太僵硬 —— 用户挂了一堆工具后
 * 「工具太多反而变笨」是真实痛点。
 *
 * 取舍（刻意保守，三道防线防误伤）：
 *   ① **常驻核心集**不参与裁剪（子智能体委派 / 任务计划 / 文件底座 / 浏览器四件套 /
 *      会话级显式挂载的 api_* / 用户自建 custom_*）—— 这些是任务能跑通的底线；
 *   ② 只有**超出阈值**才裁，且最多裁到阈值（绝不满裁）；
 *   ③ 打分依据 = 工具名 + 描述 与任务文本的关键词重合度；**拿不到任务文本就不裁**
 *      （无信号时不做主观决策，宁可多给）。
 * ★ 2026-12-23：新增 tool_activate / fact_register / fact_resolve 三个必常驻控制工具，
 *   阈值只随这三个运行时控制面从 52 调到 55；业务工具仍必须先过命名空间分页。
 *
 * 纯函数、零 DB 依赖：可独立真跑测试（与 subagent-spec.ts 同一取向）。
 */

/**
 * 触发路由的工具面阈值：超过才裁。
 * ★ 必须大于常驻核心集规模（当前 44，2026-11-15 补确定性循环家族 browser_run_loop/
 *   press_key/wait/wait_for —— 刷关/连续操作类任务的关键件，被裁掉模型只能逐轮手点）
 *   + 常见 custom_/mcp_ 挂载数，否则核心集直接占满阈值、裁剪永远不触发（首版设 24 被
 *   测试抓出这个 bug；2026-10-17 两度随核心集扩张 30→36→42，本轮 42→46）。
 *   超出部分仍按相关性裁；核心集再膨胀时应考虑收敛清单而不是继续抬阈值。
 */
export const TOOL_ROUTE_THRESHOLD = 20;

/**
 * 非核心工具 schema 的中文感知 token 预算（2026-12-30）。
 * 仅约束通过相关性打分入选的非核心工具；L0 常驻底座不受影响。
 */
export const TOOL_ROUTE_TOKEN_BUDGET = 3000;

/**
 * 非核心工具入选门槛（2026-12-30 收敛）：
 * 名字命中 1 个关键词 = +5，描述命中 ≥2 个关键词 = +2；
 * 仅命中 1 个泛化描述字（如「帮我处理一个任务」里的「任务」）不够格，
 * 避免低信号文本把预算塞满无关工具。
 */
export const TOOL_ROUTE_MIN_RELEVANCE_SCORE = 2;

/**
 * 常驻核心集与 L0 常驻底座同源（tool-presentation.ts:RESIDENT_TOOL_NAMES）：
 * 只有「发现 + 文件执行 + 委派 + 交互」最小集免裁剪，其余已挂载工具一律按相关性/预算裁。
 * ★ 2026-12-30：桌面操作族不再无条件豁免，改由 tool_catalog 按分类激活。
 */
export const TOOL_ROUTE_CORE = new Set<string>(RESIDENT_TOOL_NAMES);

/**
 * 从任务文本提取关键词（小写、去重）。
 * ★ 中英文都覆盖：拉丁词按非字母数字切分；CJK 按字保留单字（打分时用包含匹配，
 *   单字 CJK 只做加分项权重低，不会主导排序）。
 */
export function extractTaskKeywords(taskText: string | undefined | null): string[] {
  const t = String(taskText || '').toLowerCase();
  if (!t.trim()) return [];
  const words = t.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter((w) => w.length >= 2);
  const cjk = (t.match(/[\u4e00-\u9fa5]/g) || []);
  return [...new Set([...words, ...cjk])];
}

/**
 * 单个工具与任务的相关性打分（越高越该保留）。
 *   · 名字命中关键词：每命中 +5（工具名是模型选路的首要依据）；
 *   · 描述命中关键词：每命中 +1（封顶 +10，防长描述刷分）。
 */
export function scoreToolRelevance(toolName: string, description: string, keywords: string[]): number {
  return nameScore(toolName, keywords) + descScore(description, keywords);
}

/** 名字分：每个命中关键词 +5 */
function nameScore(toolName: string, keywords: string[]): number {
  const name = String(toolName || '').toLowerCase();
  let s = 0;
  for (const k of keywords) if (k && name.includes(k)) s += 5;
  return s;
}

/** 描述分：每个命中关键词 +1，封顶 10（防长描述刷分） */
function descScore(description: string, keywords: string[]): number {
  const desc = String(description || '').toLowerCase();
  let s = 0;
  for (const k of keywords) if (k && desc.includes(k)) s += 1;
  return Math.min(s, 10);
}

/**
 * 动态路由主入口。
 * @returns { tools, dropped } —— dropped 供调用方打日志（模型侧不可见，执行面不受影响：
 *          被裁工具模型看不到自然不会调；即使调了 registry 仍能执行，不炸）。
 */
export function dynamicToolRoute(
  tools: Array<{ function: { name: string; description?: string; parameters?: unknown } }>,
  taskText: string | undefined | null,
  opts?: {
    threshold?: number;
    tokenBudget?: number;
    minRelevanceScore?: number;
    /** 角色主能力保底名单：仅在候选池中存在且相关性未选中时补入，仍受 token 预算约束 */
    minimumTools?: readonly string[];
    /**
     * ★ 调用方扩展核心集（2026-12-31）：pageAgent 传入 L0 browser ∪ support ∪
     *   已激活命名空间的工具名 —— 已激活族不能被相关性二次裁掉（否则激活白做）。
     *   与 TOOL_ROUTE_CORE（全局常驻）取并集。
     */
    coreNames?: ReadonlySet<string>;
  },
): { tools: typeof tools; dropped: string[] } {
  const threshold = opts?.threshold ?? TOOL_ROUTE_THRESHOLD;
  const tokenBudget = opts?.tokenBudget ?? TOOL_ROUTE_TOKEN_BUDGET;
  const minScore = opts?.minRelevanceScore ?? TOOL_ROUTE_MIN_RELEVANCE_SCORE;
  if (!Array.isArray(tools) || tools.length <= threshold) return { tools, dropped: [] };
  const keywords = extractTaskKeywords(taskText);
  // 无任务文本 → 无打分信号，不裁（宁可多给，不做无信号的主观决策）
  if (keywords.length === 0) return { tools, dropped: [] };

  const isCore = (n: string) => TOOL_ROUTE_CORE.has(n) || !!opts?.coreNames?.has(n) || n.startsWith('custom_') || n.startsWith('mcp_');
  const coreKept: typeof tools = [];
  const scored: Array<{ t: typeof tools[number]; s: number }> = [];
  for (const t of tools) {
    const n = t?.function?.name || '';
    if (isCore(n)) { coreKept.push(t); continue; }
    scored.push({ t, s: scoreToolRelevance(n, t?.function?.description || '', keywords) });
  }
  const budget = Math.max(0, threshold - coreKept.length);
  // 常驻核心集已占用的瘦身 schema token
  const residentTokens = coreKept
    .reduce((sum, item) => sum + estimateCompactToolSchemaTokens(item), 0);
  let remainingTokens = Math.max(0, tokenBudget - residentTokens);
  // 角色主能力保底（如 pageAgent 的 browser_*）优先占位：任务文本没带关键词时
  // 仍保证最小可操作工具面；受数量阈值与 token 预算双重约束，不额外扩容。
  const chosen: Array<(typeof tools)[number]> = [];
  const chosenNames = new Set<string>();
  if (opts?.minimumTools?.length && budget > 0) {
    const byName = new Map(scored.map((x) => [x.t.function.name, x.t] as const));
    for (const name of opts.minimumTools) {
      if (chosen.length >= budget) break;
      const item = byName.get(name);
      if (!item || chosenNames.has(name)) continue;
      const cost = estimateCompactToolSchemaTokens(item);
      if (cost > remainingTokens) continue;
      remainingTokens -= cost;
      chosen.push(item);
      chosenNames.add(name);
    }
  }
  // 只召回「相关性达到门槛」的工具，泛化单字命中不占预算
  scored.sort((x, y) => y.s - x.s);
  for (const item of scored) {
    const n = item.t.function.name;
    if (item.s < minScore || chosen.length >= budget || chosenNames.has(n)) continue;
    const cost = estimateCompactToolSchemaTokens(item.t);
    if (cost > remainingTokens) continue;
    remainingTokens -= cost;
    chosen.push(item.t);
    chosenNames.add(n);
  }
  const drop = scored.filter((x) => !chosenNames.has(x.t.function.name)).map((x) => x.t);
  // 保持原有相对顺序（prompt cache 前缀稳定 + tool 消息回填顺序无关此处，纯整洁）
  const rank = new Map(drop.map((t) => [t, 1] as const));
  const out = tools.filter((t) => !rank.has(t));
  return { tools: out, dropped: drop.map((t) => t.function.name) };
}
