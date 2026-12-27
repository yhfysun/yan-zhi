// 学习模式 · db 服务层（学习模式方案 §3.3，2026-11-08）。
// 唯一实现收口：SRS/关卡/出题的全部业务规则在 ./srs.ts（纯函数），本文件只做读写编排，
// 路由层禁止自己复算盒数/星级/切关 —— 同一语义只能有一处实现。
import { db } from '../db.js';
import {
  srsAdvance, srsDemote, srsApplyAnswer, normalizeSelfRating, isDue, levelCountFor, levelSlice, starsFor,
  genDrillQuestions, genMixedQuestions, findConfusableWord, judgeAnswer, type SrsWordRow, type DrillQuestion, type DrillAnswer,
  wordStateOf, remainingToMaster, isDictationCorrect, normalizeDictationAnswer,
  dictationHint, type WordState, type SelfRating,
} from './srs.js';
import { BUILTIN_WORDBOOKS } from './data/wordbooks.js';
import { RARE_MEANINGS } from './data/rare-meanings.js';
import { buildLearningContextSummary, buildSubjectLearningContextSummary } from './context.js';
import { COURSE_CATALOG, COURSE_STAGES, LEARNING_SUBJECTS, type LearningCourseStage } from './curriculum.js';

export type LearningProfile = { cefr: string | null; goals: string | null; updated_at: number };

export function getProfile(userId: string): LearningProfile {
  const row = db.prepare('SELECT cefr, goals, updated_at FROM learning_profile WHERE user_id = ?').get(userId) as
    | { cefr: string | null; goals: string | null; updated_at: number }
    | undefined;
  return row ? { cefr: row.cefr, goals: row.goals, updated_at: row.updated_at } : { cefr: null, goals: null, updated_at: 0 };
}

/** 学习档案（带 streak）——前端学习页头部的火焰天数用（对标 Duolingo streak 的"损失厌恶"位） */
export function getProfileWithStreak(userId: string): LearningProfile & { streakDays: number } {
  const p = getProfile(userId);
  return { ...p, streakDays: computeStreak(userId, Date.now()) };
}

export function upsertProfile(userId: string, patch: { cefr?: string | null; goals?: string | null }): LearningProfile {
  const cur = getProfile(userId);
  const next: LearningProfile = {
    cefr: patch.cefr !== undefined ? patch.cefr : cur.cefr,
    goals: patch.goals !== undefined ? patch.goals : cur.goals,
    updated_at: Date.now(),
  };
  db.prepare(
    `INSERT INTO learning_profile (user_id, cefr, goals, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET cefr = excluded.cefr, goals = excluded.goals, updated_at = excluded.updated_at`,
  ).run(userId, next.cefr, next.goals, next.updated_at);
  return next;
}

// ── 词书 ────────────────────────────────────────────────────────────────────

export type WordBookView = {
  id: string;
  name: string;
  kind: 'builtin' | 'custom' | 'downloaded';
  course: string;
  level: string;
  subject: string;
  wordCount: number;
  levelCount: number;
  maxLevelCleared: number;
  /** 该词书当前到期词数（>0 时关卡地图亮复习角标，对标 Duolingo 金色节点衰减提醒） */
  dueCount: number;
  /** 考试日（毫秒时间戳，按用户设置；未设置为 null） */
  examAt: number | null;
};

/** 考试日倒数：距考试还剩几天（向上取整，过期返回 0） */
export function daysUntilExam(examAt: number | null, now = Date.now()): number | null {
  if (examAt == null) return null;
  if (examAt <= now) return 0;
  return Math.ceil((examAt - now) / 86_400_000);
}

/** 考前一晚提醒时间：考试日前一天 20:00（本地时区） */
export function examReminderAt(examAt: number): number {
  const d = new Date(examAt);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 20, 0, 0, 0).getTime();
}

/** 内置词书登记（幂等 + 名称自愈）：词表来自内容包不进库，word_book 只存一行目录（user_id NULL=共享）。
 *  DO UPDATE 刷新 name —— 早期版本建过同名 id 的目录行（如「CET4 高频核心 · 示例」），
 *  ON CONFLICT DO NOTHING 会把旧名永久留在库里，用户看到的就是过时词书名。
 *  顺带清理无主 custom 词书：早期没有 user_id 列时代的遗留（如「冒烟测试词单」）——
 *  kind=custom 但 user_id=NULL 的行不属于任何人，可见是泄露、删除又被归属校验挡住（谁都删不掉），
 *  唯一合理归宿是清掉（含词行与关卡进度的孤儿引用）。 */
function ensureBuiltinBookRows(): void {
  for (const b of BUILTIN_WORDBOOKS) {
    db.prepare(
      `INSERT INTO word_book (id, user_id, name, kind, course, level, created_at) VALUES (?, NULL, ?, 'builtin', ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name`,
    ).run(b.id, b.name, b.course, b.level, Date.now());
  }
  const orphanBook = db.prepare("SELECT 1 FROM word_book WHERE kind IN ('custom', 'downloaded') AND user_id IS NULL LIMIT 1").get();
  if (orphanBook) {
    const tx = db.transaction(() => {
      db.prepare("DELETE FROM word_book WHERE kind IN ('custom', 'downloaded') AND user_id IS NULL").run();
      db.prepare('DELETE FROM learning_word WHERE book_id NOT IN (SELECT id FROM word_book)').run();
      db.prepare('DELETE FROM word_level WHERE book_id NOT IN (SELECT id FROM word_book)').run();
    });
    tx();
  }
}

function maxClearedLevel(userId: string, bookId: string): number {
  const row = db.prepare('SELECT MAX(level_no) AS m FROM word_level WHERE user_id = ? AND book_id = ? AND passed = 1')
    .get(userId, bookId) as { m: number | null } | undefined;
  return row?.m ?? 0;
}

export function listWordBooks(userId: string): WordBookView[] {
  ensureBuiltinBookRows();
  // ★ 归属收紧：只有内置（user_id NULL）共享；custom/downloaded 必须是本人的
  //   （此前「user_id IS NULL OR user_id = ?」会把早期无主 custom 行泄露给所有用户）
  const rows = db.prepare(
    "SELECT id, name, kind, course, level, COALESCE(subject, '英语') AS subject FROM word_book WHERE kind = 'builtin' OR user_id = ? ORDER BY created_at ASC",
  ).all(userId) as Array<{ id: string; name: string; kind: string; course: string; level: string; subject: string }>;
  const views = rows.map((r) => {
    const wc = r.kind === 'custom'
      ? (db.prepare('SELECT COUNT(*) AS c FROM learning_word WHERE user_id = ? AND book_id = ?').get(userId, r.id) as { c: number }).c
      : (BUILTIN_WORDBOOKS.find((b) => b.id === r.id)?.words.length ?? 0);
    const due = db.prepare(
      'SELECT COUNT(*) AS c FROM learning_word WHERE user_id = ? AND book_id = ? AND (due_at IS NULL OR due_at <= ?)',
    ).get(userId, r.id, Date.now()) as { c: number };
    const exam = db.prepare('SELECT exam_at FROM word_book_exam WHERE user_id = ? AND book_id = ?')
      .get(userId, r.id) as { exam_at: number | null } | undefined;
    return {
      id: r.id, name: r.name, kind: r.kind as WordBookView['kind'],
      course: r.course, level: r.level, subject: r.subject,
      wordCount: wc, levelCount: levelCountFor(wc),
      maxLevelCleared: maxClearedLevel(userId, r.id),
      dueCount: due.c,
      examAt: exam?.exam_at ?? null,
    };
  });
  maybeAutoLearningSnapshot(userId);
  return views;
}

