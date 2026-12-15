import { describe, it, expect } from 'vitest';
import { buildTaskSnapshot, atomicWriteJson, snapshotFileName } from '../src/services/task-snapshot';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('buildTaskSnapshot', () => {
  const base = {
    taskId: 't1', conversationId: 'c1', userId: 'u1', status: 'running', step: 7, totalTokens: 1234,
    capturedAt: 1000,
    plan: { title: 'P', steps: [{ index: 0, status: 'done', title: 'a' }] },
  };
  it('固定字段序 ⇒ 确定性（同输入同 JSON）', () => {
    const a = JSON.stringify(buildTaskSnapshot(base));
    const b = JSON.stringify(buildTaskSnapshot(base));
    expect(a).toBe(b);
    expect(a).toContain('"v":1');
  });
  it('无 plan/checkpoints 时不写该键', () => {
    const snap = buildTaskSnapshot({ taskId: 't2', conversationId: 'c2', userId: 'u2', status: 'running', step: 0, totalTokens: 0, capturedAt: 1 });
    expect(snap.plan).toBeUndefined();
    expect(snap.recentCheckpoints).toBeUndefined();
  });
});

describe('atomicWriteJson', () => {
  it('写文件并读回一致（目标目录可写走 rename 主路径）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yz-ck-'));
    try {
      const file = join(dir, snapshotFileName('t1'));
      const snap = buildTaskSnapshot({ taskId: 't1', conversationId: 'c1', userId: 'u1', status: 'running', step: 3, totalTokens: 9, capturedAt: 5 });
      await atomicWriteJson(file, snap);
      const back = JSON.parse(await readFile(file, 'utf8'));
      expect(back.taskId).toBe('t1');
      expect(back.step).toBe(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
