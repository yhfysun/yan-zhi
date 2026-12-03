import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import { listMemoryDecisions } from '../src/services/memory-candidates.js';

const USER_ID = 'u_memory_decision_filters';
const NOW = Date.UTC(2026, 11, 3, 8, 0, 0);

function insertDecision(index: number, actorType: string, action: string, text: string): void {
  db.prepare(
    `INSERT INTO memory_decision
     (id, user_id, candidate_id, action, actor_type, actor_id, before_json, after_json, undoable, created_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 0, ?)`,
  ).run(
    `memdec_filter_${index}`,
    USER_ID,
    action,
    actorType,
    `${actorType}-${index}`,
    '{}',
    JSON.stringify({ text }),
    NOW - index * 86_400_000,
  );
}

describe('记忆决策分页与筛选', () => {
  beforeAll(() => {
    db.prepare('DELETE FROM memory_decision WHERE user_id = ?').run(USER_ID);
    for (let i = 0; i < 75; i++) {
      if (i % 5 === 0) insertDecision(i, 'human', 'manual:create', `人工新增 ${i}`);
      else if (i % 5 === 1) insertDecision(i, 'policy', 'approve:add', `策略自动 ${i}`);
      else if (i % 5 === 2) insertDecision(i, 'tool', 'tool:create', `工具写入 ${i}`);
      else if (i % 5 === 3) insertDecision(i, 'human', 'reject', `拒绝建议 ${i}`);
      else insertDecision(i, 'human', 'undo:approve:add', `撤销记录 ${i}`);
    }
  });

  afterAll(() => {
    db.prepare('DELETE FROM memory_decision WHERE user_id = ?').run(USER_ID);
  });

  it('可按页取全量并返回准确 total', () => {
    const page = listMemoryDecisions(USER_ID, { limit: 10, offset: 70 });
    expect(page.total).toBe(75);
    expect(page.rows).toHaveLength(5);
  });

  it('支持人工、自动、工具、拒绝、撤销分类', () => {
    expect(listMemoryDecisions(USER_ID, { category: 'human', limit: 100 }).total).toBe(45);
    expect(listMemoryDecisions(USER_ID, { category: 'automated', limit: 100 }).total).toBe(15);
    expect(listMemoryDecisions(USER_ID, { category: 'tool', limit: 100 }).total).toBe(15);
    expect(listMemoryDecisions(USER_ID, { category: 'system', limit: 100 }).total).toBe(15);
    expect(listMemoryDecisions(USER_ID, { category: 'rejected', limit: 100 }).total).toBe(15);
    expect(listMemoryDecisions(USER_ID, { category: 'undo', limit: 100 }).total).toBe(15);
  });

  it('支持关键词和时间范围组合筛选', () => {
    const result = listMemoryDecisions(USER_ID, {
      category: 'human',
      keyword: '人工新增 30',
      from: NOW - 32 * 86_400_000,
      to: NOW - 28 * 86_400_000,
      limit: 20,
    });
    expect(result.total).toBe(1);
    expect(result.rows[0].id).toBe('memdec_filter_30');
  });
});
