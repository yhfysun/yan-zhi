import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  attachMemoryToNode,
  createMemoryNode,
  descendantNodeIds,
  derivePath,
  escapeLike,
  getMemoryMapVersion,
  getMemoryNode,
  listMemoryNodes,
  normalizePath,
  selectMemoryNodes,
  updateNodeSummary,
} from '../src/services/memory-map';

function uid(prefix = 'u'): string {
  return `${prefix}_${randomUUID()}`;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

describe('记忆地图：路径与节点', () => {
  it('路径规范化：去空段与重复斜杠，拒绝超深与非法字符', () => {
    expect(normalizePath('//Project//Coding/')).toBe('/project/coding');
    expect(() => normalizePath('')).toThrow();
    expect(() => normalizePath('/a/b/c/d/e')).toThrow(/深度/);
    expect(() => normalizePath('/a/../b')).toThrow(/非法/);
    expect(() => normalizePath('/a b')).toThrow(/非法/);
  });

  it('derivePath：英文标题转 slug，中文标题退化为稳定 hash 段', () => {
    expect(derivePath(null, 'Coding Habits')).toBe('/coding-habits');
    expect(derivePath('/project', 'Coding')).toBe('/project/coding');
    const zh = derivePath(null, '编码习惯');
    expect(zh).toMatch(/^\/n-[a-z0-9]+$/);
    expect(derivePath(null, '编码习惯')).toBe(zh);
  });

  it('escapeLike 转义 LIKE 通配符', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });

  it('同 user 同 path 创建幂等，scope 从父节点继承，摘要版本递增', () => {
    const userId = uid('map');
    try {
      const root = createMemoryNode({ userId, title: '项目', path: '/project', scopeType: 'space', scopeId: 'space_1' });
      const child = createMemoryNode({ userId, title: 'Coding', parentId: root.id });
      expect(child.path).toBe('/project/coding');
      expect(child.scope_type).toBe('space');
      expect(child.scope_id).toBe('space_1');
      expect(createMemoryNode({ userId, title: '项目', path: '/project' }).id).toBe(root.id);
      const updated = updateNodeSummary(child.id, userId, { abstract: '编码规范与踩坑', overview: '包含格式化与测试命令' });
      expect(updated?.version).toBe(child.version + 1);
      expect(updated?.abstract).toBe('编码规范与踩坑');
      expect(getMemoryNode(child.id, userId)?.version).toBe(child.version + 1);
    } finally { cleanup(userId); }
  });

  it('listMemoryNodes 按 scope 过滤，descendantNodeIds 不跨兄弟前缀', () => {
    const userId = uid('map');
    try {
      const a = createMemoryNode({ userId, title: 'A', path: '/a' });
      const ab = createMemoryNode({ userId, title: 'AB', path: '/ab' });
      const aChild = createMemoryNode({ userId, title: 'A child', parentId: a.id });
      const spaceNode = createMemoryNode({ userId, title: 'Space', path: '/space', scopeType: 'space', scopeId: 's1' });
      expect(listMemoryNodes(userId, { spaceId: 's1' }).map((n) => n.id)).toEqual([spaceNode.id]);
      const ids = descendantNodeIds(userId, [a.id]);
      expect(ids).toContain(a.id);
      expect(ids).toContain(aChild.id);
      expect(ids).not.toContain(ab.id);
    } finally { cleanup(userId); }
  });

  it('getMemoryMapVersion 随节点数量与摘要版本变化', () => {
    const userId = uid('map');
    try {
      const v0 = getMemoryMapVersion(userId);
      const node = createMemoryNode({ userId, title: '版本', path: '/version' });
      expect(getMemoryMapVersion(userId)).toBeGreaterThan(v0);
      const v1 = getMemoryMapVersion(userId);
      updateNodeSummary(node.id, userId, { abstract: 'a', overview: 'b' });
      expect(getMemoryMapVersion(userId)).toBe(v1 + 1);
    } finally { cleanup(userId); }
  });
});

describe('记忆地图：节点筛选', () => {
  it('按摘要词面命中节点，返回 trace 与子树；scope 外节点不参与', () => {
    const userId = uid('sel');
    try {
      const hit = createMemoryNode({ userId, title: '数据库迁移', path: '/db-migration', scopeType: 'space', scopeId: 's1' });
      createMemoryNode({ userId, title: '菜谱烘焙', path: '/cooking', scopeType: 'space', scopeId: 's2' });
      updateNodeSummary(hit.id, userId, { abstract: '数据库迁移方案与回滚步骤', overview: '记录迁移检查清单' });
      const free = selectMemoryNodes(userId, null, '数据库迁移', undefined, 3);
      expect(free.ids).toContain(hit.id);
      expect(free.traces[0]?.level).toBe('L0');
      expect(free.traces[0]?.matchedBy).toBe('keyword');
      const scoped = selectMemoryNodes(userId, null, '数据库迁移', { spaceId: 's2' }, 3);
      expect(scoped.ids).not.toContain(hit.id);
    } finally { cleanup(userId); }
  });

  it('attachMemoryToNode 挂节点后再解挂，存量 NULL 语义可恢复', () => {
    const userId = uid('attach');
    try {
      const node = createMemoryNode({ userId, title: '目标', path: '/goal' });
      const id = `mem_${randomUUID()}`;
      const now = Date.now();
      db.prepare(
        `INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      ).run(id, userId, 'agent_x', '目标：完成 P0', now, now);
      expect(attachMemoryToNode(id, node.id, userId)).toBe(true);
      expect((db.prepare('SELECT node_id FROM memory WHERE id = ?').get(id) as any).node_id).toBe(node.id);
      expect(attachMemoryToNode(id, null, userId)).toBe(true);
      expect((db.prepare('SELECT node_id FROM memory WHERE id = ?').get(id) as any).node_id).toBeNull();
    } finally { cleanup(userId); }
  });
});
