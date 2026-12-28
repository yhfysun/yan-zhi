// 英语单词线 P1 增强（2026-12-27，方案 §2.1 P1）：
//  1) AI 导入解析：三字段「英文 | 词性 | 汉语」解析/提示词/预览/去重（纯函数，不触网）
//  2) AI 双语例句：走模型网关 + learning_word_example_cache 缓存；学习偏好关闭后只读缓存不联网
//  3) 词汇量自测：抽 30 词自评 → 估算词汇量（结果写 learning_profile）
//  4) 打卡热力图 + 成就徽章（按 learning_word_answer 聚合）
//  5) CSV 导出（BOM/转义）与内置词库重建（保留星标/错题/进度）
// 本文件只做这五项；词表/星标/SRS 的唯一实现仍在 service.ts 与 srs.ts，不在此重复。
import { db } from '../db.js';
import { extractJsonArray } from './ai.js';
import { loadModelRow } from '../services/model-row.js';
import { chatViaRow } from '../services/llm-call.js';
import { BUILTIN_WORDBOOKS } from './data/wordbooks.js';
import { listAllBookWords } from './service.js';
import { WORD_MASTERED_BOX } from './srs.js';

// ── 1) 三字段导入解析 ─────────────────────────────────────────────────────

/** 一键复制给 AI 的提示词：让外部模型把词表整理成三字段格式（用户粘贴回来即可预览导入） */
export const WORD_IMPORT_PROMPT = [
  '请把下面的词表整理为纯文本，每行一个词，严格使用三字段格式：',
  '英文单词 | 词性 | 汉语释义',
  '例：apple | n. | 苹果',
  '要求：不要编号、不要表头、不要解释；词性用 n./v./adj./adv./prep./conj./pron./num./phr. 这类缩写；',
  '同一单词只保留一行；音标可省略；短语也可（如 take off | phr. | 起飞；脱下）。',
].join('\n');

export interface ParsedImportWord {
  word: string;
  pos: string;
  meaning: string;
  /** 落库用：有词性时合并成「n. 苹果」 */
  gloss: string;
}

export interface ParsedImportResult {
  entries: ParsedImportWord[];
  duplicates: Array<{ word: string; reason: 'in-text' | 'exists' }>;
  invalid: Array<{ line: number; raw: string; reason: string }>;
}

const IMPORT_FIELD_SPLIT = /\s*[|｜\t]\s*/;
const MAX_IMPORT_LINES = 2000;
const MAX_IMPORT_ENTRIES = 500;

/**
 * 解析三字段（或两字段）词表文本：`英文 | 词性 | 汉语`。
 * 纯函数：不写库、不联网；`existing` 用于标出词书里已存在的重复词（去重提示，由调用方决定是否合并）。
 * 容错：全角竖线/制表符分隔；两字段（英文 | 汉语）视为缺词性；表头行/注释行/空行忽略；
 * 单词须含拉丁字母且 ≤60 字符，释义非空。
 */
