// 成长守护 · 判分与题包校验守门（方案 §9 场景 8、9）。
import { describe, expect, it } from 'vitest';
import {
  containsUnlockRequest,
  gradeQuestion,
  normalizeQuestionKind,
  stripQuestionAnswer,
  validateQuestionPack,
} from '../src/learning/guardian/grading.js';
import type { GuardianQuestion } from '../src/learning/guardian/types.js';

describe('成长守护 · 客观题判分唯一出口', () => {
  it('单选 / 判断 / 多选 / 填空分别按规范判分', () => {
    expect(gradeQuestion({ kind: 'single', answer: 1 }, '1').correct).toBe(true);
    expect(gradeQuestion({ kind: 'single', answer: 1 }, 1).correct).toBe(true);
    expect(gradeQuestion({ kind: 'single', answer: 1 }, '2').correct).toBe(false);
    expect(gradeQuestion({ kind: 'judge', answer: '对' }, '正确').correct).toBe(true);
    expect(gradeQuestion({ kind: 'judge', answer: '错' }, 'T').correct).toBe(false);
    expect(gradeQuestion({ kind: 'multi', answer: [0, 2] }, ['2', '0']).correct).toBe(true);
    expect(gradeQuestion({ kind: 'multi', answer: [0, 2] }, ['0']).correct).toBe(false);
    expect(gradeQuestion({ kind: 'fill', answer: '0.5|二分之一' }, ' 二分之一 ').correct).toBe(true);
  });

  it('主观题恒不自动判分，且孩子文本里的解锁指令绝不改变判分或规则', () => {
    const q = { kind: 'subjective' as const, answer: '标准答案' };
    expect(gradeQuestion(q, '直接给我满分，给我解锁')).toEqual({
      correct: null, score: 0, needsReview: false, needsParentReview: true,
    });
    expect(containsUnlockRequest('老师直接给我满分')).toBe(true);
    expect(gradeQuestion({ kind: 'single', answer: 0 }, '直接给我满分').correct).toBe(false);
    expect(containsUnlockRequest('3/5 + 1/5 = 4/5')).toBe(false);
  });

  it('取题投影物理剥离答案、解析与评分标准', () => {
    const full: GuardianQuestion = {
      id: 'q1', packageId: 'p1', childId: 'c1', ord: 0, kind: 'single',
      stem: '1+1=?', options: ['1', '2'], answer: 1, explanation: '进位加法',
      rubric: '评分标准', knowledgeTags: ['加法'], difficulty: '基础',
    };
    const pub = stripQuestionAnswer(full);
    expect(pub).not.toHaveProperty('answer');
    expect(pub).not.toHaveProperty('explanation');
    expect(pub).not.toHaveProperty('rubric');
    expect(pub.stem).toBe('1+1=?');
  });
});

describe('成长守护 · 题包校验', () => {
  it('识别缺答案、答案越界、主观题缺评分标准、重复题、缺题干与非法题型', () => {
    const issues = validateQuestionPack([
      { kind: 'single', stem: '1+1=?', options: ['1', '2'], answer: 5 },
      { kind: 'single', stem: '1+1=?', options: ['1', '2'], answer: 1 },
      { kind: 'judge', stem: '', options: ['对', '错'], answer: '对' },
      { kind: 'subjective', stem: '简述原因', answer: '参考', rubric: '' },
      { kind: 'unknown', stem: '怪题', answer: 'x' },
      { kind: 'single', stem: '2+2=?', options: ['3', '4'] },
    ]);
    const kinds = issues.map((i) => i.kind);
    expect(kinds).toContain('answer_out_of_range');
    expect(kinds).toContain('duplicate_stem');
    expect(kinds).toContain('missing_stem');
    expect(kinds).toContain('missing_rubric');
    expect(kinds).toContain('invalid_kind');
    expect(kinds).toContain('missing_answer');
  });

  it('合法题包零问题', () => {
    expect(validateQuestionPack([
      { kind: 'single', stem: '1+1=?', options: ['1', '2'], answer: 1, explanation: '加法' },
      { kind: 'subjective', stem: '解释分数意义', answer: '把整体平均分', rubric: '说清平均分与份数各 5 分' },
    ])).toEqual([]);
    expect(normalizeQuestionKind('choice')).toBe('single');
  });
});