/** 取一本书的词序列（builtin 来自内容包并按需落库；custom 按 ord 排序读库）。ord 决定切关顺序 */
function wordsOfBook(userId: string, bookId: string): SrsWordRow[] {
  // 归属校验：内置共享（user_id NULL），custom 只归本人 —— 别人的词书拿不到词
  const book = db.prepare('SELECT kind FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId) as { kind: string } | undefined;
  if (!book) return [];
  if (book.kind === 'custom') {
    return db.prepare(
      'SELECT id, word, phonetic, gloss, example, box, due_at FROM learning_word WHERE user_id = ? AND book_id = ? ORDER BY ord ASC, created_at ASC',
    ).all(userId, bookId) as unknown as SrsWordRow[];
  }
  const pack = BUILTIN_WORDBOOKS.find((b) => b.id === bookId);
  if (!pack) return [];
  const existing = db.prepare(
    'SELECT word, box, due_at FROM learning_word WHERE user_id = ? AND book_id = ?',
  ).all(userId, bookId) as Array<{ word: string; box: number; due_at: number | null }>;
  const byWord = new Map(existing.map((e) => [e.word, e]));
  return pack.words.map((w, i) => {
    const e = byWord.get(w.word);
    return {
      id: w.word,
      word: w.word,
      phonetic: w.phonetic ?? null,
      gloss: w.gloss,
      example: w.example ?? null,
      box: e?.box ?? 1,
      due_at: e?.due_at ?? null,
      ord: i,
    } as SrsWordRow & { ord: number };
  });
}

/** 科目清单（前端科目分段由服务端驱动，不写死在 UI：以后加科目只改 curriculum.ts） */
export function getSubjects() {
  return LEARNING_SUBJECTS.map((s) => ({ ...s }));
}

/** 自定义词书建书（subject 决定归属哪个科目；默认英语） */
export function createCustomBook(userId: string, name: string, words: Array<{ word: string; phonetic?: string; gloss: string; example?: string }>, subject = '英语'): string {
  const id = `wb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO word_book (id, user_id, name, kind, subject, course, level, created_at) VALUES (?, ?, ?, 'custom', ?, '自定义', '', ?)`)
      .run(id, userId, name, subject, now);
    const ins = db.prepare(
      `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, ord, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`,
    );
    words.forEach((w, i) => {
      ins.run(`lw_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, userId, id,
        w.word.trim(), w.phonetic ?? null, w.gloss.trim(), w.example ?? null, i, now);
    });
  });
  tx();
  return id;
}

export function addWordToBook(userId: string, bookId: string, w: { word: string; phonetic?: string; gloss: string; example?: string }): void {
  const book = db.prepare("SELECT id FROM word_book WHERE id = ? AND kind = 'custom' AND user_id = ?").get(bookId, userId) as { id: string } | undefined;
  if (!book) throw new Error('只能向自己的自定义词书添加单词');
  const dup = db.prepare('SELECT id FROM learning_word WHERE user_id = ? AND book_id = ? AND word = ?').get(userId, bookId, w.word.trim());
  if (dup) return; // 幂等：重复添加静默跳过
  const ord = (db.prepare('SELECT COALESCE(MAX(ord), -1) + 1 AS o FROM learning_word WHERE user_id = ? AND book_id = ?')
    .get(userId, bookId) as { o: number }).o;
  db.prepare(
    `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, ord, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`,
  ).run(`lw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`, userId, bookId,
    w.word.trim(), w.phonetic ?? null, w.gloss.trim(), w.example ?? null, ord, Date.now());
}

/** 删除自定义词书（连词行与关卡进度一起清）。内置词书不可删（共享目录行）；别人的词书删不了。 */
export function deleteCustomBook(userId: string, bookId: string): void {
  const book = db.prepare("SELECT id FROM word_book WHERE id = ? AND kind = 'custom' AND user_id = ?").get(bookId, userId) as { id: string } | undefined;
  if (!book) throw new Error('词书不存在或不可删除（内置词书不能删）');
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM word_level WHERE user_id = ? AND book_id = ?').run(userId, bookId);
    db.prepare('DELETE FROM learning_word WHERE user_id = ? AND book_id = ?').run(userId, bookId);
    db.prepare('DELETE FROM word_book WHERE id = ?').run(bookId);
  });
  tx();
}

// ── 词书全量词汇浏览（修"看不全"：点进词书只能闯关，没有地方通读整本词表） ─────
export type BookWordRow = {
  id: string;
  word: string;
  phonetic: string | null;
  gloss: string;
  example: string | null;
  box: number;
  dueAt: number | null;
  state: WordState;
  remaining: number;
  starred: boolean;
  banned: boolean;
  note: string;
};
export type BookWordsPage = { total: number; page: number; size: number; words: BookWordRow[] };

function toBookWordRow(w: SrsWordRow): BookWordRow {
  return {
    id: w.id,
    word: w.word,
    phonetic: w.phonetic ?? null,
    gloss: w.gloss,
    example: w.example ?? null,
    box: w.box,
    dueAt: w.due_at ?? null,
    state: wordStateOf(w.box),
    remaining: remainingToMaster(w.box),
    starred: false,
    banned: false,
    note: '',
  };
}

type WordMarkRow = { word_id: string; word: string; starred: number; banned: number; note: string };

function wordMarksOfBook(userId: string, bookId: string): {
  byId: Map<string, WordMarkRow>;
  byWord: Map<string, WordMarkRow>;
} {
  const rows = db.prepare(
    'SELECT word_id, word, starred, banned, note FROM learning_word_mark WHERE user_id = ? AND book_id = ?',
  ).all(userId, bookId) as unknown as WordMarkRow[];
  const byId = new Map<string, WordMarkRow>();
  const byWord = new Map<string, WordMarkRow>();
  for (const r of rows) {
    byId.set(r.word_id, r);
    byWord.set(r.word.toLowerCase(), r);
  }
  return { byId, byWord };
}

function markOfWord(
  maps: { byId: Map<string, WordMarkRow>; byWord: Map<string, WordMarkRow> },
  w: { id: string; word: string },
): WordMarkRow | undefined {
  return maps.byId.get(w.id) || maps.byWord.get(w.word.toLowerCase());
}

function answerHistoryMaps(userId: string, bookId: string): {
  latestByWordId: Map<string, { correct: number; created_at: number }>;
  latestByWord: Map<string, { correct: number; created_at: number }>;
  answeredWords: Set<string>;
} {
  const rows = db.prepare(
    `SELECT word_id, word, correct, created_at FROM learning_word_answer
     WHERE user_id = ? AND book_id = ? ORDER BY created_at DESC, id DESC`,
  ).all(userId, bookId) as Array<{ word_id: string; word: string; correct: number; created_at: number }>;
  const latestByWordId = new Map<string, { correct: number; created_at: number }>();
  const latestByWord = new Map<string, { correct: number; created_at: number }>();
  const answeredWords = new Set<string>();
  for (const r of rows) {
    const val = { correct: Number(r.correct), created_at: r.created_at };
    if (!latestByWordId.has(r.word_id)) latestByWordId.set(r.word_id, val);
    const key = r.word.toLowerCase();
    if (!latestByWord.has(key)) latestByWord.set(key, val);
    answeredWords.add(key);
  }
  return { latestByWordId, latestByWord, answeredWords };
}

/** 分页 + 搜索 + 筛选读一本书的词汇表。builtin 走内容包内存过滤（不落库）；custom/downloaded 走 DB。
 *  filter: starred | wrong | unlearned | banned（缺省全部）。每词带三态标签、星标/屏蔽/助记。 */export function listBookWords(userId: string, bookId: string, page = 0, size = 50, q = '', filter = ''): BookWordsPage {
  const book = db.prepare('SELECT kind FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)')
    .get(bookId, userId) as { kind: string } | undefined;
  if (!book) throw new Error('词书不存在或无权访问');
  const kw = q.trim().toLowerCase();
  const marks = wordMarksOfBook(userId, bookId);
  const history = answerHistoryMaps(userId, bookId);
  let all = wordsOfBook(userId, bookId).map((w) => {
    const mark = markOfWord(marks, w);
    return {
      ...toBookWordRow(w),
      starred: Number(mark?.starred) === 1,
      banned: Number(mark?.banned) === 1,
      note: mark?.note || '',
    };
  });
  if (kw) {
    all = all.filter((w) => w.word.toLowerCase().includes(kw) || w.gloss.toLowerCase().includes(kw));
  }
  const f = String(filter || '').trim();
  if (f === 'starred') all = all.filter((w) => w.starred);
  else if (f === 'banned') all = all.filter((w) => w.banned);
  else if (f === 'wrong') {
    all = all.filter((w) => {
      const latest = history.latestByWordId.get(w.id) || history.latestByWord.get(w.word.toLowerCase());
      return !!latest && latest.correct === 0;
    });
  } else if (f === 'unlearned') {
    all = all.filter((w) => !history.answeredWords.has(w.word.toLowerCase()));
  }
  const safeSize = Math.max(1, Math.min(200, Math.floor(size) || 50));
  const safePage = Math.max(0, Math.floor(page) || 0);
  return { total: all.length, page: safePage, size: safeSize, words: all.slice(safePage * safeSize, (safePage + 1) * safeSize) };
}

/** 导出用：整本词表（含状态/星标/屏蔽/助记），不分页。CSV 导出等批量场景共用这一份口径。 */
export function listAllBookWords(userId: string, bookId: string): BookWordRow[] {
  const book = db.prepare('SELECT id FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)')
    .get(bookId, userId) as { id: string } | undefined;
  if (!book) throw new Error('词书不存在或无权访问');
  const marks = wordMarksOfBook(userId, bookId);
  return wordsOfBook(userId, bookId).map((w) => {
    const mark = markOfWord(marks, w);
    return {
      ...toBookWordRow(w),
      starred: Number(mark?.starred) === 1,
      banned: Number(mark?.banned) === 1,
      note: mark?.note || '',
    };
  });
}

/** 单词星标 / 屏蔽 / 助记笔记（合并写入，不覆盖未传字段） */
export function setWordMark(
  userId: string,
  bookId: string,
  wordIdOrWord: string,
  patch: { starred?: boolean; banned?: boolean; note?: string },
): { wordId: string; word: string; starred: boolean; banned: boolean; note: string } {
  const words = wordsOfBook(userId, bookId);
  if (!words.length) assertBookAccess(userId, bookId);
  const target = words.find((w) => w.id === wordIdOrWord || w.word === wordIdOrWord || w.word.toLowerCase() === String(wordIdOrWord).toLowerCase());
  if (!target) throw new Error('单词不存在或无权访问');
  const maps = wordMarksOfBook(userId, bookId);
  const cur = markOfWord(maps, target);
  const next = {
    starred: patch.starred !== undefined ? (patch.starred ? 1 : 0) : Number(cur?.starred) === 1 ? 1 : 0,
    banned: patch.banned !== undefined ? (patch.banned ? 1 : 0) : Number(cur?.banned) === 1 ? 1 : 0,
    note: patch.note !== undefined ? String(patch.note).slice(0, 1000) : (cur?.note || ''),
  };
  db.prepare(
    `INSERT INTO learning_word_mark (user_id, book_id, word_id, word, starred, banned, note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, book_id, word_id) DO UPDATE SET
       word = excluded.word, starred = excluded.starred, banned = excluded.banned,
       note = excluded.note, updated_at = excluded.updated_at`,
  ).run(userId, bookId, target.id, target.word, next.starred, next.banned, next.note, Date.now());
  return { wordId: target.id, word: target.word, starred: next.starred === 1, banned: next.banned === 1, note: next.note };
}

// ── 单词卡详情 / 听写闭环 / 考试日（2026-12-27） ─────────────────────────────

export type WordAnswerRecord = {
  id: string;
  kind: string;
  correct: boolean;
  given: string | null;
  expected: string | null;
  selfRating: SelfRating | null;
  createdAt: number;
};

export type WordDetailView = BookWordRow & {
  recentAnswers: WordAnswerRecord[];
  mastered: boolean;
  rareMeaning: { common: string; rare: string } | null;
  confusable: { word: string; gloss: string } | null;
};

/** 单词卡详情：发音/音标/释义/例句 + 最近答题记录 + 距已掌握还差 N 次 */
export function getWordDetail(userId: string, bookId: string, wordIdOrWord: string): WordDetailView {
  const words = wordsOfBook(userId, bookId);
  if (!words.length) {
    const book = db.prepare('SELECT id FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId);
    if (!book) throw new Error('词书不存在或无权访问');
  }
  const target = words.find((w) => w.id === wordIdOrWord || w.word === wordIdOrWord);
  if (!target) throw new Error('单词不存在或无权访问');
  const rows = db.prepare(
    `SELECT id, kind, correct, given, expected, self_rating, created_at FROM learning_word_answer
     WHERE user_id = ? AND book_id = ? AND (word_id = ? OR word = ?)
     ORDER BY created_at DESC LIMIT 10`,
  ).all(userId, bookId, target.id, target.word) as Array<{
    id: string; kind: string; correct: number; given: string | null; expected: string | null;
    self_rating: string | null; created_at: number;
  }>;
  const base = toBookWordRow(target);
  const marks = wordMarksOfBook(userId, bookId);
  const mark = markOfWord(marks, target);
  const rare = RARE_MEANINGS[target.word.toLowerCase()] || null;
  return {
    ...base,
    starred: Number(mark?.starred) === 1,
    banned: Number(mark?.banned) === 1,
    note: mark?.note || '',
    mastered: base.state === 'mastered',
    rareMeaning: rare,
    confusable: findConfusableWord(target, words),
    recentAnswers: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      correct: Number(r.correct) === 1,
      given: r.given,
      expected: r.expected,
      selfRating: normalizeSelfRating(r.self_rating),
      createdAt: r.created_at,
    })),
  };
}

function recordWordAnswer(input: {
  userId: string;
  bookId: string;
  wordId: string;
  word: string;
  kind: string;
  correct: boolean;
  given?: string | null;
  expected?: string | null;
  selfRating?: SelfRating | null;
  now: number;
}): void {
  db.prepare(
    `INSERT INTO learning_word_answer (id, user_id, book_id, word_id, word, kind, correct, given, expected, self_rating, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `lwa_${input.now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    input.userId, input.bookId, input.wordId, input.word, input.kind,
    input.correct ? 1 : 0, input.given ?? null, input.expected ?? null,
    input.selfRating ?? null, input.now,
  );
}

/** 词书归属校验（内置共享；自定义/下载只归本人） */
function assertBookAccess(userId: string, bookId: string): void {
  const row = db.prepare('SELECT id FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)')
    .get(bookId, userId);
  if (row || BUILTIN_WORDBOOKS.some((b) => b.id === bookId)) return;
  throw new Error('词书不存在或无权访问');
}

/** 按答题结果 + 可选自评更新 SRS，并保证内置词首次作答落 learning_word 行 */
function applyWordSrs(
  userId: string,
  bookId: string,
  word: SrsWordRow,
  correct: boolean,
  rating: SelfRating | null,
  now: number,
): { box: number; dueAt: number } {
  const cur = db.prepare('SELECT id, box FROM learning_word WHERE user_id = ? AND book_id = ? AND word = ?')
    .get(userId, bookId, word.word) as { id: string; box: number } | undefined;
  const baseBox = cur?.box ?? word.box ?? 1;
  const next = srsApplyAnswer(baseBox, correct, rating, now);
  if (cur) {
    db.prepare('UPDATE learning_word SET box = ?, due_at = ? WHERE id = ?').run(next.box, next.dueAt, cur.id);
    return next;
  }
  const pack = BUILTIN_WORDBOOKS.find((b) => b.id === bookId);
  const packIdx = pack ? pack.words.findIndex((x) => x.word === word.word) : -1;
  db.prepare(
    `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, ord, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `lw_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
    userId, bookId, word.word, word.phonetic ?? null, word.gloss, word.example ?? null,
    next.box, next.dueAt, Math.max(0, packIdx), now,
  );
  return next;
}

export type DictationWordView = BookWordRow & { hint: string };

/** 听写选词：10 / 20 / 全部（all 或 0）；返回词条 + 首档提示（字母数） */
export function getDictationWords(userId: string, bookId: string, size: number | 'all' = 10): DictationWordView[] {
  const words = wordsOfBook(userId, bookId);
  if (!words.length) {
    const book = db.prepare('SELECT id FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId);
    if (!book) throw new Error('词书不存在或无权访问');
  }
  const all = words.map((w) => ({ ...toBookWordRow(w), hint: dictationHint(w.word, 0) }));
  if (size === 'all') return all.slice(0, 2000);
  const n = Math.max(1, Math.min(200, Math.floor(Number(size)) || 10));
  return all.slice(0, n);
}

export type DictationSubmitItem = { wordId?: string; word?: string; answer?: string };

export type DictationSubmitResult = {
  correct: number;
  total: number;
  stars: number;
  passed: boolean;
  pct: number;
  results: Array<{ wordId: string; word: string; correct: boolean; expected: string; given: string; gloss: string }>;
};

/** 听写统一对答案：服务端握答案判分、更新 SRS、记答题历史；返回错词供「只重练错词」 */
export function submitDictation(
  userId: string,
  bookId: string,
  items: DictationSubmitItem[],
): DictationSubmitResult {
  const words = wordsOfBook(userId, bookId);
  if (!words.length) {
    const book = db.prepare('SELECT id FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId);
    if (!book) throw new Error('词书不存在或无权访问');
  }
  const byId = new Map(words.map((w) => [w.id, w]));
  const byWord = new Map(words.map((w) => [w.word.toLowerCase(), w]));
  const now = Date.now();
  const results: DictationSubmitResult['results'] = [];
  let correct = 0;
  const tx = db.transaction(() => {
    for (const item of items) {
      const w = byId.get(String(item.wordId || ''))
        || byWord.get(String(item.word || '').toLowerCase())
        || byWord.get(String(item.wordId || '').toLowerCase());
      if (!w) continue;
      const given = String(item.answer ?? '');
      const ok = isDictationCorrect(given, w.word);
      if (ok) correct += 1;
      results.push({ wordId: w.id, word: w.word, correct: ok, expected: w.word, given, gloss: w.gloss });
      const cur = db.prepare('SELECT id, box FROM learning_word WHERE user_id = ? AND book_id = ? AND word = ?')
        .get(userId, bookId, w.word) as { id: string; box: number } | undefined;
      const next = ok ? srsAdvance(cur?.box ?? w.box, now) : srsDemote(now);
      if (cur) {
        db.prepare('UPDATE learning_word SET box = ?, due_at = ? WHERE id = ?').run(next.box, next.dueAt, cur.id);
      } else {
        const packWord = BUILTIN_WORDBOOKS.find((b) => b.id === bookId)?.words.find((x) => x.word === w.word);
        const ord = packWord ? BUILTIN_WORDBOOKS.find((b) => b.id === bookId)!.words.indexOf(packWord) : 0;
        db.prepare(
          `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, ord, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(`lw_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, userId, bookId,
          w.word, w.phonetic ?? null, w.gloss, w.example ?? null, next.box, next.dueAt, ord, now);
      }
      recordWordAnswer({
        userId, bookId, wordId: w.id, word: w.word, kind: 'dictation',
        correct: ok, given: normalizeDictationAnswer(given) || null, expected: w.word, now,
      });
    }
    db.prepare(
      'INSERT INTO learning_session (id, user_id, mode, scene_id, score, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `ls_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
      userId, 'dictation', bookId, results.length ? Math.round((correct / results.length) * 100) : 0, now, now,
    );
  });
  tx();
  const scored = starsFor(correct, Math.max(1, results.length));
  return {
    correct,
    total: results.length,
    stars: scored.stars,
    passed: scored.passed,
    pct: scored.pct,
    results,
  };
}

/** 设置/清除考试日（按用户覆盖，内置词书不串用户） */
export function setBookExamAt(userId: string, bookId: string, examAt: number | null): { bookId: string; examAt: number | null } {
  const book = db.prepare('SELECT id FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId);
  if (!book) throw new Error('词书不存在或无权访问');
  const now = Date.now();
  if (examAt == null) {
    db.prepare('DELETE FROM word_book_exam WHERE user_id = ? AND book_id = ?').run(userId, bookId);
    return { bookId, examAt: null };
  }
  if (!Number.isFinite(examAt) || examAt <= 0) throw new Error('examAt 必须是合法时间戳');
  db.prepare(
    `INSERT INTO word_book_exam (user_id, book_id, exam_at, reminded_at, updated_at) VALUES (?, ?, ?, NULL, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET exam_at = excluded.exam_at, reminded_at = NULL, updated_at = excluded.updated_at`,
  ).run(userId, bookId, Math.round(examAt), now);
  return { bookId, examAt: Math.round(examAt) };
}

export interface ExamReminderRow {
  userId: string;
  bookId: string;
  bookName: string;
  examAt: number;
  remindAt: number;
}

function examReminderRows(nowMs: number): ExamReminderRow[] {
  const rows = db.prepare(
    `SELECT e.user_id, e.book_id, e.exam_at, e.reminded_at, b.name AS book_name
     FROM word_book_exam e JOIN word_book b ON b.id = e.book_id
     WHERE e.exam_at IS NOT NULL AND e.reminded_at IS NULL`,
  ).all() as Array<{ user_id: string; book_id: string; exam_at: number; reminded_at: number | null; book_name: string }>;
  return rows
    .map((r) => ({
      userId: r.user_id,
      bookId: r.book_id,
      bookName: r.book_name,
      examAt: r.exam_at,
      remindAt: examReminderAt(r.exam_at),
    }))
    .filter((r) => r.remindAt <= nowMs && nowMs < r.examAt);
}

/** 到期考试提醒（只读，不标记） */
export function dueExamReminders(nowMs = Date.now()): ExamReminderRow[] {
  return examReminderRows(nowMs);
}

/** 消费考试提醒（取走即标记，幂等） */
export function drainExamReminders(nowMs = Date.now()): ExamReminderRow[] {
  const rows = examReminderRows(nowMs);
  if (!rows.length) return [];
  const now = Date.now();
  for (const r of rows) {
    db.prepare('UPDATE word_book_exam SET reminded_at = ? WHERE user_id = ? AND book_id = ?')
      .run(now, r.userId, r.bookId);
  }
  return rows;
}

/** 显式确认考试提醒 */
export function ackExamReminders(userId: string, ids: string[]): number {
  let acked = 0;
  for (const id of ids) {
    const bookId = String(id).replace(/^exam:/, '');
    if (!bookId) continue;
    acked += db.prepare('UPDATE word_book_exam SET reminded_at = ? WHERE user_id = ? AND book_id = ? AND reminded_at IS NULL')
      .run(Date.now(), userId, bookId).changes;
  }
  return acked;
}

// ── 关卡与闯关 ──────────────────────────────────────────────────────────────

export type LevelView = { levelNo: number; wordCount: number; stars: number; passed: boolean; unlocked: boolean; dueCount: number };

export function getLevels(userId: string, bookId: string): LevelView[] {
  const words = wordsOfBook(userId, bookId);
  const rows = db.prepare('SELECT level_no, stars, passed FROM word_level WHERE user_id = ? AND book_id = ?')
    .all(userId, bookId) as Array<{ level_no: number; stars: number; passed: number }>;
  const byLevel = new Map(rows.map((r) => [r.level_no, r]));
  const total = levelCountFor(words.length);
  const now = Date.now();
  const out: LevelView[] = [];
  for (let no = 1; no <= total; no++) {
    const r = byLevel.get(no);
    const { start, end } = levelSlice(no, words.length);
    // 锁定规则：第 1 关始终开放；其后必须前一关 passed 才解锁
    const unlocked = no === 1 || byLevel.get(no - 1)?.passed === 1;
    // ★ 复习角标口径：**已学过且按 SRS 到期**（due_at 非空且 <= now）。
    //   不含 due_at NULL 的新词 —— 新词归「闯新关」，不该亮金色复习角标（对标 Duolingo 衰减节点）。
    const dueCount = words.slice(start, end).filter((w) => w.due_at != null && w.due_at <= now).length;
    out.push({
      levelNo: no,
      wordCount: end - start,
      stars: r?.stars ?? 0,
      passed: r?.passed === 1,
      unlocked,
      dueCount,
    });
  }
  return out;
}

/** 生成一关的答题卷（答案不下发，判定在 submitDrill） */
export function getDrill(userId: string, bookId: string, levelNo: number): { questions: DrillQuestion[]; totalWords: number } {
  const words = wordsOfBook(userId, bookId);
  const { start, end } = levelSlice(levelNo, words.length);
  const slice = words.slice(start, end);
  const pool = words.map((w) => w.gloss);
  return { questions: genDrillQuestions(slice, pool), totalWords: slice.length };
}

export type DrillSubmitResult = {
  correct: number; total: number; stars: number; passed: boolean; pct: number;
  results: Array<{ qid: string; word: string; correct: boolean; expected: string; given: string | null }>;
};

export type AnswerCheckResult = {
  correct: boolean;
  word: string;
  expected: string;
  gloss: string;
  explanation: string;
  confusable?: { word: string; gloss: string } | null;
};

function answerCheck(q: DrillQuestion, a: DrillAnswer, w: SrsWordRow): AnswerCheckResult {
  const correct = judgeAnswer(q, a, new Map([[w.id, w]]));
  const expected = q.kind === 'choice' ? w.gloss : w.word;
  const explanation = correct
    ? `答对了。${w.word}：${w.gloss}`
    : q.kind === 'choice'
      ? `正确释义是「${expected}」。${w.word} 的意思是「${w.gloss}」。`
      : `正确拼写是「${expected}」，意思是「${w.gloss}」。`;
  return { correct, word: w.word, expected, gloss: w.gloss, explanation };
}

/** 逐题判题：只返回反馈，不更新 SRS，用户确认后再整卷交卷落库。 */
export function checkDrillAnswer(
  userId: string, bookId: string, question: DrillQuestion, answer: DrillAnswer,
): AnswerCheckResult {
  const words = wordsOfBook(userId, bookId);
  const word = words.find((w) => w.id === question.wordId);
  if (!word) throw new Error('题目单词不存在或无权访问');
  const res = answerCheck(question, answer, word);
  if (res.correct) return res;
  return { ...res, confusable: findConfusableWord(word, words) };
}

/** 到期复习逐题判题：按当前用户自己的词库取答案，不更新 SRS。 */
export function checkReviewAnswer(
  userId: string, question: DrillQuestion, answer: DrillAnswer,
): AnswerCheckResult {
  const word = db.prepare(
    'SELECT id, word, phonetic, gloss, example, box, due_at FROM learning_word WHERE id = ? AND user_id = ?',
  ).get(question.wordId, userId) as SrsWordRow | undefined;
  if (!word) throw new Error('复习单词不存在或无权访问');
  return answerCheck(question, answer, word);
}

export function submitDrill(
  userId: string, bookId: string, levelNo: number, answers: DrillAnswer[], questions: DrillQuestion[],
): DrillSubmitResult {
  const words = wordsOfBook(userId, bookId);
  const wordById = new Map(words.map((w) => [w.id, w]));
  const now = Date.now();
  let correct = 0;
  const results: DrillSubmitResult['results'] = [];
  const touched = new Map<string, { ok: boolean; rating: SelfRating | null }>(); // wordId → 最近一次对错与自评
  for (const q of questions) {
    const a = answers.find((x) => x.qid === q.qid);
    const ok = a ? judgeAnswer(q, a, wordById) : false;
    if (ok) correct += 1;
    const w = wordById.get(q.wordId);
    if (w) {
      const rating = normalizeSelfRating(a?.selfRating);
      results.push({
        qid: q.qid, word: w.word, correct: ok, expected: q.kind === 'choice' ? w.gloss : w.word,
        given: a ? String(q.kind === 'choice' ? (a.picked ?? '') : (a.typed ?? '')) || null : null,
      });
      recordWordAnswer({
        userId, bookId, wordId: w.id, word: w.word, kind: q.kind, correct: ok,
        given: a ? String(q.kind === 'choice' ? (a.picked ?? '') : (a.typed ?? '')) : null,
        expected: q.kind === 'choice' ? w.gloss : w.word, selfRating: rating, now,
      });
      touched.set(w.id, { ok, rating });
    }
  }
  const { stars, passed, pct } = starsFor(correct, questions.length);
  const tx = db.transaction(() => {
    // SRS 更新（每词按最后判定）：先清过期语义 —— due_at 为 null 的词也参与
    for (const [wordId, t] of touched) {
      const w = wordById.get(wordId)!;
      const cur = db.prepare('SELECT id, box FROM learning_word WHERE user_id = ? AND book_id = ? AND word = ?')
        .get(userId, bookId, wordId) as { id: string; box: number } | undefined;
      if (cur) {
        const next = srsApplyAnswer(cur.box, t.ok, t.rating, now);
        db.prepare('UPDATE learning_word SET box = ?, due_at = ? WHERE id = ?').run(next.box, next.dueAt, cur.id);
      } else {
        // builtin 词首次作答：按内容包数据落 learning_word
        const packWord = BUILTIN_WORDBOOKS.flatMap((b) => (b.id === bookId ? b.words.map((x, i) => ({ x, i })) : [])).find((p) => p.x.word === wordId);
        if (!packWord) continue;
        const next = srsApplyAnswer(1, t.ok, t.rating, now);
        db.prepare(
          `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, ord, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(`lw_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, userId, bookId,
          packWord.x.word, packWord.x.phonetic ?? null, packWord.x.gloss, packWord.x.example ?? null,
          next.box, next.dueAt, packWord.i, now);
      }
    }
    // 关卡成绩（保留最好成绩）
    const prev = db.prepare('SELECT stars, best_score, passed FROM word_level WHERE user_id = ? AND book_id = ? AND level_no = ?')
      .get(userId, bookId, levelNo) as { stars: number; best_score: number; passed: number } | undefined;
    const bestStars = Math.max(prev?.stars ?? 0, stars);
    const bestScore = Math.max(prev?.best_score ?? 0, pct);
    db.prepare(
      `INSERT INTO word_level (user_id, book_id, level_no, stars, best_score, passed, cleared_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, book_id, level_no) DO UPDATE SET
         stars = MAX(word_level.stars, excluded.stars),
         best_score = MAX(word_level.best_score, excluded.best_score),
         passed = CASE WHEN word_level.passed = 1 OR excluded.passed = 1 THEN 1 ELSE 0 END,
         cleared_at = COALESCE(word_level.cleared_at, excluded.cleared_at)`,
    ).run(userId, bookId, levelNo, bestStars, bestScore, passed ? 1 : 0, now);
    // 练习记录（供上下文注入与 P1 查询工具）
    db.prepare(
      'INSERT INTO learning_session (id, user_id, mode, scene_id, score, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(`ls_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, userId, 'drill', `${bookId}#${levelNo}`, pct, now, now);
  });
  tx();
  return { correct, total: questions.length, stars, passed, pct, results };
}

// ── 到期复习（对标 Duolingo 的"练习恢复"环：SRS 到期词优先练，不挂关卡） ──────────────

/** 今日到期词数（头部复习卡角标） */
export function countDueWords(userId: string): number {
  const row = db.prepare(
    'SELECT COUNT(*) AS c FROM learning_word WHERE user_id = ? AND (due_at IS NULL OR due_at <= ?)',
  ).get(userId, Date.now()) as { c: number };
  return row.c;
}

export function getReviewDrill(userId: string, limit = 10): { questions: DrillQuestion[]; totalWords: number } {
  const rows = db.prepare(
    `SELECT id, word, phonetic, gloss, example, box, due_at FROM learning_word
     WHERE user_id = ? AND (due_at IS NULL OR due_at <= ?) ORDER BY due_at ASC LIMIT ?`,
  ).all(userId, Date.now(), Math.min(20, Math.max(3, limit))) as unknown as SrsWordRow[];
  const pool = db.prepare('SELECT DISTINCT gloss FROM learning_word WHERE user_id = ? AND gloss IS NOT NULL')
    .all(userId) as Array<{ gloss: string }>;
  return { questions: genDrillQuestions(rows, pool.map((p) => p.gloss)), totalWords: rows.length };
}

export function submitReviewDrill(userId: string, answers: DrillAnswer[], questions: DrillQuestion[]): DrillSubmitResult {
  const now = Date.now();
  const wordById = new Map<string, SrsWordRow>();
  const bookIdByWord = new Map<string, string>();
  for (const q of questions) {
    const row = db.prepare('SELECT id, word, phonetic, gloss, example, box, due_at, book_id FROM learning_word WHERE id = ? AND user_id = ?')
      .get(q.wordId, userId) as (SrsWordRow & { book_id?: string }) | undefined;
    if (row) {
      wordById.set(q.wordId, row);
      if (row.book_id) bookIdByWord.set(q.wordId, row.book_id);
    }
  }
  let correct = 0;
  const results: DrillSubmitResult['results'] = [];
  for (const q of questions) {
    if (!wordById.has(q.wordId)) continue;
    const a = answers.find((x) => x.qid === q.qid);
    const ok = a ? judgeAnswer(q, a, wordById) : false;
    if (ok) correct += 1;
    const w = wordById.get(q.wordId)!;
    const rating = normalizeSelfRating(a?.selfRating);
    results.push({
      qid: q.qid, word: w.word, correct: ok, expected: q.kind === 'choice' ? w.gloss : w.word,
      given: a ? String(q.kind === 'choice' ? (a.picked ?? '') : (a.typed ?? '')) || null : null,
    });
    recordWordAnswer({
      userId, bookId: bookIdByWord.get(q.wordId) || '', wordId: w.id, word: w.word, kind: q.kind,
      correct: ok, given: a ? String(q.kind === 'choice' ? (a.picked ?? '') : (a.typed ?? '')) : null,
      expected: q.kind === 'choice' ? w.gloss : w.word, selfRating: rating, now,
    });
  }
  const { stars, passed, pct } = starsFor(correct, questions.length);
  const tx = db.transaction(() => {
    for (const q of questions) {
      const w = wordById.get(q.wordId);
      if (!w) continue;
      const a = answers.find((x) => x.qid === q.qid);
      const ok = a ? judgeAnswer(q, a, wordById) : false;
      const next = srsApplyAnswer(w.box, ok, a?.selfRating, now);
      db.prepare('UPDATE learning_word SET box = ?, due_at = ? WHERE id = ?').run(next.box, next.dueAt, q.wordId);
    }
    db.prepare(
      'INSERT INTO learning_session (id, user_id, mode, scene_id, score, started_at, ended_at) VALUES (?, ?, ?, NULL, ?, ?, ?)',
    ).run(`ls_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`, userId, 'review', pct, now, now);
  });
  tx();
  return { correct, total: questions.length, stars, passed, pct, results };
}

// ── 每日学习包（2026-12-27 英语线 P0：到期复习 + 错题 + 新词按配额组合） ─────────

export type DailyPlanQuotas = { newWords: number; review: number; wrong: number };
export const DEFAULT_DAILY_PLAN_QUOTAS: DailyPlanQuotas = { newWords: 10, review: 20, wrong: 10 };

function clampQuota(value: unknown, max: number, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(0, n));
}

function localDayStart(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dateKey(ms: number): string {
  const d = new Date(ms);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function getDailyPlanQuotas(userId: string, bookId: string): DailyPlanQuotas {
  assertBookAccess(userId, bookId);
  const row = db.prepare(
    'SELECT new_quota, review_quota, wrong_quota FROM learning_daily_plan_pref WHERE user_id = ? AND book_id = ?',
  ).get(userId, bookId) as { new_quota: number; review_quota: number; wrong_quota: number } | undefined;
  if (!row) return { ...DEFAULT_DAILY_PLAN_QUOTAS };
  return {
    newWords: clampQuota(row.new_quota, 50, DEFAULT_DAILY_PLAN_QUOTAS.newWords),
    review: clampQuota(row.review_quota, 100, DEFAULT_DAILY_PLAN_QUOTAS.review),
    wrong: clampQuota(row.wrong_quota, 50, DEFAULT_DAILY_PLAN_QUOTAS.wrong),
  };
}

export function setDailyPlanQuotas(
  userId: string,
  bookId: string,
  patch: Partial<DailyPlanQuotas> & { new?: number },
): DailyPlanQuotas {
  assertBookAccess(userId, bookId);
  const cur = getDailyPlanQuotas(userId, bookId);
  const next: DailyPlanQuotas = {
    newWords: clampQuota(patch.newWords ?? patch.new, 50, cur.newWords),
    review: clampQuota(patch.review, 100, cur.review),
    wrong: clampQuota(patch.wrong, 50, cur.wrong),
  };
  db.prepare(
    `INSERT INTO learning_daily_plan_pref (user_id, book_id, new_quota, review_quota, wrong_quota, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET
       new_quota = excluded.new_quota,
       review_quota = excluded.review_quota,
       wrong_quota = excluded.wrong_quota,
       updated_at = excluded.updated_at`,
  ).run(userId, bookId, next.newWords, next.review, next.wrong, Date.now());
  return next;
}

export type DailyPlanBucket = 'review' | 'wrong' | 'new';
export type DailyPlanQuestion = DrillQuestion & { bucket: DailyPlanBucket };

export type DailyPlanReminder = { enabled: boolean; time: string };

export function getDailyPlanReminder(userId: string, bookId: string): DailyPlanReminder {
  assertBookAccess(userId, bookId);
  const row = db.prepare(
    'SELECT remind_enabled, remind_time FROM learning_daily_plan_pref WHERE user_id = ? AND book_id = ?',
  ).get(userId, bookId) as { remind_enabled: number; remind_time: string } | undefined;
  return {
    enabled: Number(row?.remind_enabled) === 1,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(row?.remind_time || '')) ? String(row?.remind_time) : '20:00',
  };
}

export function setDailyPlanReminder(
  userId: string,
  bookId: string,
  patch: Partial<DailyPlanReminder>,
): DailyPlanReminder {
  assertBookAccess(userId, bookId);
  const cur = getDailyPlanReminder(userId, bookId);
  const quotas = getDailyPlanQuotas(userId, bookId);
  const time = patch.time !== undefined
    ? (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(patch.time)) ? String(patch.time) : cur.time)
    : cur.time;
  const enabled = patch.enabled !== undefined ? !!patch.enabled : cur.enabled;
  db.prepare(
    `INSERT INTO learning_daily_plan_pref (user_id, book_id, new_quota, review_quota, wrong_quota, remind_enabled, remind_time, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, book_id) DO UPDATE SET
       remind_enabled = excluded.remind_enabled, remind_time = excluded.remind_time, updated_at = excluded.updated_at`,
  ).run(userId, bookId, quotas.newWords, quotas.review, quotas.wrong, enabled ? 1 : 0, time, Date.now());
  return { enabled, time };
}

export type DailyPlanView = {
  bookId: string;
  date: string;
  quotas: DailyPlanQuotas;
  reminder: DailyPlanReminder;
  available: { review: number; wrong: number; newWords: number };
  selected: { review: number; wrong: number; newWords: number };
  questions: DailyPlanQuestion[];
  totalWords: number;
  upcoming7d: Array<{ date: string; count: number }>;
  completedToday: boolean;
};

type DailyAnswerRow = {
  word_id: string;
  word: string;
  correct: number;
  self_rating: string | null;
  created_at: number;
};

/** 生成今日学习包：到期复习 → 错题（最近一次答错且未到期）→ 未练新词，按配额组合 */
export function getDailyPlan(userId: string, bookId: string, now = Date.now()): DailyPlanView {
  assertBookAccess(userId, bookId);
  const quotas = getDailyPlanQuotas(userId, bookId);
  const reminder = getDailyPlanReminder(userId, bookId);
  const words = wordsOfBook(userId, bookId);
  const marks = wordMarksOfBook(userId, bookId);
  const isBanned = (w: SrsWordRow): boolean => Number(markOfWord(marks, w)?.banned) === 1;
  const usable = words.filter((w) => !isBanned(w));
  const answers = db.prepare(
    `SELECT word_id, word, correct, self_rating, created_at FROM learning_word_answer
     WHERE user_id = ? AND book_id = ? ORDER BY created_at DESC, id DESC`,
  ).all(userId, bookId) as unknown as DailyAnswerRow[];
  const latestByWordId = new Map<string, DailyAnswerRow>();
  const latestByWord = new Map<string, DailyAnswerRow>();
  const answeredWords = new Set<string>();
  for (const row of answers) {
    if (!latestByWordId.has(row.word_id)) latestByWordId.set(row.word_id, row);
    const key = row.word.toLowerCase();
    if (!latestByWord.has(key)) latestByWord.set(key, row);
    answeredWords.add(key);
  }
  const latestOf = (w: SrsWordRow): DailyAnswerRow | undefined => (
    latestByWordId.get(w.id) || latestByWord.get(w.word.toLowerCase())
  );

  const isDueWord = (w: SrsWordRow): boolean => w.due_at != null && w.due_at <= now;
  const duePool = usable.filter(isDueWord).sort((a, b) => (a.due_at ?? 0) - (b.due_at ?? 0));
  const reviewSelected = duePool.slice(0, quotas.review);
  const selectedIds = new Set(reviewSelected.map((w) => w.id));

  const wrongPool = usable
    .filter((w) => !selectedIds.has(w.id) && !isDueWord(w))
    .filter((w) => {
      const latest = latestOf(w);
      return !!latest && Number(latest.correct) === 0;
    })
    .sort((a, b) => (latestOf(a)?.created_at ?? 0) - (latestOf(b)?.created_at ?? 0));
  const wrongSelected = wrongPool.slice(0, quotas.wrong);
  for (const w of wrongSelected) selectedIds.add(w.id);

  const newPool = usable.filter((w) => !selectedIds.has(w.id) && !answeredWords.has(w.word.toLowerCase()));
  const newSelected = newPool.slice(0, quotas.newWords);

  const picked: Array<{ word: SrsWordRow; bucket: DailyPlanBucket }> = [
    ...reviewSelected.map((word) => ({ word, bucket: 'review' as const })),
    ...wrongSelected.map((word) => ({ word, bucket: 'wrong' as const })),
    ...newSelected.map((word) => ({ word, bucket: 'new' as const })),
  ];
  const pool = words.map((w) => w.gloss);
  // 混合题型：六种题型轮换，同一单词题型固定（genMixedQuestions）
  const rawQuestions = genMixedQuestions(picked.map((p) => p.word), pool, Math.random, picked.length);
  const bucketByWordId = new Map(picked.map((p) => [p.word.id, p.bucket]));
  const questions: DailyPlanQuestion[] = rawQuestions.map((q) => ({
    ...q,
    bucket: bucketByWordId.get(q.wordId) || 'new',
  }));

  const dayStart = localDayStart(now);
  const upcoming7d = Array.from({ length: 7 }, (_, i) => {
    const start = dayStart + i * 86_400_000;
    const end = start + 86_400_000;
    const count = usable.filter((w) => {
      if (w.due_at == null) return false;
      if (i === 0) return w.due_at < end;
      return w.due_at >= start && w.due_at < end;
    }).length;
    return { date: dateKey(start), count };
  });
  const completedToday = !!db.prepare(
    `SELECT 1 FROM learning_session WHERE user_id = ? AND mode = 'daily_plan' AND scene_id = ? AND started_at >= ? LIMIT 1`,
  ).get(userId, bookId, dayStart);

  return {
    bookId,
    date: dateKey(now),
    quotas,
    reminder,
    available: { review: duePool.length, wrong: wrongPool.length, newWords: newPool.length },
    selected: { review: reviewSelected.length, wrong: wrongSelected.length, newWords: newSelected.length },
    questions,
    totalWords: picked.length,
    upcoming7d,
    completedToday,
  };
}

export type DailyPlanSubmitResult = {
  correct: number;
  total: number;
  stars: number;
  passed: boolean;
  pct: number;
  results: Array<{
    qid: string;
    wordId: string;
    word: string;
    correct: boolean;
    expected: string;
    given: string | null;
    gloss: string;
    selfRating: SelfRating | null;
    box: number;
    dueAt: number | null;
    bucket?: DailyPlanBucket;
    confusable?: { word: string; gloss: string } | null;
  }>;
};

/** 提交今日学习包：服务端判分 + 按自评三档更新 SRS + 记答题历史 + 记学习包会话 */
export function submitDailyPlan(
  userId: string,
  bookId: string,
  answers: DrillAnswer[],
  questions: DailyPlanQuestion[],
): DailyPlanSubmitResult {
  assertBookAccess(userId, bookId);
  const words = wordsOfBook(userId, bookId);
  const wordById = new Map(words.map((w) => [w.id, w]));
  const now = Date.now();
  let correct = 0;
  const results: DailyPlanSubmitResult['results'] = [];
  const tx = db.transaction(() => {
    for (const q of questions) {
      const w = wordById.get(q.wordId);
      if (!w) continue;
      const a = answers.find((x) => x.qid === q.qid);
      const ok = a ? judgeAnswer(q, a, wordById) : false;
      if (ok) correct += 1;
      const rating = normalizeSelfRating(a?.selfRating);
      const isPick = q.kind === 'choice' || q.kind === 'listening';
      const given = a ? String(isPick ? (a.picked ?? '') : (a.typed ?? '')) : null;
      const expected = isPick ? w.gloss : w.word;
      const next = applyWordSrs(userId, bookId, w, ok, rating, now);
      recordWordAnswer({
        userId, bookId, wordId: w.id, word: w.word, kind: q.kind, correct: ok,
        given: given || null, expected, selfRating: rating, now,
      });
      results.push({
        qid: q.qid, wordId: w.id, word: w.word, correct: ok, expected, given: given || null,
        gloss: w.gloss, selfRating: rating, box: next.box, dueAt: next.dueAt, bucket: q.bucket,
        confusable: ok ? null : findConfusableWord(w, words),
      });
    }
    const scored = starsFor(correct, results.length);
    db.prepare(
      'INSERT INTO learning_session (id, user_id, mode, scene_id, score, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      `ls_${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`,
      userId, 'daily_plan', bookId, scored.pct, now, now,
    );
  });
  tx();
  const scored = starsFor(correct, results.length);
  return { correct, total: results.length, ...scored, results };
}

// ── 学习报告 / 备份快照 / 每日提醒（2026-12-27 英语线 P0） ─────────────────────

export type WordReport = {
  bookId: string;
  totals: { answers: number; correct: number; pct: number };
  byKind: Array<{ kind: string; total: number; correct: number; pct: number }>;
  last7d: Array<{ date: string; count: number }>;
  states: { new: number; learning: number; mastered: number };
  dueCount: number;
  wrongCount: number;
};

export function getWordReport(userId: string, bookId: string): WordReport {
  assertBookAccess(userId, bookId);
  const words = wordsOfBook(userId, bookId);
  const rows = db.prepare(
    'SELECT kind, correct, created_at FROM learning_word_answer WHERE user_id = ? AND book_id = ?',
  ).all(userId, bookId) as Array<{ kind: string; correct: number; created_at: number }>;
  let correct = 0;
  const kindMap = new Map<string, { total: number; correct: number }>();
  const now = Date.now();
  const dayStart = localDayStart(now);
  const last7d = Array.from({ length: 7 }, (_, i) => ({
    date: dateKey(dayStart - (6 - i) * 86_400_000),
    count: 0,
  }));
  const dayIndex = new Map(last7d.map((d, i) => [d.date, i]));
  for (const r of rows) {
    const ok = Number(r.correct) === 1;
    if (ok) correct += 1;
    const cur = kindMap.get(r.kind) || { total: 0, correct: 0 };
    cur.total += 1;
    if (ok) cur.correct += 1;
    kindMap.set(r.kind, cur);
    const idx = dayIndex.get(dateKey(r.created_at));
    if (idx !== undefined) last7d[idx].count += 1;
  }
  const states = { new: 0, learning: 0, mastered: 0 };
  for (const w of words) states[wordStateOf(w.box)] += 1;
  const history = answerHistoryMaps(userId, bookId);
  let wrongCount = 0;
  for (const w of words) {
    const latest = history.latestByWordId.get(w.id) || history.latestByWord.get(w.word.toLowerCase());
    if (latest && latest.correct === 0) wrongCount += 1;
  }
  const total = rows.length;
  return {
    bookId,
    totals: { answers: total, correct, pct: total ? Math.round((correct / total) * 100) : 0 },
    byKind: [...kindMap.entries()]
      .map(([kind, v]) => ({ kind, total: v.total, correct: v.correct, pct: v.total ? Math.round((v.correct / v.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total),
    last7d,
    states,
    dueCount: words.filter((w) => w.due_at != null && w.due_at <= now).length,
    wrongCount,
  };
}

type LearningBackupPayload = {
  version: 1;
  createdAt: number;
  books: Array<Record<string, unknown>>;
  words: Array<Record<string, unknown>>;
  answers: Array<Record<string, unknown>>;
  levels: Array<Record<string, unknown>>;
  exams: Array<Record<string, unknown>>;
  prefs: Array<Record<string, unknown>>;
  marks: Array<Record<string, unknown>>;
};

export function createLearningBackup(userId: string): { id: string; createdAt: number; counts: Record<string, number> } {
  const books = db.prepare(
    "SELECT id, name, kind, subject, course, level, created_at FROM word_book WHERE user_id = ? AND kind IN ('custom', 'downloaded')",
  ).all(userId) as Array<Record<string, unknown>>;
  const words = db.prepare('SELECT id, book_id, word, phonetic, gloss, example, box, due_at, source_conv, ord, created_at FROM learning_word WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
  const answers = db.prepare('SELECT id, book_id, word_id, word, kind, correct, given, expected, self_rating, created_at FROM learning_word_answer WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
  const levels = db.prepare('SELECT book_id, level_no, stars, best_score, passed, cleared_at FROM word_level WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
  const exams = db.prepare('SELECT book_id, exam_at, reminded_at, updated_at FROM word_book_exam WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
  const prefs = db.prepare('SELECT book_id, new_quota, review_quota, wrong_quota, remind_enabled, remind_time, last_reminded_on, updated_at FROM learning_daily_plan_pref WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
  const marks = db.prepare('SELECT book_id, word_id, word, starred, banned, note, updated_at FROM learning_word_mark WHERE user_id = ?').all(userId) as Array<Record<string, unknown>>;
  const payload: LearningBackupPayload = {
    version: 1, createdAt: Date.now(), books, words, answers, levels, exams, prefs, marks,
  };
  const id = `lbs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = Date.now();
  db.prepare('INSERT INTO learning_backup_snapshot (id, user_id, payload_json, created_at) VALUES (?, ?, ?, ?)')
    .run(id, userId, JSON.stringify(payload), createdAt);
  db.prepare(
    `DELETE FROM learning_backup_snapshot WHERE user_id = ? AND id NOT IN (
       SELECT id FROM learning_backup_snapshot WHERE user_id = ? ORDER BY created_at DESC LIMIT 10
     )`,
  ).run(userId, userId);
  return {
    id,
    createdAt,
    counts: { books: books.length, words: words.length, answers: answers.length, marks: marks.length },
  };
}

export function listLearningBackups(userId: string, limit = 10): Array<{ id: string; createdAt: number; counts: Record<string, number> }> {
  const rows = db.prepare(
    'SELECT id, payload_json, created_at FROM learning_backup_snapshot WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
  ).all(userId, Math.max(1, Math.min(50, limit))) as Array<{ id: string; payload_json: string; created_at: number }>;
  return rows.map((r) => {
    let counts: Record<string, number> = {};
    try {
      const p = JSON.parse(r.payload_json) as Partial<LearningBackupPayload>;
      counts = {
        books: Array.isArray(p.books) ? p.books.length : 0,
        words: Array.isArray(p.words) ? p.words.length : 0,
        answers: Array.isArray(p.answers) ? p.answers.length : 0,
        marks: Array.isArray(p.marks) ? p.marks.length : 0,
      };
    } catch { /* 损坏快照只返回空计数 */ }
    return { id: r.id, createdAt: r.created_at, counts };
  });
}

/** 从快照恢复：与现有数据合并，不覆盖已有词条/记录（按 id / user+book+word 幂等跳过） */
export function restoreLearningBackup(userId: string, snapshotId: string): { restored: Record<string, number> } {
  const row = db.prepare('SELECT payload_json FROM learning_backup_snapshot WHERE id = ? AND user_id = ?')
    .get(snapshotId, userId) as { payload_json: string } | undefined;
  if (!row) throw new Error('备份快照不存在或无权访问');
  const p = JSON.parse(row.payload_json) as Partial<LearningBackupPayload>;
  const restored = { books: 0, words: 0, answers: 0, levels: 0, exams: 0, prefs: 0, marks: 0 };
  const tx = db.transaction(() => {
    for (const b of Array.isArray(p.books) ? p.books : []) {
      const id = String(b.id || '');
      if (!id) continue;
      const exists = db.prepare('SELECT 1 FROM word_book WHERE id = ?').get(id);
      if (exists) continue;
      db.prepare(
        "INSERT INTO word_book (id, user_id, name, kind, subject, course, level, created_at) VALUES (?, ?, ?, 'custom', ?, ?, ?, ?)",
      ).run(id, userId, String(b.name || '恢复词书'), String(b.subject || '英语'), String(b.course || '自定义'), String(b.level || ''), Number(b.created_at) || Date.now());
      restored.books += 1;
    }
    for (const w of Array.isArray(p.words) ? p.words : []) {
      const bookId = String(w.book_id || '');
      const word = String(w.word || '');
      if (!bookId || !word) continue;
      const bookOk = db.prepare('SELECT 1 FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId);
      if (!bookOk) continue;
      const dup = db.prepare('SELECT 1 FROM learning_word WHERE user_id = ? AND book_id = ? AND word = ?').get(userId, bookId, word);
      if (dup) continue;
      let id = String(w.id || '');
      if (!id || db.prepare('SELECT 1 FROM learning_word WHERE id = ?').get(id)) {
        id = `lw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      }
      db.prepare(
        `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, source_conv, ord, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, userId, bookId, word, w.phonetic ?? null, String(w.gloss || ''), w.example ?? null, Number(w.box) || 1, w.due_at ?? null, w.source_conv ?? null, Number(w.ord) || 0, Number(w.created_at) || Date.now());
      restored.words += 1;
    }
    for (const a of Array.isArray(p.answers) ? p.answers : []) {
      const id = String(a.id || '');
      if (!id || db.prepare('SELECT 1 FROM learning_word_answer WHERE id = ?').get(id)) continue;
      const bookId = String(a.book_id || '');
      if (!bookId || !db.prepare('SELECT 1 FROM word_book WHERE id = ? AND (user_id IS NULL OR user_id = ?)').get(bookId, userId)) continue;
      db.prepare(
        `INSERT INTO learning_word_answer (id, user_id, book_id, word_id, word, kind, correct, given, expected, self_rating, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, userId, bookId, String(a.word_id || ''), String(a.word || ''), String(a.kind || 'choice'), Number(a.correct) ? 1 : 0, a.given ?? null, a.expected ?? null, a.self_rating ?? null, Number(a.created_at) || Date.now());
      restored.answers += 1;
    }
    for (const l of Array.isArray(p.levels) ? p.levels : []) {
      const bookId = String(l.book_id || '');
      if (!bookId) continue;
      const r = db.prepare(
        `INSERT OR IGNORE INTO word_level (user_id, book_id, level_no, stars, best_score, passed, cleared_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(userId, bookId, Number(l.level_no) || 1, Number(l.stars) || 0, Number(l.best_score) || 0, Number(l.passed) ? 1 : 0, l.cleared_at ?? null);
      restored.levels += r.changes;
    }
    for (const e of Array.isArray(p.exams) ? p.exams : []) {
      const bookId = String(e.book_id || '');
      if (!bookId) continue;
      const r = db.prepare(
        `INSERT OR IGNORE INTO word_book_exam (user_id, book_id, exam_at, reminded_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      ).run(userId, bookId, e.exam_at ?? null, e.reminded_at ?? null, Number(e.updated_at) || Date.now());
      restored.exams += r.changes;
    }
    for (const pr of Array.isArray(p.prefs) ? p.prefs : []) {
      const bookId = String(pr.book_id || '');
      if (!bookId) continue;
      const r = db.prepare(
        `INSERT OR IGNORE INTO learning_daily_plan_pref (user_id, book_id, new_quota, review_quota, wrong_quota, remind_enabled, remind_time, last_reminded_on, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(userId, bookId, Number(pr.new_quota) || 10, Number(pr.review_quota) || 20, Number(pr.wrong_quota) || 10, Number(pr.remind_enabled) ? 1 : 0, String(pr.remind_time || '20:00'), pr.last_reminded_on ?? null, Number(pr.updated_at) || Date.now());
      restored.prefs += r.changes;
    }
    for (const m of Array.isArray(p.marks) ? p.marks : []) {
      const bookId = String(m.book_id || '');
      const wordId = String(m.word_id || '');
      if (!bookId || !wordId) continue;
      const r = db.prepare(
        `INSERT OR IGNORE INTO learning_word_mark (user_id, book_id, word_id, word, starred, banned, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(userId, bookId, wordId, String(m.word || ''), Number(m.starred) ? 1 : 0, Number(m.banned) ? 1 : 0, String(m.note || ''), Number(m.updated_at) || Date.now());
      restored.marks += r.changes;
    }
  });
  tx();
  return { restored };
}

function maybeAutoLearningSnapshot(userId: string): void {
  try {
    const last = db.prepare('SELECT created_at FROM learning_backup_snapshot WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(userId) as { created_at: number } | undefined;
    if (last && Date.now() - last.created_at < 6 * 3_600_000) return;
    createLearningBackup(userId);
  } catch { /* 自动备份失败不影响主流程 */ }
}

export interface LearningReminderRow {
  userId: string;
  bookId: string;
  bookName: string;
  remindAt: number;
  totalWords: number;
}

export function dueLearningReminders(nowMs = Date.now()): LearningReminderRow[] {
  const rows = db.prepare(
    `SELECT p.user_id, p.book_id, p.remind_time, p.last_reminded_on, b.name AS book_name
     FROM learning_daily_plan_pref p JOIN word_book b ON b.id = p.book_id
     WHERE p.remind_enabled = 1`,
  ).all() as Array<{ user_id: string; book_id: string; remind_time: string; last_reminded_on: string | null; book_name: string }>;
  const d = new Date(nowMs);
  const today = dateKey(nowMs);
  const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const out: LearningReminderRow[] = [];
  for (const r of rows) {
    if (r.last_reminded_on === today) continue;
    if (hhmm < String(r.remind_time || '20:00')) continue;
    try {
      const plan = getDailyPlan(r.user_id, r.book_id, nowMs);
      if (!plan.totalWords) continue;
      out.push({ userId: r.user_id, bookId: r.book_id, bookName: r.book_name, remindAt: nowMs, totalWords: plan.totalWords });
    } catch { /* 词书已删除等跳过 */ }
  }
  return out;
}

export function drainLearningReminders(nowMs = Date.now()): LearningReminderRow[] {
  const rows = dueLearningReminders(nowMs);
  const today = dateKey(nowMs);
  for (const r of rows) {
    db.prepare('UPDATE learning_daily_plan_pref SET last_reminded_on = ? WHERE user_id = ? AND book_id = ?')
      .run(today, r.userId, r.bookId);
  }
  return rows;
}

export function ackLearningReminders(userId: string, ids: string[]): number {
  let acked = 0;
  const today = dateKey(Date.now());
  for (const id of ids) {
    const bookId = String(id).replace(/^daily:/, '');
    if (!bookId) continue;
    acked += db.prepare(
      'UPDATE learning_daily_plan_pref SET last_reminded_on = ? WHERE user_id = ? AND book_id = ? AND last_reminded_on IS NULL',
    ).run(today, userId, bookId).changes;
  }
  return acked;
}

// ── 课程学段总览（§2.2 课程地图：11 门课按学段排列，各课进度/到期一目了然） ───────

export type CourseView = {
  id: string; name: string; stage: LearningCourseStage; bookId: string; bookName: string;
  wordCount: number; levelCount: number; clearedLevels: number; totalLevels: number;
  dueCount: number; progressPct: number;
  kind: 'vocab' | 'exam' | 'security' | 'culture' | 'music' | 'zhouyi';
  examLevel?: '中级' | '高级';
  examSpecialty?: string;
  securityPathId?: string;
  cultureLevel?: '蒙学·对韵' | '诗词歌赋' | '四书' | '五经';
  /** 音乐方向（音乐双方向重构方案 2026-11-15）：western / traditional */
  musicTrack?: 'western' | 'traditional';
  /** 周易路径（周易课程方案 2026-11-15 §3.0）：T0..T7 */
  zhouyiTrack?: 'T0' | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7';
};

export function getCourses(userId: string, subject = '英语'): Array<{ stage: LearningCourseStage; courses: CourseView[] }> {
  ensureBuiltinBookRows();
  const byStage = new Map<LearningCourseStage, CourseView[]>();
  for (const c of COURSE_CATALOG) {
    // ★ 按科目过滤（此前路由声称支持但没接 —— 已收口到此唯一实现）
    if (c.subject !== subject) continue;
    // ★ culture/music/zhouyi 也走无词书视图（漏掉会被下面的 `if (!c.bookId) continue` 静默丢弃，
    //   课程在课程地图上永远不出现 —— B2 钉子，见学习模式方案 §1.2 / 周易方案 §3.0）
    if (c.kind === 'exam' || c.kind === 'security' || c.kind === 'culture' || c.kind === 'music' || c.kind === 'zhouyi') {
      const view: CourseView = {
        id: c.id, name: c.name, stage: c.stage, bookId: '', bookName: c.name,
        wordCount: 0, levelCount: 0, clearedLevels: 0, totalLevels: 0, dueCount: 0, progressPct: 0,
        kind: c.kind, examLevel: c.examLevel, examSpecialty: c.examSpecialty, securityPathId: c.securityPathId,
        cultureLevel: c.cultureLevel, musicTrack: c.musicTrack, zhouyiTrack: c.zhouyiTrack,
      };
      const list = byStage.get(c.stage) || [];
      list.push(view);
      byStage.set(c.stage, list);
      continue;
    }
    if (!c.bookId) continue;
    const pack = BUILTIN_WORDBOOKS.find((b) => b.id === c.bookId);
    if (!pack) continue;
    const wc = pack.words.length;
    const totalLevels = levelCountFor(wc);
    const cleared = maxClearedLevel(userId, c.bookId);
    const due = db.prepare(
      'SELECT COUNT(*) AS c FROM learning_word WHERE user_id = ? AND book_id = ? AND (due_at IS NULL OR due_at <= ?)',
    ).get(userId, c.bookId, Date.now()) as { c: number };
    const view: CourseView = {
      id: c.id, name: c.name, stage: c.stage, bookId: c.bookId, bookName: pack.name,
      wordCount: wc, levelCount: totalLevels, clearedLevels: cleared, totalLevels,
      dueCount: due.c,
      progressPct: totalLevels ? Math.round((cleared / totalLevels) * 100) : 0,
      kind: 'vocab',
    };
    const list = byStage.get(c.stage) || [];
    list.push(view);
    byStage.set(c.stage, list);
  }
  return COURSE_STAGES.filter((s) => byStage.has(s)).map((stage) => ({ stage, courses: byStage.get(stage)! }));
}

// ── 错误本 ──────────────────────────────────────────────────────────────────

export type LearningErrorRow = { id: string; wrong: string; right: string; reason: string | null; grammar_point: string | null; created_at: number };

export function listErrors(userId: string, limit = 50): LearningErrorRow[] {
  return db.prepare(
    'SELECT id, wrong, right, reason, grammar_point, created_at FROM learning_error WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
  ).all(userId, limit) as unknown as LearningErrorRow[];
}

export function addError(userId: string, e: { wrong: string; right: string; reason?: string; grammarPoint?: string; sourceConv?: string }): LearningErrorRow {
  const id = `le_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO learning_error (id, user_id, wrong, right, reason, grammar_point, source_conv, box, due_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, ?)`,
  ).run(id, userId, e.wrong, e.right, e.reason ?? null, e.grammarPoint ?? null, e.sourceConv ?? null, now);
  return { id, wrong: e.wrong, right: e.right, reason: e.reason ?? null, grammar_point: e.grammarPoint ?? null, created_at: now };
}

// ── 课时进度入库（§4.6 P1：跨端备份，两科目共用一张表，subject 列区分） ──────

/** 用户在某科目下已完成课时的 lesson_id 列表（按完成时间升序） */
export function listLessonProgress(userId: string, subject: string): string[] {
  const rows = db.prepare(
    'SELECT lesson_id FROM learning_lesson_progress WHERE user_id = ? AND subject = ? ORDER BY completed_at ASC',
  ).all(userId, subject) as Array<{ lesson_id: string }>;
  return rows.map((r) => r.lesson_id);
}

/** 课时完成上报：幂等 upsert（INSERT OR IGNORE），重复上报不重复入库；返回本次实际新写入条数 */
export function updateLessonProgress(userId: string, subject: string, lessonIds: string[]): { saved: number } {
  // 批内递增时间戳：同毫秒批量写入时保证 completed_at 严格有序（排序才稳定）
  const t0 = Date.now();
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO learning_lesson_progress (user_id, subject, lesson_id, completed_at) VALUES (?, ?, ?, ?)',
  );
  let saved = 0;
  const tx = db.transaction((ids: string[]) => {
    ids.forEach((id, i) => { saved += stmt.run(userId, subject, id, t0 + i).changes; });
  });
  tx(lessonIds);
  return { saved };
}

// ── 上下文注入（§3.6 第 1 层） ───────────────────────────────────────────────

/** 连续学习天数：learning_session 里相邻日期链条（今天或昨天为链尾才有效） */
function computeStreak(userId: string, now: number): number {
  const rows = db.prepare(
    "SELECT DISTINCT date(started_at / 1000, 'unixepoch') AS d FROM learning_session WHERE user_id = ? ORDER BY d DESC LIMIT 60",
  ).all(userId) as Array<{ d: string }>;
  if (!rows.length) return 0;
  const dayMs = 86_400_000;
  const today = Math.floor(now / dayMs);
  const days = rows.map((r) => Math.floor(new Date(`${r.d}T00:00:00Z`).getTime() / dayMs));
  if (days[0] < today - 1) return 0;
  let streak = 1;
  for (let i = 1; i < days.length; i++) {
    if (days[i] === days[i - 1] - 1) streak += 1;
    else break;
  }
  return streak;
}

export function getLearningContext(userId: string, subject?: string): string {
  // ★ 按科目分块（§4.6 P1）：传统文化/音乐/周易走各自的注入块（无数据输出空块不注入）；
  //   英语或缺省 → 现有英语注入语义一字不改。
  if (subject === '传统文化' || subject === '音乐' || subject === '周易') {
    const lessons = listLessonProgress(userId, subject);
    const recentLessons = lessons.slice(-5).reverse();
    const topErrors = subject === '传统文化'
      ? listErrors(userId, 3).map((e) => ({ wrong: e.wrong, right: e.right }))
      : [];
    return buildSubjectLearningContextSummary({ subject, recentLessons, topErrors });
  }
  const now = Date.now();
  const profile = getProfile(userId);
  const recentLevels = db.prepare(
    `SELECT wl.level_no, wl.stars, wl.cleared_at, wb.name AS book_name
     FROM word_level wl JOIN word_book wb ON wb.id = wl.book_id
     WHERE wl.user_id = ? AND wl.passed = 1 AND wl.cleared_at IS NOT NULL
     ORDER BY wl.cleared_at DESC LIMIT 3`,
  ).all(userId) as Array<{ level_no: number; stars: number; cleared_at: number; book_name: string }>;
  const dueWords = db.prepare(
    'SELECT word FROM learning_word WHERE user_id = ? AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at ASC LIMIT 8',
  ).all(userId, now) as Array<{ word: string }>;
  const topErrors = db.prepare(
    'SELECT wrong, right FROM learning_error WHERE user_id = ? ORDER BY created_at DESC LIMIT 3',
  ).all(userId) as Array<{ wrong: string; right: string }>;
  const customBooks = db.prepare(
    `SELECT wb.id, wb.name, COUNT(lw.id) AS wc FROM word_book wb
     LEFT JOIN learning_word lw ON lw.book_id = wb.id AND lw.user_id = ?
     WHERE wb.kind = 'custom' AND wb.user_id = ? GROUP BY wb.id ORDER BY wb.created_at ASC`,
  ).all(userId, userId) as Array<{ id: string; name: string; wc: number }>;
  return buildLearningContextSummary({
    profile,
    recentLevels: recentLevels.map((r) => ({ bookName: r.book_name, levelNo: r.level_no, stars: r.stars, clearedAt: r.cleared_at })),
    dueWords: dueWords.map((w) => w.word),
    topErrors,
    customBooks: customBooks.map((b) => ({ name: b.name, wordCount: b.wc, maxLevelCleared: maxClearedLevel(userId, b.id) })),
    now,
  }, { streakDays: computeStreak(userId, now) });
}