export function parseThreeFieldWords(text: string, existing: string[] = []): ParsedImportResult {
  const rawLines = String(text || '').replace(/\r\n?/g, '\n').split('\n').slice(0, MAX_IMPORT_LINES);
  const known = new Set(existing.map((w) => w.trim().toLowerCase()).filter(Boolean));
  const seen = new Set<string>();
  const entries: ParsedImportWord[] = [];
  const duplicates: ParsedImportResult['duplicates'] = [];
  const invalid: ParsedImportResult['invalid'] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i].trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;
    // 表头行：「英文 | 词性 | 汉语」「单词|释义」之类
    if (/^(英文|单词|word|english)\s*[|｜\t]\s*(词性|释义|汉语|中文|meaning)?/i.test(raw)) continue;
    const parts = raw.split(IMPORT_FIELD_SPLIT).map((s) => s.trim());
    let word = parts[0] || '';
    let pos = '';
    let meaning = '';
    if (parts.length >= 3) {
      pos = parts[1] || '';
      meaning = parts.slice(2).filter(Boolean).join(' ');
    } else if (parts.length === 2) {
      // 「word | n. 苹果」/「word | 苹果」都接受：词性可从释义开头拆出来
      const rest = parts[1] || '';
      const m = rest.match(/^((?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|interj|phr|aux|modal)\.?)\s*(.+)$/i);
      if (m) {
        pos = m[1];
        meaning = m[2].trim();
      } else {
        meaning = rest;
      }
    } else {
      invalid.push({ line: i + 1, raw, reason: '缺少释义（需要「英文 | 词性 | 汉语」）' });
      continue;
    }
    word = word.replace(/^[•\-*\d.、)\s]+/, '').trim();
    meaning = meaning.trim();
    if (!word || !/[A-Za-z]/.test(word) || word.length > 60) {
      invalid.push({ line: i + 1, raw, reason: '单词不合法（需含英文字母且 ≤60 字符）' });
      continue;
    }
    if (!meaning) {
      invalid.push({ line: i + 1, raw, reason: '释义为空' });
      continue;
    }
    if (meaning.length > 300) meaning = meaning.slice(0, 300);
    const key = word.toLowerCase();
    if (seen.has(key)) {
      duplicates.push({ word, reason: 'in-text' });
      continue;
    }
    seen.add(key);
    if (known.has(key)) {
      duplicates.push({ word, reason: 'exists' });
      continue;
    }
    if (entries.length >= MAX_IMPORT_ENTRIES) {
      invalid.push({ line: i + 1, raw, reason: `超过单次导入上限（${MAX_IMPORT_ENTRIES} 条）` });
      continue;
    }
    const gloss = pos ? `${pos} ${meaning}` : meaning;
    entries.push({ word, pos, meaning, gloss });
  }
  return { entries, duplicates, invalid };
}

// ── 2) AI 双语例句（带缓存 / 可关） ───────────────────────────────────────

export interface StudyPref {
  aiExamples: boolean;
  updatedAt: number;
}

export function getStudyPref(userId: string): StudyPref {
  const row = db.prepare('SELECT ai_examples, updated_at FROM learning_study_pref WHERE user_id = ?')
    .get(userId) as { ai_examples: number; updated_at: number } | undefined;
  return { aiExamples: row ? Number(row.ai_examples) === 1 : true, updatedAt: row?.updated_at || 0 };
}

export function setStudyPref(userId: string, patch: { aiExamples?: boolean }): StudyPref {
  const cur = getStudyPref(userId);
  const next: StudyPref = {
    aiExamples: patch.aiExamples !== undefined ? !!patch.aiExamples : cur.aiExamples,
    updatedAt: Date.now(),
  };
  db.prepare(
    `INSERT INTO learning_study_pref (user_id, ai_examples, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET ai_examples = excluded.ai_examples, updated_at = excluded.updated_at`,
  ).run(userId, next.aiExamples ? 1 : 0, next.updatedAt);
  return next;
}

export interface BilingualExample {
  word: string;
  example: string;
  translation: string;
  source: 'cache' | 'ai' | 'disabled' | 'missing';
}

export function listCachedExamples(words: string[]): Map<string, { example: string; translation: string; source: string }> {
  const out = new Map<string, { example: string; translation: string; source: string }>();
  const list = [...new Set(words.map((w) => w.trim().toLowerCase()).filter(Boolean))].slice(0, 60);
  for (const w of list) {
    const row = db.prepare('SELECT example, translation, source FROM learning_word_example_cache WHERE word = ?')
      .get(w) as { example: string; translation: string; source: string } | undefined;
    if (row) out.set(w, row);
  }
  return out;
}

/**
 * 取/生成 AI 双语例句：命中缓存直接用；未命中且 AI 开关关闭 → source='disabled'（绝不联网）；
 * 开启则一次模型调用批量补齐并写缓存。`force` 忽略缓存重新生成。
 */
