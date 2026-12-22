import { describe, it, expect } from 'vitest';
import {
  buildTaskSnapshot, atomicWriteJson, snapshotFileName,
  readTaskSnapshotFileSync, readTaskSnapshotSync,
} from '../src/services/task-snapshot';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
    expect(a).toContain('"v":2');
  });
  it('无 plan/checkpoints 时不写该键', () => {
    const snap = buildTaskSnapshot({ taskId: 't2', conversationId: 'c2', userId: 'u2', status: 'running', step: 0, totalTokens: 0, capturedAt: 1 });
    expect(snap.plan).toBeUndefined();
    expect(snap.recentCheckpoints).toBeUndefined();
  });
  it('记录压力阶段、在途工具和待响应工具，不包含凭据参数', () => {
    const snap = buildTaskSnapshot({
      ...base,
      phase: 'tool_before',
      scope: 'main',
      scopeStep: 4,
      checkpointSeq: 9,
      activeTools: ['cmd_exec'],
      pendingTools: [{ callId: 'c1', toolName: 'ask_user', requestedAt: 88 }],
      currentAssistantMessageId: 'msg_1',
      workspaceDir: '/work/demo',
      pressure: { level: 'warn', memFreeRatio: 0.12, cpuPct: 91 },
    });
    expect(snap).toMatchObject({
      v: 2,
      phase: 'tool_before',
      scope: 'main',
      scopeStep: 4,
      checkpointSeq: 9,
      activeTools: ['cmd_exec'],
      pendingTools: [{ callId: 'c1', toolName: 'ask_user', requestedAt: 88 }],
      currentAssistantMessageId: 'msg_1',
      workspaceDir: '/work/demo',
      pressure: { level: 'warn', memFreeRatio: 0.12, cpuPct: 91 },
    });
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
      expect(readTaskSnapshotSync(dir, 't1')?.taskId).toBe('t1');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('截断或任务号不匹配的快照安全返回 null', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yz-ck-bad-'));
    try {
      const file = join(dir, snapshotFileName('t1'));
      await writeFile(file, '{"v":2,"taskId":"t1","step":', 'utf8');
      expect(readTaskSnapshotFileSync(file, 't1')).toBeNull();
      await writeFile(file, JSON.stringify({ v: 2, taskId: 'other', step: 1 }), 'utf8');
      expect(readTaskSnapshotFileSync(file, 't1')).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
