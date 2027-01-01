// 学习模式接口（docs/英语学习模式方案-2026-11-08.md）。
// 业务规则唯一实现在 ../learning/srs.ts（纯）+ ../learning/service.ts（读写编排）；
// 本文件只做参数校验与 HTTP 编排，禁止自己复算盒数/星级/切关。
import { Router } from 'express';
import { authMiddleware, isLoopbackRequest } from '../auth.js';
import { executionProfileForRequest, isHostedNetworkProfile } from '../execution-profile.js';
import {
  upsertProfile, getProfileWithStreak,
  listWordBooks, createCustomBook, addWordToBook,
  getLevels, getDrill, submitDrill,
  countDueWords, getReviewDrill, submitReviewDrill,
  listErrors, addError,
  listBookWords, deleteCustomBook,
  listAllBookWords,
  getWordDetail, getDictationWords, submitDictation, setBookExamAt,
  getDailyPlan, setDailyPlanQuotas, submitDailyPlan, setDailyPlanReminder,
  setWordMark, getWordReport, createLearningBackup, listLearningBackups, restoreLearningBackup,
  getLearningContext, getCourses, getSubjects,
  checkDrillAnswer, checkReviewAnswer,
  listLessonProgress, updateLessonProgress,
} from '../learning/service.js';
import { listSceneCards, GRAMMAR_POINTS, READING_PASSAGES } from '../learning/curriculum.js';
import { ENGLISH_TRACKS, getEnglishPath, normalizeEnglishTrack } from '../learning/english-path.js';
import { LEARNING_EDGE_VOICE, LEARNING_TTS_SPEEDS, normalizeEnglishTtsText, normalizeLearningTtsSpeed, resolveBundledEdgeTts, resolveBundledPython, synthesizeBundledEnglishEdge } from '../learning/english-tts.js';
import { ENGLISH_PHONIC_CHART } from '../learning/phonics-chart.js';
import { previewTtsPack } from '../services/tts-packs.js';
import { fetchOutbound, readResponseBytesLimited } from '../services/outbound-url.js';
import { aiExtractWords, aiLookupWord, aiTranslateParagraphs } from '../learning/ai.js';
import {
  normalizeReadingTranslateMode, translateReadingParagraphs, buildReadingQuiz, gradeReadingQuiz, askReadingQuestion,
} from '../learning/reading-extra.js';
import {
  WORD_IMPORT_PROMPT, parseThreeFieldWords, getStudyPref, setStudyPref, aiBilingualExamples,
  createVocabSelfTest, submitVocabSelfTest, getVocabSelfTestResult, getWordActivity,
  exportBookCsv, rebuildBuiltinBook,
} from '../learning/vocab-extra.js';
import { listExamPapers, getExamPaper, submitExamPaper, type ExamType } from '../learning/exams.js';
import { SOFT_MATERIALS, getSoftMaterial } from '../learning/exam-papers-extra.js';
import { SOFT_EXAM_REGIONS, getSoftExamLiveInfo } from '../learning/soft-exam-live.js';
import { listSecurityPaths, getSecurityPath } from '../learning/security-curriculum.js';
import { transcribeVoiceAudio } from '../services/voice-transcribe.js';
import { scorePronunciation } from '../learning/pronunciation.js';
import {
  normalizeBookSource,
  parseBookSourceBatch,
  type NormalizedBookSource,
} from '../learning/book-source-engine.js';
import {
  createBookSourceService,
  fetchRemoteSourceText,
  type BuiltinSourceInput,
} from '../learning/book-source-service.js';
import { ingestChaptersToKb } from '../learning/book-knowledge-ingest.js';
import type { DrillAnswer } from '../learning/srs.js';
import {
  listDictionaries, importStarDict, importMdx, deleteDictionary, lookupDictionary,
} from '../learning/dictionary.js';
import {
  createAnnotation, listAnnotations, updateAnnotation, deleteAnnotation, promoteAnnotationToNote,
  listReadingStates, upsertReadingState, deleteReadingState, syncReadingState,
  listBookmarks, createBookmark, updateBookmark, deleteBookmark,
  addReadingStats, getReadingStats, getReadingBookMeta, upsertReadingBookMeta,
} from '../learning/reading.js';
import { listSystemVoices, pickSystemVoiceByLanguage, systemSpeak } from '../mcp/tts-sapi.js';
import { getLearningV2BookSources, type LearningV2BookSource } from '@yan-zhi/shared';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const router = Router();
router.use(authMiddleware);
const bookSourceService = createBookSourceService();