export async function aiBilingualExamples(
  userId: string,
  words: string[],
  opts: { force?: boolean } = {},
): Promise<{ items: BilingualExample[]; aiEnabled: boolean; fromCache: number; aiCalls: number }> {
  const pref = getStudyPref(userId);
  const cleaned = [...new Set(words.map((w) => w.trim()).filter((w) => w && w.length <= 60))].slice(0, 30);
  const result: BilingualExample[] = [];
  const cached = opts.force ? new Map<string, { example: string; translation: string; source: string }>() : listCachedExamples(cleaned);
  const missing: string[] = [];
  for (const w of cleaned) {
    const hit = cached.get(w.toLowerCase());
    if (hit) result.push({ word: w, example: hit.example, translation: hit.translation, source: 'cache' });
    else missing.push(w);
  }
  let aiCalls = 0;
  if (missing.length && pref.aiExamples) {
    const model = loadModelRow(userId);
    if (!model) throw new Error('没有可用的 LLM（请先在「模型平台」配置并启用一个对话模型）');
    aiCalls = 1;
    const { content } = await chatViaRow(model, [
      { role: 'system', content: '你是英语词典编辑。严格只输出 JSON 数组，不要解释、不要代码块。' },
      {
        role: 'user',
        content: `为下列单词各写一个自然、简短的英文例句（不超过 18 词）并附简体中文翻译，同时给出例句里该词的词形变化说明（没有就空字符串）。
只输出 JSON 数组，每项：{"word":"原词","example":"英文例句","translation":"中文翻译"}
单词：${JSON.stringify(missing)}`,
      },
    ], { maxTokens: 1500, signal: AbortSignal.timeout(90_000) });
    const arr = extractJsonArray(content) || [];
    const byWord = new Map<string, { example: string; translation: string }>();
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const w = String(o.word || '').trim();
      const example = String(o.example || '').trim();
      const translation = String(o.translation || '').trim();
      if (w && example) byWord.set(w.toLowerCase(), { example, translation });
    }
    const ins = db.prepare(
      `INSERT INTO learning_word_example_cache (word, example, translation, source, created_at) VALUES (?, ?, ?, 'ai', ?)
       ON CONFLICT(word) DO UPDATE SET example = excluded.example, translation = excluded.translation, source = excluded.source, created_at = excluded.created_at`,
    );
    for (const w of missing) {
      const got = byWord.get(w.toLowerCase());
      if (!got) {
        result.push({ word: w, example: '', translation: '', source: 'missing' });
        continue;
      }
      ins.run(w.toLowerCase(), got.example, got.translation, Date.now());
      result.push({ word: w, example: got.example, translation: got.translation, source: 'ai' });
    }
  } else {
    for (const w of missing) result.push({ word: w, example: '', translation: '', source: 'disabled' });
  }
  // 保持调用方给的顺序
  const order = new Map(cleaned.map((w, i) => [w, i]));
  result.sort((a, b) => (order.get(a.word) ?? 0) - (order.get(b.word) ?? 0));
  return { items: result, aiEnabled: pref.aiExamples, fromCache: cached.size, aiCalls };
}

// ── 3) 词汇量自测 ─────────────────────────────────────────────────────────

export const VOCAB_TEST_SAMPLE_SIZE = 30;

/** 估算词汇量：按样本认识比例外推整本书词量（纯函数；<200 取整，否则取整到十位） */
export function estimateVocabFromSample(known: number, total: number, bookTotal: number): number {
  if (total <= 0 || bookTotal <= 0) return 0;
  const k = Math.max(0, Math.min(total, Math.round(known)));
  const raw = (k / total) * bookTotal;
  return raw < 200 ? Math.round(raw) : Math.round(raw / 10) * 10;
}

/** 抽词自测：按固定步长系统抽样（同书同规模结果稳定，便于复测对比），只给词面不给释义 */
export function createVocabSelfTest(
  userId: string,
  bookId: string,
  count = VOCAB_TEST_SAMPLE_SIZE,
): { bookId: string; total: number; sampleSize: number; words: Array<{ id: string; word: string; phonetic: string | null }> } {
  const all = listAllBookWords(userId, bookId);
  const n = Math.max(5, Math.min(100, Math.floor(count) || VOCAB_TEST_SAMPLE_SIZE));
  const total = all.length;
  if (!total) return { bookId, total: 0, sampleSize: 0, words: [] };
  const size = Math.min(n, total);
  const step = total / size;
  const picked: typeof all = [];
  const used = new Set<string>();
  for (let i = 0; i < size; i += 1) {
    const idx = Math.min(total - 1, Math.floor(i * step));
    const w = all[idx];
    if (!w || used.has(w.id)) continue;
    used.add(w.id);
    picked.push(w);
  }
  return {
    bookId,
    total,
    sampleSize: picked.length,
    words: picked.map((w) => ({ id: w.id, word: w.word, phonetic: w.phonetic })),
  };
}

