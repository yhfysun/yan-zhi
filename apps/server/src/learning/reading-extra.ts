// 阅读线 P1 增强（2026-12-27，方案 §2.2 / §2.3）：
//  1) 翻译（文言文↔现代汉语 / 中英互译）：reading_translation_cache 按段落哈希缓存，命中不重复请求模型
//  2) 随读测验：规则出题（选词填空，干扰项取自同章其他词）+ 判分（错题可回顾），默认不联网
//  3) 阅读问答（划选提问 / 带引用定位）：客户端传编号段落上下文，回答必须带 [n] 引用并回传引用清单
// 模型调用统一走 loadModelRow + chatViaRow（与 learning/ai.ts 同口径），失败如实抛错。
import crypto from 'node:crypto';
import { db } from '../db.js';
import { chatViaRow } from '../services/llm-call.js';
import { loadModelRow } from '../services/model-row.js';

// ── 1) 翻译 + 缓存 ────────────────────────────────────────────────────────

export type ReadingTranslateMode = 'classical_to_modern' | 'modern_to_classical' | 'en_zh' | 'zh_en';

const MODE_LABEL: Record<ReadingTranslateMode, string> = {
  classical_to_modern: '文言文→现代汉语',
  modern_to_classical: '现代汉语→文言文',
  en_zh: '英文→简体中文',
  zh_en: '简体中文→英文',
};

export function normalizeReadingTranslateMode(raw: unknown): ReadingTranslateMode {
  const v = String(raw || '').trim();
  return v in MODE_LABEL ? (v as ReadingTranslateMode) : 'classical_to_modern';
}

export function paragraphHash(text: string): string {
  return crypto.createHash('sha1').update(String(text || '').trim()).digest('hex').slice(0, 32);
}

function extractJsonArrayLoose(raw: string): unknown[] | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const text = (fenced ? fenced[1] : raw).trim();
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface ReadingTranslateResult {
  mode: ReadingTranslateMode;
  translations: string[];
  cached: number;
  aiCalls: number;
}

/** 逐段翻译（保持段落一一对应）：缓存命中直接用，缺失段落一次模型调用批量补齐并写缓存 */
export async function translateReadingParagraphs(
  userId: string,
  input: { bookId: string; chapterIndex?: number; mode?: ReadingTranslateMode; paragraphs: string[]; force?: boolean },
): Promise<ReadingTranslateResult> {
  const mode = normalizeReadingTranslateMode(input.mode);
  const bookId = String(input.bookId || '').trim() || 'unknown';
  const chapterIndex = Math.max(0, Math.floor(Number(input.chapterIndex) || 0));
  const paragraphs = (Array.isArray(input.paragraphs) ? input.paragraphs : []).map((p) => String(p || '').trim());
  if (!paragraphs.length || paragraphs.length > 60) throw new Error('每批最多翻译 60 段');
  if (paragraphs.some((p) => !p)) throw new Error('段落不能为空');
  if (paragraphs.some((p) => p.length > 3000)) throw new Error('单段过长（≤3000 字符）');
  const hashes = paragraphs.map(paragraphHash);
  const cache = new Map<string, string>();
  if (!input.force) {
    const q = db.prepare(
      'SELECT para_hash, text FROM reading_translation_cache WHERE user_id = ? AND book_id = ? AND target_lang = ? AND para_hash = ?',
    );
    for (const h of new Set(hashes)) {
      const row = q.get(userId, bookId, mode, h) as { text: string } | undefined;
      if (row) cache.set(h, row.text);
    }
  }
  const missingIdx: number[] = [];
  const missingParas: string[] = [];
  paragraphs.forEach((p, i) => {
    if (!cache.has(hashes[i])) {
      missingIdx.push(i);
      missingParas.push(p);
    }
  });
  let aiCalls = 0;
  if (missingParas.length) {
    const model = loadModelRow(userId);
    if (!model) throw new Error('没有可用的 LLM（请先在「模型平台」配置并启用一个对话模型）');
    aiCalls = 1;
    const { content } = await chatViaRow(model, [
      {
        role: 'system',
        content: `你是专业翻译。任务：${MODE_LABEL[mode]}。保持段落数量与顺序一一对应，译文自然准确；只输出 JSON 字符串数组，不要解释。`,
      },
      { role: 'user', content: JSON.stringify(missingParas) },
    ], { maxTokens: 6000, signal: AbortSignal.timeout(180_000) });
    const arr = extractJsonArrayLoose(content);
    if (!arr || arr.length !== missingParas.length) throw new Error('模型返回的段落译文不完整，请重试');
    const ins = db.prepare(
      `INSERT INTO reading_translation_cache (user_id, book_id, chapter_index, para_hash, target_lang, text, provider, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ai', ?)
       ON CONFLICT(user_id, book_id, target_lang, para_hash) DO UPDATE SET text = excluded.text, provider = excluded.provider, created_at = excluded.created_at`,
    );
    missingIdx.forEach((idx, j) => {
      const text = String(arr[j] ?? '').trim();
      if (!text) throw new Error(`第 ${idx + 1} 段译文为空，请重试`);
      cache.set(hashes[idx], text);
      ins.run(userId, bookId, chapterIndex, hashes[idx], mode, text, Date.now());
    });
  }
  return {
    mode,
    translations: hashes.map((h) => cache.get(h) || ''),
    cached: paragraphs.length - missingParas.length,
    aiCalls,
  };
}

