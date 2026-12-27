// 学习模式 · 单词 SRS / 关卡 / 出题纯函数引擎（不 import db，可直接单测）。
//
// 依据：学习模式方案 §2.3-单词记忆细节（2026-11-08 用户拍板关卡制）：
//   - Leitner 盒制 box 1..5，间隔 [1,3,7,14,30] 天；答对升盒、答错回盒 1；
//   - 词书 ~20 词一关；闯关 10 题，≥80% 过关、≥90% 三星（80~89 两星）；
//   - 题型 P0 两款：看词选义（choice）/ 看义拼词（spelling）；听写与例句填空 P1。
// 判定「存在 ≠ 生效」在这里的防线：路由层只准调本模块的导出，不自己复算 SRS（唯一实现收口）。

export const SRS_BOX_COUNT = 5;

/** box 1..5 对应的复习间隔（天）；due = 上次作答时间 + 间隔 */
export const SRS_INTERVAL_DAYS = [1, 3, 7, 14, 30] as const;

export const WORDS_PER_LEVEL = 20;
export const DRILL_QUESTIONS_PER_LEVEL = 10;
export const LEVEL_PASS_PCT = 80;
export const LEVEL_THREE_STAR_PCT = 90;

export type SrsWordRow = {
  id: string;
  word: string;
  phonetic?: string | null;
  gloss: string;
  example?: string | null;
  box: number;
  due_at: number | null;
};

/** 答对：升盒（封顶 5），返回新 box 与下次到期时间 */
export function srsAdvance(box: number, now: number): { box: number; dueAt: number } {
  const next = Math.min(SRS_BOX_COUNT, Math.max(1, box) + 1);
  return { box: next, dueAt: now + SRS_INTERVAL_DAYS[next - 1] * 86_400_000 };
}

/** 答错：回盒 1（当天就排，间隔取盒 1 的 1 天） */
export function srsDemote(now: number): { box: number; dueAt: number } {
  return { box: 1, dueAt: now + SRS_INTERVAL_DAYS[0] * 86_400_000 };
}

// ── 答后自评三档（2026-12-27 英语线 P0） ──────────────────────────────────────
// 认识：答对升盒；答错但自认认识保留原盒，按当前盒间隔复习。
// 模糊：答对保持原盒，答错降一盒；间隔取该盒间隔的一半（至少 1 天）。
// 忘了：无论对错都回盒 1，次日重来。

export type SelfRating = 'know' | 'fuzzy' | 'forgot';

export function normalizeSelfRating(value: unknown): SelfRating | null {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === 'know' || v === 'fuzzy' || v === 'forgot') return v;
  return null;
}

export function srsApplySelfRating(
  box: number,
  correct: boolean,
  rating: SelfRating,
  now: number,
): { box: number; dueAt: number } {
  const cur = Math.min(SRS_BOX_COUNT, Math.max(1, Math.round(Number(box) || 1)));
  if (rating === 'forgot') return srsDemote(now);
  if (rating === 'know') {
    if (correct) return srsAdvance(cur, now);
    return { box: cur, dueAt: now + SRS_INTERVAL_DAYS[cur - 1] * 86_400_000 };
  }
  const nextBox = correct ? cur : Math.max(1, cur - 1);
  const days = Math.max(1, Math.ceil(SRS_INTERVAL_DAYS[nextBox - 1] / 2));
  return { box: nextBox, dueAt: now + days * 86_400_000 };
}

/** 统一排期入口：有自评走三档，无自评走原「答对升盒/答错回盒 1」 */
export function srsApplyAnswer(
  box: number,
  correct: boolean,
  rating: unknown,
  now: number,
): { box: number; dueAt: number } {
  const normalized = normalizeSelfRating(rating);
  if (normalized) return srsApplySelfRating(box, correct, normalized, now);
  return correct ? srsAdvance(box, now) : srsDemote(now);
}

