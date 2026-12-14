// 聚合验收服务单测：注入检查执行器，验证六道检查的裁决与门槛映射（不触真实浏览器）。
import { describe, expect, it } from 'vitest';
import type { GameEvidence } from '@yan-zhi/shared';
import { runGameVerification } from '../src/services/game-verify-service.js';
import type { BeginnerResult, FairnessResult } from '../src/services/game-verify-checks.js';
import {
  createGameProject,
  deleteGameProject,
} from '../src/services/game-project-store.js';
import { projectFileExists } from '../src/services/game-workspace-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

function evidence(
  projectId: string,
  revision: number,
  kind: GameEvidence['kind'],
  status: GameEvidence['status'],
  diagnostics: GameEvidence['diagnostics'] = [],
): GameEvidence {
  return {
    id: `${kind}-stub`,
    projectId,
    revision,
    kind,
    status,
    inputHash: `${kind}-stub`,
    artifacts: [],
    diagnostics,
    createdAt: Date.now(),
  };
}

const passFair: FairnessResult = { id: 'fair', status: 'passed', grid: [], diagnostics: [] };
const passBeginner: BeginnerResult = { id: 'beginner', status: 'passed', artifacts: [], diagnostics: [] };

function seedProject(): { id: string; revision: number } {
  const project = createGameProject({ title: 'verify 测试', runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed',
    files: [{ path: 'index.html', content: '<html><body><canvas id="game"></canvas></body></html>' }],
  });
  return { id: project.id, revision: 1 };
}

describe('runGameVerification', () => {
  it('passes when every hard gate passes and reports advisory checks without blocking', async () => {
    const { id } = seedProject();
    const report = await runGameVerification({
      projectId: id,
      runners: {
        validate: () => evidence(id, 1, 'validate', 'passed'),
        playtest: () => evidence(id, 1, 'playtest', 'passed'),
        cover: () => evidence(id, 1, 'cover', 'passed'),
        groundTruth: () => evidence(id, 1, 'groundTruth', 'passed'),
        simulate: () => evidence(id, 1, 'simulate', 'passed'),
        fairness: () => passFair,
        beginner: () => passBeginner,
      },
    });

    expect(report.ok).toBe(true);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    expect(byId.playable.status).toBe('passed');
    expect(byId.groundTruth.status).toBe('passed');
    expect(byId.reproducible.status).toBe('passed');
    expect(byId.style.status).toBe('passed');
    expect(byId.beginner.status).toBe('passed');
    expect(byId.fair.status).toBe('passed');
    expect(projectFileExists(id, 'evidence/verify/report.json')).toBe(true);
    deleteGameProject(id);
  });

  it('fails the gate when a decisive rule check fails', async () => {
    const { id } = seedProject();
    const report = await runGameVerification({
      projectId: id,
      runners: {
        validate: () => evidence(id, 1, 'validate', 'passed'),
        playtest: () => evidence(id, 1, 'playtest', 'passed'),
        cover: () => evidence(id, 1, 'cover', 'passed'),
        groundTruth: () => evidence(id, 1, 'groundTruth', 'failed', [
          { code: 'GROUND_TRUTH_RULE_NOT_DECISIVE', message: 'K1：违反规则结局未变' },
        ]),
        simulate: () => evidence(id, 1, 'simulate', 'passed'),
        fairness: () => passFair,
        beginner: () => passBeginner,
      },
    });

    expect(report.ok).toBe(false);
    const gt = report.checks.find((c) => c.id === 'groundTruth')!;
    expect(gt.status).toBe('failed');
    expect(gt.gate).toBe(true);
    expect(gt.diagnostics.some((d) => d.code === 'GROUND_TRUTH_RULE_NOT_DECISIVE')).toBe(true);
    deleteGameProject(id);
  });

  it('marks reproducible failed when simulation is non-deterministic, even if others pass', async () => {
    const { id } = seedProject();
    const report = await runGameVerification({
      projectId: id,
      runners: {
        validate: () => evidence(id, 1, 'validate', 'passed'),
        playtest: () => evidence(id, 1, 'playtest', 'passed'),
        cover: () => evidence(id, 1, 'cover', 'passed'),
        groundTruth: () => evidence(id, 1, 'groundTruth', 'passed'),
        simulate: () => evidence(id, 1, 'simulate', 'failed', [
          { code: 'SIMULATE_NONDETERMINISTIC', message: '同种子两次不同' },
        ]),
        fairness: () => passFair,
        beginner: () => passBeginner,
      },
    });

    expect(report.ok).toBe(false);
    expect(report.checks.find((c) => c.id === 'reproducible')!.status).toBe('failed');
    deleteGameProject(id);
  });

  it('fairness / beginner are advisory: they never flip ok', async () => {
    const { id } = seedProject();
    const report = await runGameVerification({
      projectId: id,
      runners: {
        validate: () => evidence(id, 1, 'validate', 'passed'),
        playtest: () => evidence(id, 1, 'playtest', 'passed'),
        cover: () => evidence(id, 1, 'cover', 'passed'),
        groundTruth: () => evidence(id, 1, 'groundTruth', 'passed'),
        simulate: () => evidence(id, 1, 'simulate', 'passed'),
        fairness: () => ({ id: 'fair', status: 'failed', grid: [], diagnostics: [
          { code: 'DOMINANT_STRATEGY', message: '所有固定输入都能获胜' },
        ] }),
        beginner: () => ({ id: 'beginner', status: 'pending', artifacts: ['evidence/beginner/1-first-look.png'], diagnostics: [
          { code: 'BEGINNER_NEEDS_REVIEW', message: '需人工确认' },
        ] }),
      },
    });

    expect(report.ok).toBe(true); // advisory 不阻断
    const fair = report.checks.find((c) => c.id === 'fair')!;
    expect(fair.status).toBe('failed');
    expect(fair.gate).toBe(false);
    const beginner = report.checks.find((c) => c.id === 'beginner')!;
    expect(beginner.status).toBe('pending');
    expect(beginner.artifacts).toContain('evidence/beginner/1-first-look.png');
    deleteGameProject(id);
  });

  it('missing project throws NOT_FOUND', async () => {
    await expect(runGameVerification({ projectId: 'gp_missing' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
