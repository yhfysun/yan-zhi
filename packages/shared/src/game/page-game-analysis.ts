/**
 * 网页游戏分析 · 纯逻辑（2026-12-13）。
 *
 * ★ 为什么抽成纯模块：游戏模式要从「通用按键循环」升级到「游戏感知 + 策略生成」——
 *   分析游戏类型 / 核心循环 / 资源 / 阵容，并据此生成 per-game 配方。
 *   这些语义（解析 LLM 输出、校验、生成配方）写死在服务里就只能靠静态断言，
 *   而"解析错了 → 生成错误配方 → 玩家按错键"无法靠肉眼逐步复核。
 *   ⇒ 抽纯函数，让服务端与测试都真跑同一实现；锚点钉本文件，不钉调用点。
 *
 * ★ 边界：本模块只做"结构化与校验"，不臆造任何具体游戏的数值/英雄名。
 *   真实数据一律来自页面可见文本或用户录入（对齐"示例禁用真实数据"的项目规矩）。
 */

/** 游戏类型（用于挑配方模板） */
export type PageGameGenre = 'idle' | 'tower-defense' | 'card' | 'turn-based' | 'action' | 'simulation' | 'unknown';

export interface GameResource {
  name: string;
  /** 获取方式描述（来自页面可见文本） */
  source?: string;
}

export interface GameInteractable {
  label: string;
  /** DOM 选择器或坐标提示（来自页面） */
  hint?: string;
}

/** 「分析这个游戏」的结构化产物 */
export interface PageGameAnalysis {
  genre: PageGameGenre;
  /** 一句话核心循环（每天/每局做什么） */
  coreLoop: string;
  /** 资源与货币 */
  resources: GameResource[];
  /** 可操作项清单 */
  interactables: GameInteractable[];
  /** 当前进度描述 */
  progress?: string;
  /** 生成时间 */
  generatedAt: number;
  /** 来源页面 host */
  host: string;
}

/** 阵容/英雄搭配建议条目（roster） */
export interface RosterEntry {
  /** 英雄/角色名（来自页面或用户输入，不臆造） */
  name: string;
  role?: string;
  /** 评级/强度（仅当页面给出时填） */
  tier?: string;
  synergy?: string;
}

export interface RosterAdvice {
  host: string;
  entries: RosterEntry[];
  /** 推荐阵容（引用 entries 里的 name） */
  recommended: string[];
  /** 阶段：前期/中期/后期 */
  phase?: string;
  /** 建议依据（页面可见信息或用户录入） */
  basis: string;
  generatedAt: number;
}

/** per-game 配方（对齐 BrowserRunRecipeTool 的 recipes/*.json 形态） */
export interface PageGameRecipe {
  id: string;
  description: string;
  hosts: string[];
  params: Record<string, { type: 'string' | 'boolean'; required?: boolean; description: string }>;
  steps: Array<Record<string, unknown>>;
}

const GENRES: PageGameGenre[] = ['idle', 'tower-defense', 'card', 'turn-based', 'action', 'simulation', 'unknown'];

/** 从 LLM 的 JSON 文本解析出 PageGameAnalysis；失败返回 null（不抛，让调用方降级）。 */
export function parseGameAnalysis(text: string, host: string): PageGameAnalysis | null {
  try {
    const raw = JSON.parse(String(text || ''));
    if (!raw || typeof raw !== 'object') return null;
    const genre = GENRES.includes(raw.genre) ? raw.genre : 'unknown';
    const coreLoop = typeof raw.coreLoop === 'string' ? raw.coreLoop.trim() : '';
    if (!coreLoop) return null; // 核心循环是必填：没有它这个分析没有价值
    const resources: GameResource[] = Array.isArray(raw.resources)
      ? raw.resources.filter((r: any) => r && typeof r.name === 'string' && r.name.trim()).map((r: any) => ({
          name: String(r.name).trim(),
          source: typeof r.source === 'string' ? r.source.trim() : undefined,
        }))
      : [];
    const interactables: GameInteractable[] = Array.isArray(raw.interactables)
      ? raw.interactables.filter((r: any) => r && typeof r.label === 'string' && r.label.trim()).map((r: any) => ({
          label: String(r.label).trim(),
          hint: typeof r.hint === 'string' ? r.hint.trim() : undefined,
        }))
      : [];
    return {
      genre,
      coreLoop,
      resources,
      interactables,
      progress: typeof raw.progress === 'string' ? raw.progress.trim() : undefined,
      generatedAt: Date.now(),
      host: String(host || ''),
    };
  } catch {
    return null;
  }
}

/** 生成"分析这个游戏"的提示词（结构化输出约束）。 */
export function buildGameAnalysisPrompt(pageText: string, url: string): string {
  const text = String(pageText || '').slice(0, 8000);
  return [
    '你在帮用户分析一个正在浏览器里打开的网页游戏。只依据下面给出的【页面可见文本】，不要臆造任何具体游戏的数值、英雄名或攻略。',
    '',
    `【页面地址】${url}`,
    '【页面可见文本】',
    text || '（未取到可见文本）',
    '',
    '请输出严格 JSON（不要 markdown 代码块，不要解释），结构如下：',
    '{',
    '  "genre": "idle|tower-defense|card|turn-based|action|simulation|unknown" 中的一个，判断不了填 unknown',
    '  "coreLoop": "一句话概括这个游戏每天/每局主要做什么",',
    '  "resources": [{"name":"资源名","source":"怎么获得（页面里写明的）"}],',
    '  "interactables": [{"label":"按钮/入口文字","hint":"DOM 特征或位置提示"}],',
    '  "progress": "当前进度描述（页面可见的）"',
    '}',
    '铁律：只写页面里真实出现的信息；取不到的字段给空数组或省略，绝不编造。',
  ].join('\n');
}

