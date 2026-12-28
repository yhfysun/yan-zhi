import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { estimateTokens } from '@yan-zhi/shared';
import { db } from '../src/db';
import { createMemoryNode, updateNodeSummary } from '../src/services/memory-map';
import { formatNodeOverview, getMemoryMapIndex, formatMemoryInjectionLayers } from '../src/services/memory-service';

function uid(prefix = 'inject'): string {
  return `${prefix}_${randomUUID()}`;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
}

function makeNode(userId: string, path: string, title: string, abstract: string, overview: string) {
  const node = createMemoryNode({ userId, title, path });
  return updateNodeSummary(node.id, userId, { abstract, overview })!;
}

describe('记忆地图：L0 稳定前缀索引', () => {
  it('无摘要节点时返回空串，不污染前缀', () => {
    const userId = uid('empty');
    try {
      createMemoryNode({ userId, title: '无摘要', path: '/no-summary' });
      expect(getMemoryMapIndex(userId)).toBe('');
    } finally { cleanup(userId); }
  });

  it('只含标题与摘要，与 query 无关，预算硬上限', () => {
    const userId = uid('l0');
    try {
      makeNode(userId, '/one', '编码习惯', '提交前先跑测试', '包含 vitest 与提交约定');
      makeNode(userId, '/two', '数据迁移', '迁移前先备份', '备份与回滚步骤');
      const a = getMemoryMapIndex(userId);
      const b = getMemoryMapIndex(userId);
      expect(a).toBe(b);
      expect(a).toContain('/one');
      expect(a).toContain('提交前先跑测试');
      expect(a).not.toContain('包含 vitest 与提交约定');
      expect(estimateTokens(a)).toBeLessThanOrEqual(400);
      const tight = getMemoryMapIndex(userId, 40);
      expect(estimateTokens(tight)).toBeLessThanOrEqual(40);
      expect(tight.split('\n').length).toBeLessThan(a.split('\n').length);
    } finally { cleanup(userId); }
  });

  it('摘要版本变化时 L0 文本变化（驱动前缀缓存失效）', () => {
    const userId = uid('ver');
    try {
      const node = makeNode(userId, '/versioned', '版本', '旧摘要', '旧概览');
      const before = getMemoryMapIndex(userId);
      updateNodeSummary(node.id, userId, { abstract: '新摘要', overview: '新概览' });
      const after = getMemoryMapIndex(userId);
      expect(after).not.toBe(before);
      expect(after).toContain('新摘要');
    } finally { cleanup(userId); }
  });
});

describe('记忆注入分层对齐（指针 → 摘要 → 正文）', () => {
  it('固定顺序拼接三层，空层省略，正文在摘要之后', () => {
    const out = formatMemoryInjectionLayers({
      body: 'BODY',
      summary: 'SUMMARY',
      pointer: 'POINTER',
    });
    expect(out).toBe('POINTER\n\nSUMMARY\n\nBODY');
    expect(out.indexOf('POINTER')).toBeLessThan(out.indexOf('SUMMARY'));
    expect(out.indexOf('SUMMARY')).toBeLessThan(out.indexOf('BODY'));
    expect(formatMemoryInjectionLayers({ body: 'only-body' })).toBe('only-body');
    expect(formatMemoryInjectionLayers({})).toBe('');
  });
});

describe('记忆地图：L1 动态段概览', () => {
  it('按命中轨迹返回概览，最多 2 节点且不超预算', () => {
    const userId = uid('l1');
    try {
      const n1 = makeNode(userId, '/a', 'A', '摘要 A', '概览 A 的说明');
      const n2 = makeNode(userId, '/b', 'B', '摘要 B', '概览 B 的说明');
      const n3 = makeNode(userId, '/c', 'C', '摘要 C', '概览 C 的说明');
      const traces = [n1, n2, n3].map((n) => ({
        nodeId: n.id, nodePath: n.path, nodeTitle: n.title,
        nodeScore: 0.9, level: 'L0' as const, matchedBy: 'keyword' as const,
      }));
      const out = formatNodeOverview(traces, userId);
      expect(out).toContain('概览 A 的说明');
      expect(out).toContain('概览 B 的说明');
      expect(out).not.toContain('概览 C 的说明');
      expect(estimateTokens(out)).toBeLessThanOrEqual(500);
      expect(formatNodeOverview(undefined, userId)).toBe('');
      expect(formatNodeOverview([{ ...traces[0], nodeId: 'not_mine' }], userId)).toBe('');
    } finally { cleanup(userId); }
  });
});
