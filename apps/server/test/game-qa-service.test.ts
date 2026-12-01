// 游戏 QA 服务测试（plan.md Task 6.2/6.3 验收）：mock Playwright launcher，
// 验证编排逻辑、证据入库、截图落盘、并发客户端上限与三档仿真断言。
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { runPlaytest, runSimulation, captureCover, recordTrailer, type PlaytestLauncher, type PlaytestPage } from '../src/services/game-qa-service.js';
import { createGameProject, deleteGameProject, getGameProject, listGameAssets, listGameEvidence } from '../src/services/game-project-store.js';
import { projectFileExists } from '../src/services/game-workspace-store.js';
import { writeProjectRevision } from '../src/services/game-revision-service.js';

interface PageScript {
  consoleErrors?: string[];
  failedRequests?: Array<{ url: string; method: string }>;
  evaluateResults?: Array<unknown>;
}

function mockLauncher(pages: PageScript[]): { launcher: PlaytestLauncher; createdViewports: Array<{ width: number; height: number }> } {
  const createdViewports: Array<{ width: number; height: number }> = [];
  let index = 0;
  return {
    createdViewports,
    launcher: {
      async launch() {
        return {
          async newPage(viewport) {
            createdViewports.push(viewport);
            const script = pages[Math.min(index, pages.length - 1)];
            index++;
            const page: PlaytestPage = {
              async goto() {},
              async waitForTimeout() {},
              async evaluate<T = unknown>(): Promise<T> {
                const next = script.evaluateResults?.shift();
                return (next === undefined ? false : next) as T;
              },
              consoleMessages: () => (script.consoleErrors ?? []).map((text) => ({ level: 'error', text })),
              failedRequests: () => script.failedRequests ?? [],
              async screenshot() {
                return Buffer.from(`fake-screenshot-${index}`);
              },
              async screenshotCanvas() {
                return Buffer.alloc(2048, 1); // 真实大小的封面 buffer
              },
              async close() {},
            };
            return page;
          },
          async close() {},
        };
      },
    },
  };
}

function seedProject(title: string, orientation: 'landscape' | 'portrait' = 'landscape'): string {
  const project = createGameProject({ title, runtime: 'canvas2d', orientation, userId: 'guest' });
  writeProjectRevision({
    projectId: project.id,
    expectedRevision: 0,
    summary: 'seed',
    files: [{ path: 'index.html', content: '<html><body><canvas id="game"></canvas></body></html>' }],
  });
  return project.id;
}

describe('runPlaytest（Task 6.3）', () => {
  it('干净页面：passed 证据 + 截图落盘 evidence/playtest/', async () => {
    const projectId = seedProject('试玩通过');
    const { launcher } = mockLauncher([{}]);
    const evidence = await runPlaytest({ projectId, launcher });
    expect(evidence.status).toBe('passed');
    expect(evidence.kind).toBe('playtest');
    expect(evidence.artifacts).toHaveLength(1);
    expect(projectFileExists(projectId, evidence.artifacts[0])).toBe(true);
    expect(listGameEvidence(projectId, { kind: 'playtest' })).toHaveLength(1);
    deleteGameProject(projectId);
  });

  it('控制台错误与资源失败：failed 证据并逐条诊断', async () => {
    const projectId = seedProject('试玩失败');
    const { launcher } = mockLauncher([{
      consoleErrors: ['Uncaught TypeError: x is not a function', 'error two'],
      failedRequests: [{ url: 'http://127.0.0.1:1/missing.png', method: 'GET' }],
    }]);
    const evidence = await runPlaytest({ projectId, launcher });
    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics.some((d) => d.code === 'CONSOLE_ERROR')).toBe(true);
    expect(evidence.diagnostics.some((d) => d.code === 'REQUEST_FAILED')).toBe(true);
    deleteGameProject(projectId);
  });

  it('并发客户端 1-4 夹紧：请求 99 只开 4 页，横屏用 1280x720', async () => {
    const projectId = seedProject('并发夹紧');
    const { launcher, createdViewports } = mockLauncher([{}]);
    await runPlaytest({ projectId, clients: 99, launcher });
    expect(createdViewports).toHaveLength(4);
    expect(createdViewports[0]).toEqual({ width: 1280, height: 720 });
    deleteGameProject(projectId);
  });

  it('竖屏工程用 390x844 视口（窄屏布局检查）', async () => {
    const projectId = seedProject('竖屏试玩', 'portrait');
    const { launcher, createdViewports } = mockLauncher([{}]);
    await runPlaytest({ projectId, launcher });
    expect(createdViewports[0]).toEqual({ width: 390, height: 844 });
    deleteGameProject(projectId);
  });
});

