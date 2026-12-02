import { describe, expect, it } from 'vitest';
import {
  buildDirectorPlan,
  countPendingShots,
  type DirectorWorkbenchContext,
} from './directorMode';

const context: DirectorWorkbenchContext = {
  projectId: 'drama-1',
  projectTitle: '雾隐镇的来客',
  posteredAt: 1,
  stage: 'proposal',
  progress: 0.42,
  episodeId: 'ep-1',
  episodeTitle: '第1集 雾中的车票',
  shotId: 'shot-7',
  shotTitle: '雨中站台',
  shotStatus: 'ready',
  shotDuration: 3.2,
  characterNames: ['沈砚', '司机'],
  characterCount: 2,
  sceneCount: 3,
  shotCount: 5,
  pendingShotCount: 3,
  previsCount: 2,
  approvedShotCount: 1,
  proposalLocked: true,
  productionStatus: '',
  shots: [
    { id: 'shot-7', title: '雨中站台', status: 'ready', duration: 3.2 },
    { id: 'shot-8', title: '沈砚回头', status: 'draft', duration: 2.4 },
    { id: 'shot-9', title: '车票特写', status: 'ready', duration: 1.8 },
  ],
};

describe('director mode plan', () => {
  it('marks the current production stage and keeps the next work visible', () => {
    const plan = buildDirectorPlan(context);
    expect(plan.map((step) => step.id)).toEqual([
      'script',
      'assets',
      'shots',
      'previs',
      'generate',
      'review',
    ]);
    expect(plan.find((step) => step.id === 'script')?.status).toBe('done');
    expect(plan.find((step) => step.id === 'assets')?.status).toBe('done');
    expect(plan.find((step) => step.id === 'previs')?.status).toBe('active');
    expect(plan.find((step) => step.id === 'review')?.status).toBe('pending');
  });

  it('counts all shots that are not approved as pending review', () => {
    expect(countPendingShots(context.shots)).toBe(3);
  });
});
