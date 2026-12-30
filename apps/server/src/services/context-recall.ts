/**
 * 上下文召回（文本匹配）纯函数层（2026-12-29）。
 *
 * 与 `prompt-catalog.ts`（薄目录 + 按需详情）配合：
 *   · 薄目录：不相关的内容不常驻系统提示词，只留指针 + 详情工具；
 *   · 召回：与**当前任务文本**匹配的相关条目（指引章节 / Skill / 子智能体 / 规则 / 工具族）
 *     自动进入上下文，用户不必手动勾选或翻目录。
 *
 * 纯函数、零 IO：可直接穷举单测。
 */

export interface RecallCandidate {
  key: string;
  title: string;
  description?: string;
  keywords?: readonly string[];
}

export interface RecallHit<T> {
  item: T;
  score: number;
}

export interface RecallResult<T> {
  hits: T[];
  omitted: number;
  scored: Array<RecallHit<T>>;
}

/**
 * 中英文混合分词：
 *   - 拉丁词/数字 ≥2 字符（小写归一）
 *   - 中文 2-gram（"发微信" → "发微","微信"，比单字精准）+ 单字兜底
 * 去重保序。
 */
export function tokenizeForRecall(text: string | null | undefined): string[] {
  const raw = String(text || '').toLowerCase();
  if (!raw.trim()) return [];
  const tokens: string[] = [];
  const seen = new Set<string>();
  const push = (t: string) => {
    if (t && !seen.has(t)) { seen.add(t); tokens.push(t); }
  };
  for (const w of raw.split(/[^a-z0-9\u4e00-\u9fa5]+/)) {
    if (w.length >= 2) push(w);
  }
  const cjk = raw.match(/[\u4e00-\u9fa5]+/g) || [];
  for (const seg of cjk) {
    for (let i = 0; i + 1 < seg.length; i++) push(seg.slice(i, i + 2));
    for (const ch of seg) push(ch);
  }
  return tokens;
}

/** 单条候选与任务文本的匹配分：关键词 > 标题 > 描述；长文本封顶防刷分。 */
export function recallScore(
  tokens: readonly string[],
  candidate: RecallCandidate,
): number {
  if (!tokens.length) return 0;
  const title = String(candidate.title || '').toLowerCase();
  const desc = String(candidate.description || '').toLowerCase();
  const keywords = (candidate.keywords || []).map((k) => String(k).toLowerCase());
  let score = 0;
  for (const t of tokens) {
    if (t.length === 1) {
      if (title.includes(t)) score += 1;
      continue;
    }
    if (keywords.some((k) => k === t || k.includes(t))) score += 10;
    if (title.includes(t)) score += 6;
    if (desc.includes(t)) score += 2;
  }
  // 归一化：避免长描述靠堆词压过精准命中的短标题
  const n = Math.max(1, tokens.length);
  return Math.min(40, Math.round(score / Math.sqrt(n) * 2));
}

export interface RecallOptions {
  topK?: number;
  /** 低于此分不召回（0 表示只保留有命中者） */
  minScore?: number;
  maxChars?: number;
}

/**
 * 按任务文本召回 Top-K 候选，输出保持原顺序（稳定前缀利于缓存）。
 * 无任务文本 / 无命中 → hits=[]、omitted=候选总数（调用方只给按需读取指针）。
 */
export function recallTopK<T extends RecallCandidate>(
  items: readonly T[],
  query: string | null | undefined,
  opts: RecallOptions = {},
): RecallResult<T> {
  const topK = Math.max(0, opts.topK ?? 5);
  const minScore = opts.minScore ?? 1;
  const tokens = tokenizeForRecall(query);
  const scored = items.map((item) => ({ item, score: recallScore(tokens, item) }))
    .filter((x) => x.score >= minScore)
    .sort((a, b) => b.score - a.score || a.item.key.localeCompare(b.item.key));
  let chosen = scored.slice(0, topK);
  if (opts.maxChars && opts.maxChars > 0) {
    const kept: typeof chosen = [];
    let used = 0;
    for (const hit of chosen) {
      const cost = hit.item.title.length + (hit.item.description?.length || 0) + 24;
      if (kept.length > 0 && used + cost > opts.maxChars) break;
      kept.push(hit);
      used += cost;
    }
    chosen = kept;
  }
  const keys = new Set(chosen.map((x) => x.item.key));
  return {
    hits: items.filter((x) => keys.has(x.key)),
    omitted: items.length - keys.size,
    scored: chosen,
  };
}

/** 电脑使用意图关键词：命中时电脑操控工具族必须被召回，避免被通用工具裁剪误伤。 */
export const COMPUTER_USE_INTENT_TERMS = [
  '微信', 'qq', '钉钉', '飞书', '桌面', '窗口', '屏幕', '截图', '点击', '按钮',
  '输入', '发送', '消息', '登录', '打开软件', '打开应用', '界面', '电脑', '鼠标', '键盘',
  'wechat', 'desktop', 'screenshot', 'click', 'ui', 'app',
] as const;

export function isComputerUseIntent(query: string | null | undefined): boolean {
  const q = String(query || '').toLowerCase();
  return COMPUTER_USE_INTENT_TERMS.some((term) => q.includes(String(term).toLowerCase()));
}
