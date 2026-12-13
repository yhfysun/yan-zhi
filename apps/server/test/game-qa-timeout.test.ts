// QA 硬超时与取消（tasks/subscription-codex-provider-handoff-2026-12-08.md 第 4 步）
//
// 覆盖：单次 page.evaluate 硬超时、整次任务硬超时、浏览器启动超时、
// 运行中取消、超时/取消后释放工程 QA 锁，以及运行中任务可查询。
import { describe, expect, it } from 'vitest';
import { runGroundTruth } from '../src/services/game-groundtruth-service.js';
import {
  cancelQaJob,
  getQaJob,
  listQaJobs,
  runSimulation,
  type PlaytestLauncher,
  type PlaytestPage,
} from '../src/services/game-qa-service.js';
import { createGameProject, deleteGameProject } from '../src/services/game-project-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';
import { sortingGameFixtureFiles } from './fixtures/sorting-knowledge-game.js';

function seedProject(): string {
  const project = createGameProject({
    title: 'QA 超时与取消',
    runtime: 'canvas2d',
    userId: 'guest',
  });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed sorting game fixture',
    files: sortingGameFixtureFiles(),
  });
  return project.id;
}

interface LauncherOptions {
  /** evaluate 永不返回（模拟无限循环 / 未返回 Promise / 浏览器崩溃） */
  hangEvaluate?: boolean;
  /** launch 永不返回 */
  hangLaunch?: boolean;
  /** evaluate 每次延迟多少毫秒后返回 */
  evaluateDelayMs?: number;
  evaluateResult?: unknown;
}

function launcher(options: LauncherOptions = {}): PlaytestLauncher {
  return {
    async launch() {
      if (options.hangLaunch) return new Promise(() => {});
      return {
        async newPage(): Promise<PlaytestPage> {
          return {
            async goto() {},
            async waitForTimeout() {},
            evaluate<T>(): Promise<T> {
              if (options.hangEvaluate) return new Promise<T>(() => {});
              const result = options.evaluateResult ?? { hooks: true, nextAction: true, actionTags: true };
              if (!options.evaluateDelayMs) return Promise.resolve(result as T);
              return new Promise<T>((resolve) => {
                setTimeout(() => resolve(result as T), options.evaluateDelayMs);
              });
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

describe('QA hard timeouts and cancellation', () => {
  it('fails a single page.evaluate that never returns and releases the project lock', async () => {
    const projectId = seedProject();
    const evidence = await runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ hangEvaluate: true }),
      timeouts: { evaluate: 50 },
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_TIMEOUT');
    expect(evidence.diagnostics[0].message).toContain('hook-probe');
    expect(getQaJob(projectId)).toBeNull();

    // 锁已释放：同一工程可以再次跑任务，而不是抛 QA_TASK_BUSY
    const second = await runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ hangEvaluate: true }),
      timeouts: { evaluate: 50 },
    });
    expect(second.status).toBe('failed');
    deleteGameProject(projectId);
  });

  it('fails when the browser launch never returns', async () => {
    const projectId = seedProject();
    const evidence = await runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ hangLaunch: true }),
      timeouts: { launch: 50 },
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_TIMEOUT');
    expect(evidence.diagnostics[0].message).toContain('browser-launch');
    expect(getQaJob(projectId)).toBeNull();
    deleteGameProject(projectId);
  });

  it('fails the whole run when the overall deadline passes', async () => {
    const projectId = seedProject();
    const evidence = await runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ evaluateDelayMs: 30 }),
      timeouts: { evaluate: 5_000, overall: 60 },
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_TIMEOUT');
    expect(getQaJob(projectId)).toBeNull();
    deleteGameProject(projectId);
  });

  it('exposes the running job and cancels it into cancelled evidence', async () => {
    const projectId = seedProject();
    const running = runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ hangEvaluate: true }),
      timeouts: { evaluate: 10_000 },
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    const job = getQaJob(projectId);
    expect(job).not.toBeNull();
    expect(job?.kind).toBe('groundTruth');
    expect(listQaJobs().some((item) => item.projectId === projectId)).toBe(true);

    expect(cancelQaJob(projectId)).toBe(true);
    const evidence = await running;

    expect(evidence.status).toBe('cancelled');
    expect(evidence.diagnostics[0].code).toBe('GROUND_TRUTH_CANCELLED');
    expect(getQaJob(projectId)).toBeNull();
    expect(cancelQaJob(projectId)).toBe(false);
    deleteGameProject(projectId);
  });

  it('rejects a second QA task on the same project while one is running', async () => {
    const projectId = seedProject();
    const running = runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ hangEvaluate: true }),
      timeouts: { evaluate: 10_000 },
    });
    await new Promise((resolve) => setTimeout(resolve, 20));

    await expect(runGroundTruth({
      projectId,
      seeds: [42],
      launcher: launcher({ hangEvaluate: true }),
      timeouts: { evaluate: 50 },
    })).rejects.toMatchObject({ code: 'QA_TASK_BUSY' });

    cancelQaJob(projectId);
    await running;
    deleteGameProject(projectId);
  });

  it('times out a simulation whose evaluate never returns', async () => {
    const projectId = seedProject();
    const evidence = await runSimulation({
      projectId,
      launcher: launcher({ hangEvaluate: true }),
      timeouts: { evaluate: 50 },
    });

    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('SIMULATE_TIMEOUT');
    expect(getQaJob(projectId)).toBeNull();
    deleteGameProject(projectId);
  });
});
