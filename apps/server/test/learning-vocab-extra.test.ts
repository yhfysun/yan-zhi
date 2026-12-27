// 英语 P1 增强回归（2026-12-27）：三字段导入解析 / AI 双语例句缓存与开关 / 词汇量自测 /
// 打卡热力图与成就 / CSV 导出 / 内置词库重建（保留进度与星标）。
import { describe, it, expect, beforeEach, vi } from 'vitest';

const aiMock = vi.hoisted(() => ({
  chat: vi.fn(async () => ({ content: '[]' })),
  modelRow: vi.fn(() => ({ id: 'm1' }) as unknown),
}));
vi.mock('../src/services/model-row', () => ({ loadModelRow: aiMock.modelRow }));
vi.mock('../src/services/llm-call', () => ({ chatViaRow: aiMock.chat }));

import { db } from '../src/db';
import { createCustomBook, setWordMark, listWordBooks } from '../src/learning/service';
import { BUILTIN_WORDBOOKS } from '../src/learning/data/wordbooks';
import {
  WORD_IMPORT_PROMPT, parseThreeFieldWords, getStudyPref, setStudyPref, aiBilingualExamples,
  createVocabSelfTest, submitVocabSelfTest, getVocabSelfTestResult, estimateVocabFromSample,
  getWordActivity, exportBookCsv, rebuildBuiltinBook,
} from '../src/learning/vocab-extra';

const uid = `vocab-extra-${Date.now()}`;

beforeEach(() => {
  aiMock.chat.mockReset();
  aiMock.modelRow.mockReset();
  aiMock.modelRow.mockReturnValue({ id: 'm1' });
});

describe('三字段导入解析（英文 | 词性 | 汉语）', () => {
  it('解析三字段/两字段/全角分隔，跳过表头注释空行，去重并标出已存在词', () => {
    const text = [
      '英文 | 词性 | 汉语',
      '# 这是注释',
      '',
      'apple | n. | 苹果',
      'take off｜phr.｜起飞',
      'book | 书',
      'run | v. | 跑 | 额外说明',
      'apple | n. | 重复行',
      'new | adj. | 新的',
      'badline',
      '123 | n. | 数字开头不算单词',
    ].join('\n');
    const r = parseThreeFieldWords(text, ['New']);
    expect(r.entries).toEqual([
      { word: 'apple', pos: 'n.', meaning: '苹果', gloss: 'n. 苹果' },
      { word: 'take off', pos: 'phr.', meaning: '起飞', gloss: 'phr. 起飞' },
      { word: 'book', pos: '', meaning: '书', gloss: '书' },
      { word: 'run', pos: 'v.', meaning: '跑 额外说明', gloss: 'v. 跑 额外说明' },
    ]);
    expect(r.duplicates).toEqual([
      { word: 'apple', reason: 'in-text' },
      { word: 'new', reason: 'exists' },
    ]);
    expect(r.invalid.map((x) => x.reason).join('|')).toContain('缺少释义');
    expect(r.invalid.some((x) => x.raw.startsWith('123'))).toBe(true);
  });

  it('提示词包含三字段格式示例', () => {
    expect(WORD_IMPORT_PROMPT).toContain('英文单词 | 词性 | 汉语释义');
    expect(WORD_IMPORT_PROMPT).toContain('apple | n. | 苹果');
  });
});

