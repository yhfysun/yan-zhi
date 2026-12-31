/**
 * 模拟面试题库 + 定期复盘聚合单测（2026-12-31 求职优化）。
 *
 * 交互协议来自 WorkBuddy 求职文章截图逆向（a1-07/a1-08）：
 *   ① 题库含自我介绍（90 秒口径）/ 岗位匹配（逐条 JD）/ 项目深挖（可量化经历）/
 *      行为面试 4 题 / 反问 1 题；② 确定性：同输入同题序；
 *   ③ 复盘聚合：答清率、卡壳分类计数、高频卡壳题、趋势、规则化改进重点（不编造）。
 */
import { describe, it, expect } from 'vitest';
import {
  buildInterviewQuestionBank,
  aggregateInterviewRetros,
  INTERVIEW_CATEGORIES,
  type InterviewRetroSessionInput,
} from '../src/career/interview-practice.js';

const baseInput = {
  jobTitle: '示例岗位A',
  company: '示例公司甲',
  requirements: ['要求一：通用能力甲', '要求二：通用能力乙', '要求三：通用能力丙'],
  resumeHighlights: ['示例项目一：完成某通用事项并产出可量化结果', '示例项目二：协作交付某通用模块'],
};

describe('buildInterviewQuestionBank · 题库口径', () => {
  it('★★ 类别齐全且数量符合口径（1 + ≤5 + ≤3 + 4 + 1）', () => {
    const bank = buildInterviewQuestionBank(baseInput);
    const byCat = INTERVIEW_CATEGORIES.map((c) => ({ c, n: bank.filter((q) => q.category === c).length }));
    expect(byCat).toEqual([
      { c: '自我介绍', n: 1 },
      { c: '岗位匹配', n: 3 },
      { c: '项目深挖', n: 2 },
      { c: '行为面试', n: 4 },
      { c: '反问环节', n: 1 },
    ]);
    expect(bank.every((q, i) => q.index === i)).toBe(true);
  });

  it('★★ JD 条目进入岗位匹配题；经历进入项目深挖题；自我介绍带 90 秒口径与公司名', () => {
    const bank = buildInterviewQuestionBank(baseInput);
    const match = bank.filter((q) => q.category === '岗位匹配');
    expect(match[0].question).toContain('通用能力甲');
    const project = bank.filter((q) => q.category === '项目深挖');
    expect(project[0].question).toContain('示例项目一');
    const intro = bank.find((q) => q.category === '自我介绍')!;
    expect(intro.question).toContain('90 秒');
    expect(intro.question).toContain('示例公司甲');
    expect(intro.question).toContain('示例岗位A');
  });

  it('★★ 确定性：同输入两次生成题序完全一致；上限裁剪生效（6 条 JD 只出 5 题）', () => {
    const b1 = buildInterviewQuestionBank(baseInput);
    const b2 = buildInterviewQuestionBank(baseInput);
    expect(b1).toEqual(b2);
    const many = buildInterviewQuestionBank({
      ...baseInput,
      requirements: Array.from({ length: 8 }, (_, i) => `通用要求${i + 1}`),
      resumeHighlights: Array.from({ length: 6 }, (_, i) => `通用项目${i + 1}`),
    });
    expect(many.filter((q) => q.category === '岗位匹配').length).toBe(5);
    expect(many.filter((q) => q.category === '项目深挖').length).toBe(3);
    expect(many.length).toBe(1 + 5 + 3 + 4 + 1);
  });

  it('★ 空入参不炸：至少有自我介绍 + 行为面试 + 反问', () => {
    const bank = buildInterviewQuestionBank({ jobTitle: '示例岗位B', requirements: [] });
    expect(bank.length).toBe(1 + 0 + 0 + 4 + 1);
    expect(bank[0].question).not.toContain('undefined');
  });

  it('★ 空白条目被跳过（不产出空题）', () => {
    const bank = buildInterviewQuestionBank({ jobTitle: '示例岗位B', requirements: ['  ', '有效要求'] });
    expect(bank.filter((q) => q.category === '岗位匹配').length).toBe(1);
  });
});

