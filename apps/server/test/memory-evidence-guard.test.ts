import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import { retrieveRelevantMemories, markEvidenceLostForMessages } from '../src/services/memory-service';

// Octop 对照优化 ⑥：L0 原始证据清理保护。
//  - 被删除消息若恰是某活跃记忆的 evidenceMessageId → 标 evidenceLost、撤回 evidenceValidated。
//  - 只精确匹配 evidenceMessageId，不误伤仅把该消息纳入 snapshotMessageIds 的其它记忆。
//  - 失效记忆不再被召回注入（宁空勿错，无法回原文核对就不当已核实）。

function uid(prefix = 'ev'): string { return `${prefix}_${randomUUID()}`; }

function seed(userId: string, content: string, sourceJson: Record<string, unknown>): string {
  const id = `mem_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at, type, status, confidence, metadata_json, source_json)
     VALUES (?, ?, 'agent_x', ?, ?, ?, 'agent', 'active', 1, '{}', ?)`,
  ).run(id, userId, content, now, now, JSON.stringify(sourceJson));
  return id;
}

function meta(userId: string, id: string): any {
  const r = db.prepare('SELECT metadata_json, source_json FROM memory WHERE id = ?').get(id) as any;
  return { metadata: JSON.parse(r.metadata_json || '{}'), source: JSON.parse(r.source_json || '{}') };
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

describe('记忆 · L0 证据失效保护 ⑥', () => {
  it('精确命中 evidenceMessageId 才标记；仅在 snapshotMessageIds 里的不误伤', () => {
    const userId = uid('precise');
    try {
      const a = seed(userId, '服务器登录口令轮换计划', { evidenceMessageId: 'msg_evi', snapshotMessageIds: ['msg_evi', 'msg_other'] });
      const b = seed(userId, '服务器登录口令备用方案', { evidenceMessageId: 'msg_unrelated', snapshotMessageIds: ['msg_evi', 'msg_other'] });

      const touched = markEvidenceLostForMessages(userId, ['msg_evi']);
      expect(touched, '★ 只应命中把 msg_evi 当证据的那条').toBe(1);

      expect(meta(userId, a).metadata.evidenceLost, '★ A 应被标证据失效').toBe(true);
      expect(meta(userId, a).source.evidenceValidated, '★ A 应撤回已核实标记').toBe(false);
      expect(meta(userId, b).metadata.evidenceLost, '★ B 仅在同窗出现，不应被误标').toBeFalsy();
    } finally { cleanup(userId); }
  });

  it('证据失效后该记忆不再被召回注入', async () => {
    const userId = uid('recall');
    try {
      const id = seed(userId, '数据库迁移回滚方案需要备份检查清单', { evidenceMessageId: 'msg_evi' });
      const before = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', { topK: 10 });
      expect(before.map((r) => r.id), '★ 失效前应能召回').toContain(id);

      const touched = markEvidenceLostForMessages(userId, ['msg_evi']);
      expect(touched).toBe(1);

      const after = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', { topK: 10 });
      expect(after.map((r) => r.id), '★ 证据失效后不应再注入').not.toContain(id);
    } finally { cleanup(userId); }
  });

  it('删除的消息与该记忆无关时不动它，仍可召回', async () => {
    const userId = uid('keep');
    try {
      const id = seed(userId, '数据库迁移回滚方案需要备份检查清单', { evidenceMessageId: 'msg_evi' });
      markEvidenceLostForMessages(userId, ['msg_unrelated']);
      expect(meta(userId, id).metadata.evidenceLost).toBeFalsy();
      const after = await retrieveRelevantMemories(userId, 'agent_x', '数据库迁移回滚', { topK: 10 });
      expect(after.map((r) => r.id)).toContain(id);
    } finally { cleanup(userId); }
  });
});
