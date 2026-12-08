import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import { createMemoryNode } from '../src/services/memory-map';
import { retrieveRelevantMemories } from '../src/services/memory-service';

function uid(prefix = 'trace'): string {
  return `${prefix}_${randomUUID()}`;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

describe('记忆地图：召回命中轨迹', () => {
  it('includeTrace 开启时返回节点路径/层级/匹配方式，并落 memory_recall_metric', async () => {
    const userId = uid('trace');
    try {
      const node = createMemoryNode({ userId, title: '性能调优', path: '/perf' });
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('性能调优与缓存命中', '包含性能排查步骤', node.id);
      const id = `mem_${randomUUID()}`;
      const now = Date.now();
      db.prepare(
        'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, userId, 'agent_x', '性能调优需要看缓存命中率', now, now, node.id);

      const rows = await retrieveRelevantMemories(userId, 'agent_x', '性能调优', {
        topK: 10,
        includeTrace: true,
      });
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.trace).toBeDefined();
        expect(row.trace![0].nodePath).toBe('/perf');
        expect(['L0', 'L1']).toContain(row.trace![0].level);
        expect(['vector', 'keyword']).toContain(row.trace![0].matchedBy);
      }
      const metric = db.prepare(
        'SELECT trace_json FROM memory_recall_metric WHERE user_id = ? ORDER BY rowid DESC LIMIT 1',
      ).get(userId) as any;
      expect(metric?.trace_json).toBeTruthy();
      const parsed = JSON.parse(metric.trace_json);
      expect(parsed[0].nodePath).toBe('/perf');
    } finally { cleanup(userId); }
  });

  it('includeTrace 关闭时不污染返回结构', async () => {
    const userId = uid('quiet');
    try {
      const node = createMemoryNode({ userId, title: '写作规范', path: '/writing' });
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('写作规范与标题格式', '标题层级约定', node.id);
      const id = `mem_${randomUUID()}`;
      const now = Date.now();
      db.prepare(
        'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, userId, 'agent_x', '写作规范要求标题格式统一', now, now, node.id);
      const rows = await retrieveRelevantMemories(userId, 'agent_x', '写作规范', { topK: 10 });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.trace === undefined)).toBe(true);
    } finally { cleanup(userId); }
  });
});