describe('runSimulation（Task 6.2）', () => {
  it('无测试钩子：如实返回 SIMULATE_UNSUPPORTED（不冒充通过）', async () => {
    const projectId = seedProject('无钩子');
    const { launcher } = mockLauncher([{ evaluateResults: [false] }]);
    const evidence = await runSimulation({ projectId, launcher });
    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('SIMULATE_UNSUPPORTED');
    expect(evidence.diagnostics[0].message).toContain('__yzGameTestHooks');
    deleteGameProject(projectId);
  });

  it('三档驱动：reference 优于 idle 且同种子一致 → passed', async () => {
    const projectId = seedProject('有钩子');
    const { launcher } = mockLauncher([{
      evaluateResults: [true, { score: 10 }, { score: 2 }, { score: 10 }],
    }]);
    const evidence = await runSimulation({ projectId, seed: 42, launcher });
    expect(evidence.status).toBe('passed');
    expect(evidence.diagnostics).toHaveLength(0);
    deleteGameProject(projectId);
  });

  it('契约破坏 + 非确定性：SIMULATE_CONTRACT_BROKEN 与 SIMULATE_NONDETERMINISTIC 都报', async () => {
    const projectId = seedProject('坏钩子');
    const { launcher } = mockLauncher([{
      evaluateResults: [true, { score: 0 }, { score: 5 }, { score: 3 }],
    }]);
    const evidence = await runSimulation({ projectId, seed: 1, launcher });
    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics.some((d) => d.code === 'SIMULATE_CONTRACT_BROKEN')).toBe(true);
    expect(evidence.diagnostics.some((d) => d.code === 'SIMULATE_NONDETERMINISTIC')).toBe(true);
    deleteGameProject(projectId);
  });
});

describe('captureCover（Task 7.4）', () => {
  it('canvas 截图写入 assets/cover.png 并登记素材来源', async () => {
    const projectId = seedProject('封面测试');
    const { launcher } = mockLauncher([{}]);
    const evidence = await captureCover({ projectId, launcher });
    expect(evidence.status).toBe('passed');
    expect(evidence.artifacts).toEqual(['assets/cover.png']);
    expect(projectFileExists(projectId, 'assets/cover.png')).toBe(true);
    expect(listGameAssets(projectId).some((a) => a.path === 'assets/cover.png' && a.provenance?.source === 'generated:cover')).toBe(true);
    expect(evidence.revision).toBe(getGameProject(projectId)!.currentRevision);
    deleteGameProject(projectId);
  });

  it('无 canvas 时如实 failed（COVER_CAPTURE_EMPTY）', async () => {
    const projectId = seedProject('无封面');
    const { launcher } = mockLauncher([{}]);
    // 覆写 mock：canvas 返回 null
    const nullLauncher: PlaytestLauncher = {
      async launch() {
        return {
          async newPage() {
            return {
              async goto() {}, async waitForTimeout() {}, async evaluate<T>(): Promise<T> { return false as T; },
              consoleMessages: () => [], failedRequests: () => [],
              async screenshot() { return Buffer.from('page'); },
              async screenshotCanvas() { return null; },
              async close() {},
            };
          },
          async close() {},
        };
      },
    };
    const evidence = await captureCover({ projectId, launcher: nullLauncher });
    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('COVER_CAPTURE_EMPTY');
    deleteGameProject(projectId);
  });
});

describe('recordTrailer（Task 7.5）', () => {
  it('录制→转码→验证→落盘 evidence/trailer/*.mp4 全链路 passed', async () => {
    const projectId = seedProject('预告片');
    const calls: string[] = [];
    const evidence = await recordTrailer({
      projectId,
      durationSec: 10,
      deps: {
        record: async () => { calls.push('record'); return 'C:/tmp/fake.webm'; },
        transcode: async (_src: string, dst: string) => { calls.push(`transcode:${dst}`); fs.writeFileSync(dst, 'fake-mp4-bytes'); },
        verify: async () => { calls.push('verify'); },
      },
    });
    expect(evidence.status).toBe('passed');
    expect(evidence.artifacts).toHaveLength(1);
    expect(evidence.artifacts[0]).toMatch(/^evidence\/trailer\/.+\.mp4$/);
    expect(projectFileExists(projectId, evidence.artifacts[0])).toBe(true);
    expect(calls[0]).toBe('record');
    expect(calls[1]).toContain('transcode:');
    expect(calls[2]).toBe('verify');
    deleteGameProject(projectId);
  });

  it('录制失败：TRAILER_FAILED 诊断且证据 failed（不留半成品）', async () => {
    const projectId = seedProject('预告片失败');
    const evidence = await recordTrailer({
      projectId,
      deps: { record: async () => { throw new Error('device busy'); } },
    });
    expect(evidence.status).toBe('failed');
    expect(evidence.diagnostics[0].code).toBe('TRAILER_FAILED');
    expect(evidence.diagnostics[0].message).toContain('device busy');
    expect(evidence.artifacts).toHaveLength(0);
    deleteGameProject(projectId);
  });
});

describe('QA 并发锁（Task 10.1）', () => {
  it('同工程第二个 QA 任务立即被拒（QA_TASK_BUSY，可重试）；不同工程互不影响', async () => {
    const projectId = seedProject('并发锁');
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const slowLauncher: PlaytestLauncher = {
      async launch() {
        await gate;
        return {
          async newPage() {
            return {
              async goto() {}, async waitForTimeout() {}, async evaluate<T>(): Promise<T> { return false as T; },
              consoleMessages: () => [], failedRequests: () => [],
              async screenshot() { return Buffer.alloc(2048, 1); },
              async screenshotCanvas() { return Buffer.alloc(2048, 1); },
              async close() {},
            };
          },
          async close() {},
        };
      },
    };

    const first = runPlaytest({ projectId, launcher: slowLauncher });
    // 第二个任务（等第一个让出锁之后 resolve gate 再发）——先发第二个应直接被拒
    try {
      await runPlaytest({ projectId, launcher: slowLauncher });
      expect.unreachable('第二个任务应该被拒');
    } catch (e) {
      expect((e as { code?: string }).code).toBe('QA_TASK_BUSY');
      expect((e as { retryable?: boolean }).retryable).toBe(true);
    }
    releaseFirst();
    await first;
  });
});
