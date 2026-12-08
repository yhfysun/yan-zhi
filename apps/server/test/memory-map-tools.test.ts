import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import { executeApiTool, SUPPORTED_API_TOOLS } from '../src/mcp/api-tool-executor';
import { createMemoryNode, updateNodeSummary } from '../src/services/memory-map';

function uid(prefix = 'tools'): string {
  return `${prefix}_${randomUUID()}`;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM user WHERE id = ?').run(userId);
}

function payload(result: { content: Array<{ text?: string }>; isError?: boolean }): any {
  expect(result.isError).toBe(false);
  return JSON.parse(result.content[0]?.text || '{}');
}

function insertMemory(userId: string, content: string, nodeId: string): string {
  const id = `mem_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, userId, 'agent_x', content, now, now, nodeId);
  return id;
}

describe('记忆地图：内置工具', () => {
  it('两个新工具已在白名单中', () => {
    expect(SUPPORTED_API_TOOLS).toContain('api_memory_outline');
    expect(SUPPORTED_API_TOOLS).toContain('api_memory_read');
  });

  it('outline 列目录与 L0，read 按路径读 L1 + L2 条目', async () => {
    const userId = uid('tools');
    try {
      db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(userId, userId, '!test-no-login', 0);
      const node = createMemoryNode({ userId, title: '测试规范', path: '/qa' });
      updateNodeSummary(node.id, userId, { abstract: '测试命令与提交前检查', overview: '用 vitest，提交前必跑' });
      const memId = insertMemory(userId, '测试命令是 vitest', node.id);

      const outline = payload(await executeApiTool('api_memory_outline', {}, userId));
      expect(Array.isArray(outline)).toBe(true);
      expect(outline.find((n: any) => n.path === '/qa')?.abstract).toContain('测试命令');

      const detail = payload(await executeApiTool('api_memory_read', { path: '/qa' }, userId));
      expect(detail.node.overview).toContain('vitest');
      expect(detail.memories.map((m: any) => m.id)).toContain(memId);

      const byId = payload(await executeApiTool('api_memory_read', { nodeId: node.id }, userId));
      expect(byId.node.path).toBe('/qa');
    } finally { cleanup(userId); }
  });

  it('越权读取他人节点返回失败', async () => {
    const owner = uid('owner');
    const stranger = uid('stranger');
    try {
      for (const id of [owner, stranger]) {
        db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
          .run(id, id, '!test-no-login', 0);
      }
      const node = createMemoryNode({ userId: owner, title: '私密', path: '/private' });
      const result = await executeApiTool('api_memory_read', { nodeId: node.id }, stranger);
      expect(result.isError).toBe(true);
    } finally { cleanup(owner); cleanup(stranger); }
  });

  it('search 支持 level=L0 与 scope 过滤，includeTrace 返回轨迹', async () => {
    const userId = uid('search');
    try {
      db.prepare('INSERT OR IGNORE INTO user (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
        .run(userId, userId, '!test-no-login', 0);
      const a = createMemoryNode({ userId, title: '数据库迁移', path: '/db', scopeType: 'space', scopeId: 's1' });
      const b = createMemoryNode({ userId, title: '烘焙', path: '/cook', scopeType: 'space', scopeId: 's2' });
      updateNodeSummary(a.id, userId, { abstract: '数据库迁移回滚清单', overview: '备份与回滚' });
      updateNodeSummary(b.id, userId, { abstract: '蛋糕配方与温度', overview: '甜点制作' });
      insertMemory(userId, '数据库迁移回滚需要备份', a.id);
      insertMemory(userId, '数据库迁移回滚也写进烘焙笔记', b.id);

      const l0 = payload(await executeApiTool('api_memory_search', { query: '数据库迁移', level: 'L0' }, userId));
      expect(l0.map((n: any) => n.path)).toContain('/db');

      const scoped = payload(await executeApiTool('api_memory_search', {
        query: '数据库迁移', agentId: 'agent_x', scope: { spaceId: 's1' }, includeTrace: true, topK: 10,
      }, userId));
      expect(scoped.trace?.[0]?.nodePath).toBe('/db');
      expect(scoped.items.every((m: any) => m.node_id !== b.id)).toBe(true);

      const legacy = payload(await executeApiTool('api_memory_search', { query: '数据库迁移' }, userId));
      expect(Array.isArray(legacy)).toBe(true);
    } finally { cleanup(userId); }
  });
});
