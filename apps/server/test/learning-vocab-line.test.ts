// 英语单词线回归（2026-12-27）：三态标签 / 单词卡详情 / 听写闭环 / 考试日倒数与提醒。
import { describe, it, expect } from 'vitest';
import {
  wordStateOf, remainingToMaster, dictationHint, isDictationCorrect, normalizeDictationAnswer,
  clampDictationRepeat, clampDictationIntervalSec, SRS_BOX_COUNT,
} from '../src/learning/srs';
import {
  createCustomBook, listBookWords, getWordDetail, getDictationWords, submitDictation,
  setBookExamAt, listWordBooks, daysUntilExam, examReminderAt,
  dueExamReminders, drainExamReminders,
} from '../src/learning/service';

const uid = `vocab-line-${Date.now()}`;

describe('单词卡三态与提示纯函数', () => {
  it('box 映射三态：新词 / 学习中 / 已掌握，并计算距掌握还差次数', () => {
    expect(wordStateOf(1)).toBe('new');
    expect(wordStateOf(2)).toBe('learning');
    expect(wordStateOf(4)).toBe('learning');
    expect(wordStateOf(SRS_BOX_COUNT)).toBe('mastered');
    expect(remainingToMaster(1)).toBe(SRS_BOX_COUNT - 1);
    expect(remainingToMaster(SRS_BOX_COUNT)).toBe(0);
    expect(remainingToMaster(99)).toBe(0);
  });

  it('听写提示阶梯：字母数 → 首字母 → 前半段字母，且不泄露完整单词', () => {
    expect(dictationHint('apple', 0)).toContain('5 个字母');
    expect(dictationHint('apple', 1)).toContain('a');
    expect(dictationHint('apple', 1)).not.toContain('apple');
    const half = dictationHint('elephant', 2);
    expect(half.startsWith('ele')).toBe(true);
    expect(half).not.toBe('elephant');
    expect(dictationHint('apple', 99)).not.toBe('apple');
  });

  it('听写判分忽略大小写与连字符/撇号；参数边界钳制', () => {
    expect(isDictationCorrect('  APPLE ', 'apple')).toBe(true);
    expect(isDictationCorrect("don't", 'dont')).toBe(true);
    expect(isDictationCorrect('well-known', 'wellknown')).toBe(true);
    expect(isDictationCorrect('appl', 'apple')).toBe(false);
    expect(normalizeDictationAnswer('  Don’t  ')).toBe("don't");
    expect(clampDictationRepeat(0)).toBe(1);
    expect(clampDictationRepeat(9)).toBe(3);
    expect(clampDictationIntervalSec(1)).toBe(3);
    expect(clampDictationIntervalSec(99)).toBe(15);
  });
});

describe('单词卡详情 / 听写闭环 / 考试日', () => {
  it('听写统一对答案：更新 SRS、记录答题历史，错词可定位重练', () => {
    const bookId = createCustomBook(uid, '听写词单', [
      { word: 'apple', gloss: 'n. 苹果', phonetic: '/ˈæpl/', example: 'An apple a day.' },
      { word: 'banana', gloss: 'n. 香蕉' },
      { word: 'cherry', gloss: 'n. 樱桃' },
    ]);
    const words = getDictationWords(uid, bookId, 10);
    expect(words.map((w) => w.word)).toEqual(['apple', 'banana', 'cherry']);
    expect(words[0].state).toBe('new');
    expect(words[0].hint).toContain('个字母');

    const result = submitDictation(uid, bookId, [
      { wordId: words[0].id, answer: 'apple' },
      { wordId: words[1].id, answer: 'banan' },
      { wordId: words[2].id, answer: 'CHERRY' },
    ]);
    expect(result.correct).toBe(2);
    expect(result.total).toBe(3);
    expect(result.results.filter((r) => !r.correct).map((r) => r.word)).toEqual(['banana']);

    // 答对升盒 → 学习中；答错回盒 1 → 新词
    const detail = getWordDetail(uid, bookId, words[0].id);
    expect(detail.box).toBe(2);
    expect(detail.state).toBe('learning');
    expect(detail.remaining).toBe(SRS_BOX_COUNT - 2);
    expect(detail.phonetic).toBe('/ˈæpl/');
    expect(detail.example).toBe('An apple a day.');
    expect(detail.recentAnswers.length).toBe(1);
    expect(detail.recentAnswers[0].correct).toBe(true);

    const wrongDetail = getWordDetail(uid, bookId, words[1].id);
    expect(wrongDetail.box).toBe(1);
    expect(wrongDetail.state).toBe('new');
    expect(wrongDetail.recentAnswers[0].correct).toBe(false);
    expect(wrongDetail.recentAnswers[0].given).toBe('banan');

    // 列表接口带三态与 box
    const page = listBookWords(uid, bookId, 0, 10);
    expect(page.words.find((w) => w.word === 'apple')?.state).toBe('learning');
    expect(page.words.find((w) => w.word === 'banana')?.state).toBe('new');
  });

  it('连续答对可升到已掌握（box 5），听写可指定 10/20/all', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ word: `word${i}`, gloss: `词${i}` }));
    const bookId = createCustomBook(uid, '批量词单', many);
    expect(getDictationWords(uid, bookId, 10).length).toBe(10);
    expect(getDictationWords(uid, bookId, 20).length).toBe(20);
    expect(getDictationWords(uid, bookId, 'all').length).toBe(25);

    for (let i = 0; i < 4; i += 1) {
      submitDictation(uid, bookId, [{ wordId: 'word0', answer: 'word0' }]);
    }
    const detail = getWordDetail(uid, bookId, 'word0');
    expect(detail.box).toBe(5);
    expect(detail.state).toBe('mastered');
    expect(detail.remaining).toBe(0);
    expect(detail.mastered).toBe(true);
  });

  it('考试日：设置/清除 + 首页倒数 + 考前一晚提醒只消费一次', () => {
    const bookId = createCustomBook(uid, '考试词单', [{ word: 'exam', gloss: 'n. 考试' }]);
    const examAt = Date.now() + 2 * 86_400_000;
    const saved = setBookExamAt(uid, bookId, examAt);
    expect(saved.examAt).toBe(examAt);
    expect(listWordBooks(uid).find((b) => b.id === bookId)?.examAt).toBe(examAt);
    expect(daysUntilExam(examAt)).toBe(2);
    expect(daysUntilExam(Date.now() - 1000)).toBe(0);

    // 考前一晚提醒时间 = 考试日前一天 20:00
    const remindAt = examReminderAt(examAt);
    const d = new Date(examAt);
    expect(new Date(remindAt).getHours()).toBe(20);
    expect(new Date(remindAt).getDate()).toBe(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getDate());

    // 未到提醒时间不触发；到点后 drain 一次即标记，第二次为空
    expect(dueExamReminders(remindAt - 1000).some((r) => r.userId === uid)).toBe(false);
    const first = drainExamReminders(remindAt + 1000).filter((r) => r.userId === uid);
    expect(first.length).toBe(1);
    expect(first[0].bookId).toBe(bookId);
    const second = drainExamReminders(remindAt + 2000).filter((r) => r.userId === uid);
    expect(second.length).toBe(0);

    // 清除考试日
    setBookExamAt(uid, bookId, null);
    expect(listWordBooks(uid).find((b) => b.id === bookId)?.examAt).toBeNull();
  });
});
