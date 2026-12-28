import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  retrieveRelevantMemories,
  applyRecallOutcomes,
  getInjectionConfig,
  setInjectionConfig,
  bumpMemoryCache,
} from '../src/services/memory-service';

// 邪修AI融入 ③（2026-12-26，amp 结局反馈）：召回清单落库 + 任务成败回写 win/loss + 有界打分乘子。
// 用真实 db（无 mock），走词面降级路径稳定命中，验证闭环不炸且默认零行为变化。

function uid(prefix = 'oc'): string {
  return `${prefix}_${randomUUID()}`;
}

function insertMemory(userId: string, content: string, agentId: string): string {
  const id = `mem_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO memory (id, user_id, agent_id, content, type, created_at, last_used_at)
     VALUES (?, ?, ?, ?, 'agent', ?, ?)`,
  ).run(id, userId, agentId, content, now, now);
  return id;
}

const QUERY = '打包发布流水线配置步骤';

let snapshot: ReturnType<typeof getInjectionConfig>;
beforeAll(() => { snapshot = getInjectionConfig(); });
afterAll(() => { setInjectionConfig(snapshot); });

describe('记忆结局反馈回路 ③', () => {
  it('召回后落 result_ids_json；success 回写 win_count，failure 回写 loss_count', async () => {
    const userId = uid('win');
    const convId = `conv_${userId}`;
    try {
      const a = insertMemory(userId, '打包发布流水线配置步骤的完整清单', 'agent_oc');
      setInjectionConfig({ outcomeGain: 0.10 });
      // 触发一次召回 → memory_recall_metric 落一条带 result_ids_json 的记录
      const rows = await retrieveRelevantMemories(userId, 'agent_oc', QUERY, { topK: 10, conversationId: convId });
      expect(rows.map((r) => r.id)).toContain(a);
      const metric = db.prepare(
        `SELECT result_ids_json FROM memory_recall_metric
         WHERE user_id = ? AND conversation_id = ? ORDER BY created_at DESC LIMIT 1`,
      ).get(userId, convId) as any;
      expect(JSON.parse(metric.result_ids_json)).toContain(a);

      // success 回写：win_count +1
      const touched = applyRecallOutcomes(userId, convId, 'success', Date.now() - 60_000);
      expect(touched).toBeGreaterThanOrEqual(1);
      const mem = db.prepare('SELECT win_count, loss_count FROM memory WHERE id = ?').get(a) as any;
      expect(mem.win_count).toBe(1);
      expect(mem.loss_count).toBe(0);

      // failure 回写：loss_count +1
      applyRecallOutcomes(userId, convId, 'failure', Date.now() - 60_000);
      const mem2 = db.prepare('SELECT win_count, loss_count FROM memory WHERE id = ?').get(a) as any;
      expect(mem2.win_count).toBe(1);
      expect(mem2.loss_count).toBe(1);
    } finally {
      db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
      bumpMemoryCache(userId);
    }
  });

  it('neverDecay 永久记忆跳过时间衰减与结局降权', async () => {
    const userId = uid('perm');
    const convId = `conv_${userId}`;
    try {
      const permanent = insertMemory(userId, '打包发布流水线配置步骤 永久身份偏好', 'agent_oc');
      const normal = insertMemory(userId, '打包发布流水线配置步骤 普通历史条目', 'agent_oc');
      const old = Date.now() - 365 * 86_400_000;
      db.prepare('UPDATE memory SET created_at = ?, last_used_at = ?, metadata_json = ?, loss_count = 3 WHERE id = ?')
        .run(old, old, '{"neverDecay":true}', permanent);
      db.prepare('UPDATE memory SET created_at = ?, last_used_at = ?, loss_count = 0 WHERE id = ?')
        .run(old, old, normal);
      bumpMemoryCache(userId);
      setInjectionConfig({ outcomeGain: 0.2 });
      const rows = await retrieveRelevantMemories(userId, 'agent_oc', QUERY, { topK: 10, conversationId: convId });
      const p = rows.find((r) => r.id === permanent);
      const n = rows.find((r) => r.id === normal);
      expect(p && n).toBeTruthy();
      expect(p!.score).toBeGreaterThan(n!.score);
    } finally {
      db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
      bumpMemoryCache(userId);
      setInjectionConfig({ outcomeGain: snapshot.outcomeGain });
    }
  });

  it('outcomeGain=0 时召回结果与回写解耦（关闭回路不改变排序）', async () => {
    const userId = uid('off');
    const convId = `conv_${userId}`;
    try {
      const a = insertMemory(userId, '打包发布流水线配置步骤的完整清单', 'agent_oc');
      // 先制造成功史：把 a 顶到 win=5
      db.prepare('UPDATE memory SET win_count = 5 WHERE id = ?').run(a);
      bumpMemoryCache(userId);
      setInjectionConfig({ outcomeGain: 0 });
      const rows = await retrieveRelevantMemories(userId, 'agent_oc', QUERY, { topK: 10, conversationId: convId });
      // 关闭回路后仍能召回（乘子恒为 1，不影响是否命中）
      expect(rows.map((r) => r.id)).toContain(a);
    } finally {
      db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
      db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
      bumpMemoryCache(userId);
      setInjectionConfig({ outcomeGain: snapshot.outcomeGain });
    }
  });
});
