import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  retrieveRelevantMemories,
  getInjectionConfig,
  setInjectionConfig,
} from '../src/services/memory-service';

// Octop 对照优化 ①：无向量降级路径的词法覆盖率下限。
// 候选记忆未写 embedding 列时必走词面兜底打分，可稳定验证覆盖率准入。

function uid(prefix = 'cov'): string {
  return `${prefix}_${randomUUID()}`;
}

function insertMemory(userId: string, content: string): string {
  const id = `mem_${randomUUID()}`;
  const now = Date.now();
  db.prepare(
    'INSERT INTO memory (id, user_id, agent_id, content, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, userId, 'agent_cov', content, now, now);
  return id;
}

function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

const QUERY = '数据库迁移方案评审流程'; // tokenize → 10 个二元组

let snapshot: ReturnType<typeof getInjectionConfig>;

beforeAll(() => { snapshot = getInjectionConfig(); });
afterAll(() => { setInjectionConfig(snapshot); });

describe('记忆召回 · 词法覆盖率下限 ①', () => {
  it('开启覆盖率下限后，仅沾单个高频词的无关记忆不再注入', async () => {
    const userId = uid('on');
    try {
      // A 完整覆盖 query 词面；B 只沾「数据/据库」一个二元组，coverage≈0.2
      const a = insertMemory(userId, '数据库迁移方案评审流程的完整记录与检查清单');
      const b = insertMemory(userId, '本地数据库版本较低需要择机升级');

      setInjectionConfig({ minTokenCoverage: 0.3 });
      const rows = await retrieveRelevantMemories(userId, 'agent_cov', QUERY, { topK: 10 });
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(a);
      expect(ids).not.toContain(b);
    } finally { cleanup(userId); }
  });

  it('覆盖率下限设为 0（关闭）时，该记忆因词面命中重新可召回', async () => {
    const userId = uid('off');
    try {
      const a = insertMemory(userId, '数据库迁移方案评审流程的完整记录与检查清单');
      const b = insertMemory(userId, '本地数据库版本较低需要择机升级');

      setInjectionConfig({ minTokenCoverage: 0 });
      const rows = await retrieveRelevantMemories(userId, 'agent_cov', QUERY, { topK: 10 });
      const ids = rows.map((r) => r.id);
      expect(ids).toContain(a);
      expect(ids).toContain(b); // 证明上一条用例中 b 的消失确由 ① 触发，而非其它过滤
    } finally { cleanup(userId); setInjectionConfig({ minTokenCoverage: snapshot.minTokenCoverage }); }
  });
});
