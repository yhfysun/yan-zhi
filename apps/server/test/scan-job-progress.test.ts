import { describe, expect, it } from 'vitest';
import { runScan, type ScanStore, type ScanBaseline } from '../src/plugins/sec-lab-tools/scan/orchestrator.js';
import type { ScanJob, Scanner } from '../src/plugins/sec-lab-tools/scan/types.js';

function memoryStore(): ScanStore & { jobs: ScanJob[]; baselines: ScanBaseline[] } {
  const state = {
    jobs: [] as ScanJob[],
    baselines: [] as ScanBaseline[],
    loadJobs: async () => state.jobs.map((item) => JSON.parse(JSON.stringify(item)) as ScanJob),
    saveJobs: async (jobs: ScanJob[]) => {
      state.jobs = jobs.map((item) => JSON.parse(JSON.stringify(item)) as ScanJob);
    },
    loadBaselines: async () => state.baselines.map((item) => JSON.parse(JSON.stringify(item)) as ScanBaseline),
    saveBaselines: async (list: ScanBaseline[]) => {
      state.baselines = list.map((item) => JSON.parse(JSON.stringify(item)) as ScanBaseline);
    },
  };
  return state;
}

describe('scan job progress persistence', () => {
  it('扫描器开始前先落一条 running 作业，结束后原位更新', async () => {
    const store = memoryStore();
    let statusAtScannerStart = '';
    const scanner: Scanner = {
      id: 'probe',
      kinds: ['source'],
      stages: ['规则扫描', '汇总'],
      async run(ctx) {
        statusAtScannerStart = (await store.loadJobs()).find((item) => item.id === ctx.jobId)?.status || '';
        ctx.beginStage('规则扫描');
        ctx.endStage('规则扫描', '完成');
        ctx.beginStage('汇总');
        ctx.endStage('汇总');
        return { findings: [], summary: '没有发现' };
      },
    };

    const result = await runScan({
      kind: 'source',
      target: 'D:\\repo',
      scanners: [scanner],
      store,
      createdBy: 'human',
    });

    expect(statusAtScannerStart).toBe('running');
    expect(result.status).toBe('done');
    expect(store.jobs).toHaveLength(1);
    expect(store.jobs[0]).toMatchObject({ id: result.id, status: 'done', summary: '没有发现' });
  });
});
