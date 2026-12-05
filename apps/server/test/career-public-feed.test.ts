import { describe, expect, it } from 'vitest';
import type { CareerProfile } from '@yan-zhi/shared';
import {
  careerAutoSyncQueries,
  dedupeCareerFeedJobs,
  normalizeMohrssRows,
  normalizeNcssRows,
} from '../src/career/public-job-feeds.js';

const profile: CareerProfile = {
  headline: '后端工程师',
  targetRoles: ['Java 后端工程师'],
  locations: ['上海'],
  workModes: ['混合办公'],
  industries: ['人工智能'],
  experienceYears: 5,
  educationLevel: '本科',
  preferredCompanies: [],
  preferredSources: ['ncss'],
  salaryFloor: 25,
  currency: 'CNY_K',
  skills: ['Java', 'Agent', '分布式系统'],
  exclusions: [],
  updatedAt: 1,
};

describe('public career job feed', () => {
  it('normalizes official NCSS JSON and ranks profile-matched jobs first', () => {
    const jobs = normalizeNcssRows([
      {
        jobId: 'higher-match',
        jobName: 'Java Agent 平台工程师',
        recName: '上海知行智能',
        areaCodeName: '上海',
        lowMonthPay: 30,
        highMonthPay: 45,
        degreeName: '本科及以上',
        recTags: '五险一金,补充医疗',
      },
      {
        jobId: 'lower-match',
        jobName: '销售顾问',
        recName: '某零售公司',
        areaCodeName: '北京',
        lowMonthPay: 8,
        highMonthPay: 12,
        degreeName: '不限',
      },
    ], profile, 1_800_000_000_000);

    expect(jobs).toHaveLength(2);
    expect(jobs[0].externalId).toBe('higher-match');
    expect(jobs[0].salary).toBe('30-45K');
    expect(jobs[0].matchScore).toBeGreaterThan(jobs[1].matchScore);
    expect(jobs[0].matchReasons.join(' ')).toContain('Java');
    expect(jobs[0].detailUrl).toContain('/higher-match/detail.html');
  });

  it('drops incomplete external records instead of creating broken jobs', () => {
    const jobs = normalizeNcssRows([
      { jobId: '', jobName: 'Java 工程师', recName: 'A' },
      { jobId: 'x', jobName: '', recName: 'B' },
      { jobId: 'y', jobName: '平台工程师', recName: '' },
    ], profile, 1);
    expect(jobs).toEqual([]);
  });

  it('normalizes embedded China public recruitment JSON with full JD and salary', () => {
    const jobs = normalizeMohrssRows([{
      aab004: '江苏天鼎证券投资咨询有限公司',
      aab302: '秦淮区',
      area_: '江苏省',
      aca111_: '商务专业人员',
      aca112: 'Java 工程师',
      acb200: 81780505,
      acb22a: '岗位职责：负责 Java 和 Agent 平台。任职要求：本科，熟悉分布式系统。',
      acb241: 16667,
      acb242: 20833,
      ace760: 'https://example.com/job?id=1&amp;source=public',
      org_: '江苏省人力资源市场',
      s_aae397: '2026-12-01',
    }], profile, 1);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].sourceId).toBe('mohrss-public');
    expect(jobs[0].salary).toBe('16.7-20.8K');
    expect(jobs[0].description).toContain('岗位职责');
    expect(jobs[0].detailUrl).toBe('https://example.com/job?id=1&source=public');
    expect(jobs[0].matchScore).toBeGreaterThan(45);
  });

  it('deduplicates repeated feed jobs across queries and public sources', () => {
    const ncss = normalizeNcssRows([{
      jobId: 'duplicate-ncss',
      jobName: 'Java 平台工程师',
      recName: '上海知行智能',
      areaCodeName: '上海',
    }], profile, 1);
    const mohrss = normalizeMohrssRows([{
      aab004: '上海知行智能',
      aab302: '上海',
      aca112: 'Java 平台工程师',
      acb200: 9001,
    }], profile, 1);
    const crossSource = { ...ncss[0], sourceId: 'mohrss-public', externalId: '9001' };
    const result = dedupeCareerFeedJobs([...ncss, ...ncss, crossSource, ...mohrss]);
    expect(result.jobs).toHaveLength(1);
    expect(result.duplicates).toBe(3);
  });

  it('uses configured target roles as the only automatic pull queries', () => {
    expect(careerAutoSyncQueries({
      ...profile,
      targetRoles: ['Java 开发', 'AI 应用工程师'],
    })).toEqual(['Java 开发', 'AI 应用工程师']);
    expect(careerAutoSyncQueries({ ...profile, targetRoles: [] }))
      .toEqual(['后端工程师', 'Java', 'Agent']);
  });
});
