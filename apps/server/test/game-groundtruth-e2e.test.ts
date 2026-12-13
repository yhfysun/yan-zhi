// 真实教育游戏 groundTruth E2E（tasks/subscription-codex-provider-handoff-2026-12-08.md 第 3 步）
//
// 与 game-groundtruth-service.test.ts 的区别：这里不注入 mock launcher，
// 走真实本机预览服务 + 真实系统 Chrome/Edge，跑真实排序教育游戏工程 fixture。
import { afterAll, describe, expect, it } from 'vitest';
import { runGroundTruth } from '../src/services/game-groundtruth-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { readProjectTextFile } from '../src/services/game-workspace-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { gamePreviewServer } from '../src/plugins/game-studio/preview.js';
import {
  SORTING_GAME_KNOWLEDGE,
  sortingGameFixtureFiles,
  type SortingGameFixtureOptions,
} from './fixtures/sorting-knowledge-game.js';

const E2E_TIMEOUT = 120_000;

function seedProject(options: SortingGameFixtureOptions = {}): string {
  const project = createGameProject({
    title: '排序调度台 E2E',
    runtime: 'canvas2d',
    userId: 'guest',
  });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed sorting game fixture',
    files: sortingGameFixtureFiles(options),
  });
  return project.id;
}

async function runOnRealBrowser(projectId: string, seeds: number[]) {
  return runGroundTruth({ projectId, seeds });
}

describe('runGroundTruth on a real sorting game project', () => {
  afterAll(async () => {
    await gamePreviewServer.stop();
  });

  it('passes with a valid design/knowledge.json and writes a report', async () => {
    const projectId = seedProject();
    const evidence = await runOnRealBrowser(projectId, [42, 143]);

    expect(evidence.status).toBe('passed');
    expect(evidence.diagnostics).toEqual([]);
    expect(evidence.artifacts).toEqual(['evidence/ground-truth/report.json']);

    const report = JSON.parse(readProjectTextFile(projectId, 'evidence/ground-truth/report.json'));
    expect(report.ok).toBe(true);
    expect(report.rules.map((rule: { ruleId: string }) => rule.ruleId)).toEqual(['K1', 'K2', 'K3']);
    for (const rule of report.rules) {
      expect(rule.status).toBe('passed');
      expect(rule.gapRatio).toBeGreaterThanOrEqual(0.05);
      expect(rule.informedTags).toContain(`${rule.ruleId}:follow`);
      expect(rule.misconceptionTags).toContain(`${rule.ruleId}:violate`);
    }
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);

  it('fails honestly when design/knowledge.json is missing', async () => {
    const projectId = seedProject({ withKnowledge: false });
    const evidence = await runOnRealBrowser(projectId, [42]);

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_KNOWLEDGE_MISSING');
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);

  it('fails when design/knowledge.json has a broken schema', async () => {
    const broken = {
      ...SORTING_GAME_KNOWLEDGE,
      rules: [{
        id: 'K1',
        kind: 'skill',
        statement: '缺少 misconception 的 skill 规则。',
        source: 'CLRS §2.1',
        boundary: 'exact',
      }],
    };
    const projectId = seedProject({ knowledge: broken });
    const evidence = await runOnRealBrowser(projectId, [42]);

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_KNOWLEDGE_INVALID');
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);

  it('fails when the game does not expose nextAction', async () => {
    const projectId = seedProject({ exposeNextAction: false });
    const evidence = await runOnRealBrowser(projectId, [42]);

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_UNSUPPORTED');
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);

  it('fails when the game does not expose actionTags', async () => {
    const projectId = seedProject({ exposeActionTags: false });
    const evidence = await runOnRealBrowser(projectId, [42]);

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_UNSUPPORTED');
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);

  it('fails when acting out a misconception costs nothing', async () => {
    const projectId = seedProject({ costless: true });
    const evidence = await runOnRealBrowser(projectId, [42]);

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics.some((item) => item.code === 'GROUND_TRUTH_NO_ADVANTAGE'))
      .toBe(true);
    deleteGameProject(projectId);
  }, E2E_TIMEOUT);
});