function resolveLearningContentSelectionManifest(): string | null {
  const start = path.dirname(fileURLToPath(import.meta.url));
  let current = start;
  for (let depth = 0; depth < 12; depth += 1) {
    const candidate = path.join(
      current,
      'assets',
      'learning-content',
      'selection.manifest.json',
    );
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function builtInSource(sourceId: string): LearningV2BookSource | null {
  return getLearningV2BookSources().find((source) => source.id === sourceId) || null;
}

function customSourceFromBody(value: unknown): NormalizedBookSource {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const rule = source.rule && typeof source.rule === 'object' ? source.rule as Record<string, unknown> : {};
  return normalizeBookSource({
    ...rule,
    bookSourceName: source.name,
    bookSourceUrl: source.url,
  });
}

function builtInInput(source: LearningV2BookSource): BuiltinSourceInput {
  return {
    id: source.id,
    name: source.name,
    url: source.url,
    ...(source.provider ? { provider: source.provider } : {}),
  };
}

const learningVoiceCache = new Map<string, { at: number; name: string }>();

async function resolveLearningVoice(language: string): Promise<string | null> {
  const cached = learningVoiceCache.get(language);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.name;
  const voices = await listSystemVoices();
  const voice = pickSystemVoiceByLanguage(voices || [], language);
  if (!voice) return null;
  learningVoiceCache.set(language, { at: Date.now(), name: voice.name });
  return voice.name;
}

function userIdOf(req: { user?: { userId?: string } }): string {
  const uid = req.user?.userId;
  if (!uid) throw new Error('未登录');
  return uid;
}

// GET /api/learning/profile —— 学习档案（带 streakDays，前端头部火焰位）
router.get('/profile', (req, res) => {
  try { res.json({ data: getProfileWithStreak(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// PUT /api/learning/profile —— 更新档案（cefr / goals）
router.put('/profile', (req, res) => {
  try {
    const body = req.body as { cefr?: string | null; goals?: string | null };
    res.json({ data: upsertProfile(userIdOf(req), body) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/context —— 学习上下文摘要（前端创建学习会话时拼进 system_prompt 快照）
// ?subject= 可选：传统文化/音乐按科目分块注入（缺省走英语语义，向后兼容）
router.get('/context', (req, res) => {
  try {
    const subject = typeof req.query.subject === 'string' && req.query.subject.trim() ? req.query.subject.trim() : undefined;
    res.json({ data: getLearningContext(userIdOf(req), subject) });
  }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books —— 词书列表（内置 + 自定义），含关卡数与闯关进度
router.get('/books', (req, res) => {
  try { res.json({ data: listWordBooks(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/books —— 建自定义词书 { name, words: [{word, gloss, phonetic?, example?}] }
router.post('/books', (req, res) => {
  try {
    const body = req.body as { name?: string; subject?: string; words?: Array<{ word?: string; gloss?: string; phonetic?: string; example?: string }> };
    const name = String(body.name || '').trim();
    const words = (body.words || [])
      .map((w) => ({ word: String(w.word || '').trim(), gloss: String(w.gloss || '').trim(), phonetic: w.phonetic ? String(w.phonetic) : undefined, example: w.example ? String(w.example) : undefined }))
      .filter((w) => w.word && w.gloss);
    if (!name) { res.status(400).json({ error: '词书名称必填' }); return; }
    if (words.length < 1) { res.status(400).json({ error: '至少需要 1 个有效词条（word + gloss）' }); return; }
    const id = createCustomBook(userIdOf(req), name, words, String(body.subject || '英语'));
    res.json({ data: { id } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/books/:bookId/words —— 向自定义词书添加单词（幂等）
router.post('/books/:bookId/words', (req, res) => {
  try {
    const body = req.body as { word?: string; gloss?: string; phonetic?: string; example?: string };
    const word = String(body.word || '').trim();
    const gloss = String(body.gloss || '').trim();
    if (!word || !gloss) { res.status(400).json({ error: 'word 与 gloss 必填' }); return; }
    addWordToBook(userIdOf(req), String(req.params.bookId), { word, gloss, phonetic: body.phonetic, example: body.example });
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// DELETE /api/learning/books/:bookId —— 删除自定义词书（连词行与关卡进度；内置词书不可删）
router.delete('/books/:bookId', (req, res) => {
  try {
    deleteCustomBook(userIdOf(req), String(req.params.bookId));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/words —— 词书全量词汇浏览（?page=&size=&q=&filter=starred|wrong|unlearned|banned）
router.get('/books/:bookId/words', (req, res) => {
  try {
    const page = Number(req.query.page ?? 0) || 0;
    const size = Number(req.query.size ?? 50) || 50;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const filter = typeof req.query.filter === 'string' ? req.query.filter : '';
    res.json({ data: listBookWords(userIdOf(req), String(req.params.bookId), page, size, q, filter) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/words/:wordId —— 单词卡详情（发音/音标/释义/例句/最近答题/距掌握/熟词僻义/易混词）
router.get('/books/:bookId/words/:wordId', (req, res) => {
  try {
    res.json({ data: getWordDetail(userIdOf(req), String(req.params.bookId), String(req.params.wordId)) });
  } catch (e) { res.status(404).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// PATCH /api/learning/books/:bookId/words/:wordId/mark —— 星标 / 屏蔽 / 助记笔记
router.patch('/books/:bookId/words/:wordId/mark', (req, res) => {
  try {
    const body = req.body as { starred?: boolean; banned?: boolean; note?: string };
    res.json({ data: setWordMark(userIdOf(req), String(req.params.bookId), String(req.params.wordId), body || {}) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/report —— 单词学习报告（分题型正确率 / 近 7 天 / 三态统计）
router.get('/books/:bookId/report', (req, res) => {
  try {
    res.json({ data: getWordReport(userIdOf(req), String(req.params.bookId)) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/dictation?size=10|20|all —— 听写选词
router.get('/books/:bookId/dictation', (req, res) => {
  try {
    const raw = String(req.query.size ?? '10');
    const size = raw === 'all' ? 'all' : Number(raw) || 10;
    res.json({ data: { words: getDictationWords(userIdOf(req), String(req.params.bookId), size) } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/books/:bookId/dictation/submit —— 听写统一对答案（服务端判分 + 更新 SRS）
router.post('/books/:bookId/dictation/submit', (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) { res.status(400).json({ error: 'items 必填' }); return; }
    res.json({ data: submitDictation(userIdOf(req), String(req.params.bookId), items) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// PATCH /api/learning/books/:bookId/exam —— 设置/清除考试日 { examAt: number | null }
router.patch('/books/:bookId/exam', (req, res) => {
  try {
    const raw = req.body?.examAt;
    const examAt = raw === null || raw === '' || raw === undefined ? null : Number(raw);
    res.json({ data: setBookExamAt(userIdOf(req), String(req.params.bookId), examAt) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/daily-plan —— 今日学习包（到期复习 + 错题 + 新词按配额组合）
router.get('/books/:bookId/daily-plan', (req, res) => {
  try {
    res.json({ data: getDailyPlan(userIdOf(req), String(req.params.bookId)) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// PUT /api/learning/books/:bookId/daily-plan/config —— 调整学习包配额 { newWords?, review?, wrong? }
router.put('/books/:bookId/daily-plan/config', (req, res) => {
  try {
    const body = req.body as { newWords?: number; new?: number; review?: number; wrong?: number };
    res.json({ data: setDailyPlanQuotas(userIdOf(req), String(req.params.bookId), body || {}) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// PUT /api/learning/books/:bookId/daily-plan/reminder —— 每日固定复习提醒 { enabled?, time? }
router.put('/books/:bookId/daily-plan/reminder', (req, res) => {
  try {
    const body = req.body as { enabled?: boolean; time?: string };
    res.json({ data: setDailyPlanReminder(userIdOf(req), String(req.params.bookId), body || {}) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/books/:bookId/daily-plan/submit —— 交卷（服务端判分 + 自评三档更新 SRS）
router.post('/books/:bookId/daily-plan/submit', (req, res) => {
  try {
    const body = req.body as { questions?: unknown; answers?: unknown };
    if (!Array.isArray(body.questions) || !Array.isArray(body.answers)) {
      res.status(400).json({ error: 'questions 与 answers 必为数组' });
      return;
    }
    res.json({
      data: submitDailyPlan(
        userIdOf(req), String(req.params.bookId),
        body.answers as DrillAnswer[],
        body.questions as Parameters<typeof submitDailyPlan>[3],
      ),
    });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ── 学习数据备份快照（自动每 6 小时最多一份 + 手动 + 合并恢复） ───────────────
router.post('/backup/snapshot', (req, res) => {
  try { res.json({ data: createLearningBackup(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get('/backup/snapshots', (req, res) => {
  try { res.json({ data: listLearningBackups(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.post('/backup/restore', (req, res) => {
  try {
    const id = String(req.body?.id || '');
    if (!id) { res.status(400).json({ error: 'id 必填' }); return; }
    res.json({ data: restoreLearningBackup(userIdOf(req), id) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ── 英语 P1：AI 导入解析 / AI 双语例句 / 词汇量自测 / 热力图成就 / CSV 导出 / 词库重建 ──
router.get('/words/import/prompt', (_req, res) => {
  res.json({ data: { prompt: WORD_IMPORT_PROMPT, format: '英文 | 词性 | 汉语' } });
});

// 三字段导入解析预览（纯本地解析，不联网；带 bookId 时标出与词书重复的词）
router.post('/words/import/preview', (req, res) => {
  try {
    const text = String(req.body?.text || '');
    const bookId = String(req.body?.bookId || '').trim();
    const existing = bookId ? listAllBookWords(userIdOf(req), bookId).map((w) => w.word) : [];
    res.json({ data: parseThreeFieldWords(text, existing) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/study-pref', (req, res) => {
  try { res.json({ data: getStudyPref(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.put('/study-pref', (req, res) => {
  try {
    const body = req.body as { aiExamples?: boolean };
    res.json({
      data: setStudyPref(userIdOf(req), typeof body.aiExamples === 'boolean' ? { aiExamples: body.aiExamples } : {}),
    });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/words/examples', async (req, res) => {
  try {
    const words = Array.isArray(req.body?.words) ? req.body.words.map((w: unknown) => String(w || '')) : [];
    if (!words.length) { res.status(400).json({ error: 'words 必填（最多 30 个）' }); return; }
    res.json({ data: await aiBilingualExamples(userIdOf(req), words, { force: req.body?.force === true }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/books/:bookId/vocab-test', (req, res) => {
  try {
    const count = Number(req.query.count) || undefined;
    res.json({ data: createVocabSelfTest(userIdOf(req), String(req.params.bookId), count) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/books/:bookId/vocab-test/result', (req, res) => {
  try {
    // 词书归属校验与导出同源：不存在或无权访问直接 400
    listAllBookWords(userIdOf(req), String(req.params.bookId));
    res.json({ data: getVocabSelfTestResult(userIdOf(req)) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/books/:bookId/vocab-test/submit', (req, res) => {
  try {
    const body = req.body as { total?: number; known?: number };
    res.json({
      data: submitVocabSelfTest(userIdOf(req), {
        bookId: String(req.params.bookId), total: Number(body.total), known: Number(body.known),
      }),
    });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/books/:bookId/activity', (req, res) => {
  try {
    res.json({ data: getWordActivity(userIdOf(req), String(req.params.bookId), Number(req.query.days) || 365) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/books/:bookId/export.csv', (req, res) => {
  try {
    const csv = exportBookCsv(userIdOf(req), String(req.params.bookId));
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', "attachment; filename*=UTF-8''vocab.csv");
    res.send(csv);
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/books/:bookId/rebuild', (req, res) => {
  try { res.json({ data: rebuildBuiltinBook(userIdOf(req), String(req.params.bookId)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/levels —— 关卡地图（星级/通过/解锁）
router.get('/books/:bookId/levels', (req, res) => {
  try { res.json({ data: getLevels(userIdOf(req), String(req.params.bookId)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/books/:bookId/levels/:no/drill —— 生成答题卷（答案不下发）
router.get('/books/:bookId/levels/:no/drill', (req, res) => {
  try {
    const no = Number(req.params.no);
    if (!Number.isInteger(no) || no < 1) { res.status(400).json({ error: '关卡号无效' }); return; }
    res.json({ data: getDrill(userIdOf(req), String(req.params.bookId), no) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/books/:bookId/levels/:no/drill/submit —— 交卷判分（服务端握答案）
router.post('/books/:bookId/levels/:no/drill/submit', (req, res) => {
  try {
    const no = Number(req.params.no);
    if (!Number.isInteger(no) || no < 1) { res.status(400).json({ error: '关卡号无效' }); return; }
    const body = req.body as { questions?: unknown; answers?: unknown };
    if (!Array.isArray(body.questions) || !Array.isArray(body.answers)) {
      res.status(400).json({ error: 'questions 与 answers 必为数组（答案判定在服务端，答题卷从 GET drill 获取）' });
      return;
    }
    const result = submitDrill(
      userIdOf(req), String(req.params.bookId), no,
      body.answers as DrillAnswer[], body.questions as Parameters<typeof submitDrill>[4],
    );
    res.json({ data: result });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/review —— 到期复习答题卷（跨词书取 due 词，不挂关卡）
router.get('/review', (req, res) => {
  try {
    const limit = Number(req.query.limit) || 10;
    const due = countDueWords(userIdOf(req));
    res.json({ data: { due, ...getReviewDrill(userIdOf(req), limit) } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/review/submit —— 复习交卷（只更新 SRS，不记关卡）
router.post('/review/submit', (req, res) => {
  try {
    const body = req.body as { questions?: unknown; answers?: unknown };
    if (!Array.isArray(body.questions) || !Array.isArray(body.answers)) {
      res.status(400).json({ error: 'questions 与 answers 必为数组' });
      return;
    }
    res.json({ data: submitReviewDrill(userIdOf(req), body.answers as DrillAnswer[], body.questions as Parameters<typeof submitReviewDrill>[2]) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/answer/check —— 单词/复习逐题判题（只给反馈，不改 SRS）
router.post('/answer/check', (req, res) => {
  try {
    const body = req.body as { question?: unknown; answer?: unknown; bookId?: unknown; review?: unknown };
    const question = body.question as Parameters<typeof checkDrillAnswer>[2] | undefined;
    const answer = body.answer as DrillAnswer | undefined;
    if (!question || !answer || !['choice', 'spelling', 'dictation', 'cloze', 'listening', 'word_form'].includes(String(question.kind))
      || typeof question.qid !== 'string' || typeof question.wordId !== 'string') {
      res.status(400).json({ error: 'question 与 answer 必填，且题型有效' });
      return;
    }
    const feedback = body.review === true
      ? checkReviewAnswer(userIdOf(req), question, answer)
      : checkDrillAnswer(userIdOf(req), String(body.bookId || ''), question, answer);
    res.json({ data: feedback });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/exams —— 历年真题目录（可选 ?type=考研|高考|软考）
router.get('/exams', (req, res) => {
  try {
    const type = String(req.query.type || '');
    if (type && type !== '考研' && type !== '高考' && type !== '软考') {
      res.status(400).json({ error: 'type 只能是考研、高考或软考' });
      return;
    }
    res.json({ data: listExamPapers((type || undefined) as ExamType | undefined) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/exams/:id —— 取卷（答案与解析不下发）
router.get('/exams/:id', (req, res) => {
  try {
    const paper = getExamPaper(String(req.params.id));
    if (!paper) { res.status(404).json({ error: '真题不存在' }); return; }
    res.json({ data: paper });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/soft-exam/materials —— 软考近三年学习资料目录
router.get('/soft-exam/materials', (_req, res) => {
  res.json({ data: SOFT_MATERIALS });
});

// GET /api/learning/soft-exam/materials/:id —— 下载内容（前端转 Blob 保存）
router.get('/soft-exam/materials/:id', (req, res) => {
  const material = getSoftMaterial(String(req.params.id));
  if (!material) { res.status(404).json({ error: '软考资料不存在' }); return; }
  res.json({ data: material });
});

// GET /api/learning/soft-exam/regions —— 地区与官方入口（静态白名单）
router.get('/soft-exam/regions', (_req, res) => {
  res.json({ data: SOFT_EXAM_REGIONS });
});

// GET /api/learning/soft-exam/live?region=北京 —— 全国 + 地区官方动态，10 分钟缓存
router.get('/soft-exam/live', async (req, res) => {
  try {
    const region = String(req.query.region || '').trim();
    if (!region || region.length > 20) {
      res.status(422).json({ error: 'region 无效' });
      return;
    }
    res.json({ data: await getSoftExamLiveInfo(region) });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : '官方动态获取失败' });
  }
});

// GET /api/learning/security/paths —— 网络安全分支路线与模块
router.get('/security/paths', (_req, res) => {
  res.json({ data: listSecurityPaths() });
});

// GET /api/learning/security/paths/:id —— 单条安全路线
router.get('/security/paths/:id', (req, res) => {
  const path = getSecurityPath(String(req.params.id));
  if (!path) { res.status(404).json({ error: '安全路线不存在' }); return; }
  res.json({ data: path });
});

// POST /api/learning/exams/:id/submit —— 客观题判分；上机题保留作答并返回参考要点
router.post('/exams/:id/submit', (req, res) => {
  try {
    const answers = req.body?.answers;
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      res.status(400).json({ error: 'answers 必须是 { questionId: optionIndex } 对象' });
      return;
    }
    const normalized: Record<string, number> = {};
    for (const [key, value] of Object.entries(answers as Record<string, unknown>)) {
      if (Number.isInteger(value)) normalized[key] = Number(value);
    }
    const texts: Record<string, string> = {};
    const rawTexts = req.body?.texts;
    if (rawTexts && typeof rawTexts === 'object' && !Array.isArray(rawTexts)) {
      for (const [key, value] of Object.entries(rawTexts as Record<string, unknown>)) {
        if (typeof value === 'string') texts[key] = value;
      }
    }
    res.json({ data: submitExamPaper(userIdOf(req), String(req.params.id), normalized, texts) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/errors —— 错误本
router.get('/errors', (req, res) => {
  try { res.json({ data: listErrors(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/errors —— 手动加入错误本（P1 由对话结束 LLM 抽取自动写入）
router.post('/errors', (req, res) => {
  try {
    const body = req.body as { wrong?: string; right?: string; reason?: string; grammarPoint?: string; sourceConv?: string };
    const wrong = String(body.wrong || '').trim();
    const right = String(body.right || '').trim();
    if (!wrong || !right) { res.status(400).json({ error: 'wrong 与 right 必填' }); return; }
    res.json({ data: addError(userIdOf(req), { wrong, right, reason: body.reason, grammarPoint: body.grammarPoint, sourceConv: body.sourceConv }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/books/import —— 词书导入：{url} 下载 JSON 内容包 或 {json} 直接导入
// 内容包格式与内置词书一致：{name,course?,level?,words:[{word,gloss,phonetic?,example?}]}
router.post('/books/import', async (req, res) => {
  try {
    const uid = userIdOf(req);
    const body = req.body as { url?: string; json?: unknown; subject?: string };
    let pack: unknown;
    if (typeof body.json !== 'undefined') {
      pack = body.json;
    } else if (typeof body.url === 'string' && /^https?:\/\//.test(body.url)) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30_000);
      try {
        const resp = await fetchOutbound(body.url, { signal: ctrl.signal }, {
          profile: executionProfileForRequest(isLoopbackRequest(req)),
          label: '词书导入 URL',
        });
        if (!resp.ok) { res.status(400).json({ error: `下载失败：HTTP ${resp.status}` }); return; }
        pack = await resp.json();
      } finally {
        clearTimeout(timer);
      }
    } else {
      res.status(400).json({ error: '需要 url（http/https）或 json 字段' });
      return;
    }
    const p = pack as { name?: unknown; course?: unknown; level?: unknown; words?: unknown };
    const name = String(p?.name || '').trim();
    const rawWords = Array.isArray(p?.words) ? p.words : [];
    const words = rawWords
      .map((w: unknown) => {
        const o = w as Record<string, unknown>;
        return {
          word: String(o?.word || '').trim(),
          gloss: String(o?.gloss || '').trim(),
          phonetic: o?.phonetic ? String(o.phonetic).trim() : undefined,
          example: o?.example ? String(o.example).trim() : undefined,
        };
      })
      .filter((w) => w.word && w.gloss);
    if (!name) { res.status(400).json({ error: '内容包缺少 name' }); return; }
    if (words.length < 1) { res.status(400).json({ error: '内容包没有有效词条（word + gloss）' }); return; }
    const id = createCustomBook(uid, name, words, String(body.subject || '英语'));
    // 标记来源：course/level 透传（建书走 custom 类型，词全量落库——与内置包词表不进库不同）
    res.json({ data: { id, name, wordCount: words.length } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/subjects —— 科目清单（前端科目分段由服务端驱动，不写死）
router.get('/subjects', (_req, res) => {
  res.json({ data: getSubjects() });
});

// GET /api/learning/courses —— 课程学段总览（按 ?subject= 过滤，默认英语）
router.get('/courses', (req, res) => {
  try { res.json({ data: getCourses(userIdOf(req), String(req.query.subject || '英语')) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/scenes —— 课程专属场景任务（?courseId= 过滤）
router.get('/scenes', (req, res) => {
  res.json({ data: listSceneCards(String(req.query.courseId || '')) });
});

// GET /api/learning/path —— 零基础英语主线（拼读 / 词根 / 语法 / 故事 / 输出）
// ?track=zero|junior|senior|adult —— 按人群轨道返回（默认 zero）；非法值回退 zero
router.get('/path', (req, res) => {
  res.json({ data: getEnglishPath(normalizeEnglishTrack(req.query.track)) });
});

// GET /api/learning/path/tracks —— 轨道元信息（名称 / 适合人群 / 入口课）
router.get('/path/tracks', (_req, res) => {
  res.json({ data: ENGLISH_TRACKS });
});

// GET /api/learning/grammar —— 语法点目录（列表：id/标题/级别/分组/一句话规则）
router.get('/grammar', (_req, res) => {
  res.json({
    data: GRAMMAR_POINTS.map((g) => ({ id: g.id, title: g.title, cefr: g.cefr, group: g.group, rule: g.rule })),
  });
});

// GET /api/learning/grammar/:id —— 语法微课卡（完整预写讲解）
router.get('/grammar/:id', (req, res) => {
  const g = GRAMMAR_POINTS.find((x) => x.id === req.params.id);
  if (!g) { res.status(404).json({ error: '语法点不存在' }); return; }
  res.json({ data: g });
});

// GET /api/learning/readings —— 分级范文库（内置）
router.get('/readings', (_req, res) => {
  res.json({
    data: READING_PASSAGES.map((r) => ({
      id: r.id, title: r.title, cefr: r.cefr, topic: r.topic, paraCount: r.paras.length,
    })),
  });
});

// GET /api/learning/readings/:id —— 范文全文（中英逐段对齐）
router.get('/readings/:id', (req, res) => {
  const r = READING_PASSAGES.find((x) => x.id === req.params.id);
  if (!r) { res.status(404).json({ error: '范文不存在' }); return; }
  res.json({ data: r });
});

// ── 离线词典（MDX / StarDict）—— 英语阅读页划词查询 + 学习收词联动 ──────────
router.get('/dictionary/list', (req, res) => {
  try { res.json({ data: listDictionaries(userIdOf(req)) }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/dictionary/import', async (req, res) => {
  try {
    const uid = userIdOf(req);
    const body = req.body as { name?: string; format?: string; files?: Record<string, string>; base64?: string; url?: string };
    const format = String(body.format || '').toLowerCase();
    if (format === 'mdx') {
      let base64 = body.base64 || '';
      if (!base64 && typeof body.url === 'string' && /^https?:\/\//.test(body.url)) {
        // 词典文件走既有资源下载链路（fetchOutbound：SSRF 校验 + 响应体上限）
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 60_000);
        try {
          const resp = await fetchOutbound(body.url, { signal: ctrl.signal }, {
            profile: executionProfileForRequest(isLoopbackRequest(req)),
            label: '词典下载 URL',
          });
          if (!resp.ok) { res.status(400).json({ error: `词典下载失败：HTTP ${resp.status}` }); return; }
          const buf = await readResponseBytesLimited(resp, 128 * 1024 * 1024);
          base64 = buf.toString('base64');
        } finally {
          clearTimeout(timer);
        }
      }
      if (!base64) { res.status(400).json({ error: 'MDX 导入需要 base64 或 url' }); return; }
      res.json({ data: importMdx(uid, String(body.name || 'MDX 词典'), base64) });
      return;
    }
    if (!body.files || typeof body.files !== 'object') {
      res.status(400).json({ error: 'StarDict 导入需要 files（{文件名: base64}）' });
      return;
    }
    res.json({ data: importStarDict(uid, String(body.name || 'StarDict 词典'), body.files) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.delete('/dictionary/:id', (req, res) => {
  try {
    deleteDictionary(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/dictionary/lookup', (req, res) => {
  try {
    const word = String(req.query.word || '').trim();
    if (!word) { res.status(400).json({ error: 'word 必填' }); return; }
    res.json({ data: { word, entries: lookupDictionary(userIdOf(req), word) } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// 划词收词：写入指定自定义词书；未指定则落到「生词本」（自动创建）
router.post('/dictionary/collect', (req, res) => {
  try {
    const uid = userIdOf(req);
    const body = req.body as { word?: string; gloss?: string; phonetic?: string; example?: string; bookId?: string };
    const word = String(body.word || '').trim();
    const gloss = String(body.gloss || '').trim() || '（待补充释义）';
    if (!word) { res.status(400).json({ error: 'word 必填' }); return; }
    let bookId = body.bookId ? String(body.bookId) : '';
    if (bookId) {
      addWordToBook(uid, bookId, { word, gloss, phonetic: body.phonetic, example: body.example });
    } else {
      const existing = listWordBooks(uid).find((b) => b.kind === 'custom' && b.name === '生词本');
      bookId = existing?.id || createCustomBook(uid, '生词本', [{ word, gloss, phonetic: body.phonetic, example: body.example }]);
      if (existing) addWordToBook(uid, bookId, { word, gloss, phonetic: body.phonetic, example: body.example });
    }
    res.json({ data: { ok: true, bookId, word } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ── 阅读标注（划线/批注）→ 沉淀到笔记 ─────────────────────────────────────
router.get('/reading/annotations', (req, res) => {
  try {
    const bookId = typeof req.query.bookId === 'string' && req.query.bookId.trim() ? req.query.bookId.trim() : undefined;
    res.json({ data: listAnnotations(userIdOf(req), bookId) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/reading/annotations', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: createAnnotation(userIdOf(req), {
      bookId: String(b?.bookId || ''),
      chapterIndex: Number(b?.chapterIndex) || 0,
      quote: String(b?.quote || ''),
      note: b?.note != null ? String(b.note) : '',
      color: b?.color != null ? String(b.color) : null,
      source: b?.source != null ? String(b.source) : undefined,
      anchor: b?.anchor && typeof b.anchor === 'object' ? b.anchor : null,
    }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.patch('/reading/annotations/:id', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: updateAnnotation(userIdOf(req), String(req.params.id), {
      note: b?.note !== undefined ? String(b.note) : undefined,
      color: b?.color !== undefined ? (b.color == null ? null : String(b.color)) : undefined,
    }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.delete('/reading/annotations/:id', (req, res) => {
  try {
    deleteAnnotation(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/reading/annotations/:id/to-note', (req, res) => {
  try {
    const categoryName = req.body?.categoryName ? String(req.body.categoryName) : undefined;
    res.json({ data: promoteAnnotationToNote(userIdOf(req), String(req.params.id), categoryName) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ── 阅读书签（位置 + 备注 + 颜色） / 阅读统计 / 来源元数据 ─────────────────
router.get('/reading/bookmarks', (req, res) => {
  try {
    const bookId = String(req.query.bookId || '').trim();
    if (!bookId) { res.status(400).json({ error: 'bookId 必填' }); return; }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({ data: listBookmarks(userIdOf(req), bookId, q) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.post('/reading/bookmarks', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: createBookmark(userIdOf(req), {
      bookId: String(b?.bookId || ''),
      chapterIndex: Number(b?.chapterIndex) || 0,
      scrollRatio: Number(b?.scrollRatio) || 0,
      note: b?.note != null ? String(b.note) : '',
      color: b?.color != null ? String(b.color) : null,
    }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.patch('/reading/bookmarks/:id', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: updateBookmark(userIdOf(req), String(req.params.id), {
      note: b?.note !== undefined ? String(b.note) : undefined,
      color: b?.color !== undefined ? (b.color == null ? null : String(b.color)) : undefined,
    }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.delete('/reading/bookmarks/:id', (req, res) => {
  try {
    deleteBookmark(userIdOf(req), String(req.params.id));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.post('/reading/stats', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: addReadingStats(userIdOf(req), { seconds: b?.seconds, chars: b?.chars }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get('/reading/stats', (req, res) => {
  try {
    const days = Number(req.query.days) || 30;
    res.json({ data: getReadingStats(userIdOf(req), days) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.get('/reading/book-meta/:bookId', (req, res) => {
  try {
    res.json({ data: getReadingBookMeta(userIdOf(req), String(req.params.bookId)) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});
router.put('/reading/book-meta/:bookId', (req, res) => {
  try {
    const b = req.body as any;
    res.json({ data: upsertReadingBookMeta(userIdOf(req), String(req.params.bookId), {
      sourceKind: b?.sourceKind,
      sourceUri: b?.sourceUri,
      contentHash: b?.contentHash,
      readonly: b?.readonly,
    }) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ── 书架/阅读进度同步（并入学习数据云同步通道） ───────────────────────────
// ── 阅读 P1：逐段翻译（带缓存）/ 随读测验（规则出题+判分）/ 阅读问答（带引用定位） ──
router.post('/reading/translate', async (req, res) => {
  try {
    const body = req.body as { bookId?: string; chapterIndex?: number; mode?: string; paragraphs?: unknown; force?: boolean };
    const paragraphs = Array.isArray(body.paragraphs) ? body.paragraphs.map((p: unknown) => String(p || '')) : [];
    if (!paragraphs.length) { res.status(400).json({ error: 'paragraphs 必填' }); return; }
    res.json({
      data: await translateReadingParagraphs(userIdOf(req), {
        bookId: String(body.bookId || ''),
        chapterIndex: Number(body.chapterIndex) || 0,
        mode: normalizeReadingTranslateMode(body.mode),
        paragraphs,
        force: body.force === true,
      }),
    });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/reading/quiz', (req, res) => {
  try {
    const body = req.body as { paragraphs?: unknown; count?: number };
    const paragraphs = Array.isArray(body.paragraphs) ? body.paragraphs.map((p: unknown) => String(p || '')) : [];
    if (!paragraphs.length) { res.status(400).json({ error: 'paragraphs 必填' }); return; }
    res.json({ data: { questions: buildReadingQuiz(paragraphs, Number(body.count) || 5) } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/reading/quiz/grade', (req, res) => {
  try {
    const body = req.body as { questions?: unknown; answers?: Record<string, string> };
    if (!Array.isArray(body.questions) || !body.questions.length) {
      res.status(400).json({ error: 'questions 必填' });
      return;
    }
    res.json({ data: gradeReadingQuiz(body.questions as Parameters<typeof gradeReadingQuiz>[0], body.answers || {}) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.post('/reading/ask', async (req, res) => {
  try {
    const body = req.body as { question?: string; context?: unknown; selection?: string };
    const context = Array.isArray(body.context) ? (body.context as Array<Record<string, unknown>>) : [];
    const r = await askReadingQuestion(userIdOf(req), {
      question: String(body.question || ''),
      selection: String(body.selection || ''),
      context: context.map((c) => ({
        chapterIndex: Number(c.chapterIndex) || 0,
        paragraphIndex: Number(c.paragraphIndex) || 0,
        text: String(c.text || ''),
      })),
    });
    res.json({ data: r });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.get('/library/state', (req, res) => {
  try { res.json({ data: { states: listReadingStates(userIdOf(req)) } }); }
  catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.put('/library/state', (req, res) => {
  try {
    const uid = userIdOf(req);
    const b = req.body as any;
    if (Array.isArray(b?.states) || Array.isArray(b?.annotations)) {
      res.json({ data: syncReadingState(uid, { states: b.states || [], annotations: b.annotations || [] }) });
      return;
    }
    res.json({ data: { state: upsertReadingState(uid, b || {}) } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

router.delete('/library/state/:bookId', (req, res) => {
  try {
    deleteReadingState(userIdOf(req), String(req.params.bookId));
    res.json({ data: { ok: true } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/library/sources/import —— 导入标准书源 JSON（url 或 json 二选一）
router.post('/library/sources/import', async (req, res) => {
  try {
    const body = req.body as { url?: unknown; json?: unknown };
    let text = '';
    if (typeof body.json === 'string') {
      text = body.json;
    } else if (body.json && typeof body.json === 'object') {
      text = JSON.stringify(body.json);
    } else if (typeof body.url === 'string' && body.url.trim()) {
      const url = new URL(body.url.trim());
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        res.status(400).json({ error: '书源地址必须使用 HTTP 或 HTTPS' });
        return;
      }
      text = await fetchRemoteSourceText(url.toString());
    } else {
      res.status(400).json({ error: '需要书源 JSON 或 HTTPS 地址' });
      return;
    }
    const batch = parseBookSourceBatch(text);
    const sources = batch.sources.map((source) => ({
      name: source.name,
      url: source.baseUrl,
      group: source.group,
      rule: {
        searchUrl: source.searchUrl,
        ...(source.exploreUrl ? { exploreUrl: source.exploreUrl } : {}),
        ruleSearch: source.ruleSearch,
        ...(source.ruleExplore ? { ruleExplore: source.ruleExplore } : {}),
        ...(source.ruleBookInfo ? { ruleBookInfo: source.ruleBookInfo } : {}),
        ruleToc: source.ruleToc,
        ruleContent: source.ruleContent,
      },
    }));
    if (!sources.length) {
      res.status(400).json({
        error: `没有可导入的书源，已跳过 ${batch.errors.length} 条`,
        data: { sources: [], total: batch.total, imported: 0, skipped: batch.errors.length, errors: batch.errors.slice(0, 50) },
      });
      return;
    }
    res.json({
      data: {
        sources,
        total: batch.total,
        imported: sources.length,
        skipped: batch.errors.length,
        errors: batch.errors.slice(0, 50),
      },
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/library/source/search —— 按书源规则搜索，或搜索内置开放书源
router.post('/library/source/search', async (req, res) => {
  try {
    const body = req.body as { sourceId?: unknown; source?: unknown; query?: unknown; page?: unknown };
    const sourceId = String(body.sourceId || '').trim();
    const query = String(body.query || '').trim();
    const page = Math.max(1, Math.floor(Number(body.page) || 1));
    if (!query) {
      res.status(400).json({ error: '请输入要搜索的书名或作者' });
      return;
    }
    if (query.length > 80) {
      res.status(400).json({ error: '搜索词不能超过 80 个字符' });
      return;
    }
    if (sourceId) {
      const source = builtInSource(sourceId);
      if (!source) {
        res.status(404).json({ error: '内置书源不存在' });
        return;
      }
      if (!source.provider) {
        res.status(400).json({ error: '这个内置书源只提供官方入口，不支持抓取正文' });
        return;
      }
      res.json({ data: await bookSourceService.searchBuiltin(builtInInput(source), query, page) });
      return;
    }
    const source = customSourceFromBody(body.source);
    res.json({ data: await bookSourceService.searchCustom(source, query, page) });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/library/source/book —— 读取书源书目信息与章节目录
router.post('/library/source/book', async (req, res) => {
  try {
    const body = req.body as { sourceId?: unknown; source?: unknown; book?: unknown };
    const book = body.book && typeof body.book === 'object' ? body.book as Record<string, unknown> : {};
    const bookUrl = String(book.bookUrl || '').trim();
    if (!bookUrl) {
      res.status(400).json({ error: '缺少书籍地址' });
      return;
    }
    const summary = {
      title: String(book.title || '').trim() || '未命名书籍',
      author: String(book.author || '').trim() || '佚名',
      bookUrl,
      ...(typeof book.contentUrl === 'string' && book.contentUrl.trim() ? { contentUrl: book.contentUrl.trim() } : {}),
      ...(typeof book.coverUrl === 'string' && book.coverUrl.trim() ? { coverUrl: book.coverUrl.trim() } : {}),
      description: String(book.description || '').trim(),
    };
    const sourceId = String(body.sourceId || '').trim();
    if (sourceId) {
      const source = builtInSource(sourceId);
      if (!source || !source.provider) {
        res.status(400).json({ error: '内置书源不支持应用内阅读' });
        return;
      }
      res.json({ data: await bookSourceService.openBuiltin(builtInInput(source), summary) });
      return;
    }
    const source = customSourceFromBody(body.source);
    res.json({ data: await bookSourceService.openCustom(source, summary) });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/library/source/content —— 按章节地址只抓取当前章正文
router.post('/library/source/content', async (req, res) => {
  try {
    const body = req.body as {
      sourceId?: unknown;
      source?: unknown;
      book?: unknown;
      chapterUrl?: unknown;
    };
    const chapterUrl = String(body.chapterUrl || '').trim();
    if (!chapterUrl) {
      res.status(400).json({ error: '缺少章节地址' });
      return;
    }
    const sourceId = String(body.sourceId || '').trim();
    if (sourceId) {
      const source = builtInSource(sourceId);
      if (!source || !source.provider) {
        res.status(400).json({ error: '内置书源不支持应用内阅读' });
        return;
      }
      const book = body.book && typeof body.book === 'object' ? body.book as Record<string, unknown> : {};
      const bookUrl = String(book.bookUrl || '').trim();
      if (!bookUrl) {
        res.status(400).json({ error: '缺少书籍地址' });
        return;
      }
      res.json({
        data: await bookSourceService.readBuiltin(
          builtInInput(source),
          {
            title: String(book.title || '').trim() || '未命名书籍',
            author: String(book.author || '').trim() || '佚名',
            bookUrl,
            ...(typeof book.contentUrl === 'string' && book.contentUrl.trim() ? { contentUrl: book.contentUrl.trim() } : {}),
            description: String(book.description || '').trim(),
          },
          chapterUrl,
        ),
      });
      return;
    }
    const source = customSourceFromBody(body.source);
    res.json({ data: await bookSourceService.readCustom(source, chapterUrl) });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/library/source/import-kb —— 把公版书整本（按章节）导入知识库做语义问答。
// 服务端用 bookSourceService 逐章抓取正文再走 kb 的结构化切分 + 向量化；单章抓取失败跳过不致命。
// body: { baseId, sourceId? | source, book, maxChapters? }
router.post('/library/source/import-kb', async (req, res) => {
  try {
    const userId = req.user?.userId;
    if (!userId) { res.status(401).json({ error: '未登录' }); return; }
    const body = req.body as { baseId?: unknown; sourceId?: unknown; source?: unknown; book?: unknown; maxChapters?: unknown };
    const baseId = String(body.baseId || '').trim();
    if (!baseId) { res.status(400).json({ error: '缺少目标知识库 id' }); return; }
    const book = body.book && typeof body.book === 'object' ? body.book as Record<string, unknown> : {};
    const bookUrl = String(book.bookUrl || '').trim();
    if (!bookUrl) { res.status(400).json({ error: '缺少书籍地址' }); return; }
    const summary = {
      title: String(book.title || '').trim() || '未命名书籍',
      author: String(book.author || '').trim() || '佚名',
      bookUrl,
      ...(typeof book.contentUrl === 'string' && book.contentUrl.trim() ? { contentUrl: book.contentUrl.trim() } : {}),
      description: String(book.description || '').trim(),
    };
    let openedChapters: Array<{ title: string; url: string }>;
    let readChapter: (chapterUrl: string) => Promise<{ title: string; paragraphs: string[] }>;
    const sourceId = String(body.sourceId || '').trim();
    if (sourceId) {
      const source = builtInSource(sourceId);
      if (!source || !source.provider) { res.status(400).json({ error: '内置书源不支持应用内导入' }); return; }
      const input = builtInInput(source);
      const opened = await bookSourceService.openBuiltin(input, summary);
      openedChapters = opened.chapters || [];
      readChapter = (chapterUrl) => bookSourceService.readBuiltin(input, summary, chapterUrl);
    } else {
      const source = customSourceFromBody(body.source);
      const opened = await bookSourceService.openCustom(source, summary);
      openedChapters = opened.chapters || [];
      readChapter = (chapterUrl) => bookSourceService.readCustom(source, chapterUrl);
    }
    if (!openedChapters.length) { res.status(422).json({ error: '没有可导入的章节' }); return; }
    const r = await ingestChaptersToKb({
      userId, baseId, bookName: summary.title,
      maxChapters: Number(body.maxChapters) || undefined,
      chapters: openedChapters.map((c) => ({ title: String(c.title || ''), url: String(c.url || '') })),
      // 单章抓取失败 → 返回空段落被跳过，不中断整本导入
      readChapter: async (ch) => {
        try { return await readChapter(ch.url); } catch { return { title: ch.title, paragraphs: [] }; }
      },
    });
    res.json({ data: r });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/library/translate —— 英文原著当前章节生成简体中文对照（按需、前端本地缓存）
router.post('/library/translate', async (req, res) => {
  try {
    const paragraphs = Array.isArray(req.body?.paragraphs)
      ? req.body.paragraphs.map((item: unknown) => String(item || '').trim()).filter(Boolean)
      : [];
    const total = paragraphs.reduce((sum: number, item: string) => sum + item.length, 0);
    if (!paragraphs.length || paragraphs.length > 30 || total > 16_000) {
      res.status(400).json({ error: '每章最多翻译 30 段、16000 字符' });
      return;
    }
    res.json({ data: { translations: await aiTranslateParagraphs(userIdOf(req), paragraphs) } });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/words/extract —— AI 收词（粘贴导入：文章/词列表 → 词条数组）
router.post('/words/extract', async (req, res) => {
  try {
    const body = req.body as { text?: string };
    const text = String(body.text || '').trim();
    if (text.length < 10) { res.status(400).json({ error: '文本太短（至少 10 个字符）' }); return; }
    res.json({ data: await aiExtractWords(userIdOf(req), text) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/readings/:id/collect —— 阅读收词：查释义后收进「阅读生词」词书（无则自建）
router.post('/readings/:id/collect', async (req, res) => {
  try {
    const uid = userIdOf(req);
    const word = String(req.body?.word || '').trim();
    if (!word || /[^A-Za-z'’\- ]/.test(word)) { res.status(400).json({ error: '请提供英文单词' }); return; }
    const entry = await aiLookupWord(uid, word);
    let book = (await listWordBooks(uid)).find((b) => b.kind === 'custom' && b.name === '阅读生词');
    if (!book) {
      const id = createCustomBook(uid, '阅读生词', [{ word: entry.word, gloss: entry.gloss, phonetic: entry.phonetic, example: entry.example }]);
      res.json({ data: { ok: true, created: true, bookId: id, entry } });
      return;
    }
    addWordToBook(uid, book.id, entry);
    res.json({ data: { ok: true, created: false, bookId: book.id, entry } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// GET /api/learning/phonics-chart —— 44 音标谱（元音/辅音分组），音标谱工具页数据源
router.get('/phonics-chart', (_req, res) => {
  res.json({ data: ENGLISH_PHONIC_CHART });
});

// POST /api/learning/tts —— 英语课程朗读：只接受英文，并强制选择英语系统音色。
// 不能沿用浏览器默认音色：中文 Windows 上默认会落到 Huihui，把 “cat” 音译着念。
router.post('/tts', async (req, res) => {
  try {
    if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
      res.status(403).json({
        error: '网络版禁止在 Web 后端启动本机 TTS/写音频缓存；请使用浏览器语音能力或绑定壳端执行。',
        code: 'HOSTED_LEARNING_TTS_DISABLED',
      });
      return;
    }
    // 先做朗读规范化（冠词 A/a → uh、词表分隔符 · → 逗号），再截断
    const text = normalizeEnglishTtsText(String(req.body?.text || '').replace(/\s+/g, ' ').trim()).slice(0, 600);
    if (!text) { res.status(400).json({ error: 'text 必填' }); return; }
    if (!/[A-Za-z]/.test(text)) { res.status(400).json({ error: '英语朗读只接受英文文本' }); return; }
    if (/[\u3400-\u9fff/→+æɛɪɑɒʌʃθðŋːˈˌ]/.test(text)) {
      res.status(400).json({ error: '英语朗读不接受中文、音标或结构符号，请传入实际英文句子' });
      return;
    }
    const language = String(req.body?.language || 'en-US');
    // 语速档位（唯一映射出口 LEARNING_TTS_SPEEDS）；兼容旧调用：没传 speed 时按老口径取数字 rate（默认 -2）
    const speed = normalizeLearningTtsSpeed(req.body?.speed);
    const sapiRate = req.body?.speed === undefined
      ? Math.max(-10, Math.min(10, Math.round(Number(req.body?.rate) || -2)))
      : LEARNING_TTS_SPEEDS[speed].sapi;
    const { mediaTarget } = await import('../mcp/api-tool-executor.js');
    const target = mediaTarget({ kind: 'audios' });
    await fsp.mkdir(target.dir, { recursive: true });

    let voiceName: string | null = null;
    try {
      voiceName = await resolveLearningVoice(language);
    } catch { /* 系统音色枚举失败仍可走随包 Edge 英文语音 */ }
    if (voiceName) {
      const file = path.join(target.dir, `learning-en-${Date.now()}.wav`);
      try {
        const synth = await systemSpeak(text, { voice: voiceName, rate: sapiRate, outFile: file });
        if (synth) {
          res.json({
            data: {
              url: `${target.urlBase}/${path.basename(file)}`,
              engine: synth.engine,
              voice: synth.voice || voiceName,
              language,
            },
          });
          return;
        }
      } catch { /* 系统英文音色失败 → 自动回落随包 Edge 英文语音 */ }
    }

    try {
      const local = await previewTtsPack('vits-melo-tts-zh_en', { text });
      if (local.ok && local.url) {
        res.json({
          data: {
            url: local.url,
            engine: 'local',
            packId: 'vits-melo-tts-zh_en',
            voice: 'MeloTTS',
            language,
          },
        });
        return;
      }
    } catch { /* 未安装或本地推理失败 → 继续在线语音 */ }

    // ★ python -m 优先：Scripts/edge-tts.exe 的 shebang 烧死了构建机 python 绝对路径，
    //   换机器必挂（2026-11-13 家用电脑实测）。exe 仅作构建机本机兜底。
    const edgeExe = resolveBundledEdgeTts();
    const edgePy = resolveBundledPython();
    if (edgeExe || edgePy) {
      const file = path.join(target.dir, `learning-en-edge-${Date.now()}.mp3`);
      const edge = await synthesizeBundledEnglishEdge({ text, outFile: file, exePath: edgeExe, pythonPath: edgePy, speed });
      if (edge) {
        res.json({
          data: {
            url: `${target.urlBase}/${path.basename(file)}`,
            engine: 'edge-python',
            voice: edge.voice,
            language,
          },
        });
        return;
      }
    }

    // ★★ 纯 Node 在线兜底（2026-11-16 真机实锤）：Android 壳无 Python/SAPI/本地语音包
    //    ⇒ 上面三链在手机上全断 ⇒ 学习朗读恒 409 无声（用户实报「还是没声音」）。
    //    mcp/edge-tts.ts 是零依赖纯 Node 实现（手写 WS 对接微软接口，聊天流式语音
    //    live-tts 已在用）—— 移动端有网即出声，rate 与 SAPI 同刻度直接复用。
    try {
      const { edgeSpeak } = await import('../mcp/edge-tts.js');
      const result = await edgeSpeak(text, {
        voice: LEARNING_EDGE_VOICE,
        rate: LEARNING_TTS_SPEEDS[speed].sapi,
        timeoutMs: 30000,
      });
      if (result.buffer.length > 0) {
        const file = path.join(target.dir, `learning-en-edge-node-${Date.now()}.mp3`);
        await fsp.writeFile(file, result.buffer);
        res.json({
          data: {
            url: `${target.urlBase}/${path.basename(file)}`,
            engine: 'edge-node',
            voice: result.voice,
            language,
          },
        });
        return;
      }
      console.warn('[learning/tts] edge-node 返回空 buffer');
    } catch (edgeErr) {
      // ★ 失败原因必须可见（此前吞错 ⇒ 409 无从排障）：进 logcat（nodejs-mobile console）+ 409 明文带出
      const msg = edgeErr instanceof Error ? edgeErr.message : String(edgeErr);
      console.warn('[learning/tts] edge-node 兜底失败:', msg);
      res.status(409).json({ error: `在线语音合成失败（${msg.slice(0, 160)}）` });
      return;
    }

    res.status(409).json({
      error: voiceName
        ? '系统英文语音与在线英文语音均合成失败，请检查网络后重试'
        : '本机缺少英文系统音色，随包在线英文语音也合成失败，请检查网络后重试',
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

// POST /api/learning/voice —— 口语跟读识别：{audioBase64, mime, expected?, language?} → whisper 转写
// 复用中性语音服务的 whisper 基建 —— 同一套依赖解析与错误指引，不另起炉灶。
// 带 expected（目标句）时返回词级对齐发音打分（learning/pronunciation.ts 唯一实现）。
router.post('/voice', async (req, res) => {
  try {
    if (isHostedNetworkProfile(executionProfileForRequest(isLoopbackRequest(req)))) {
      res.status(403).json({
        error: '网络版禁止在 Web 后端临时落盘并启动 whisper；请在本地桌面版或绑定壳执行。',
        code: 'HOSTED_LEARNING_VOICE_DISABLED',
      });
      return;
    }
    const body = req.body as { audioBase64?: string; mime?: string; expected?: string; language?: string };
    // 场景对练允许中英混说：没有发音目标时交给 whisper 自动判定语言；
    // 跟读评分必须锁 en，否则中文口音提示会被识别成汉字，词级对齐失去意义。
    const expected = String(body.expected || '').trim();
    const language = expected ? 'en' : (String(body.language || '').trim() || 'auto');
    const r = await transcribeVoiceAudio({
      audioBase64: body.audioBase64,
      mime: body.mime,
      language,
      duration: 60,
      maxBytes: 15 * 1024 * 1024,
      tmpPrefix: 'learning-voice',
    });
    if (!r.ok) {
      res.status(r.status || 400).json({ error: r.error || '识别失败', ...(r.extra || {}) });
      return;
    }
    const text = r.text || '';
    res.json({
      data: {
        text,
        model: r.model,
        // 目标句对齐打分（P2 发音打分）；不传 expected 维持纯转写旧行为
        ...(expected ? { pronunciation: scorePronunciation(expected, text) } : {}),
      },
    });
  } catch (e) { res.status(500).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// ── 课时进度入库（§4.6 P1：跨端备份；P0 的 localStorage 仍是主记录，本表只备份不读回） ──

// GET /api/learning/content-distribution —— 当前安装包携带的科目白名单
router.get('/content-distribution', (_req, res) => {
  try {
    const manifestPath = resolveLearningContentSelectionManifest();
    if (!manifestPath) {
      res.json({ data: { manifest: false, bundledSubjects: null } });
      return;
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      entries?: Array<{ subjectKey?: unknown; distribution?: unknown }>;
    };
    const bundledSubjects = (manifest.entries || [])
      .filter((entry) => entry.distribution === 'bundled' && typeof entry.subjectKey === 'string')
      .map((entry) => entry.subjectKey as string);
    res.json({
      data: {
        manifest: true,
        bundledSubjects,
      },
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : String(error),
    });
  }
});

// GET /api/learning/lesson-progress?subject= —— 某科目的已完成课时 id 清单（按完成时间升序）
router.get('/lesson-progress', (req, res) => {
  try {
    const subject = String(req.query.subject || '').trim();
    if (!subject) { res.status(400).json({ error: 'subject 必填' }); return; }
    res.json({ data: { lessonIds: listLessonProgress(userIdOf(req), subject) } });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// POST /api/learning/lesson-progress —— 课时完成上报 { subject, lessonIds: string[] }（幂等 upsert）
router.post('/lesson-progress', (req, res) => {
  try {
    const body = req.body as { subject?: string; lessonIds?: unknown };
    const subject = String(body.subject || '').trim();
    if (!subject) { res.status(400).json({ error: 'subject 必填' }); return; }
    if (!Array.isArray(body.lessonIds)) { res.status(400).json({ error: 'lessonIds 必须是数组' }); return; }
    const lessonIds = (body.lessonIds as unknown[]).map((x) => String(x).trim()).filter(Boolean);
    if (lessonIds.length > 2000) { res.status(400).json({ error: 'lessonIds 最多 2000 条' }); return; }
    res.json({ data: updateLessonProgress(userIdOf(req), subject, lessonIds) });
  } catch (e) { res.status(400).json({ error: e instanceof Error ? e.message : String(e) }); }
});

// 成长守护：独立域挂在 /api/learning/guardian 下，复用同一鉴权与授权门禁。
// 业务规则收口在 learning/guardian/{grading,entitlement,service}.ts，本文件不参与复算。
import guardianRoutes from '../learning/guardian/routes.js';
router.use('/guardian', guardianRoutes);

export default router;