/** 是否到期（due_at <= now 视为到期；null 视为已到期——新词没排程就该练） */
export function isDue(w: { box: number; due_at: number | null }, now: number): boolean {
  return w.due_at == null || w.due_at <= now;
}

/** 词数 → 关卡数（向上取整，每关 WORDS_PER_LEVEL 词） */
export function levelCountFor(wordCount: number): number {
  return Math.max(1, Math.ceil(wordCount / WORDS_PER_LEVEL));
}

/** 第 levelNo 关（1-based）对应的词切片区间 [start, end) */
export function levelSlice(levelNo: number, wordCount: number): { start: number; end: number } {
  const start = (Math.max(1, levelNo) - 1) * WORDS_PER_LEVEL;
  return { start, end: Math.min(wordCount, start + WORDS_PER_LEVEL) };
}

/** 正确率 → 星级与是否过关：≥90 三星 / 80~89 两星（过关）/ <80 不过关 */
export function starsFor(correct: number, total: number): { stars: 0 | 1 | 2 | 3; passed: boolean; pct: number } {
  const totalSafe = Math.max(1, total);
  const pct = Math.round((correct / totalSafe) * 100);
  if (pct >= LEVEL_THREE_STAR_PCT) return { stars: 3, passed: true, pct };
  if (pct >= LEVEL_PASS_PCT) return { stars: 2, passed: true, pct };
  // 没过关也留 1 星记录进步（0 星表示未通过本关）
  if (pct >= 60) return { stars: 1, passed: false, pct };
  return { stars: 0, passed: false, pct };
}

export type QuestionKind = 'choice' | 'spelling' | 'dictation' | 'cloze' | 'listening' | 'word_form';

export type DrillQuestion =
  | { kind: 'choice'; qid: string; wordId: string; prompt: string; phonetic?: string | null; options: string[]; bucket?: 'review' | 'wrong' | 'new' }
  | { kind: 'spelling'; qid: string; wordId: string; prompt: string; gloss: string; hint: string; bucket?: 'review' | 'wrong' | 'new' }
  /** 听写：audio=单词本体（前端 TTS 播放，页面不展示该文本）；无语音包时前端整体过滤该题型 */
  | { kind: 'dictation'; qid: string; wordId: string; audio: string; hint: string; bucket?: 'review' | 'wrong' | 'new' }
  /** 例句填空：prompt=挖空例句（目标词替换为 ____），spelling 式作答 */
  | { kind: 'cloze'; qid: string; wordId: string; prompt: string; gloss: string; hint: string; bucket?: 'review' | 'wrong' | 'new' }
  /** 听音选义：audio=单词本体，options=中文释义选项，picked 作答 */
  | { kind: 'listening'; qid: string; wordId: string; audio: string; options: string[]; hint: string; bucket?: 'review' | 'wrong' | 'new' }
  /** 词形变化：看单词/释义写出一种词形变化（复数/过去式/现在分词/比较级等） */
  | { kind: 'word_form'; qid: string; wordId: string; prompt: string; gloss: string; hint: string; bucket?: 'review' | 'wrong' | 'new' };

export type DrillAnswer = {
  qid: string;
  kind: QuestionKind;
  picked?: string;
  typed?: string;
  /** 答后自评三档；缺省按答题对错走原 SRS 规则 */
  selfRating?: SelfRating | null;
};