/** 提交自测：按认识数估算词汇量并写 learning_profile（vocab_estimate / vocab_tested_at） */
export function submitVocabSelfTest(
  userId: string,
  input: { bookId: string; total: number; known: number },
): { estimate: number; bookTotal: number; known: number; total: number; testedAt: number } {
  const all = listAllBookWords(userId, input.bookId);
  const bookTotal = all.length;
  const total = Math.floor(Number(input.total) || 0);
  const known = Math.floor(Number(input.known) || 0);
  if (total <= 0 || total > 200) throw new Error('自测样本数不合法');
  if (known < 0 || known > total) throw new Error('认识数不合法');
  const estimate = estimateVocabFromSample(known, total, bookTotal);
  const testedAt = Date.now();
  db.prepare(
    `INSERT INTO learning_profile (user_id, cefr, goals, updated_at, vocab_estimate, vocab_tested_at) VALUES (?, NULL, NULL, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET vocab_estimate = excluded.vocab_estimate, vocab_tested_at = excluded.vocab_tested_at`,
  ).run(userId, testedAt, estimate, testedAt);
  return { estimate, bookTotal, known, total, testedAt };
}

export function getVocabSelfTestResult(userId: string): { estimate: number | null; testedAt: number | null } {
  const row = db.prepare('SELECT vocab_estimate, vocab_tested_at FROM learning_profile WHERE user_id = ?')
    .get(userId) as { vocab_estimate: number | null; vocab_tested_at: number | null } | undefined;
  return { estimate: row?.vocab_estimate ?? null, testedAt: row?.vocab_tested_at ?? null };
}

// ── 4) 打卡热力图 + 成就 ──────────────────────────────────────────────────