describe('AI 双语例句：缓存命中 / 开关关闭不联网', () => {
  it('首次走 AI 并写缓存 → 第二次全命中缓存不再调用模型 → 关闭开关后不发请求', async () => {
    const bookId = createCustomBook(uid, '例句测试', [{ word: 'apple', gloss: 'n. 苹果' }, { word: 'banana', gloss: 'n. 香蕉' }]);
    aiMock.chat.mockResolvedValueOnce({
      content: JSON.stringify([
        { word: 'apple', example: 'An apple a day keeps the doctor away.', translation: '一天一苹果，医生远离我。' },
        { word: 'banana', example: 'She peeled a banana for breakfast.', translation: '她早餐剥了根香蕉。' },
      ]),
    });
    const first = await aiBilingualExamples(uid, ['apple', 'banana']);
    expect(first.aiCalls).toBe(1);
    expect(first.fromCache).toBe(0);
    expect(first.items.map((x) => x.source)).toEqual(['ai', 'ai']);
    expect(first.items[0].translation).toContain('苹果');
    expect(aiMock.chat).toHaveBeenCalledTimes(1);

    const second = await aiBilingualExamples(uid, ['apple', 'banana']);
    expect(second.aiCalls).toBe(0);
    expect(second.fromCache).toBe(2);
    expect(second.items.every((x) => x.source === 'cache')).toBe(true);
    expect(aiMock.chat).toHaveBeenCalledTimes(1);

    // 关闭开关：未缓存的新词返回 disabled，且不发起模型请求
    setStudyPref(uid, { aiExamples: false });
    expect(getStudyPref(uid).aiExamples).toBe(false);
    const third = await aiBilingualExamples(uid, ['pear', 'apple']);
    expect(third.aiEnabled).toBe(false);
    expect(third.aiCalls).toBe(0);
    expect(third.items.find((x) => x.word === 'pear')?.source).toBe('disabled');
    expect(third.items.find((x) => x.word === 'apple')?.source).toBe('cache');
    expect(aiMock.chat).toHaveBeenCalledTimes(1);

    // 重新开启后可用
    setStudyPref(uid, { aiExamples: true });
    aiMock.chat.mockResolvedValueOnce({
      content: JSON.stringify([{ word: 'pear', example: 'I ate a pear.', translation: '我吃了一个梨。' }]),
    });
    const fourth = await aiBilingualExamples(uid, ['pear']);
    expect(fourth.aiCalls).toBe(1);
    expect(fourth.items[0].source).toBe('ai');
    expect(bookId).toBeTruthy();
  });

  it('模型回复缺词时标为 missing 而非静默编造', async () => {
    const bookId = createCustomBook(uid, '例句缺失测试', [{ word: 'kiwi', gloss: 'n. 猕猴桃' }]);
    aiMock.chat.mockResolvedValueOnce({ content: JSON.stringify([{ word: 'other', example: 'x', translation: 'y' }]) });
    const r = await aiBilingualExamples(uid, ['kiwi'], { force: true });
    expect(r.items[0]).toMatchObject({ word: 'kiwi', source: 'missing', example: '' });
    expect(bookId).toBeTruthy();
  });
});

describe('词汇量自测与打卡热力图', () => {
  it('按比例估算词汇量并写入学习档案', () => {
    expect(estimateVocabFromSample(24, 30, 3500)).toBe(2800);
    expect(estimateVocabFromSample(0, 30, 3500)).toBe(0);
    expect(estimateVocabFromSample(4, 5, 10)).toBe(8);
    expect(estimateVocabFromSample(1, 0, 100)).toBe(0);

    const words = Array.from({ length: 10 }, (_, i) => ({ word: `word${i + 1}`, gloss: `释义${i + 1}` }));
    const bookId = createCustomBook(uid, '自测词书', words);
    const test = createVocabSelfTest(uid, bookId, 5);
    expect(test.total).toBe(10);
    expect(test.sampleSize).toBe(5);
    expect(new Set(test.words.map((w) => w.word)).size).toBe(5);

    const res = submitVocabSelfTest(uid, { bookId, total: 5, known: 4 });
    expect(res.estimate).toBe(8);
    expect(getVocabSelfTestResult(uid).estimate).toBe(8);
    expect(getVocabSelfTestResult(uid).testedAt).toBeGreaterThan(0);
    expect(() => submitVocabSelfTest(uid, { bookId, total: 5, known: 6 })).toThrow('认识数不合法');
  });

  it('热力图按天聚合答题数，连续打卡/最长连续与成就计算正确', () => {
    const bookId = createCustomBook(uid, '热力图词书', [{ word: 'alpha', gloss: '阿尔法' }]);
    const day = 86_400_000;
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const ins = db.prepare(
      `INSERT INTO learning_word_answer (id, user_id, book_id, word_id, word, kind, correct, given, expected, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'x', 'y', ?)`,
    );
    const add = (daysAgo: number, correct: number, n: number) => {
      for (let i = 0; i < n; i += 1) {
        ins.run(`ans_${uid}_${daysAgo}_${i}_${Math.random()}`, uid, bookId, 'wid-1', 'alpha', 'choice', correct,
          now.getTime() - daysAgo * day);
      }
    };
    add(0, 1, 2); // 今天 2 题（全对）
    add(1, 0, 1); // 昨天 1 题（错）
    add(2, 1, 1); // 前天 1 题
    add(10, 1, 1); // 10 天前单独一天（不连续）

    const act = getWordActivity(uid, bookId, 30, now.getTime());
    expect(act.calendar.length).toBe(30);
    const last = act.calendar[act.calendar.length - 1];
    expect(last.count).toBe(2);
    expect(last.correct).toBe(2);
    expect(act.streakDays).toBe(3);
    expect(act.bestStreak).toBe(3);
    expect(act.totalAnswers).toBe(5);
    const ach = Object.fromEntries(act.achievements.map((a) => [a.id, a]));
    expect(ach['first-answer'].unlocked).toBe(true);
    expect(ach['streak-3'].unlocked).toBe(true);
    expect(ach['streak-7'].unlocked).toBe(false);
    expect(ach['correct-100'].progress).toBe(4);
  });
});

