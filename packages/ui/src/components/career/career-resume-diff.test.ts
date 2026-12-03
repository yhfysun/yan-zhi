import { describe, expect, it } from 'vitest';
import type { CareerResumeVersion } from '@yan-zhi/shared';
import { diffResumeVersions } from './career-resume-diff';

function version(overrides: Partial<CareerResumeVersion> = {}): CareerResumeVersion {
  return {
    id: 'v1',
    jobId: 'job-1',
    company: '知行智能',
    jobTitle: '平台工程师',
    headline: '平台工程师',
    summary: '统一模型入口',
    bullets: [{ id: 'b1', text: '接入 4 家供应商', claimIds: ['CLM-1'] }],
    createdAt: 1,
    ...overrides,
  };
}

describe('career resume diff', () => {
  it('reports changed summary and bullet text between versions', () => {
    const result = diffResumeVersions(
      version(),
      version({
        id: 'v2',
        summary: '统一模型入口并降低推理成本',
        bullets: [
          { id: 'b1', text: '接入 5 家供应商，推理成本下降 18%', claimIds: ['CLM-1', 'CLM-2'] },
          { id: 'b2', text: '建立模型评测流程', claimIds: ['CLM-3'] },
        ],
      }),
    );

    expect(result.sections.find((item) => item.key === 'summary')?.changed).toBe(true);
    expect(result.sections.find((item) => item.key === 'bullets')?.changed).toBe(true);
    expect(result.addedClaims).toEqual(['CLM-2', 'CLM-3']);
    expect(result.changedLines).toBeGreaterThan(0);
  });

  it('keeps identical versions unchanged', () => {
    const result = diffResumeVersions(version(), version({ id: 'copy' }));
    expect(result.changed).toBe(false);
    expect(result.sections.every((item) => !item.changed)).toBe(true);
  });
});