function dayKeyLocal(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface WordActivity {
  calendar: Array<{ date: string; count: number; correct: number }>;
  streakDays: number;
  bestStreak: number;
  activeDays: number;
  totalAnswers: number;
  achievements: Array<{ id: string; title: string; description: string; unlocked: boolean; progress: number; target: number }>;
}

/**
 * 打卡热力图（近 `days` 天，升序）+ 连续/最长打卡 + 成就徽章。
 * 统计口径 = learning_word_answer（真正做过题才算打卡，打开页面不算）。
 */
export function getWordActivity(userId: string, bookId: string, days = 365, now = Date.now()): WordActivity {
  const span = Math.max(7, Math.min(730, Math.floor(days) || 365));
  const rows = db.prepare(
    'SELECT correct, created_at FROM learning_word_answer WHERE user_id = ? AND book_id = ?',
  ).all(userId, bookId) as Array<{ correct: number; created_at: number }>;
  const byDay = new Map<string, { count: number; correct: number }>();
  let totalAnswers = 0;
  let totalCorrect = 0;
  for (const r of rows) {
    totalAnswers += 1;
    const ok = Number(r.correct) === 1;
    if (ok) totalCorrect += 1;
    const key = dayKeyLocal(r.created_at);
    const cur = byDay.get(key) || { count: 0, correct: 0 };
    cur.count += 1;
    if (ok) cur.correct += 1;
    byDay.set(key, cur);
  }
  const calendar: WordActivity['calendar'] = [];
  const dayMs = 86_400_000;
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  for (let i = span - 1; i >= 0; i -= 1) {
    const key = dayKeyLocal(todayStart.getTime() - i * dayMs);
    const v = byDay.get(key);
    calendar.push({ date: key, count: v?.count || 0, correct: v?.correct || 0 });
  }
  // 连续打卡：从今天（或昨天）往前数连续有答题的天数；最长连续：全量有答题日的最长连段
  const activeKeys = [...byDay.keys()].sort();
  let bestStreak = 0;
  let run = 0;
  let prevMs: number | null = null;
  for (const k of activeKeys) {
    const ms = new Date(`${k}T00:00:00`).getTime();
    if (prevMs !== null && Math.round((ms - prevMs) / dayMs) === 1) run += 1;
    else run = 1;
    bestStreak = Math.max(bestStreak, run);
    prevMs = ms;
  }
  let streakDays = 0;
  let cursor = todayStart.getTime();
  if (!byDay.has(dayKeyLocal(cursor))) cursor -= dayMs; // 今天还没做：从昨天起算，不打断连续
  for (;;) {
    const k = dayKeyLocal(cursor);
    if (!byDay.has(k)) break;
    streakDays += 1;
    cursor -= dayMs;
  }
  const mastered = (db.prepare(
    'SELECT COUNT(*) AS c FROM learning_word WHERE user_id = ? AND book_id = ? AND box >= ?',
  ).get(userId, bookId, WORD_MASTERED_BOX) as { c: number }).c;
  const achievements = [
    { id: 'first-answer', title: '迈出第一步', description: '完成第一题', progress: totalAnswers, target: 1 },
    { id: 'streak-3', title: '三日不断', description: '连续打卡 3 天', progress: streakDays, target: 3 },
    { id: 'streak-7', title: '一周坚持', description: '连续打卡 7 天', progress: streakDays, target: 7 },
    { id: 'streak-30', title: '月度习惯', description: '连续打卡 30 天', progress: streakDays, target: 30 },
    { id: 'correct-100', title: '百题答对', description: '累计答对 100 题', progress: totalCorrect, target: 100 },
    { id: 'mastered-20', title: '掌握二十词', description: '掌握 20 个单词', progress: mastered, target: 20 },
  ].map((a) => ({ ...a, progress: Math.min(a.progress, a.target), unlocked: a.progress >= a.target }));
  return {
    calendar,
    streakDays,
    bestStreak,
    activeDays: byDay.size,
    totalAnswers,
    achievements,
  };
}

// ── 5) CSV 导出 + 内置词库重建 ────────────────────────────────────────────

/** CSV 单元格转义：含逗号/引号/换行时包双引号并翻倍内部引号 */
export function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 整本词表导出 CSV（带 UTF-8 BOM，Excel 直接打开不乱码） */
export function exportBookCsv(userId: string, bookId: string): string {
  const rows = listAllBookWords(userId, bookId);
  const header = ['单词', '音标', '释义', '例句', '状态', '星标', '屏蔽', '助记'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push([
      csvCell(r.word),
      csvCell(r.phonetic || ''),
      csvCell(r.gloss),
      csvCell(r.example || ''),
      csvCell(r.state),
      r.starred ? '是' : '',
      r.banned ? '是' : '',
      csvCell(r.note || ''),
    ].join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * 重建内置词库：按内容包重新对齐内置书元数据并清掉内容包已不存在的陈旧进度行，
 * 保留星标/错题/已有进度（按 word 对齐的 learning_word 进度、learning_word_mark、learning_word_answer 都不动）。
 * 自定义/导入词书拒绝（数据全在库里，重建无意义且危险）。
 */
export function rebuildBuiltinBook(userId: string, bookId: string): { bookId: string; wordCount: number; removedStale: number; keptProgress: number } {
  const book = db.prepare('SELECT id, kind FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)')
    .get(bookId, userId) as { id: string; kind: string } | undefined;
  if (!book) throw new Error('词书不存在或无权访问');
  const pack = BUILTIN_WORDBOOKS.find((b) => b.id === bookId);
  if (book.kind !== 'builtin' || !pack) throw new Error('只能重建内置词库（自建词库不受影响）');
  const packWords = new Set(pack.words.map((w) => w.word));
  db.prepare(
    `INSERT INTO word_book (id, user_id, name, kind, course, level, created_at) VALUES (?, NULL, ?, 'builtin', ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, course = excluded.course, level = excluded.level`,
  ).run(pack.id, pack.name, pack.course, pack.level, Date.now());
  const rows = db.prepare('SELECT id, word FROM learning_word WHERE user_id = ? AND book_id = ?')
    .all(userId, bookId) as Array<{ id: string; word: string }>;
  const del = db.prepare('DELETE FROM learning_word WHERE id = ?');
  let removedStale = 0;
  let keptProgress = 0;
  const tx = db.transaction(() => {
    for (const r of rows) {
      if (packWords.has(r.word)) keptProgress += 1;
      else {
        del.run(r.id);
        removedStale += 1;
      }
    }
  });
  tx();
  return { bookId, wordCount: pack.words.length, removedStale, keptProgress };
}
