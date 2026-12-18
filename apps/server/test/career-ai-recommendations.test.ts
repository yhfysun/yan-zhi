import { describe, expect, it } from 'vitest';
import type { CareerClaim, CareerFeedJob, CareerProfile } from '@yan-zhi/shared';
import {
  careerRecommendationPrompt,
  parseCareerRecommendations,
} from '../src/career/ai-recommendations.js';

const profile: CareerProfile = {
  headline: '后端与 AI 应用平台工程师',
  targetRoles: ['Java 后端工程师', 'AI 平台工程师'],
  locations: ['上海'],
  workModes: ['混合办公'],
  industries: ['企业软件'],
  experienceYears: 5,
  experiences: [
    {
      id: 'exp-1',
      company: '知行智能',
      role: '后端工程师',
      period: '2020 - 2023',
      description: '负责 Agent 平台。',
    },
    {
      id: 'exp-2',
      company: '远川科技',
      role: '平台工程师',
      period: '2023 - 至今',
      description: '负责高并发平台。',
    },
  ],
  educationLevel: '本科',
  preferredCompanies: [],
  preferredSources: ['ncss'],
  salaryFloor: 30,
  currency: 'CNY_K',
  skills: ['Java', 'Agent', '分布式系统'],
  exclusions: ['长期出差'],
  updatedAt: 1,
};

const claims: CareerClaim[] = [{
  id: 'CLM-1',
  title: 'Agent 平台',
  detail: '负责 Agent 平台工具调用与审核链路。',
  source: '主简历',
  strength: 'strong',
  verifiedAt: 1,
  allowedIn: ['resume', 'cover', 'interview'],
}];

function feedJob(externalId: string, title: string, matchScore = 60): CareerFeedJob {
  return {
    sourceId: 'ncss',
    sourceName: '国家大学生就业服务平台',
    externalId,
    company: '知行智能',
    title,
    location: '上海',
    workMode: '混合办公',
    salary: '30-45K',
    education: '本科及以上',
    industry: '企业软件',
    tags: ['Java', 'Agent'],
    description: '负责 Java Agent 平台建设。',
    publishedAt: 1,
    detailUrl: `https://job.ncss.cn/student/jobs/${externalId}/detail.html`,
    fetchedAt: 1,
    matchScore,
    matchReasons: ['命中 Java'],
  };
}

const candidates = [
  feedJob('job-1', 'Java Agent 平台工程师', 92),
  feedJob('job-2', 'AI 应用后端工程师', 85),
  feedJob('job-3', '行政文员', 30),
];

describe('AI career job recommendations', () => {
  it('builds a prompt that asks the model to proactively find suitable jobs', () => {
    const prompt = careerRecommendationPrompt({ profile, claims, candidates });
    expect(prompt).toContain('不是等用户逐个添加岗位');
    expect(prompt).toContain('Java 后端工程师');
    expect(prompt).toContain('远川科技');
    expect(prompt).toContain('目标岗位、目标地点和个人职业经历都可能是多项');
    expect(prompt).toContain('CLM-1');
    expect(prompt).toContain('"index":1');
    expect(prompt).toContain('不得编造');
  });

  it('maps model indexes back to feed jobs, deduplicates and filters skip results', () => {
    const raw = `\`\`\`json\n${JSON.stringify({
      summary: '优先看平台和后端方向。',
      recommendations: [
        {
          index: 2,
          fitScore: 84,
          fitLevel: 'strong',
          reason: 'AI 应用后端方向与 Agent 平台经历直接对口。',
          gaps: ['团队规模未披露'],
          nextStep: '打开详情核对 JD。',
        },
        {
          index: 1,
          fitScore: 91,
          fitLevel: 'strong',
          reason: 'Java 后端与分布式系统经历高度匹配。',
          gaps: [],
          nextStep: '收藏后做一次 AI 深评。',
        },
        {
          index: 1,
          fitScore: 70,
          fitLevel: 'possible',
          reason: '重复的较低分结果应被忽略。',
          gaps: [],
          nextStep: '',
        },
        {
          index: 3,
          fitScore: 30,
          fitLevel: 'skip',
          reason: '岗位方向和目标不符。',
          gaps: [],
          nextStep: '跳过。',
        },
        {
          index: 99,
          fitScore: 99,
          fitLevel: 'strong',
          reason: '不存在的候选下标。',
          gaps: [],
          nextStep: '',
        },
      ],
    })}\n\`\`\``;

    const parsed = parseCareerRecommendations(raw, {
      profile,
      claims,
      candidates,
      model: 'test-model',
    });
    expect(parsed.summary).toBe('优先看平台和后端方向。');
    expect(parsed.items.map((item) => item.externalId)).toEqual(['job-1', 'job-2']);
    expect(parsed.items[0].ai).toMatchObject({
      fitScore: 91,
      fitLevel: 'strong',
      model: 'test-model',
    });
    expect(parsed.items[1].ai?.gaps).toEqual(['团队规模未披露']);
  });

  it('rejects malformed or empty model output', () => {
    expect(() => parseCareerRecommendations('not json', {
      profile,
      claims,
      candidates,
    })).toThrow('JSON 解析失败');
    expect(() => parseCareerRecommendations(JSON.stringify({ recommendations: [] }), {
      profile,
      claims,
      candidates,
    })).toThrow('没有可用的岗位');
  });
});
