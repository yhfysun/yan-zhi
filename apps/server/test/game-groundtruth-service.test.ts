import { describe, expect, it } from 'vitest';
import { runGroundTruth } from '../src/services/game-groundtruth-service.js';
import type { PlaytestLauncher, PlaytestPage } from '../src/services/game-qa-service.js';
import {
  createGameProject,
  deleteGameProject,
  listGameEvidence,
} from '../src/services/game-project-store.js';
import { projectFileExists } from '../src/services/game-workspace-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

const KNOWLEDGE = {
  version: 1,
  goal: '根据输入有序程度选择排序方法。',
  rules: [
    {
      id: 'K1',
      kind: 'skill',
      statement: '接近有序时插入排序更省比较。',
      misconception: '任何输入都优先归并排序。',
      source: 'CLRS §2.1-2.2',
      boundary: 'simplified',
      boundaryNote: '比较次数来自本工程实现。',
      mechanic: '数据顺序改变比较次数。',
      verification: '比较 informed 与 mis:K1。',
    },
    {
      id: 'K2',
      kind: 'skill',
      statement: '逆序输入不适合末位基准快排。',
      misconception: '快排平均快，可以用于所有输入。',
      source: 'CLRS §7.1-7.2',
      boundary: 'simplified',
      boundaryNote: '只模拟末位基准 Lomuto 分区。',
      mechanic: '逆序输入让分区极度不均衡。',
      verification: '比较 informed 与 mis:K2。',
    },
  ],
};

function seedProject(withKnowledge: boolean): string {
  const project = createGameProject({ title: 'groundTruth 测试', runtime: 'canvas2d', userId: 'guest' });
  const files = [
    { path: 'index.html', content: '<html><body><canvas id="game"></canvas></body></html>' },
  ] as Array<{ path: string; content: string }>;
  if (withKnowledge) {
    files.push({ path: 'design/knowledge.json', content: JSON.stringify(KNOWLEDGE) });
  }
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed',
    files,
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
              return (next ?? { score: 0, status: 'lost', tags: [] }) as T;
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

describe('runGroundTruth', () => {
  it('fails honestly when design/knowledge.json is missing', async () => {
    const projectId = seedProject(false);
    const evidence = await runGroundTruth({ projectId, launcher: mockLauncher([]) });

    expect(evidence.status).toBe('failed');
    expect(evidence.kind).toBe('groundTruth');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_KNOWLEDGE_MISSING');
    deleteGameProject(projectId);
  });

  it('fails when the game does not expose policy and tag hooks', async () => {
    const projectId = seedProject(true);
    const evidence = await runGroundTruth({
      projectId,
      launcher: mockLauncher([{ hooks: true, nextAction: false, actionTags: false }]),
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_UNSUPPORTED');
    deleteGameProject(projectId);
  });

  it('passes when every misconception measurably lowers score and writes a report artifact', async () => {
    const projectId = seedProject(true);
    const evidence = await runGroundTruth({
      projectId,
      seeds: [11, 12],
      launcher: mockLauncher([
        { hooks: true, nextAction: true, actionTags: true },
        { score: 90, status: 'won', tags: ['K1:follow', 'K2:follow'] },
        { score: 92, status: 'won', tags: ['K1:follow', 'K2:follow'] },
        { score: 35, status: 'lost', tags: ['K1:violate'] },
        { score: 34, status: 'lost', tags: ['K1:violate'] },
        { score: 40, status: 'lost', tags: ['K2:violate'] },
        { score: 44, status: 'lost', tags: ['K2:violate'] },
      ]),
    });

    expect(evidence.status).toBe('passed');
    expect(evidence.artifacts).toEqual(['evidence/ground-truth/report.json']);
    expect(projectFileExists(projectId, evidence.artifacts[0])).toBe(true);
    expect(listGameEvidence(projectId, { kind: 'groundTruth' })).toHaveLength(1);
    deleteGameProject(projectId);
  });

  it('fails when acting out a misconception has no score penalty', async () => {
    const projectId = seedProject(true);
    const evidence = await runGroundTruth({
      projectId,
      seeds: [21],
      launcher: mockLauncher([
        { hooks: true, nextAction: true, actionTags: true },
        { score: 90, status: 'won', tags: ['K1:follow', 'K2:follow'] },
        { score: 89, status: 'won', tags: ['K1:violate'] },
        { score: 90, status: 'won', tags: ['K2:violate'] },
      ]),
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics.some((item) => item.code === 'GROUND_TRUTH_NO_ADVANTAGE')).toBe(true);
    deleteGameProject(projectId);
  });

  it('fails when a misconception lowers score but never flips the outcome (decorative rule)', async () => {
    const projectId = seedProject(true);
    const evidence = await runGroundTruth({
      projectId,
      seeds: [31],
      launcher: mockLauncher([
        { hooks: true, nextAction: true, actionTags: true },
        { score: 90, status: 'won', tags: ['K1:follow', 'K2:follow'] },
        { score: 60, status: 'won', tags: ['K1:violate'] },
        { score: 60, status: 'won', tags: ['K2:violate'] },
      ]),
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics.some((item) => item.code === 'GROUND_TRUTH_RULE_NOT_DECISIVE')).toBe(true);
    expect(evidence.diagnostics.some((item) => item.code === 'GROUND_TRUTH_NO_ADVANTAGE')).toBe(false);
    deleteGameProject(projectId);
  });
});