/** 词形变化候选答案（规则派生；不规则词由调用方数据兜底，暂不自动派生） */
export function wordFormCandidates(w: { word: string; gloss?: string }): string[] {
  const word = String(w.word || '').trim().toLowerCase();
  if (!word || !/^[a-z]+$/.test(word)) return [];
  const gloss = String(w.gloss || '');
  const isVerb = /(^|[\/\s])v\./.test(gloss);
  const isNoun = /(^|[\/\s])n\./.test(gloss);
  const isAdj = /(^|[\/\s])adj\./.test(gloss);
  const set = new Set<string>();
  const add = (x: string) => { if (x && x !== word) set.add(x); };
  const plural = (base: string) => {
    if (/(s|x|z|ch|sh)$/.test(base)) return `${base}es`;
    if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
    return `${base}s`;
  };
  if (isNoun || !isVerb) add(plural(word));
  if (isVerb) {
    add(plural(word));
    add(word.endsWith('e') ? `${word}d` : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ied` : `${word}ed`);
    add(word.endsWith('ie') ? `${word.slice(0, -2)}ying` : word.endsWith('e') && !word.endsWith('ee') ? `${word.slice(0, -1)}ing` : `${word}ing`);
  }
  if (isAdj) {
    if (word.endsWith('e')) { add(`${word}r`); add(`${word}st`); }
    else if (/[^aeiou]y$/.test(word)) { add(`${word.slice(0, -1)}ier`); add(`${word.slice(0, -1)}iest`); }
    else { add(`${word}er`); add(`${word}est`); }
  }
  return [...set];
}

/** 编辑距离（易混词识别用） */
export function editDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const dp = Array.from({ length: s.length + 1 }, (_, i) => i);
  for (let j = 1; j <= t.length; j += 1) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= s.length; i += 1) {
      const tmp = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (s[i - 1] === t[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[s.length];
}

/** 同书内找最像的易混词（编辑距离 ≤2 或共享 ≥4 位前缀；排除自身） */
export function findConfusableWord(
  target: { id: string; word: string; gloss: string },
  words: Array<{ id: string; word: string; gloss: string }>,
): { word: string; gloss: string } | null {
  const base = String(target.word || '').toLowerCase();
  if (!base) return null;
  let best: { word: string; gloss: string; score: number } | null = null;
  for (const w of words) {
    if (w.id === target.id || w.word.toLowerCase() === base) continue;
    const other = w.word.toLowerCase();
    const dist = editDistance(base, other);
    const prefix = base.length >= 4 && other.length >= 4 && base.slice(0, 4) === other.slice(0, 4);
    if (dist > 2 && !prefix) continue;
    const score = dist + (prefix ? 0.5 : 0) + Math.abs(base.length - other.length) * 0.1;
    if (!best || score < best.score) best = { word: w.word, gloss: w.gloss, score };
  }
  return best ? { word: best.word, gloss: best.gloss } : null;
}

type Rng = () => number;

/** Fisher-Yates（注入 rng 供测试确定性；默认 Math.random） */
function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 从干扰池挑最像的 3 个释义（共享汉字越多越靠前，随机打破平局） */
function pickDistractors(targetGloss: string, pool: string[], rng: Rng): string[] {
  const clean = targetGloss.trim();
  const chars = new Set([...clean.replace(/[^\u4e00-\u9fff]/g, '')]);
  const ranked = pool
    .filter((g) => g && g.trim() && g.trim() !== clean)
    .map((g) => {
      let score = 0;
      for (const ch of chars) if (g.includes(ch)) score += 1;
      return { g: g.trim(), score, tie: rng() };
    })
    .sort((a, b) => b.score - a.score || a.tie - b.tie);
  const out: string[] = [];
  for (const r of ranked) {
    if (!out.includes(r.g)) out.push(r.g);
    if (out.length >= 3) break;
  }
  while (out.length < 3) out.push(`选项 ${out.length + 1}`); // 兜底：词库过小时不空卷
  return out;
}

function hintOfWord(word: string): string {
  return `${word.slice(0, 1)}${'＿'.repeat(Math.max(0, word.length - 1))}（${word.length} 个字母）`;
}

function buildQuestionForKind(
  kind: QuestionKind,
  w: SrsWordRow,
  qid: string,
  pool: string[],
  rng: Rng,
): DrillQuestion {
  if (kind === 'choice') {
    const wrongs = pickDistractors(w.gloss, pool, rng);
    const options = shuffle([w.gloss, ...wrongs], rng);
    return { kind: 'choice', qid, wordId: w.id, prompt: w.word, phonetic: w.phonetic ?? null, options };
  }
  if (kind === 'listening') {
    const wrongs = pickDistractors(w.gloss, pool, rng);
    const options = shuffle([w.gloss, ...wrongs], rng);
    return { kind: 'listening', qid, wordId: w.id, audio: w.word, options, hint: '听发音，选中文释义' };
  }
  if (kind === 'dictation') {
    return { kind: 'dictation', qid, wordId: w.id, audio: w.word, hint: `${w.word.length} 个字母` };
  }
  if (kind === 'cloze') {
    const masked = clozeMask(w.example || '', w.word);
    if (masked) return { kind: 'cloze', qid, wordId: w.id, prompt: masked, gloss: w.gloss, hint: hintOfWord(w.word) };
    return { kind: 'spelling', qid, wordId: w.id, prompt: w.gloss, gloss: w.gloss, hint: hintOfWord(w.word) };
  }
  if (kind === 'word_form') {
    const forms = wordFormCandidates(w);
    if (forms.length) {
      return {
        kind: 'word_form', qid, wordId: w.id, prompt: w.word, gloss: w.gloss,
        hint: `写出词形变化（如 ${forms.slice(0, 2).join(' / ')}）`,
      };
    }
    return { kind: 'spelling', qid, wordId: w.id, prompt: w.gloss, gloss: w.gloss, hint: hintOfWord(w.word) };
  }
  return { kind: 'spelling', qid, wordId: w.id, prompt: w.gloss, gloss: w.gloss, hint: hintOfWord(w.word) };
}

/**
 * 生成一关的答题卷：choice 与 spelling 交替，答案判定在 submitDrill（服务端握答案）。
 * @param words 本关词表（≤ WORDS_PER_LEVEL）
 * @param distractorPool 干扰项池（同书其它词的释义；至少需要 3 条不同释义）
 * @param rng 注入随机源
 */
export function genDrillQuestions(
  words: SrsWordRow[],
  distractorPool: string[],
  rng: Rng = Math.random,
  maxQuestions = DRILL_QUESTIONS_PER_LEVEL,
): DrillQuestion[] {
  const pool = distractorPool.filter((g) => g && g.trim());
  const cap = Math.max(1, Math.floor(Number(maxQuestions) || DRILL_QUESTIONS_PER_LEVEL));
  const count = Math.min(cap, words.length);
  const picked = shuffle(words, rng).slice(0, count);
  const questions: DrillQuestion[] = [];
  const kinds: QuestionKind[] = ['choice', 'spelling', 'dictation', 'cloze'];
  for (let i = 0; i < picked.length; i++) {
    const w = picked[i];
    const qid = `q${i + 1}`;
    questions.push(buildQuestionForKind(kinds[i % 4], w, qid, pool, rng));
  }
  return questions;
}

/**
 * 混合题型（2026-12-27 英语线 P0）：六种题型轮换，但**同一个单词题型固定**（按 wordId 哈希），
 * 同一轮内仍会覆盖多种题型；无例句/无词形的词自动退回拼写。
 */
export function genMixedQuestions(
  words: SrsWordRow[],
  distractorPool: string[],
  rng: Rng = Math.random,
  maxQuestions = DRILL_QUESTIONS_PER_LEVEL,
): DrillQuestion[] {
  const pool = distractorPool.filter((g) => g && g.trim());
  const cap = Math.max(1, Math.floor(Number(maxQuestions) || DRILL_QUESTIONS_PER_LEVEL));
  const count = Math.min(cap, words.length);
  const picked = shuffle(words, rng).slice(0, count);
  const kinds: QuestionKind[] = ['choice', 'spelling', 'dictation', 'cloze', 'listening', 'word_form'];
  return picked.map((w, i) => {
    let hash = 0;
    for (const ch of String(w.id || w.word)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const kind = kinds[hash % kinds.length];
    return buildQuestionForKind(kind, w, `q${i + 1}`, pool, rng);
  });
}

/** 例句挖空：整词边界匹配目标词（忽略大小写），挖空失败返回 null */
export function clozeMask(example: string, word: string): string | null {
  if (!example.trim() || !word.trim()) return null;
  const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  if (!re.test(example)) return null;
  return example.replace(re, '____');
}

/** 判一题：choice/listening 比对释义原文（trim）；word_form 比对派生词形；其余忽略大小写比对单词 */
export function judgeAnswer(q: DrillQuestion, a: DrillAnswer, wordById: Map<string, SrsWordRow>): boolean {
  const w = wordById.get(q.wordId);
  if (!w) return false;
  if ((q.kind === 'choice' || q.kind === 'listening') && (a.kind === 'choice' || a.kind === 'listening')) {
    return String(a.picked || '').trim() === w.gloss.trim();
  }
  if (a.kind === 'choice' || a.kind === 'listening') return false;
  const typed = String(a.typed || '').trim().toLowerCase();
  if (!typed) return false;
  if (q.kind === 'word_form') return wordFormCandidates(w).includes(typed);
  return typed === w.word.trim().toLowerCase();
}

// ── 单词卡三态 / 听写闭环（2026-12-27 网盘与工具包调研融入） ──────────────────

/** 已掌握阈值：Leitner 盒 5 即视为已掌握 */
export const WORD_MASTERED_BOX = SRS_BOX_COUNT;

export type WordState = 'new' | 'learning' | 'mastered';

/** box → 三态标签（颜色/形状/文字由前端按此 key 做三重编码） */
export function wordStateOf(box: number): WordState {
  const safe = Number.isFinite(box) ? Math.round(box) : 1;
  if (safe >= WORD_MASTERED_BOX) return 'mastered';
  if (safe <= 1) return 'new';
  return 'learning';
}

/** 距已掌握还差几次答对（每答对一次升一盒） */
export function remainingToMaster(box: number): number {
  const safe = Number.isFinite(box) ? Math.round(box) : 1;
  return Math.max(0, WORD_MASTERED_BOX - Math.max(1, safe));
}

/** 听写参数边界：每词 1–3 遍、间隔 3–15 秒（前后端共用同一口径） */
export const DICTATION_REPEAT_MIN = 1;
export const DICTATION_REPEAT_MAX = 3;
export const DICTATION_INTERVAL_MIN_SEC = 3;
export const DICTATION_INTERVAL_MAX_SEC = 15;

export function clampDictationRepeat(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(DICTATION_REPEAT_MAX, Math.max(DICTATION_REPEAT_MIN, n));
}

export function clampDictationIntervalSec(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 5;
  return Math.min(DICTATION_INTERVAL_MAX_SEC, Math.max(DICTATION_INTERVAL_MIN_SEC, n));
}

/** 听写判分：忽略大小写、首尾空格与连字符/撇号差异 */
export function normalizeDictationAnswer(value: unknown): string {
  return String(value ?? '').trim().toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ');
}

export function isDictationCorrect(input: unknown, expected: unknown): boolean {
  const a = normalizeDictationAnswer(input).replace(/[-']/g, '');
  const b = normalizeDictationAnswer(expected).replace(/[-']/g, '');
  return !!b && a === b;
}

/**
 * 听写提示阶梯：step 0 = 字母数；step 1 = 首字母；step 2 = 前半段字母。
 * 只露提示、不泄完整单词。
 */
export function dictationHint(word: string, step: number): string {
  const clean = String(word || '').trim();
  if (!clean) return '';
  const letters = [...clean];
  const level = Math.max(0, Math.min(2, Math.round(Number(step) || 0)));
  if (level === 0) return `${letters.length} 个字母`;
  if (level === 1) return `${letters[0]}${'＿'.repeat(Math.max(0, letters.length - 1))}（${letters.length} 个字母）`;
  const visible = Math.max(1, Math.ceil(letters.length / 2));
  return `${letters.slice(0, visible).join('')}${'＿'.repeat(Math.max(0, letters.length - visible))}（${letters.length} 个字母）`;
}