describe('aggregateInterviewRetros · 复盘口径', () => {
  const mkSession = (overrides: Partial<InterviewRetroSessionInput> & { finishedAt: number; questions: InterviewRetroSessionInput['questions'] }): InterviewRetroSessionInput => ({
    jobTitle: '示例岗位A',
    stage: '模拟',
    ...overrides,
  });

  it('★★ 答清率、卡壳分类计数、高频卡壳题排序正确', () => {
    const summary = aggregateInterviewRetros([
      mkSession({
        finishedAt: 1000,
        questions: [
          { category: '岗位匹配', question: 'Q1', answered: true, stuck: false },
          { category: '岗位匹配', question: 'Q2', answered: false, stuck: true, note: '没讲清量化口径' },
          { category: '行为面试', question: 'Q3', answered: false, stuck: true, note: '没讲清量化口径' },
          { category: '反问环节', question: 'Q4', answered: true, stuck: false },
        ],
      }),
    ]);
    expect(summary.totalSessions).toBe(1);
    expect(summary.totalQuestions).toBe(4);
    expect(summary.answeredCount).toBe(2);
    expect(summary.answeredRate).toBeCloseTo(0.5);
    expect(summary.stuckByCategory).toEqual([
      { category: '岗位匹配', count: 1 },
      { category: '行为面试', count: 1 },
    ]);
    expect(summary.frequentStuckQuestions[0].count).toBe(2);
  });

  it('★★ 趋势按时间排序；最弱类别产出改进重点；高频卡壳产出标准答案建议', () => {
    const summary = aggregateInterviewRetros([
      mkSession({
        jobTitle: '岗位旧',
        finishedAt: 1000,
        questions: [
          { category: '岗位匹配', question: 'Q', answered: true, stuck: false },
          { category: '项目深挖', question: 'Q2', answered: true, stuck: false },
        ],
      }),
      mkSession({
        jobTitle: '岗位新',
        finishedAt: 2000,
        questions: [
          { category: '项目深挖', question: '深挖题甲', answered: false, stuck: true, note: '决策依据讲不清' },
          { category: '项目深挖', question: '深挖题乙', answered: false, stuck: true, note: '决策依据讲不清' },
          { category: '项目深挖', question: '深挖题丙', answered: true, stuck: false },
        ],
      }),
    ]);
    expect(summary.trend.map((t) => t.jobTitle)).toEqual(['岗位旧', '岗位新']);
    expect(summary.trend[1].answeredRate).toBeCloseTo(1 / 3);
    const weakest = summary.suggestions.find((s) => s.includes('项目深挖'));
    expect(weakest, `★ 最弱类别建议缺失：${summary.suggestions.join('；')}`).toBeTruthy();
    expect(summary.suggestions.some((s) => s.includes('高频卡壳'))).toBe(true);
  });

  it('★★ 无数据如实提示「先记录」，不编造结论', () => {
    const summary = aggregateInterviewRetros([]);
    expect(summary.totalSessions).toBe(0);
    expect(summary.answeredRate).toBe(0);
    expect(summary.suggestions).toHaveLength(1);
    expect(summary.suggestions[0]).toContain('先');
  });

  it('★ 全部答清时给出保持节奏类建议（非空）', () => {
    const summary = aggregateInterviewRetros([
      mkSession({
        finishedAt: 1000,
        questions: [
          { category: '岗位匹配', question: 'Q1', answered: true, stuck: false },
          { category: '行为面试', question: 'Q2', answered: true, stuck: false },
        ],
      }),
    ]);
    expect(summary.suggestions.length).toBeGreaterThan(0);
    expect(summary.suggestions[0]).toContain('保持');
  });
});
