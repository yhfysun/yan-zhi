import { describe, expect, it } from 'vitest';
import type { CareerClaim, CareerJob, CareerProfile } from '@yan-zhi/shared';
import { parseCareerAiEvaluation } from '../src/career/ai-evaluation.js';

const profile: CareerProfile = {
  headline: '后端工程师',
  targetRoles: ['平台工程师'],
  locations: ['上海'],
  workModes: ['混合办公'],
  salaryFloor: 30,
  currency: 'CNY_K',
  skills: ['Java', 'Agent'],
  exclusions: [],
  updatedAt: 1,
};

const job: CareerJob = {
  id: 'job-ai',
  company: '知行智能',
  title: 'AI 平台后端工程师',
  location: '上海',
  workMode: '混合办公',
  salary: '35-50K',
  level: '高级',
  source: '官方招聘页',
  verifiedAt: '2026-12-03',
  capturedAt: '2026-12-03',
  jdText: '负责 Java Agent 平台、模型路由和可观测性建设。',
  score: 0,
  confidence: 'low',
  recommendation: 'observe',
  summary: '',
  status: 'review',
  needsEvidence: true,
  applied: false,
  dimensions: [],
  gates: [],
  requirements: [],
  risks: [],
  evidence: [],
};

const claims: CareerClaim[] = [{
  id: 'CLM-1',
  title: '模型路由',
  detail: '设计模型路由，接入 4 家供应商，推理成本下降 18%。',
  source: '主简历',
  strength: 'strong',
  verifiedAt: 1,
  allowedIn: ['resume', 'interview'],
}];

function payload(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    overall: 99,
    confidence: 'high',
    recommendation: 'invest',
    summary: '岗位要求与真实平台经验高度匹配。',
    dimensions: [
      { label: '核心要求', score: 88, weight: 0.35, weightSource: 'jd-text' },
      { label: '证据强度', score: 80, weight: 0.25, weightSource: 'jd-structure' },
      { label: '薪酬方式', score: 100, weight: 0.1, weightSource: 'jd-text' },
    ],
    gates: [{ label: '地点', pass: true, detail: '上海，混合办公。' }],
    requirements: [{
      requirement: 'Java Agent 平台',
      evidenceIds: ['CLM-1'],
      strength: 'strong',
      note: '模型路由证据可覆盖平台建设。',
    }],
    risks: [{ severity: 'low', label: '规模未知', detail: 'JD 未说明平台请求量。' }],
    ...overrides,
  });
}

describe('AI structured career evaluation', () => {
  it('parses fenced JSON, recomputes the score and accepts real evidence ids', () => {
    const result = parseCareerAiEvaluation(
      `\`\`\`json\n${payload()}\n\`\`\``,
      { job, profile, claims, model: 'test-model', now: 123 },
    );

    expect(result.evaluation.jobId).toBe('job-ai');
    expect(result.evaluation.overall).toBe(87);
    expect(result.evaluation.band).toBe('A');
    expect(result.evaluation.requirements[0].evidenceIds).toEqual(['CLM-1']);
    expect(result.evaluation.source).toBe('ai');
    expect(result.evaluation.model).toBe('test-model');
  });

  it('rejects model-invented evidence ids', () => {
    expect(() => parseCareerAiEvaluation(
      payload({
        requirements: [{
          requirement: 'Kubernetes',
          evidenceIds: ['CLM-404'],
          strength: 'strong',
          note: '不存在的证据',
        }],
      }),
      { job, profile, claims },
    )).toThrow('不存在的履历证据');
  });

  it('rejects strong evidence without a claim reference', () => {
    expect(() => parseCareerAiEvaluation(
      payload({
        requirements: [{
          requirement: '团队管理',
          evidenceIds: [],
          strength: 'strong',
          note: '没有证据却声称强匹配',
        }],
      }),
      { job, profile, claims },
    )).toThrow('强匹配缺少');
  });
});