describe('CSV 导出与内置词库重建', () => {
  it('CSV 带 BOM/表头，逗号引号换行正确转义，并含星标与助记列', () => {
    const bookId = createCustomBook(uid, '导出词书', [
      { word: 'quote', gloss: 'n. 引号,和"双引号"', example: 'line1\nline2' },
    ]);
    setWordMark(uid, bookId, 'quote', { starred: true, note: '词根记忆' });
    const csv = exportBookCsv(uid, bookId);
    expect(csv.startsWith('\uFEFF单词,音标,释义,例句,状态,星标,屏蔽,助记\r\n')).toBe(true);
    expect(csv).toContain('quote,,');
    expect(csv).toContain('"n. 引号,和""双引号"""');
    expect(csv).toContain('"line1\nline2"');
    expect(csv).toContain(',是,,词根记忆');
  });

  it('重建内置词库：清掉陈旧进度、保留有效进度与星标，拒绝自建词库', () => {
    const pack = BUILTIN_WORDBOOKS[0];
    const builtin = listWordBooks(uid).find((b) => b.id === pack.id);
    expect(builtin).toBeTruthy();
    const now = Date.now();
    const insWord = db.prepare(
      `INSERT INTO learning_word (id, user_id, book_id, word, phonetic, gloss, example, box, due_at, ord, created_at)
       VALUES (?, ?, ?, ?, NULL, 'g', NULL, ?, ?, 0, ?)`,
    );
    insWord.run(`wb_${uid}_good`, uid, pack.id, pack.words[0].word, 3, now + 1000, now);
    insWord.run(`wb_${uid}_stale`, uid, pack.id, '__stale_word_not_in_pack__', 2, now, now);
    setWordMark(uid, pack.id, pack.words[0].word, { starred: true, note: '保留我' });

    const r = rebuildBuiltinBook(uid, pack.id);
    expect(r.wordCount).toBe(pack.words.length);
    expect(r.removedStale).toBe(1);
    expect(r.keptProgress).toBe(1);
    const good = db.prepare('SELECT box FROM learning_word WHERE id = ?').get(`wb_${uid}_good`) as { box: number } | undefined;
    expect(good?.box).toBe(3);
    const stale = db.prepare('SELECT id FROM learning_word WHERE id = ?').get(`wb_${uid}_stale`);
    expect(stale).toBeUndefined();
    const mark = db.prepare('SELECT starred, note FROM learning_word_mark WHERE user_id = ? AND book_id = ? AND word = ?')
      .get(uid, pack.id, pack.words[0].word) as { starred: number; note: string } | undefined;
    expect(mark).toMatchObject({ starred: 1, note: '保留我' });

    const customId = createCustomBook(uid, '不可重建', [{ word: 'solo', gloss: '单独' }]);
    expect(() => rebuildBuiltinBook(uid, customId)).toThrow('只能重建内置词库');
  });
});
