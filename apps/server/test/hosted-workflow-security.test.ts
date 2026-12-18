import { afterAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { getWorkflowRun, startWorkflowRun } from '../src/workflow-runner.js';

const runIds: string[] = [];

afterAll(() => {
  for (const id of runIds) {
    try { db.prepare('DELETE FROM workflow_run WHERE id = ?').run(id); } catch { /* ignore */ }
  }
});

describe('托管网络版工作流安全边界', () => {
  it('禁止在 Web 后端执行 new Function 代码节点', async () => {
    const runId = startWorkflowRun(
      {
        agent: {
          id: 'wf_hosted_code_test',
          name: 'hosted code guard',
          workflow: {
            nodes: [{ id: 'code_1', type: 'code', config: { expression: 'return process.env.JWT_SECRET' } }],
            edges: [],
          } as any,
        },
      },
      {},
      'guest',
      undefined,
      undefined,
      undefined,
      undefined,
      'hosted_network',
    );
    runIds.push(runId);
    const run = getWorkflowRun(runId);
    expect(run).toBeTruthy();
    await run!.finished;
    expect(run!.status).toBe('failed');
    expect(String(run!.error || '')).toMatch(/new Function|网络版禁止/);
  });
});
