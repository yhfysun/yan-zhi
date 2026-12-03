import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  claimMemoryExtractJob,
  completeMemoryExtractJob,
  enqueueMemoryExtractJob,
  listDueMemoryExtractJobs,
  recoverInterruptedMemoryExtractJobs,
} from '../src/services/memory-extract-jobs.js';

const USER_ID = 'u_memory_job_test';
const CONV_ID = 'conv_memory_job_test';

function snapshot(lastMessageId: string) {
  return {
    conversationId: CONV_ID,
    agentId: 'a_test',
    messageIds: ['m1', 'm2', 'm3', 'm4', lastMessageId],
    lastMessageId,
    lastMessageAt: Date.now(),
  };
}

describe('持久化记忆抽取作业', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM memory_extract_job WHERE user_id = ?').run(USER_ID);
  });

  afterAll(() => {
    db.prepare('DELETE FROM memory_extract_job WHERE user_id = ?').run(USER_ID);
  });

  it('重复收尾只更新同一会话快照并递增 revision', () => {
    const first = enqueueMemoryExtractJob({
      userId: USER_ID,
      conversationId: CONV_ID,
      agentId: 'a_test',
      platformId: 'p_test',
      modelId: 'm_test',
      snapshot: snapshot('m4'),
    }, 1_000);
    const second = enqueueMemoryExtractJob({
      userId: USER_ID,
      conversationId: CONV_ID,
      agentId: 'a_test',
      platformId: 'p_test',
      modelId: 'm_test',
      snapshot: snapshot('m5'),
    }, 2_000);

    const row = db.prepare('SELECT * FROM memory_extract_job WHERE id = ?').get(first) as any;
    expect(second).toBe(first);
    expect(row.status).toBe('pending');
    expect(row.revision).toBe(2);
    expect(JSON.parse(row.snapshot_json).lastMessageId).toBe('m5');
  });

  it('服务重启后 running 作业恢复为 pending，可继续执行', () => {
    enqueueMemoryExtractJob({
      userId: USER_ID,
      conversationId: CONV_ID,
      agentId: 'a_test',
      snapshot: snapshot('m4'),
    }, 1_000);
    const pending = listDueMemoryExtractJobs(200_000, 3)[0];
    expect(pending).toBeTruthy();
    const claimed = claimMemoryExtractJob(pending.id, 200_000);
    expect(claimed?.status).toBe('running');

    expect(recoverInterruptedMemoryExtractJobs(201_000)).toBeGreaterThan(0);
    const recovered = db.prepare('SELECT * FROM memory_extract_job WHERE id = ?').get(pending.id) as any;
    expect(recovered.status).toBe('pending');
    expect(recovered.next_run_at).toBe(201_000);
  });

  it('执行期间收到新快照时，完成后回到 pending 而不是丢任务', () => {
    const id = enqueueMemoryExtractJob({
      userId: USER_ID,
      conversationId: CONV_ID,
      agentId: 'a_test',
      snapshot: snapshot('m4'),
    }, 1_000);
    const first = listDueMemoryExtractJobs(200_000, 3)[0];
    const claimed = claimMemoryExtractJob(first.id, 200_000)!;

    enqueueMemoryExtractJob({
      userId: USER_ID,
      conversationId: CONV_ID,
      agentId: 'a_test',
      snapshot: snapshot('m5'),
    }, 201_000);
    completeMemoryExtractJob(claimed, 202_000);

    const row = db.prepare('SELECT * FROM memory_extract_job WHERE id = ?').get(id) as any;
    expect(row.status).toBe('pending');
    expect(row.revision).toBe(2);
    expect(JSON.parse(row.snapshot_json).lastMessageId).toBe('m5');
  });
});