// ── 2) 随读测验（规则出题 + 判分，默认本地不联网） ───────────────────────

export interface ReadingQuizQuestion {
  id: string;
  kind: 'cloze';
  paragraphIndex: number;
  sentence: string;
  answer: string;
  options: string[];
}

function splitSentences(paragraphs: string[]): Array<{ paragraphIndex: number; text: string }> {
  const out: Array<{ paragraphIndex: number; text: string }> = [];
  paragraphs.forEach((p, idx) => {
    const parts = String(p || '')
      .split(/(?<=[。！？!?；;\.])\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 8);
    for (const s of parts) out.push({ paragraphIndex: idx, text: s });
  });
  return out;
}

function candidateWords(sentences: Array<{ text: string }>): string[] {
  const freq = new Map<string, number>();
  for (const s of sentences) {
    // 中英混排：中文按 2~4 字词块（去虚词），英文按 ≥4 字母单词
    for (const m of s.text.matchAll(/\b[A-Za-z][A-Za-z'-]{3,}\b/g)) {
      const w = m[0];
      if (/^(this|that|with|from|have|been|were|they|them|there|their|which|would|could|should|about|after|before|where|when|what|will|your|into|than|then)$/i.test(w)) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
    for (const m of s.text.matchAll(/[\u4e00-\u9fff]{2,4}/g)) {
      const w = m[0];
      if (/^(我们|你们|他们|这个|那个|一个|可以|因为|所以|但是|如果|就是|不是|没有|已经|什么|怎么|这样|那样|自己|时候|起来|出来|下来|过来|这里|那里)$/.test(w)) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .map(([w]) => w);
}

/**
 * 纯规则出题（不联网、可单测）：从段落里挑句子，把高频实词挖空成 4 选 1 填空，
 * 干扰项优先取同章其他候选词；同一答案不重复出题。不足时如实少出（不编题）。
 */
export function buildReadingQuiz(paragraphs: string[], count = 5): ReadingQuizQuestion[] {
  const cleaned = (Array.isArray(paragraphs) ? paragraphs : []).map((p) => String(p || '').trim()).filter(Boolean);
  const sentences = splitSentences(cleaned);
  const pool = candidateWords(sentences);
  if (sentences.length < 1 || pool.length < 4) return [];
  const want = Math.max(1, Math.min(20, Math.floor(count) || 5));
  const questions: ReadingQuizQuestion[] = [];
  const usedAnswers = new Set<string>();
  // 长句优先（信息量足够），同一段落尽量不重复
  const ordered = [...sentences].sort((a, b) => b.text.length - a.text.length);
  for (const s of ordered) {
    if (questions.length >= want) break;
    const answer = pool.find((w) => !usedAnswers.has(w) && s.text.includes(w));
    if (!answer) continue;
    const distractors = pool.filter((w) => w !== answer && !usedAnswers.has(w) && w !== answer).slice(0, 3);
    // 候选不足 3 个干扰项时从全池补齐（可能与题库词重复，但不与答案相同）
    const extra = pool.filter((w) => w !== answer && !distractors.includes(w));
    while (distractors.length < 3 && extra.length) distractors.push(extra.shift() as string);
    if (distractors.length < 3) continue;
    const options = [answer, ...distractors].sort((a, b) => a.localeCompare(b));
    usedAnswers.add(answer);
    questions.push({
      id: `rq_${questions.length}_${s.paragraphIndex}`,
      kind: 'cloze',
      paragraphIndex: s.paragraphIndex,
      sentence: s.text.replace(answer, '______'),
      answer,
      options,
    });
  }
  return questions;
}

export interface ReadingQuizGradeResult {
  total: number;
  correct: number;
  wrong: Array<{ id: string; answer: string; given: string; sentence: string }>;
}

/** 判分 + 错题回顾清单（纯函数） */
export function gradeReadingQuiz(
  questions: ReadingQuizQuestion[],
  answers: Record<string, string>,
): ReadingQuizGradeResult {
  const wrong: ReadingQuizGradeResult['wrong'] = [];
  let correct = 0;
  for (const q of questions) {
    const given = String(answers?.[q.id] ?? '').trim();
    if (given && given === q.answer) correct += 1;
    else wrong.push({ id: q.id, answer: q.answer, given, sentence: q.sentence });
  }
  return { total: questions.length, correct, wrong };
}

// ── 3) 阅读问答（划选提问 / 带引用定位） ──────────────────────────────────

export interface ReadingContextParagraph {
  chapterIndex: number;
  paragraphIndex: number;
  text: string;
}

export interface ReadingAskResult {
  answer: string;
  citations: Array<{ index: number; chapterIndex: number; paragraphIndex: number; snippet: string }>;
}

/**
 * 阅读问答：客户端把带编号的上下文段落传上来（限定范围，不外传整本书）；
 * 回答必须带 [n] 引用，返回时把引用映射回章节/段落，前端可点击跳回原文。
 */
export async function askReadingQuestion(
  userId: string,
  input: { question: string; context: ReadingContextParagraph[]; selection?: string },
): Promise<ReadingAskResult> {
  const question = String(input.question || '').trim();
  if (!question) throw new Error('问题不能为空');
  if (question.length > 500) throw new Error('问题过长（≤500 字）');
  const ctx = (Array.isArray(input.context) ? input.context : [])
    .map((c, i) => ({
      index: i + 1,
      chapterIndex: Math.max(0, Math.floor(Number(c?.chapterIndex) || 0)),
      paragraphIndex: Math.max(0, Math.floor(Number(c?.paragraphIndex) || 0)),
      text: String(c?.text || '').trim().slice(0, 4000),
    }))
    .filter((c) => !!c.text)
    .slice(0, 30);
  if (!ctx.length) throw new Error('缺少上下文段落（只发送与问题相关的段落，不传整本书）');
  const selection = String(input.selection || '').trim().slice(0, 1000);
  const model = loadModelRow(userId);
  if (!model) throw new Error('没有可用的 LLM（请先在「模型平台」配置并启用一个对话模型）');
  const numbered = ctx.map((c) => `[${c.index}] ${c.text}`).join('\n');
  const { content } = await chatViaRow(model, [
    {
      role: 'system',
      content: '你是严谨的阅读助手。只依据用户提供的编号段落回答，引用处必须标注 [编号]；段落里没有依据就明确说「文中未提及」，不要编造。',
    },
    {
      role: 'user',
      content: `问题：${question}\n${selection ? `划选原文：${selection}\n` : ''}段落：\n${numbered}`,
    },
  ], { maxTokens: 1200, signal: AbortSignal.timeout(90_000) });
  const answer = content.trim();
  const citations: ReadingAskResult['citations'] = [];
  const seen = new Set<number>();
  for (const m of answer.matchAll(/\[(\d{1,2})\]/g)) {
    const idx = Number(m[1]);
    if (idx < 1 || idx > ctx.length || seen.has(idx)) continue;
    seen.add(idx);
    const c = ctx[idx - 1];
    citations.push({
      index: idx,
      chapterIndex: c.chapterIndex,
      paragraphIndex: c.paragraphIndex,
      snippet: c.text.slice(0, 80),
    });
  }
  citations.sort((a, b) => a.index - b.index);
  return { answer, citations };
}
