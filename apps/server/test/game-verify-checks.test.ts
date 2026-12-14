// 公平性 / 新手检查单测：注入 mock launcher，覆盖 passed / 占优捷径 / 无钩子三态。
import { describe, expect, it } from 'vitest';
import { runFairnessCheck, runBeginnerCheck } from '../src/services/game-verify-checks.js';
import type { PlaytestLauncher, PlaytestPage } from '../src/services/game-qa-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

function seedProject(): string {
  const project = createGameProject({ title: 'fair 测试', runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed',
    files: [{ path: 'index.html', content: '<html><body><canvas id="game"></canvas></body></html>' }],
  });
  return project.id;
}

function mockLauncher(results: unknown[]): PlaytestLauncher {
  let index = 0;
  return {
    async launch() {
      return {
        async newPage(): Promise<PlaytestPage> {
          return {
            async goto() {},
            async waitForTimeout() {},
            async evaluate<T>(): Promise<T> {
              const next = results[index++];
              return (next ?? { status: 'unknown' }) as T;
            },
            consoleMessages: () => [],
            failedRequests: () => [],
            async screenshot() { return Buffer.from('screen'); },
            async screenshotCanvas() { return Buffer.from('canvas'); },
            async close() {},
          };
        },
        async close() {},
      };
    },
  };
}

describe('runFairnessCheck', () => {
  it('passes when fixed inputs lead to differing outcomes (real decision space)', async () => {
    const projectId = seedProject();
    const result = await runFairnessCheck({
      projectId,
      seeds: [42],
      inputs: [0, 1],
      launcher: mockLauncher([{ status: 'lost' }, { status: 'won' }]),
    });
    expect(result.status).toBe('passed');
    expect(result.reportPath).toBe('evidence/fairness/report.json');
    deleteGameProject(projectId);
  });

  it('flags a dominant shortcut when every fixed input wins', async () => {
    const projectId = seedProject();
    const result = await runFairnessCheck({
      projectId,
      seeds: [42],
      inputs: [0, 1],
      launcher: mockLauncher([{ status: 'won' }, { status: 'won' }]),
    });
    expect(result.status).toBe('failed');
    expect(result.diagnostics.some((d) => d.code === 'DOMINANT_STRATEGY')).toBe(true);
    deleteGameProject(projectId);
  });

  it('is pending (never faked) when the game lacks base hooks', async () => {
    const projectId = seedProject();
    const result = await runFairnessCheck({
      projectId,
      seeds: [42],
      inputs: [0, 1],
      launcher: mockLauncher([{ __unsupported: true }]),
    });
    expect(result.status).toBe('pending');
    expect(result.diagnostics.some((d) => d.code === 'FAIRNESS_NO_HOOKS')).toBe(true);
    deleteGameProject(projectId);
  });
});

describe('runBeginnerCheck', () => {
  it('cold-start determinable via hooks → passed, with a first-look artifact', async () => {
    const projectId = seedProject();
    const result = await runBeginnerCheck({
      projectId,
      launcher: mockLauncher([{ supports: true, coldStartOk: true }]),
    });
    expect(result.status).toBe('passed');
    expect(result.artifacts.length).toBeGreaterThan(0);
    deleteGameProject(projectId);
  });

  it('pending with screenshot for review when hooks are absent', async () => {
    const projectId = seedProject();
    const result = await runBeginnerCheck({
      projectId,
      launcher: mockLauncher([{ supports: false, coldStartOk: false }]),
    });
    expect(result.status).toBe('pending');
    expect(result.diagnostics.some((d) => d.code === 'BEGINNER_NEEDS_REVIEW')).toBe(true);
    deleteGameProject(projectId);
  });
});
