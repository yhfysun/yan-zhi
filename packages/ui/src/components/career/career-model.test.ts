import { describe, expect, it } from 'vitest';
import { CAREER_JOBS } from './career-data';
import { buildTailoredResume, careerBand, createResumeVersion, filterCareerJobs } from './career-model';

describe('career-model', () => {
  it('maps scores to stable recommendation bands', () => {
    expect(careerBand(80)).toBe('A');
    expect(careerBand(79)).toBe('B');
    expect(careerBand(65)).toBe('B');
    expect(careerBand(50)).toBe('C');
    expect(careerBand(49)).toBe('D');
  });

  it('filters by score, evidence gap and application state', () => {
    expect(filterCareerJobs(CAREER_JOBS, 'high', '').every((job) => job.score >= 75)).toBe(true);
    expect(filterCareerJobs(CAREER_JOBS, 'evidence', '').every((job) => job.needsEvidence)).toBe(true);
    expect(filterCareerJobs(CAREER_JOBS, 'applied', '').every((job) => job.applied)).toBe(true);
    expect(filterCareerJobs(CAREER_JOBS, 'all', '墨丘')).toHaveLength(1);
  });

  it('builds a tailored resume only from selected verified evidence', () => {
    const job = CAREER_JOBS[0];
    const draft = buildTailoredResume(job, job.evidence);
    expect(draft.bullets).toHaveLength(4);
    expect(draft.bullets.flatMap((item) => item.claimIds)).not.toContain('CLM-042');
    expect(draft.omitted.join(' ')).toContain('LLM 评测');
  });

  it('saves an edited resume version with trimmed user text', () => {
    const job = CAREER_JOBS[0];
    const draft = buildTailoredResume(job, job.evidence.slice(0, 2));
    draft.headline = '  高级平台工程师  ';
    draft.summary = '  基于真实履历的概述  ';
    draft.bullets[0].text = '  可核验经历  ';
    const version = createResumeVersion(draft, new Date('2026-12-03T10:00:00+08:00'));
    expect(version.headline).toBe('高级平台工程师');
    expect(version.summary).toBe('基于真实履历的概述');
    expect(version.bullets[0].text).toBe('可核验经历');
    expect(version.jobId).toBe(job.id);
  });
});
