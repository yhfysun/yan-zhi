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
  /**
   * 识别出的游戏身份（2026-12-20 新增）。
   * ★ 为什么必须有：支付宝/微信小游戏是 canvas 渲染，`document.body.innerText` 基本为空，
   *   旧实现"只依据页面可见文本"⇒ 必然分析不出东西（用户原话：现在啥都分析不了）。
   *   游戏名可以从 **URL slug / 页面标题 / 书名号** 里确定性地推出来，再拿它去联网查资料。
   */
  game?: GameIdentity;
  /** 本次分析引用的联网资料（可溯源，禁止无来源的"攻略"） */
  sources?: GameSource[];
  /** 攻略/玩法要点（来自联网资料，逐条可回链） */
  guides?: string[];
  /** 证据来源口径：页面实测 / 网络资料 / 混合 */
  basis?: 'page' | 'web' | 'mixed';
}

/** 游戏身份识别结果 */
export interface GameIdentity {
  /** 游戏名或代号（识别不出为空串） */
  name: string;
  /** 0–1 置信度 */
  confidence: number;
  /** 依据（哪条信号给出的），用于 UI 展示与用户纠错 */
  evidence: string[];
}

/** 联网资料条目 */
export interface GameSource {
  title: string;
  url: string;
  snippet?: string;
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

/** 标题里常见的站点/平台后缀，识别游戏名时要剥掉 */
const TITLE_NOISE = [
  /[-—|·]\s*[^-—|·]{0,12}(小游戏|游戏中心|游戏平台|官网|H5|h5)\s*$/g,
  /[_|]\s*(4399|7k7k|37游戏|好游快爆|taptap|TapTap)\s*$/g,
  /^\s*(玩|打开)\s*/,
];

/**
 * 从 URL / 标题 / 页面文本里确定性地识别游戏身份（不调模型）。
 *
 * ★ 信号优先级（高→低）：
 *   ① 页面文本里的书名号《XX》——最接近官方名；
 *   ② 标题去掉站点后缀后的主体；
 *   ③ URL 里 `name=` / `game=` / `gameName=` 查询参数；
 *   ④ URL 路径 slug（/game/sc33t 这种**代号**，只能算低置信线索，绝不冒充中文名）。
 * ★ 为什么坚持纯函数 + 分级置信：小游戏是 canvas，正文为空；把 slug 当成"游戏名"去搜
 *   会搜到垃圾结果，所以 slug 只给低分并在 evidence 里写明是代号，交给上层决定是否联网。
 */
export function identifyGame(input: { url?: string; title?: string; pageText?: string }): GameIdentity {
  const evidence: string[] = [];
  const url = String(input.url || '').trim();
  const title = String(input.title || '').trim();
  const text = String(input.pageText || '');

  let name = '';
  let confidence = 0;

  // ① 书名号（页面文本或标题里都找）
  const book = (title + ' ' + text).match(/《([^》\n]{2,30})》/);
  if (book) {
    name = book[1].trim();
    confidence = 0.85;
    evidence.push(`书名号「${name}」`);
  }

  // ② 标题主体
  if (!name && title) {
    let t = title;
    for (const re of TITLE_NOISE) t = t.replace(re, '');
    t = t.replace(/\s{2,}/g, ' ').trim();
    if (t.length >= 2 && t.length <= 30 && !/^[\w.-]+$/.test(t)) {
      name = t;
      confidence = 0.6;
      evidence.push(`页面标题「${t}」`);
    }
  }

  // ③ 查询参数
  if (!name && url) {
    try {
      const u = new URL(url);
      for (const key of ['gameName', 'game_name', 'name', 'game', 'title']) {
        const v = (u.searchParams.get(key) || '').trim();
        if (v && v.length <= 30) { name = v; confidence = 0.7; evidence.push(`URL 参数 ${key}=${v}`); break; }
      }
    } catch { /* 非法 URL，忽略 */ }
  }

  // ④ 路径 slug（代号，低置信）
  if (!name && url) {
    const seg = url.match(/\/(?:game|games|play)\/([A-Za-z0-9_-]{3,32})(?:[/?#]|$)/);
    if (seg) {
      name = seg[1];
      confidence = 0.35;
      evidence.push(`URL 代号 ${seg[1]}（非中文名，需联网确认）`);
    }
  }

  return { name, confidence, evidence };
}

/**
 * 从模型输出里抠出 JSON 对象（2026-12-20 修硬 bug）。
 * ★ 旧实现直接 `JSON.parse(整段文本)`：模型很习惯把结果包在 ```json 代码块里、
 *   或前后加一句说明，于是 parse 抛错 → 返回 null → 前端永远显示"分析不出结果"。
 *   这是"啥都分析不了"的第一根因。这里做：剥代码围栏 → 取首个平衡的 {...} → 再 parse。
 */
export function extractJsonObject(text: string): any | null {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const attempts: string[] = [];
  // 1) 整体
  attempts.push(raw);
  // 2) 剥 ``` 围栏（含无语言标注）
  const fenced = raw.replace(/^```(?:json|JSON)?\s*/i, '').replace(/```\s*$/i, '').trim();
  attempts.push(fenced);
  // 3) 抓第一个平衡的花括号块（模型爱加前后缀说明文字）
  const start = fenced.indexOf('{');
  if (start >= 0) {
    let depth = 0; let inStr = false; let esc = false;
    for (let i = start; i < fenced.length; i++) {
      const ch = fenced[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { attempts.push(fenced.slice(start, i + 1)); break; }
      }
    }
  }
  for (const cand of attempts) {
    try {
      const v = JSON.parse(cand);
      if (v && typeof v === 'object') return v;
    } catch { /* 试下一个候选 */ }
  }
  return null;
}

/** 归一化联网资料（去重、限条数、丢非法链接），供提示词与 UI 共用。 */
export function normalizeSources(list: unknown, max = 6): GameSource[] {
  const out: GameSource[] = [];
  const seen = new Set<string>();
  for (const it of Array.isArray(list) ? list : []) {
    const url = String((it as any)?.url || '').trim();
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    out.push({
      url,
      title: String((it as any)?.title || url).trim().slice(0, 120),
      snippet: String((it as any)?.snippet || '').trim().slice(0, 400),
    });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 抓取型搜索源的相关性闸（2026-12-20，真机实测必需）。
 * ★ 为什么必须有：必应 HTML 把「咸鱼之王 攻略」召回成"闲鱼 / goofish"一类结果。
 *   把这种垃圾喂给模型比不给更糟 —— 模型会顺着垃圾编出一份看着正经的玩法。
 * ★ 规则保守：标题或摘要里出现游戏名（去空白标点后的整名，或前 6 字核心片段）才留；
 *   全被过滤就返回空数组，上层走"没查到资料"分支，而不是硬凑。
 */
export function filterRelevantSources(name: string, sources: GameSource[]): GameSource[] {
  const key = String(name || '').toLowerCase().replace(/[\s\-—_·:：]/g, '');
  if (key.length < 2) return sources;
  const core = key.length > 6 ? key.slice(0, 6) : key;
  return sources.filter((s) => {
    const hay = (String(s.title || '') + ' ' + String(s.snippet || ''))
      .toLowerCase().replace(/[\s\-—_·:：]/g, '');
    return hay.includes(key) || (core.length >= 3 && hay.includes(core));
  });
}

/** 从 LLM 的 JSON 文本解析出 PageGameAnalysis；失败返回 null（不抛，让调用方降级）。 */
export function parseGameAnalysis(text: string, host: string, identity?: GameIdentity): PageGameAnalysis | null {
  try {
    const raw = extractJsonObject(text);   // ★ 容错：代码围栏 / 前后说明文字都能吃下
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
    const guides = Array.isArray(raw.guides)
      ? raw.guides.map((g: any) => String(g || '').trim()).filter((g: string) => g.length > 4).slice(0, 8)
      : [];
    const basis: 'page' | 'web' | 'mixed' = raw.basis === 'web' || raw.basis === 'mixed' ? raw.basis : 'page';
    return {
      genre,
      coreLoop,
      resources,
      interactables,
      progress: typeof raw.progress === 'string' ? raw.progress.trim() : undefined,
      generatedAt: Date.now(),
      host: String(host || ''),
      game: identity,
      guides,
      basis,
    };
  } catch {
    return null;
  }
}

/**
 * 生成"分析这个游戏"的提示词（结构化输出约束）。
 *
 * ★ 证据分层（2026-12-20 重写）：旧版只给【页面可见文本】并要求"不得超出"，
 *   对 canvas 小游戏等于要求模型无中生有。现在给三层证据并**明确各自可信度**：
 *   页面实测 > 联网资料 > URL/标题推断，允许用联网资料补玩法，但必须回链来源。
 */
export function buildGameAnalysisPrompt(opts: {
  pageText?: string;
  url?: string;
  title?: string;
  identity?: GameIdentity;
  webResults?: GameSource[];
  genreHints?: Array<{ genre: PageGameGenre; word: string }>;
}): string {
  const pageText = String(opts.pageText || '').slice(0, 6000);
  const identity = opts.identity;
  const sources = normalizeSources(opts.webResults, 6);
  const hints = (opts.genreHints || []).length
    ? opts.genreHints!.map(h => `${h.genre}（命中词「${h.word}」）`).join('、')
    : '（无明显类型词）';
  const lines: string[] = [
    '你在帮用户分析一个正在内置浏览器里打开的网页/小游戏。',
    '',
    '【页面地址】' + String(opts.url || '（未知）'),
    '【页面标题】' + (String(opts.title || '').trim() || '（无）'),
    '【系统识别的游戏名】' + (identity?.name
      ? `${identity.name}（置信度 ${identity.confidence.toFixed(2)}；依据：${identity.evidence.join('；')}）`
      : '（未能识别，请从下面资料里判断，判断不了就明说）'),
    // 类型先验只作线索，最终由模型判断（项目口径：识别以大模型优先，词表只作兜底）
    '【类型先验（仅线索，别照抄）】' + hints,
    '【页面可见文本】',
    pageText || '（为空——很可能是 canvas/WebGL 渲染的小游戏，DOM 里没有玩法文字，属正常）',
    '',
    sources.length
      ? ['【联网检索到的资料】（外部信息，可用于补玩法/资源/养成，但结论要能对应到某条来源）',
        ...sources.map((s, i) => `${i + 1}. ${s.title} — ${s.url}${s.snippet ? `\n   摘要：${s.snippet}` : ''}`)].join('\n')
      : '【联网检索资料】（本次没有外部资料，只能依据页面文本与标题）',
    '',
    '证据优先级：**页面实测文本 > 联网资料 > URL/标题推断**。三者冲突时以页面为准，并在 progress 里说明差异。',
    '允许：当页面文本为空时，依据识别出的游戏名 + 联网资料给出该游戏的通用玩法与养成路线。',
    '禁止：编造具体数值（爆率/伤害/价格）与页面、资料里都没出现过的英雄/道具名。',
    '',
    '输出严格 JSON（不要 markdown 代码块，不要解释文字）：',
    '{',
    '  "genre": "idle|tower-defense|card|turn-based|action|simulation|unknown",',
    '  "coreLoop": "一句话概括每天/每局主要做什么",',
    '  "resources": [{"name":"资源名","source":"怎么获得"}],',
    '  "interactables": [{"label":"按钮/入口文字","hint":"位置或 DOM 特征"}],',
    '  "guides": ["3-8 条可执行要点（优先来自联网资料）"],',
    '  "sourceIndexes": [1,3],',
    '  "basis": "page|web|mixed",',
    '  "progress": "当前进度或识别差异说明"',
    '}',
    '铁律：guides 必须能落到页面文本或某条来源；取不到的字段给空数组；不确定的事写进 progress 而不是编造。',
  ];
  return lines.join('\n');
}

/** 从 LLM 文本解析阵容建议；失败返回 null。 */
export function parseRosterAdvice(text: string, host: string): RosterAdvice | null {
  try {
    const raw = extractJsonObject(text);   // 同 parseGameAnalysis：容忍代码围栏与前后说明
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
 * 类型线索预判（2026-12-20）：用户明确要的是「塔防、射击、卡牌这些」能被区别对待，
 * 而不是所有页面都套同一套"签到/领取"挂机骨架。
 * ★ 只做**先验**：把命中的类型词喂进提示词当线索，最终 genre 仍由模型按页面/资料判，
 *   避免词表硬判取代模型（项目口径：识别一律大模型优先，规则只作离线兜底）。
 */
const GENRE_HINTS: Array<{ genre: PageGameGenre; words: RegExp }> = [
  { genre: 'tower-defense', words: /塔防|守塔|保卫萝卜|箭塔|\btd\b|tower\s*defense/i },
  { genre: 'card', words: /卡牌|卡组|自走棋|炉石|deck|card\s*game|\bgacha\b/i },
  { genre: 'action', words: /射击|枪战|动作|跑酷|格斗|弹幕|\bshooter\b|\bfps\b|\brunner\b/i },
  { genre: 'turn-based', words: /回合|策略战棋|\bslg\b|turn\s*based/i },
  { genre: 'idle', words: /放置|挂机|收菜|合成|养成|点击|idle|incremental/i },
  { genre: 'simulation', words: /经营|模拟|建造|种植|simulation|tycoon/i },
];

/** 从 URL / 标题 / 正文里取类型先验（可能多个，按命中强弱返回） */
export function guessGenreHints(input: { url?: string; title?: string; pageText?: string }): Array<{ genre: PageGameGenre; word: string }> {
  const hay = `${input.title || ''} ${input.url || ''} ${String(input.pageText || '').slice(0, 1500)}`;
  const out: Array<{ genre: PageGameGenre; word: string }> = [];
  for (const h of GENRE_HINTS) {
    const m = hay.match(h.words);
    if (m) out.push({ genre: h.genre, word: String(m[0]).trim().slice(0, 16) });
  }
  return out;
}

/**
 * 按游戏类型生成**不同的**操作骨架（2026-12-20，替代"万物皆签到"的旧骨架）。
 * ★ 只生成"确定性动作意图"，不臆造坐标/选择器：clickText 用页面真实文字，
 *   key 用该类型通用键位，全部标 optional，必须用户审阅后才用（对齐既有配方安全口径）。
 */
export function buildGenreRecipeSkeleton(analysis: PageGameAnalysis): PageGameRecipe {
  const host = analysis.host || 'unknown';
  const id = `game_${host.replace(/[^a-z0-9]/gi, '_').slice(0, 40)}_${analysis.genre}`;
  const labels = analysis.interactables.map((i) => i.label);
  const pick = (re: RegExp, n = 4) => labels.filter((l) => re.test(l)).slice(0, n);
  const steps: Array<Record<string, unknown>> = [];

  switch (analysis.genre) {
    case 'tower-defense': {
      // 塔防循环：开局 → 造塔 → 升级 → 下一波
      for (const l of pick(/开始|开局|闯关|战斗|进入/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      for (const l of pick(/建造|造塔|放置|升级|强化|合成/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      steps.push({ kind: 'waitText', texts: ['胜利', '通关', '下一波', '完成'], optional: true, timeoutMs: 5000 });
      break;
    }
    case 'card': {
      // 卡牌：出牌 → 结束回合（把回合循环显式化，而不是乱点）
      for (const l of pick(/出牌|使用|召唤|上阵|释放/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      for (const l of pick(/结束回合|过牌|下一回合|继续/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      steps.push({ kind: 'waitText', texts: ['胜利', '回合结束', '战斗胜利'], optional: true, timeoutMs: 4000 });
      break;
    }
    case 'action': {
      // 动作/射击：通用键位循环（无 DOM 可读时的唯一可行形态）
      steps.push({ kind: 'key', key: 'Space', optional: true });
      steps.push({ kind: 'key', key: 'ArrowLeft', optional: true });
      steps.push({ kind: 'key', key: 'ArrowRight', optional: true });
      for (const l of pick(/开始游戏|开始|闯关|战斗/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      break;
    }
    case 'turn-based':
    case 'simulation': {
      for (const l of pick(/自动战斗|加速|扫荡|继续|下一关|收取|领取/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      break;
    }
    case 'idle':
    default: {
      // 放置/挂机：收菜 → 升级 → 签到，按页面真实文字生成
      for (const l of pick(/每日|签到|领取|收获|收取|收菜|任务/)) steps.push({ kind: 'clickText', texts: [l], optional: true });
      steps.push({ kind: 'waitText', texts: ['完成', '已领取', '成功'], optional: true, timeoutMs: 3000 });
      break;
    }
  }
  if (!steps.length) {
    // 一个可点项都没识别到时，明确产出"空骨架 + 说明"，而不是硬凑一个假动作
    steps.push({ kind: 'waitText', texts: ['开始游戏', '开始'], optional: true, timeoutMs: 2000 });
  }
  return {
    id,
    description: `${analysis.genre} 类型的操作骨架（依据页面真实文字与通用键位生成，坐标/选择器需审阅后使用）`,
    hosts: [host],
    params: {},
    steps,
  };
}

/** 基于分析生成 per-game 配方的**骨架**（旧名保留：放置/挂机口径）。 */
export function buildIdleRecipe(analysis: PageGameAnalysis): PageGameRecipe {
  return buildGenreRecipeSkeleton({ ...analysis, genre: analysis.genre === 'unknown' ? 'idle' : analysis.genre });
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
