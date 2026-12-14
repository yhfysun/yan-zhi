// Agent 擂台真实浏览器 E2E：无 mock，走本机预览 + 真实 Chrome/Edge，跑数值输入确定性 fixture。
// 证明“人机共用同一份规则”的链路：无头驱动 reset/step，informed 留出集全胜、基线不胜 → mastery passed。
import { afterAll, describe, expect, it } from 'vitest';
import { runAgentArena } from '../src/services/game-env-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { readProjectTextFile } from '../src/services/game-workspace-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { gamePreviewServer } from '../src/plugins/game-studio/preview.js';
import { arenaFixtureFiles } from './fixtures/arena-numeric-game.js';

const E2E_TIMEOUT = 180_000;

function seedProject(withEnv = true): string {
  const project = createGameProject({ title: '目标分拣擂台 E2E', runtime: 'canvas2d', userId: 'guest' });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed arena fixture',
    files: arenaFixtureFiles(withEnv),
  });
  return project.id;
}

describe('runAgentArena on a real numeric-input game', () => {
  afterAll(async () => {
    await gamePreviewServer.stop();
  });

  it('passes with informed beating baselines on held-out seeds in a real browser', async () => {
    const projectId = seedProject();
    const report = await runAgentArena({ projectId });

    expect(report.status).toBe('passed');
    expect(report.masteryConfirmed).toBe(true);
    expect(report.mastery).toBeGreaterThanOrEqual(0.5);
    const informed = report.policies.find((p) => p.policy === 'informed');
    const random = report.policies.find((p) => p.policy === 'random');
    const greedy = report.policies.find((p) => p.policy === 'greedy');
    expect(informed?.heldoutWinRate).toBe(1);
    expect(informed?.trainWinRate).toBe(1);
    expect(greedy?.heldoutWinRate).toBe(0);
    // random 五连中概率 1/243，留出 4 seed 几乎必为 0（即使偶发 1 胜也不影响 mastery 判定）
    expect(random?.heldoutWinRate).toBeLessThanOrEqual(0.25);

    const saved = JSON.parse(readProjectTextFile(projectId, 'evidence/arena/report.json'));
    expect(saved.ok ?? saved.status).toBe('passed');
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);

  it('is honest pending in a real browser when design/env.json is missing', async () => {
    const projectId = seedProject(false);
    const report = await runAgentArena({ projectId });
    expect(report.status).toBe('pending');
    expect(report.diagnostics[0].code).toBe('ENV_MANIFEST_MISSING');
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);
});
