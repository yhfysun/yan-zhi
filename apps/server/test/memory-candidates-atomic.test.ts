import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import { submitMemoryCandidates, type MemoryCandidateInput } from '../src/services/memory-candidates';

// Octop 对照优化 ③：候选落库整批原子化（阶段A 事务）。
//  - 任一条 INSERT 抛错 ⇒ 整轮回滚，前一条也不可见，杜绝「游标前移、候选半批」幽灵状态。
//  - submitMemoryCandidates 把错误原样抛出，交给 worker 走 failMemoryExtractJob（不推进游标）。
//  - 全成功时两条都应落库（happy-path，防止「永远回滚」的空断言）。

function uid(prefix = 'ac'): string { return `${prefix}_${randomUUID()}`; }

function candidate(content: string, over: Partial<MemoryCandidateInput> = {}): MemoryCandidateInput {
  // sourceType 'system' → validateCandidateEvidence 提前返回，不查 message 表；
  // balanced 模式下 system 源不会 auto-approve → 全部走待确认，DB 写只发生在阶段A 事务内。
  return {
    action: 'add',
    memoryType: 'agent',
    kind: 'fact',
    scopeType: 'agent',
    scopeId: 'agent_atomic',
    agentId: 'agent_atomic',
    content,
    sourceType: 'system',
    confidence: 0.5,
    risk: 'low',
    ...over,
  };
}

function candidateCount(userId: string): number {
  return (db.prepare('SELECT COUNT(*) AS c FROM memory_candidate WHERE user_id = ?')
    .get(userId) as any)?.c || 0;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory_candidate WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_decision WHERE user_id = ?').run(userId);
}

describe('记忆候选 · 整批原子提交 ③', () => {
  it('第二条 INSERT 抛错 → 整轮回滚，第一条也不落库，且错误向上抛出', async () => {
    const userId = uid('roll');
    const orig = db.prepare.bind(db);
    let insertCount = 0;
    const spy = vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
      if (/INSERT OR IGNORE INTO memory_candidate/.test(sql)) {
        insertCount++;
        if (insertCount === 2) throw new Error('SENTINEL_ATOMIC_ROLLBACK');
      }
      return orig(sql as any) as any;
    }) as typeof db.prepare);

    try {
      await expect(
        submitMemoryCandidates(userId, [
          candidate('第一条正常事实'),
          candidate('第二条触发异常'),
          candidate('第三条正常事实'),
        ]),
      ).rejects.toThrow('SENTINEL_ATOMIC_ROLLBACK');

      expect(insertCount, '★ 第二条之前应先尝试过两次插入').toBeGreaterThanOrEqual(2);
      expect(candidateCount(userId), '★ 事务未回滚：异常发生前已插入的候选仍可见（幽灵状态）').toBe(0);
    } finally {
      spy.mockRestore();
      cleanup(userId);
    }
  });

  it('happy-path：全成功时每条都落库为 pending', async () => {
    const userId = uid('ok');
    try {
      const r = await submitMemoryCandidates(userId, [
        candidate('甲偏好深色主题'),
        candidate('乙项目代号猎户座'),
      ]);
      expect(r.created).toBe(2);
      expect(r.pending).toBe(2);
      expect(candidateCount(userId)).toBe(2);
    } finally {
      cleanup(userId);
    }
  });

  it('敏感候选被跳过但不影响同批其它候选提交', async () => {
    const userId = uid('sens');
    try {
      const r = await submitMemoryCandidates(userId, [
        candidate('正常的一条'),
        candidate('数据库密码是 P@ssw0rd-2026-secret'),
      ]);
      expect(r.created, '★ 敏感被跳过后，正常候选仍应整批提交').toBe(1);
      expect(r.skippedSensitive).toBeGreaterThanOrEqual(1);
      expect(candidateCount(userId)).toBe(1);
    } finally {
      cleanup(userId);
    }
  });
});
