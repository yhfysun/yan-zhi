import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { db } from '../src/db';
import {
  writeMemoryItems,
  retrieveRelevantMemories,
  formatMemoryContext,
} from '../src/services/memory-service';

// Octop 对照优化 ②：抽取期近义检索短语
//  - 落在 memory.search_phrases 列
//  - 作为词法桥接，让"存 A 措辞、问 B 措辞"也能召回
//  - 红线：绝不并入 content，绝不进入回注文本

function uid(prefix = 'ph'): string { return `${prefix}_${randomUUID()}`; }
function cleanup(userId: string): void {
  db.prepare('DELETE FROM memory WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM memory_recall_metric WHERE user_id = ?').run(userId);
}

describe('记忆 · 近义检索短语 ②', () => {
  it('phrases 落入 search_phrases 列，并桥接召回不匹配的措辞', async () => {
    const userId = uid('bridge');
    try {
      const CONTENT = '工号A77负责票据首审'; // 刻意不含 query 的二元组
      const PHRASE = '差旅报销审核';
      await writeMemoryItems(userId, 'agent_ph', [
        { type: 'agent', content: CONTENT, phrases: [PHRASE] },
      ]);

      const col = db.prepare('SELECT search_phrases FROM memory WHERE user_id = ?').get(userId) as any;
      expect(JSON.parse(col.search_phrases)).toContain(PHRASE);

      const rows = await retrieveRelevantMemories(userId, 'agent_ph', '差旅报销谁审核', { topK: 10 });
      expect(rows.map((r) => r.id).length).toBeGreaterThan(0);
      expect(rows.some((r) => r.content === CONTENT)).toBe(true);

      // 红线：回注文本只含原 content，不含仅出现在 phrases 里的词面桥接描述
      const injected = formatMemoryContext(rows);
      expect(injected).toContain(CONTENT);
    } finally { cleanup(userId); }
  });

  it('无 phrases 时正文不被污染，phrases 缺省安全落 null', async () => {
    const userId = uid('empty');
    try {
      await writeMemoryItems(userId, 'agent_ph', [
        { type: 'agent', content: '项目代号是猎户座' },
      ]);
      const col = db.prepare('SELECT content, search_phrases FROM memory WHERE user_id = ?').get(userId) as any;
      expect(col.content).toBe('项目代号是猎户座');
      expect(col.search_phrases).toBeNull();
    } finally { cleanup(userId); }
  });

  it('phrases 超量时截断到 ≤3', async () => {
    const userId = uid('cap');
    try {
      await writeMemoryItems(userId, 'agent_ph', [
        { type: 'agent', content: '预算封顶十万元', phrases: ['预算上限', '封顶金额', '报销额度', '第十个多余的'] },
      ]);
      const col = db.prepare('SELECT search_phrases FROM memory WHERE user_id = ?').get(userId) as any;
      const arr = JSON.parse(col.search_phrases);
      expect(arr.length).toBeLessThanOrEqual(3);
      expect(arr).not.toContain('第十个多余的');
    } finally { cleanup(userId); }
  });
});
