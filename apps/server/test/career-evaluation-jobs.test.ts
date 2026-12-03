import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  evaluateCareerJob: vi.fn(),
  listCareerJobs: vi.fn(),
  getBackgroundJob: vi.fn(),
  updateBackgroundJobProgress: vi.fn(),
  finishBackgroundJob: vi.fn(),
}));

vi.mock('../src/career/service.js', () => ({
  evaluateCareerJob: mocks.evaluateCareerJob,
  listCareerJobs: mocks.listCareerJobs,
}));

vi.mock('../src/services/background-jobs.js', () => ({
  createOrUpdateBackgroundJob: vi.fn(),
  getBackgroundJob: mocks.getBackgroundJob,
  updateBackgroundJobProgress: mocks.updateBackgroundJobProgress,
  finishBackgroundJob: mocks.finishBackgroundJob,
}));

import { resumeCareerEvaluationBatchJob } from '../src/career/evaluation-jobs.js';

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('career evaluation background recovery', () => {
  it('resumes every pending job id and writes a completed result', async () => {
    vi.useFakeTimers();
    mocks.getBackgroundJob.mockReturnValue({
      id: 'job-bg-1',
      kind: 'career_evaluation',
      userId: 'user-1',
      spec: { ids: ['job-1', 'job-2'] },
    });
    mocks.updateBackgroundJobProgress.mockReturnValue({});
    mocks.finishBackgroundJob.mockReturnValue({ created: true });

    const resumed = resumeCareerEvaluationBatchJob({
      id: 'job-bg-1',
      kind: 'career_evaluation',
      userId: 'user-1',
      spec: { ids: ['job-1', 'job-2'] },
    } as any);

    expect(resumed).toBe(true);
    await vi.runAllTimersAsync();
    expect(mocks.evaluateCareerJob).toHaveBeenCalledTimes(2);
    expect(mocks.evaluateCareerJob).toHaveBeenNthCalledWith(1, 'user-1', 'job-1');
    expect(mocks.evaluateCareerJob).toHaveBeenNthCalledWith(2, 'user-1', 'job-2');
    expect(mocks.finishBackgroundJob).toHaveBeenCalledWith('job-bg-1', expect.objectContaining({
      status: 'completed',
      result: { evaluated: 2, failed: 0, errors: [] },
      progress: { percent: 100, bytesDone: 2, bytesTotal: 2 },
    }));
  });

  it('does not resume an empty career job specification', () => {
    expect(resumeCareerEvaluationBatchJob({
      id: 'job-bg-empty',
      kind: 'career_evaluation',
      userId: 'user-1',
      spec: { ids: [] },
    } as any)).toBe(false);
    expect(mocks.evaluateCareerJob).not.toHaveBeenCalled();
  });
});
