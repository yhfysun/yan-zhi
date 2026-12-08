import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { estimateTokens } from '@yan-zhi/shared';
import { db } from '../src/db';
import { createMemoryNode, getMemoryNode } from '../src/services/memory-map';
import {
  buildNodeSummary,
  L0_MAX_TOKENS,
  L1_MAX_TOKENS,
  refreshNodeSummary,
  shouldRebuild,
  trimToTokens,
} from '../src/services/memory-summary';

function uid(prefix = 'sum'): string {
  return `${prefix}_${randomUUID()}`;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_node WHERE user_id = ?').run(userId);
}

describe('记忆地图：L0/L1 摘要生成', () => {
  it('trimToTokens 按整句裁剪且绝不超预算', () => {
    const text = '第一句结论。第二句说明。第三句补充。第四句收尾。';
    expect(trimToTokens(text, 1000)).toBe(text);
    const cut = trimToTokens(text, 8);
    expect(estimateTokens(cut)).toBeLessThanOrEqual(8);
    expect(trimToTokens('', 10)).toBe('');
    expect(L0_MAX_TOKENS).toBeLessThan(L1_MAX_TOKENS);
  });

  it('buildNodeSummary 解析 JSON 并裁剪到预算', async () => {
    const calls: string[] = [];
    const summary = await buildNodeSummary('编码习惯', ['测试命令是 vitest', '提交前先跑测试'], async (messages) => {
      calls.push(messages[1]?.content || '');
      return '```json\n{"abstract":"编码习惯：提交前跑测试。","overview":"包含测试命令与提交约定。使用 vitest。"}\n```';
    });
    expect(calls).toHaveLength(1);
    expect(summary?.abstract).toContain('编码习惯');
    expect(summary?.overview).toContain('vitest');
    expect(estimateTokens(summary!.abstract)).toBeLessThanOrEqual(L0_MAX_TOKENS);
    expect(estimateTokens(summary!.overview)).toBeLessThanOrEqual(L1_MAX_TOKENS);
  });

  it('坏 JSON 重试一次，两次失败返回 null（不抛）', async () => {
    let n = 0;
    const bad = await buildNodeSummary('主题', ['条目'], async () => { n++; return 'not json'; });
    expect(bad).toBeNull();
    expect(n).toBe(2);
    let m = 0;
    const good = await buildNodeSummary('主题', ['条目'], async () => {
      m++;
      return m === 1 ? ' nonsense ' : '{"abstract":"一句话。","overview":"概览内容。"}';
    });
    expect(m).toBe(2);
    expect(good?.abstract).toBe('一句话。');
  });

  it('条目为空时不调用模型', async () => {
    let called = false;
    const result = await buildNodeSummary('空节点', [], async () => { called = true; return '{}'; });
    expect(result).toBeNull();
    expect(called).toBe(false);
  });

  it('shouldRebuild：无摘要必重建，新增不足阈值不重建', () => {
    const userId = uid('sum');
    try {
      const node = createMemoryNode({ userId, title: '重建', path: '/rebuild' });
      expect(shouldRebuild(userId, node)).toBe(true);
      db.prepare('UPDATE memory_node SET abstract = ?, overview = ? WHERE id = ?').run('a', 'b', node.id);
      const withSummary = getMemoryNode(node.id, userId)!;
      expect(shouldRebuild(userId, withSummary)).toBe(false);
      const now = Date.now();
      for (let i = 0; i < 3; i++) {
        const id = `mem_${randomUUID()}`;
        db.prepare(
          'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(id, userId, 'agent_x', `新增 ${i}`, now + 10 + i, now + 10 + i, node.id);
      }
      expect(shouldRebuild(userId, withSummary, 3)).toBe(true);
    } finally { cleanup(userId); }
  });

  it('refreshNodeSummary 落库摘要并递增 version，模型失败时保留旧值', async () => {
    const userId = uid('sum');
    try {
      const node = createMemoryNode({ userId, title: '提交流程', path: '/commit-flow' });
      const id = `mem_${randomUUID()}`;
      const now = Date.now();
      db.prepare(
        'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, node_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run(id, userId, 'agent_x', '提交前先跑 vitest', now, now, node.id);
      const first = await refreshNodeSummary(userId, node.id, async () => '{"abstract":"提交前跑测试。","overview":"用 vitest 验证。"}');
      expect(first?.abstract).toBe('提交前跑测试。');
      const after = getMemoryNode(node.id, userId)!;
      expect(after.version).toBe(node.version + 1);
      expect(after.abstract).toBe('提交前跑测试。');
      const failed = await refreshNodeSummary(userId, node.id, async () => { throw new Error('model down'); });
      expect(failed).toBeNull();
      expect(getMemoryNode(node.id, userId)?.abstract).toBe('提交前跑测试。');
    } finally { cleanup(userId); }
  });
});
