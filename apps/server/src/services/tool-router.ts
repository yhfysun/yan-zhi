import { isComputerUseIntent } from './context-recall.js';

/**
 * 动态工具路由（P2-1，2026-10-07）—— 工具面超过阈值时按任务相关性裁剪。
 *
 * ★ 2026-12-29 召回收口：核心集从 54 瘦到 31、阈值 55→40，让动态文本召回真正生效；
 *   桌面操作意图命中时整族保留 plugin_computer-use__，避免需要电脑操控时被裁掉。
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
export const TOOL_ROUTE_THRESHOLD = 36;

/**
 * 常驻核心集：无论打分高低都不裁。
 * 判据：缺了任务就跑不通 / 属于编排与安全底座。
 */
export const TOOL_ROUTE_CORE = new Set<string>([
  // 编排与交互底座
  'call_agent', 'route_agent', 'list_sub_agents', 'team_list', 'agent_search', 'spawn_subagent',
  'task_plan', 'task_step', 'ask_user', 'confirm_user',
  // B1-3：4 个发现/详情元工具收口为 tool_catalog 单一常驻入口（任何被裁工具都能找回）
  'tool_catalog', 'fact_register', 'fact_resolve',
  // 系统提示词自裁剪控制面（模型自行剔除无关段，不随相关性裁剪丢失）
  'prompt_prune_sections', 'prompt_restore_sections',
  // 文件与执行底座
  'file_read', 'file_list', 'file_write', 'file_edit',
  'cmd_exec', 'python_exec', 'job_status', 'job_control',
  // 历史上下文与知识库按需入口
  'api_memory_search', 'api_memory_create',
  'api_kb_list', 'api_kb_search', 'api_space_memory_read',
  'api_skill_get', 'api_rule_read', 'api_experience_read',
]);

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
  tools: Array<{ function: { name: string; description?: string } }>,
  taskText: string | undefined | null,
  opts?: { threshold?: number },
): { tools: typeof tools; dropped: string[] } {
  const threshold = opts?.threshold ?? TOOL_ROUTE_THRESHOLD;
  if (!Array.isArray(tools) || tools.length <= threshold) return { tools, dropped: [] };
  const keywords = extractTaskKeywords(taskText);
  // 无任务文本 → 无打分信号，不裁（宁可多给，不做无信号的主观决策）
  if (keywords.length === 0) return { tools, dropped: [] };

  const desktopIntent = isComputerUseIntent(taskText);
  const isCore = (n: string) => TOOL_ROUTE_CORE.has(n) || n.startsWith('custom_') || n.startsWith('mcp_');
  const coreKept: typeof tools = [];
  const desktopKept: typeof tools = [];
  const scored: Array<{ t: typeof tools[number]; s: number }> = [];
  for (const t of tools) {
    const n = t?.function?.name || '';
    if (isCore(n)) { coreKept.push(t); continue; }
    // 桌面操作意图命中 → computer-use 工具族整族豁免，不受预算挤占
    if (desktopIntent && n.startsWith('plugin_computer-use__')) { desktopKept.push(t); continue; }
    scored.push({ t, s: scoreToolRelevance(n, t?.function?.description || '', keywords) });
  }
  const budget = Math.max(0, threshold - coreKept.length);
  // 只召回「文本匹配得分 > 0」的工具，0 分不占预算（无匹配不主观塞工具）
  scored.sort((x, y) => y.s - x.s);
  const matched = scored.filter((x) => x.s > 0);
  const chosen = matched.slice(0, budget);
  const chosenSet = new Set(chosen.map((x) => x.t));
  const drop = scored.filter((x) => !chosenSet.has(x.t)).map((x) => x.t);
  // 保持原有相对顺序（prompt cache 前缀稳定 + tool 消息回填顺序无关此处，纯整洁）
  const rank = new Map(drop.map((t) => [t, 1] as const));
  const out = tools.filter((t) => !rank.has(t));
  return { tools: out, dropped: drop.map((t) => t.function.name) };
}
