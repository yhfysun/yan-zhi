// 英语单词线回归（2026-12-27）：三态标签 / 单词卡详情 / 听写闭环 / 考试日倒数与提醒 / 每日学习包与自评。
import { describe, it, expect } from 'vitest';
import { db } from '../src/db';
import {
  wordStateOf, remainingToMaster, dictationHint, isDictationCorrect, normalizeDictationAnswer,
  clampDictationRepeat, clampDictationIntervalSec, SRS_BOX_COUNT,
  srsApplySelfRating, srsApplyAnswer, normalizeSelfRating,
} from '../src/learning/srs';
import {
  createCustomBook, listBookWords, getWordDetail, getDictationWords, submitDictation,
  setBookExamAt, listWordBooks, daysUntilExam, examReminderAt,
  dueExamReminders, drainExamReminders,
  getDailyPlan, setDailyPlanQuotas, getDailyPlanQuotas, submitDailyPlan,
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

  it('自评三档 SRS：认识/模糊/忘了按答题结果调整盒与下次复习时间', () => {
    const now = 1_700_000_000_000;
    const day = 86_400_000;
    // 认识：答对升盒；答错但自认认识保留原盒
    expect(srsApplySelfRating(2, true, 'know', now)).toEqual({ box: 3, dueAt: now + 7 * day });
    expect(srsApplySelfRating(3, false, 'know', now)).toEqual({ box: 3, dueAt: now + 7 * day });
    // 模糊：答对保持原盒、答错降一盒，间隔取该盒间隔一半（向上取整，至少 1 天）
    expect(srsApplySelfRating(3, true, 'fuzzy', now)).toEqual({ box: 3, dueAt: now + 4 * day });
    expect(srsApplySelfRating(3, false, 'fuzzy', now)).toEqual({ box: 2, dueAt: now + 2 * day });
    expect(srsApplySelfRating(1, true, 'fuzzy', now)).toEqual({ box: 1, dueAt: now + day });
    // 忘了：无论对错回盒 1 次日重来
    expect(srsApplySelfRating(5, true, 'forgot', now)).toEqual({ box: 1, dueAt: now + day });
    // 无自评走原规则
    expect(srsApplyAnswer(2, true, null, now)).toEqual({ box: 3, dueAt: now + 7 * day });
    expect(srsApplyAnswer(2, false, undefined, now)).toEqual({ box: 1, dueAt: now + day });
    expect(normalizeSelfRating(' KNOW ')).toBe('know');
    expect(normalizeSelfRating('fuzzy')).toBe('fuzzy');
    expect(normalizeSelfRating('unknown')).toBeNull();
  });

  it('每日学习包：按配额组合到期复习/错题/新词，交卷后按自评更新 SRS 并记完成状态', () => {
    const planUid = `${uid}-plan`;
    const bookId = createCustomBook(planUid, '学习包词单', [
      { word: 'apple', gloss: 'n. 苹果', example: 'An apple a day.' },
      { word: 'banana', gloss: 'n. 香蕉' },
      { word: 'cherry', gloss: 'n. 樱桃' },
      { word: 'date', gloss: 'n. 枣' },
      { word: 'elder', gloss: 'n. 长者' },
    ]);
    const words = getDictationWords(planUid, bookId, 'all');
    const byWord = new Map(words.map((w) => [w.word, w]));

    // apple 连对 3 次到 box4，再把 due_at 改到过去 → 到期复习
    for (let i = 0; i < 3; i += 1) {
      submitDictation(planUid, bookId, [{ wordId: byWord.get('apple')!.id, answer: 'apple' }]);
    }
    db.prepare('UPDATE learning_word SET due_at = ? WHERE user_id = ? AND book_id = ? AND word = ?')
      .run(Date.now() - 60_000, planUid, bookId, 'apple');
    // banana 最近一次答错 → 错题（未到期）
    submitDictation(planUid, bookId, [{ wordId: byWord.get('banana')!.id, answer: 'banan' }]);
    // cherry/date/elder 未练 → 新词

    expect(getDailyPlanQuotas(planUid, bookId)).toEqual({ newWords: 10, review: 20, wrong: 10 });
    expect(setDailyPlanQuotas(planUid, bookId, { newWords: 1, review: 1, wrong: 1 }))
      .toEqual({ newWords: 1, review: 1, wrong: 1 });

    const plan = getDailyPlan(planUid, bookId);
    expect(plan.quotas).toEqual({ newWords: 1, review: 1, wrong: 1 });
    expect(plan.available).toEqual({ review: 1, wrong: 1, newWords: 3 });
    expect(plan.selected).toEqual({ review: 1, wrong: 1, newWords: 1 });
    expect(plan.totalWords).toBe(3);
    expect(plan.questions.length).toBe(3);
    expect(new Set(plan.questions.map((q) => q.bucket))).toEqual(new Set(['review', 'wrong', 'new']));
    expect(plan.upcoming7d.length).toBe(7);
    expect(plan.upcoming7d[0].count).toBe(1);
    expect(plan.completedToday).toBe(false);

    // 答题：apple 答对自评模糊；banana 答对自评认识；cherry 答错自评忘了
    const answers = plan.questions.map((q) => {
      const word = q.wordId === byWord.get('apple')!.id ? 'apple'
        : q.wordId === byWord.get('banana')!.id ? 'banana' : 'cherry';
      const w = byWord.get(word)!;
      const selfRating = word === 'apple' ? 'fuzzy' as const : word === 'banana' ? 'know' as const : 'forgot' as const;
      if (q.kind === 'choice') {
        return { qid: q.qid, kind: 'choice' as const, picked: word === 'cherry' ? 'n. 错的' : w.gloss, selfRating };
      }
      return { qid: q.qid, kind: q.kind, typed: word === 'cherry' ? 'wrong' : w.word, selfRating };
    });
    const result = submitDailyPlan(planUid, bookId, answers, plan.questions);
    expect(result.correct).toBe(2);
    expect(result.total).toBe(3);
    expect(result.results.map((r) => r.selfRating)).toEqual(
      plan.questions.map((q) => (q.wordId === byWord.get('apple')!.id ? 'fuzzy' : q.wordId === byWord.get('banana')!.id ? 'know' : 'forgot')),
    );

    const apple = getWordDetail(planUid, bookId, byWord.get('apple')!.id);
    expect(apple.box).toBe(4); // 模糊 + 答对：保持原盒
    expect(apple.recentAnswers[0].selfRating).toBe('fuzzy');
    expect(apple.dueAt!).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    const banana = getWordDetail(planUid, bookId, byWord.get('banana')!.id);
    expect(banana.box).toBe(2); // 认识 + 答对：从 1 升到 2
    expect(banana.recentAnswers[0].selfRating).toBe('know');
    const cherry = getWordDetail(planUid, bookId, byWord.get('cherry')!.id);
    expect(cherry.box).toBe(1); // 忘了：回盒 1
    expect(cherry.recentAnswers[0].selfRating).toBe('forgot');
    expect(cherry.dueAt!).toBeLessThan(Date.now() + 1.1 * 86_400_000);

    const after = getDailyPlan(planUid, bookId);
    expect(after.completedToday).toBe(true);
    // 交卷后：apple/banana/cherry 都未到期；cherry 最近一次答错 → 错题；date/elder 仍未练
    expect(after.available.review).toBe(0);
    expect(after.available.wrong).toBe(1);
    expect(after.available.newWords).toBe(2);

    // 配额边界钳制
    expect(setDailyPlanQuotas(planUid, bookId, { newWords: 999, review: -5, wrong: 7 }))
      .toEqual({ newWords: 50, review: 0, wrong: 7 });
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