/** 从 LLM 文本解析阵容建议；失败返回 null。 */
export function parseRosterAdvice(text: string, host: string): RosterAdvice | null {
  try {
    const raw = JSON.parse(String(text || ''));
    if (!raw || typeof raw !== 'object') return null;
    const entries: RosterEntry[] = Array.isArray(raw.entries)
      ? raw.entries.filter((r: any) => r && typeof r.name === 'string' && r.name.trim()).map((r: any) => ({
          name: String(r.name).trim(),
          role: typeof r.role === 'string' ? r.role.trim() : undefined,
          tier: typeof r.tier === 'string' ? r.tier.trim() : undefined,
          synergy: typeof r.synergy === 'string' ? r.synergy.trim() : undefined,
        }))
      : [];
    if (!entries.length) return null;
    const names = new Set(entries.map((e) => e.name));
    const recommended = Array.isArray(raw.recommended)
      ? raw.recommended.map((x: any) => String(x).trim()).filter((x: string) => names.has(x))
      : [];
    return {
      host: String(host || ''),
      entries,
      recommended,
      phase: typeof raw.phase === 'string' ? raw.phase.trim() : undefined,
      basis: typeof raw.basis === 'string' ? raw.basis.trim() : '',
      generatedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

/** 生成阵容建议提示词。 */
export function buildRosterPrompt(rosterText: string, pageText: string): string {
  return [
    '你在帮用户分析一个网页游戏里"已有英雄/角色"的搭配。只依据下面给出的文本，不臆造数值或页面里没出现的英雄。',
    '',
    '【用户提供的英雄/资源清单】',
    String(rosterText || '').slice(0, 4000) || '（用户还没提供，请基于页面可见的角色给出通用搭配思路）',
    '',
    '【页面可见文本】',
    String(pageText || '').slice(0, 4000),
    '',
    '输出严格 JSON（不要代码块，不要解释）：',
    '{',
    '  "entries": [{"name":"英雄名","role":"定位","tier":"评级（页面有才填）","synergy":"羁绊/搭配说明"}],',
    '  "recommended": ["阵容里的英雄名（必须来自 entries 的 name）"],',
    '  "phase": "前期/中期/后期",',
    '  "basis": "建议依据（页面可见信息或用户输入）"',
    '}',
    '铁律：recommended 里的每个名字都必须出现在 entries 里，禁止编造页面/清单里没有的英雄。',
  ].join('\n');
}

/** host 是否匹配配方（精确 host 或 *.域 通配）。 */
export function recipeMatchesHost(recipe: PageGameRecipe, url: string): boolean {
  let h = '';
  try { h = new URL(String(url)).hostname.toLowerCase(); } catch { return false; }
  return (recipe.hosts || []).some((rule) => {
    const r = String(rule).toLowerCase().trim();
    if (!r) return false;
    if (r.startsWith('*.')) return h === r.slice(2) || h.endsWith(r.slice(1));
    return h === r;
  });
}

/**
 * 基于分析生成 per-game 挂机配方的**骨架**（步骤用占位参数，需用户审阅确认）。
 * ★ 只生成"确定性动作"骨架（click / wait / key），不臆造坐标 —— 坐标由用户/模型在审阅时按页面填。
 */
export function buildIdleRecipe(analysis: PageGameAnalysis): PageGameRecipe {
  const host = analysis.host || 'unknown';
  const id = `game_${host.replace(/[^a-z0-9]/gi, '_').slice(0, 40)}`;
  const steps: Array<Record<string, unknown>> = [];
  // 从分析出的可交互项里挑"每日/领取/收菜"类，生成点击步骤（texts 用页面真实文字）
  const dailyLabels = analysis.interactables
    .map((i) => i.label)
    .filter((l) => /每日|签到|领取|收获|收取|收菜|任务/.test(l))
    .slice(0, 8);
  for (const label of dailyLabels) {
    steps.push({ kind: 'clickText', texts: [label], optional: true });
  }
  steps.push({ kind: 'waitText', texts: ['完成', '已领取', '成功'], optional: true, timeoutMs: 3000 });
  return {
    id,
    description: `${analysis.genre} 类网页游戏挂机骨架（依据页面可见项生成，请审阅坐标与文字后使用）`,
    hosts: [host],
    params: {},
    steps,
  };
}

/** 校验配方骨架可执行（至少一步、host 合法、步骤 kind 受支持）。 */
export function validateRecipe(recipe: PageGameRecipe): { ok: boolean; error?: string } {
  if (!recipe || !recipe.id) return { ok: false, error: '配方缺少 id' };
  if (!recipe.hosts || !recipe.hosts.length) return { ok: false, error: '配方缺少 hosts' };
  if (!Array.isArray(recipe.steps) || recipe.steps.length === 0) return { ok: false, error: '配方没有任何步骤' };
  const allowed = new Set(['navigate', 'clickText', 'waitText', 'fill', 'key', 'hold', 'click', 'pixel']);
  for (const s of recipe.steps) {
    if (!s || typeof s.kind !== 'string' || !allowed.has(s.kind)) {
      return { ok: false, error: `不支持的步骤类型：${String(s?.kind)}` };
    }
  }
  return { ok: true };
}
