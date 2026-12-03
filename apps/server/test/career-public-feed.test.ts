import { describe, expect, it } from 'vitest';
import type { CareerProfile } from '@yan-zhi/shared';
import { normalizeNcssRows } from '../src/career/public-job-feeds.js';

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
});
