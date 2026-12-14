// 训练环境擂台单测：解析 design/env.json + mock launcher 驱动策略，验证 mastery 判定（不触浏览器）。
import { describe, expect, it } from 'vitest';
import { parseGameEnvManifest, runAgentArena } from '../src/services/game-env-service.js';
import type { PlaytestLauncher, PlaytestPage } from '../src/services/game-qa-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

const VALID_ENV = {
  version: 1,
  goal: '选择正确输入完成分拣。',
  actionSpace: [{ id: 0 }, { id: 1 }, { id: 2 }],
  difficultyTiers: [
    { id: 'T', seeds: [1, 2] },
    { id: 'H', seeds: [3] },
  ],
  split: { train: ['T'], heldout: ['H'] },
};

function seedProject(files: Array<{ path: string; content: string }>): string {
  const project = createGameProject({ title: 'arena 测试', runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed',
    files: [{ path: 'index.html', content: '<html><body><canvas id="game"></canvas></body></html>' }, ...files],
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
              return (next ?? { outcome: 'lost' }) as T;
            },
            consoleMessages: () => [],
            failedRequests: () => [],
            async screenshot() { return Buffer.from('s'); },
            async screenshotCanvas() { return Buffer.from('c'); },
            async close() {},
          };
        },
        async close() {},
      };
    },
  };
}

describe('parseGameEnvManifest', () => {
  it('accepts a well-formed manifest', () => {
    const r = parseGameEnvManifest(JSON.stringify(VALID_ENV));
    expect(r.ok).toBe(true);
    expect(r.manifest?.actionSpace).toHaveLength(3);
    expect(r.manifest?.split?.heldout).toEqual(['H']);
  });

  it('rejects a manifest without action space or tiers', () => {
    const r = parseGameEnvManifest(JSON.stringify({ version: 1, goal: 'x' }));
    expect(r.ok).toBe(false);
    expect(r.diagnostics.some((d) => d.code === 'ENV_ACTION_SPACE_REQUIRED')).toBe(true);
    expect(r.diagnostics.some((d) => d.code === 'ENV_TIERS_REQUIRED')).toBe(true);
  });

  it('flags unknown tier referenced by split', () => {
    const r = parseGameEnvManifest(JSON.stringify({
      ...VALID_ENV, split: { train: ['T'], heldout: ['MISSING'] },
    }));
    expect(r.diagnostics.some((d) => d.code === 'ENV_SPLIT_UNKNOWN_TIER')).toBe(true);
  });
});

describe('runAgentArena', () => {
  it('passes when informed clearly beats baselines on the held-out tier', async () => {
    const projectId = seedProject([{ path: 'design/env.json', content: JSON.stringify(VALID_ENV) }]);
    const report = await runAgentArena({
      projectId,
      launcher: mockLauncher([
        // random: train(2) + heldout(1)
        { outcome: 'lost' }, { outcome: 'lost' }, { outcome: 'lost' },
        // greedy: train(2) + heldout(1)
        { outcome: 'lost' }, { outcome: 'lost' }, { outcome: 'lost' },
        // informed: train(2) + heldout(1)
        { outcome: 'won' }, { outcome: 'won' }, { outcome: 'won' },
        // difficulty window (informed over train tier [1,2])
        { outcome: 'won' }, { outcome: 'won' },
      ]),
    });
    expect(report.status).toBe('passed');
    expect(report.masteryConfirmed).toBe(true);
    expect(report.mastery).toBeGreaterThanOrEqual(0.15);
    const informed = report.policies.find((p) => p.policy === 'informed')!;
    expect(informed.heldoutWinRate).toBe(1);
    deleteGameProject(projectId);
  });

  it('fails when informed does not beat the baselines on held-out (rules may not reward knowledge)', async () => {
    const projectId = seedProject([{ path: 'design/env.json', content: JSON.stringify(VALID_ENV) }]);
    const report = await runAgentArena({
      projectId,
      launcher: mockLauncher([
        { outcome: 'won' }, { outcome: 'won' }, { outcome: 'won' },
        { outcome: 'won' }, { outcome: 'won' }, { outcome: 'won' },
        { outcome: 'lost' }, { outcome: 'lost' }, { outcome: 'lost' },
        { outcome: 'lost' }, { outcome: 'lost' },
      ]),
    });
    expect(report.status).toBe('failed');
    expect(report.diagnostics.some((d) => d.code === 'ARENA_NOT_TRAINABLE')).toBe(true);
    deleteGameProject(projectId);
  });

  it('is pending (never faked) when design/env.json is missing', async () => {
    const projectId = seedProject([]);
    const report = await runAgentArena({ projectId, launcher: mockLauncher([]) });
    expect(report.status).toBe('pending');
    expect(report.diagnostics[0].code).toBe('ENV_MANIFEST_MISSING');
    deleteGameProject(projectId);
  });
});
