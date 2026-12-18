import { describe, expect, it } from 'vitest';
import type { CareerProfile } from '@yan-zhi/shared';
import {
  careerAutoSyncQueries,
  classifyCareerFeedJob,
  computeCareerJobHeat,
  dedupeCareerFeedJobs,
  isCareerProfileConfigured,
  normalizeJobicyRows,
  normalizeMohrssRows,
  normalizeNcssRows,
  normalizeRemotiveRows,
} from '../src/career/public-job-feeds.js';
import { defaultCareerProfile } from '../src/career/service.js';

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

  it('matches job text without self-matching the profile experience text', () => {
    const backendProfile: CareerProfile = {
      ...profile,
      targetRoles: ['高级后端工程师'],
      skills: ['Java', 'Agent', 'LLM', '可观测性'],
      industries: [],
      experiences: [{
        id: 'exp-backend',
        company: '知行智能',
        role: '高级后端工程师',
        period: '2020 - 至今',
        description: '负责 Java、Agent 平台与可观测性。',
      }],
    };
    const jobs = normalizeNcssRows([
      {
        jobId: 'backend-role',
        jobName: 'Senior Backend Engineer',
        recName: '知行招聘',
        areaCodeName: '上海',
        lowMonthPay: 30,
        highMonthPay: 40,
        degreeName: '本科',
        recTags: 'Java,Agent,LLM,可观测性',
      },
      {
        jobId: 'irrelevant-role',
        jobName: 'Staff Psychiatrist',
        recName: '某医院',
        areaCodeName: '上海',
        lowMonthPay: 30,
        highMonthPay: 40,
        degreeName: '本科',
        recTags: 'Medicine',
      },
    ], backendProfile, 1);
    const backend = jobs.find((job) => job.externalId === 'backend-role')!;
    const irrelevant = jobs.find((job) => job.externalId === 'irrelevant-role')!;
    expect(backend.matchScore).toBeGreaterThan(irrelevant.matchScore);
    expect(backend.matchReasons.join(' ')).toContain('岗位方向接近 高级后端工程师');
    expect(irrelevant.matchReasons.join(' ')).not.toContain('岗位方向接近');

    const [assistant] = normalizeRemotiveRows([{
      id: 52,
      url: 'https://remotive.com/jobs/52',
      title: 'Remote Office Assistant',
      company_name: 'Coalition Technologies',
      category: 'Customer Service',
      tags: ['operations', 'excel'],
      publication_date: '2026-12-18T01:00:00',
      candidate_required_location: 'Worldwide',
      description: '<p>Project management, billing, and daily operations.</p>',
    }], backendProfile, 1);
    expect(assistant.matchReasons.join(' ')).not.toContain('岗位方向接近');
    expect(assistant.matchReasons.join(' ')).not.toContain('命中 Agent');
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

  it('treats a fresh profile as unconfigured so discovery can use all industries', () => {
    const fresh = defaultCareerProfile();
    expect(fresh.targetRoles).toEqual([]);
    expect(fresh.skills).toEqual([]);
    expect(fresh.salaryFloor).toBeNull();
    expect(isCareerProfileConfigured(fresh)).toBe(false);
    expect(isCareerProfileConfigured(profile)).toBe(true);
  });

  it('normalizes public remote feeds into the shared discovery shape', () => {
    const fetchedAt = Date.parse('2026-12-17T12:00:00+08:00');
    const [remotive] = normalizeRemotiveRows([{
      id: 42,
      url: 'https://remotive.com/jobs/42',
      title: 'Senior Java Engineer',
      company_name: 'Remote Labs',
      category: 'Software Development',
      tags: ['java', 'agent'],
      publication_date: '2026-12-16T08:00:00',
      candidate_required_location: 'Worldwide',
      salary: '$120k - $150k',
      description: '<p>Build Java services.</p>',
    }], profile, fetchedAt);
    expect(remotive).toMatchObject({
      sourceId: 'remotive',
      workMode: '远程',
      title: 'Senior Java Engineer',
      location: '远程 · Worldwide',
    });
    expect(remotive.description).toBe('Build Java services.');
    expect(remotive.heatScore).toBeGreaterThan(40);

    const [jobicy] = normalizeJobicyRows([{
      id: 7,
      url: 'https://jobicy.com/jobs/7',
      jobTitle: 'Data Platform Engineer',
      companyName: 'Data Co',
      jobIndustry: ['Technology'],
      jobType: ['Full-Time'],
      jobGeo: 'Europe',
      pubDate: '2026-12-17T04:00:00+00:00',
      salaryMin: 90000,
      salaryMax: 120000,
      salaryCurrency: 'USD',
      salaryPeriod: 'annual',
      jobDescription: '<p>Data platform role.</p>',
    }], profile, fetchedAt);
    expect(jobicy).toMatchObject({
      sourceId: 'jobicy',
      workMode: '远程',
      salary: 'USD 90k-120k/annual',
    });
  });

  it('classifies discovery jobs and scores freshness for hot/new sorting', () => {
    const now = Date.parse('2026-12-17T12:00:00+08:00');
    expect(classifyCareerFeedJob({
      title: '高级 Java 后端工程师',
      industry: '企业软件',
      tags: ['Java', '分布式系统'],
      description: '负责平台研发。',
    })).toBe('tech');
    expect(classifyCareerFeedJob({
      title: '财务会计',
      industry: '财务',
      tags: ['会计'],
      description: '负责总账与税务。',
    })).toBe('finance');
    const freshHeat = computeCareerJobHeat({
      sourceId: 'ncss',
      sourceName: '国家大学生就业服务平台',
      externalId: 'fresh',
      company: 'A',
      title: 'Java 工程师',
      location: '上海',
      salary: '25-35K',
      education: '本科',
      industry: '企业软件',
      tags: ['五险一金'],
      publishedAt: now - 2 * 60 * 60_000,
      detailUrl: 'https://example.com',
      fetchedAt: now,
      matchScore: 60,
      matchReasons: [],
    }, now);
    const oldHeat = computeCareerJobHeat({
      sourceId: 'ncss',
      sourceName: '国家大学生就业服务平台',
      externalId: 'old',
      company: 'A',
      title: 'Java 工程师',
      location: '上海',
      salary: '8-10K',
      education: '本科',
      industry: '企业软件',
      tags: [],
      publishedAt: now - 60 * 24 * 60 * 60_000,
      detailUrl: 'https://example.com',
      fetchedAt: now,
      matchScore: 60,
      matchReasons: [],
    }, now);
    expect(freshHeat).toBeGreaterThan(oldHeat);
  });
});
