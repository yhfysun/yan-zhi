import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import { createMemoryNode } from '../src/services/memory-map';
import { retrieveRelevantMemories } from '../src/services/memory-service';

function uid(prefix = 'recall'): string {
  return `${prefix}_${randomUUID()}`;
}

function insertMemory(userId: string, content: string, nodeId: string | null = null): string {
  const id = `mem_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, 'agent_x', content, now, now, nodeId);
  return id;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

describe('记忆地图：两阶段召回兼容性', () => {
  it('节点表为空时，扁平召回命中相关记忆', async () => {
    const userId = uid('flat');
    try {
      const hit = insertMemory(userId, '数据库迁移回滚方案需要备份检查清单');
      insertMemory(userId, '今天天气很好适合出门散步');
      const rows = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', { topK: 10 });
      expect(rows.map((r) => r.id)).toContain(hit);
      expect(rows.length).toBeGreaterThan(0);
    } finally { cleanup(userId); }
  });

  it('节点存在但本轮无命中时，结果与无节点基线一致', async () => {
    const userId = uid('noop');
    try {
      const hit = insertMemory(userId, '数据库迁移回滚方案需要备份检查清单');
      insertMemory(userId, '今天天气很好适合出门散步');
      const baseline = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', { topK: 10 });

      const node = createMemoryNode({ userId, title: '菜谱烘焙', path: '/cooking' });
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('蛋糕和饼干的配方', '烘焙温度与配料表', node.id);
      const after = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', { topK: 10 });
      expect(after.map((r) => r.id)).toEqual(baseline.map((r) => r.id));
      expect(after.map((r) => r.id)).toContain(hit);
    } finally { cleanup(userId); }
  });

  it('scope + 节点命中时，范围外记忆被过滤，存量 NULL 记忆保底', async () => {
    const userId = uid('scope');
    try {
      const dbNode = createMemoryNode({ userId, title: '数据库迁移', path: '/db', scopeType: 'space', scopeId: 's1' });
      const cookNode = createMemoryNode({ userId, title: '烘焙', path: '/cooking', scopeType: 'space', scopeId: 's2' });
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('数据库迁移回滚检查清单', '备份与回滚步骤', dbNode.id);
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('蛋糕配方与温度', '甜点制作', cookNode.id);

      const inScope = insertMemory(userId, '数据库迁移回滚需要备份检查清单', dbNode.id);
      const outScope = insertMemory(userId, '数据库迁移回滚也要写进烘焙笔记', cookNode.id);
      const legacy = insertMemory(userId, '数据库迁移回滚的旧记录未分类');

      const rows = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', {
        topK: 10,
        scope: { spaceId: 's1' },
        includeTrace: true,
      });
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(inScope);
      expect(ids).toContain(legacy);
      expect(ids).not.toContain(outScope);
      expect(rows[0]?.trace?.length).toBeGreaterThan(0);
    } finally { cleanup(userId); }
  });

  it('指定 nodePath 时只筛该子树', async () => {
    const userId = uid('path');
    try {
      const root = createMemoryNode({ userId, title: '工程', path: '/eng' });
      const child = createMemoryNode({ userId, title: '测试', parentId: root.id });
      const other = createMemoryNode({ userId, title: '生活', path: '/life' });
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('工程测试命令与约定', 'vitest 与提交前检查', child.id);
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?')
        .run('工程测试与旅行计划', '出行清单', other.id);
      const childMem = insertMemory(userId, '工程测试命令是 vitest', child.id);
      const otherMem = insertMemory(userId, '工程测试也要写旅行计划', other.id);
      const rows = await retrieveRelevantMemories(userId, 'agent_x', '工程测试', {
        topK: 10,
        scope: { nodePath: '/eng' },
      });
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(childMem);
      expect(ids).not.toContain(otherMem);
    } finally { cleanup(userId); }
  });
});
